/*
 * Copyright 2026 Alex Degner (alex@ergofox.me)
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

//! On-device LLM support (Gemma 3 1B / Gemma 2 2B GGUF via llama.cpp).
//!
//! The selected model powers the selection actions in the reader (explain,
//! translate, summarize). Models are not bundled: the picker downloads the
//! chosen GGUF on demand into `<app data dir>/models/` on every platform
//! (desktop and Android), and only one model is kept loaded at a time.
//!
//! Generation streams tokens to the frontend through a Tauri `Channel` and
//! can be cancelled at any token boundary. If loading the model with GPU
//! offload fails (missing/broken Vulkan driver), the load is retried on CPU.

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;

use serde::Serialize;
use tauri::{ipc::Channel, AppHandle, Emitter, Manager, State};

use llama_cpp_2::context::params::LlamaContextParams;
use llama_cpp_2::llama_backend::LlamaBackend;
use llama_cpp_2::llama_batch::LlamaBatch;
use llama_cpp_2::model::LlamaModel;
use llama_cpp_2::model::params::LlamaModelParams;
use llama_cpp_2::LlamaModelLoadError;
use llama_cpp_2::token::logit_bias::LlamaLogitBias;
use llama_cpp_2::sampling::LlamaSampler;
use llama_cpp_2::token::LlamaToken;

const N_CTX: u32 = 2048;
const MAX_PROMPT_TOKENS: usize = 1536;
const MAX_NEW_TOKENS: i32 = 512;
const SEED: u32 = 1234;

const GIB: u64 = 1024 * 1024 * 1024;
/// GPU offload (and mmap) only on devices with real headroom: below this
/// the model runs on the CPU. A partial offload is NOT a middle ground —
/// it still copies its layers into one large GPU allocation (on
/// unified-memory devices that is system RAM, exactly the spike that gets
/// the app killed) and it still runs on mobile GPU drivers that are known
/// to stall or crash (Mali on Exynos/Samsung devices hangs the whole
/// system during the load). CPU inference of the 1B model is plenty fast
/// for translations; the 2B model needs the headroom anyway.
const GPU_OFFLOAD_RAM: u64 = 6 * GIB;
/// Below this even the 1B model runs with care, and the 2B model is
/// refused outright (see ModelKind::min_ram).
const LOW_RAM: u64 = 4 * GIB;

/// The user's GPU preference, persisted in the frontend settings and sent
/// with every generate request.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
enum GpuMode {
    /// Follow the device RAM and the Vulkan crash marker (default).
    #[default]
    Auto,
    /// Never touch the GPU, whatever the device reports.
    Cpu,
    /// Force the GPU even on devices the RAM ladder would keep on the CPU
    /// (the crash marker and the self test still apply).
    Gpu,
}

impl GpuMode {
    fn parse(value: Option<&str>) -> Self {
        match value {
            Some("cpu") => Self::Cpu,
            Some("gpu") => Self::Gpu,
            _ => Self::Auto,
        }
    }
}

/// Total device RAM from `/proc/meminfo` (works on Linux and Android);
/// `None` when the file cannot be read (assume a big desktop).
fn total_ram_bytes() -> Option<u64> {
    let meminfo = std::fs::read_to_string("/proc/meminfo").ok()?;
    for line in meminfo.lines() {
        if let Some(rest) = line.strip_prefix("MemTotal:") {
            // "  3456789 kB"
            let kb: u64 = rest.trim().trim_end_matches(" kB").trim().parse().ok()?;
            return Some(kb * 1024);
        }
    }
    None
}

/// On-device models offered in the reader settings. Only one GGUF is loaded
/// at a time: two models plus compute buffers are too much to keep in RAM,
/// so switching unloads the previous model first. `ALL` is ordered by file
/// size ascending — the picker shows the smallest model on top.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ModelKind {
    Gemma3_270M,
    Gemma3_1B,
    Gemma2_2B,
}

impl ModelKind {
    const ALL: [Self; 3] = [Self::Gemma3_270M, Self::Gemma3_1B, Self::Gemma2_2B];
    const DEFAULT: Self = Self::Gemma3_1B;

    /// Stable id persisted by the frontend (`llmModel` setting).
    fn parse(id: &str) -> Option<Self> {
        match id {
            "gemma3-270m" => Some(Self::Gemma3_270M),
            "gemma3-1b" => Some(Self::Gemma3_1B),
            "gemma2-2b" => Some(Self::Gemma2_2B),
            _ => None,
        }
    }

    fn id(self) -> &'static str {
        match self {
            Self::Gemma3_270M => "gemma3-270m",
            Self::Gemma3_1B => "gemma3-1b",
            Self::Gemma2_2B => "gemma2-2b",
        }
    }

    fn name(self) -> &'static str {
        match self {
            Self::Gemma3_270M => "Gemma 3 270M IT",
            Self::Gemma3_1B => "Gemma 3 1B IT",
            Self::Gemma2_2B => "Gemma 2 2B IT",
        }
    }

    fn description(self) -> &'static str {
        match self {
            Self::Gemma3_270M => {
                "Tiny and quick (0.3 GB). Runs on any device; short \
                 answers, simplest quality."
            }
            Self::Gemma3_1B => {
                "Fast and light (0.8 GB). Best for phones and quick help; \
                 simpler answers on difficult text."
            }
            Self::Gemma2_2B => {
                "Better explanations and translations (1.7 GB), but uses \
                 more RAM and is slower on phones."
            }
        }
    }

    fn file_name(self) -> &'static str {
        match self {
            // the unsloth Q4_K_M conversion of this model produced instant
            // <end_of_turn> garbage; the ggml-org Q8_0 works
            Self::Gemma3_270M => "gemma-3-270m-it-Q8_0.gguf",
            Self::Gemma3_1B => "gemma-3-1b-it-Q4_K_M.gguf",
            Self::Gemma2_2B => "gemma-2-2b-it-Q4_K_M.gguf",
        }
    }

    /// The RAM the device must have for the model to load at all; smaller
    /// devices are told to use the smaller model instead of being killed
    /// mid-load by the OS. `None` RAM (no /proc/meminfo) reads as plenty.
    fn min_ram(self) -> u64 {
        match self {
            Self::Gemma3_270M => 2 * GIB,
            Self::Gemma3_1B => 3 * GIB,
            // exactly the LOW_RAM threshold: below it the device runs
            // CPU-only and refuses the 2B outright
            Self::Gemma2_2B => LOW_RAM,
        }
    }

    fn human_ram(bytes: u64) -> String {
        format!("{:.1} GB", bytes as f64 / GIB as f64)
    }

    /// A user-facing reason when the device cannot run this model.
    fn unsupported_reason(self, ram: Option<u64>) -> Option<String> {
        let ram = ram?;
        if ram >= self.min_ram() {
            return None;
        }
        Some(format!(
            "This device has {} of RAM; {} needs at least {}. \
             Choose Gemma 3 1B instead.",
            Self::human_ram(ram),
            self.name(),
            Self::human_ram(self.min_ram()),
        ))
    }

    fn url(self) -> &'static str {
        match self {
            Self::Gemma3_270M => {
                "https://huggingface.co/ggml-org/gemma-3-270m-it-GGUF/resolve/main/\
                 gemma-3-270m-it-Q8_0.gguf"
            }
            Self::Gemma3_1B => {
                "https://huggingface.co/ggml-org/gemma-3-1b-it-GGUF/resolve/main/\
                 gemma-3-1b-it-Q4_K_M.gguf"
            }
            Self::Gemma2_2B => {
                "https://huggingface.co/bartowski/gemma-2-2b-it-GGUF/resolve/main/\
                 gemma-2-2b-it-Q4_K_M.gguf"
            }
        }
    }

    fn size_bytes(self) -> u64 {
        match self {
            Self::Gemma3_270M => 291_545_600,
            Self::Gemma3_1B => 806_058_240,
            Self::Gemma2_2B => 1_708_582_752,
        }
    }
}

/// Releases the generation slot even when a task panics mid-generation
/// (llama.cpp bindings can panic): without it a single panic would block
/// every future request with "a generation is already running".
struct BusyGuard<'a>(&'a AtomicBool);

impl Drop for BusyGuard<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

/// Selection action requested by the reader UI.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum LlmAction {
    Explain,
    Translate,
    Summarize,
}

impl LlmAction {
    fn parse(value: &str) -> Option<Self> {
        match value {
            "explain" => Some(Self::Explain),
            "translate" => Some(Self::Translate),
            "summarize" => Some(Self::Summarize),
            _ => None,
        }
    }

    /// Per-action sampling temperature: translation needs language
    /// adherence over creativity.
    fn temperature(self) -> f32 {
        match self {
            // at the explorative 0.7 the small models drift into a closely
            // related language (Russian -> Ukrainian is the common
            // complaint); translation runs much colder
            Self::Translate => 0.25,
            Self::Explain | Self::Summarize => 0.7,
        }
    }

    fn instruction(self, lang: &str) -> String {
        // the generative actions must not append a "**Translation:**" block
        // (a self-translation of the answer); SelectionRunner also cuts it
        const NO_EXTRAS: &str = "Output only the answer itself: no headings, \
            no markdown formatting and no translation section.";

        match self {
            Self::Explain => format!(
                "Explain what the following passage from a book means. \
                 Write the explanation in {lang}. Keep it to 2-4 sentences. \
                 {NO_EXTRAS}"
            ),
            Self::Translate => format!(
                "Translate the input text into {lang}. \
                Return only the translated text. \
                Do not add explanations, notes, alternatives, or quotation marks. \
                Preserve original formatting and line breaks. \
                Respond in {lang} only."
            ),
            Self::Summarize => format!(
                "Summarize the following passage from a book. Write the \
                 summary in {lang}. Keep it to 2-3 sentences. \
                 {NO_EXTRAS}"
            ),
        }
    }
}

/// Streamed to the frontend while a request runs.
#[derive(Debug, Clone, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum LlmEvent {
    /// Model is being loaded (or extracted on Android).
    #[serde(rename_all = "camelCase")]
    Status { phase: String, progress: Option<f32> },
    /// One incremental piece of generated text (valid UTF-8).
    Token { text: String },
    /// Generation finished; `text` is the full answer.
    #[serde(rename_all = "camelCase")]
    Done { text: String },
    /// Generation failed or was cancelled.
    Error { message: String },
}

/// One model offered in the settings panel.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LlmModelInfo {
    pub id: String,
    pub name: String,
    pub description: String,
    pub size_bytes: u64,
    pub downloaded: bool,
    /// False when this device does not have enough RAM to load the model;
    /// the picker disables the row.
    pub supported: bool,
}

/// Snapshot for `llm_status` (polled by the model picker while a download
/// runs, so it never touches the engine mutex held by a generation).
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LlmStatus {
    pub ready: bool,
    pub ready_model: Option<String>,
    pub loading: bool,
    pub busy: bool,
    pub downloading: bool,
    pub download_model: Option<String>,
    pub download_progress: Option<f32>,
    pub gpu: bool,
    pub error: Option<String>,
    pub models: Vec<LlmModelInfo>,
}

/// llama.cpp is a process-global C library: keep one backend + model in a
/// mutex and never share raw pointers across threads. A fresh context is
/// created per generation, which resets the KV cache for free.
#[derive(Default)]
struct EngineSlot {
    // the model must be released BEFORE the backend: the fields would be
    // dropped in declaration order, and llama_backend_free() while the
    // model is still alive is the wrong teardown order
    model: Option<LlamaModel>,
    backend: Option<LlamaBackend>,
    kind: Option<ModelKind>,
    gpu: bool,
}

impl Drop for EngineSlot {
    fn drop(&mut self) {
        // explicit order: model first, then backend
        self.model = None;
        self.backend = None;
    }
}

/// Engine facts that the UI may read while a generation holds the slot.
#[derive(Default)]
struct EngineInfo {
    ready_model: Option<ModelKind>,
    gpu: bool,
    error: Option<String>,
}

#[derive(Debug, Clone, Copy)]
struct DownloadState {
    model: ModelKind,
    progress: Option<f32>,
}

/// Clears the download marker even if the download thread panics.
struct DownloadGuard<'a>(&'a Mutex<Option<DownloadState>>);

impl Drop for DownloadGuard<'_> {
    fn drop(&mut self) {
        *self.0.lock().unwrap_or_else(|e| e.into_inner()) = None;
    }
}

pub struct LlmState {
    slot: Mutex<EngineSlot>,
    info: Mutex<EngineInfo>,
    busy: AtomicBool,
    // Cancellation is tracked with a generation counter instead of a
    // single flag: every request takes a snapshot of the counter, and a
    // cancel bumps it. A request is cancelled when the counter moved
    // since its snapshot — so a cancel aimed at an older request can
    // never kill a newer one, and a request that starts after the cancel
    // is not affected by it.
    generation: AtomicU64,
    // at most one model download at a time; the second request waits
    download: Mutex<Option<DownloadState>>,
}

impl Default for LlmState {
    fn default() -> Self {
        Self {
            slot: Mutex::new(EngineSlot::default()),
            info: Mutex::new(EngineInfo::default()),
            busy: AtomicBool::new(false),
            generation: AtomicU64::new(0),
            download: Mutex::new(None),
        }
    }
}

fn state(app: &AppHandle) -> State<'_, LlmState> {
    app.state::<LlmState>()
}

fn set_error(st: &LlmState, message: String) {
    st.info.lock().unwrap_or_else(|e| e.into_inner()).error = Some(message);
}

/// The GGUFs always live in the app data dir on every platform; they are not
/// bundled and are downloaded on demand.
fn model_location(app: &AppHandle, kind: ModelKind) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("no app data dir: {e}"))?;
    Ok(dir.join("models").join(kind.file_name()))
}

/// Vulkan crash blacklist: a marker file in the models dir, written BEFORE
/// every GPU load attempt and removed only after a full GPU generation
/// succeeded. Some mobile GPUs (Mali, e.g. Exynos 1380 in the Galaxy A35)
/// crash the process inside the Vulkan driver — a SIGSEGV that no Rust
/// error handling can catch, so the GPU/CPU fallback in ensure_loaded
/// never runs. The marker turns that death into a one-time event: the next
/// launch sees the marker, skips Vulkan and runs on the CPU.
fn vulkan_crash_marker(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(model_location(app, ModelKind::DEFAULT)?
        .parent()
        .ok_or("no models dir")?
        .join("vulkan-crash"))
}

/// Download one GGUF (0.8 or 1.7 GB) with progress events. Writes to
/// `<name>.part` and renames on success, so an interrupted download never
/// leaves a broken model file behind.
fn download_model(
    path: &PathBuf,
    kind: ModelKind,
    emit: &dyn Fn(LlmEvent),
) -> Result<(), String> {
    use std::io::{Read, Write};

    emit(LlmEvent::Status { phase: "download".into(), progress: Some(0.0) });
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("cannot create dir: {e}"))?;
    }
    let part = path.with_extension("gguf.part");

    let response = ureq::get(kind.url())
        .call()
        .map_err(|e| format!("model download failed: {e}"))?;
    // the expected size is known from the model registry: a response
    // without Content-Length (chunked) must still be checked against it,
    // otherwise a truncated file would be renamed to the final path and
    // never re-downloaded
    let expected = kind.size_bytes();
    let reported = response
        .header("content-length")
        .and_then(|v| v.parse::<u64>().ok())
        .unwrap_or(0);
    let total = if reported > 0 { reported } else { expected };
    let mut reader = response.into_reader();

    let mut file = std::fs::File::create(&part).map_err(|e| format!("cannot create file: {e}"))?;
    let mut chunk = vec![0u8; 256 * 1024];
    let mut written: u64 = 0;
    let mut last_report: u64 = 0;
    let download = (|| -> Result<(), String> {
        loop {
            let n = reader
                .read(&mut chunk)
                .map_err(|e| format!("download interrupted: {e}"))?;
            if n == 0 {
                break;
            }
            file.write_all(&chunk[..n]).map_err(|e| format!("write failed: {e}"))?;
            written += u64::try_from(n).unwrap_or(0);
            // report roughly every 2% (or 8 MB) instead of every chunk
            let step = if total > 0 { (total / 50).max(1) } else { 8 * 1024 * 1024 };
            if written - last_report >= step {
                last_report = written;
                let progress = if total > 0 { written as f32 / total as f32 } else { 0.0 };
                emit(LlmEvent::Status { phase: "download".into(), progress: Some(progress) });
            }
        }
        file.flush().ok();
        if total > 0 && written != total {
            return Err(format!("incomplete download ({written} of {total} bytes)"));
        }
        Ok(())
    })();
    if let Err(message) = download {
        // do not leave a multi-GB partial file behind
        let _ = std::fs::remove_file(&part);
        return Err(message);
    }
    if let Err(e) = std::fs::rename(&part, path) {
        let _ = std::fs::remove_file(&part);
        return Err(format!("cannot finalize model: {e}"));
    }
    emit(LlmEvent::Status { phase: "downloaded".into(), progress: Some(1.0) });
    Ok(())
}

/// Make sure the selected model file exists, downloading it if needed.
/// Downloads are serialized: a second request for a different model waits
/// for the running one, mirroring its progress into its own event stream.
///
/// `is_cancelled` aborts the wait: without it a cancelled request would
/// keep the generation slot occupied for the whole download.
fn ensure_model_available(
    app: &AppHandle,
    kind: ModelKind,
    emit: &dyn Fn(LlmEvent),
    is_cancelled: &dyn Fn() -> bool,
) -> Result<(), String> {
    let path = model_location(app, kind)?;
    if path.is_file() {
        return Ok(());
    }
    let st = state(app);
    // 1.7 GB on a slow connection can take a while, so wait generously
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(30 * 60);
    loop {
        if path.is_file() {
            return Ok(());
        }
        if is_cancelled() {
            return Err("cancelled".into());
        }
        let claimed = {
            let mut download = st.download.lock().unwrap_or_else(|e| e.into_inner());
            if download.is_none() {
                *download = Some(DownloadState { model: kind, progress: Some(0.0) });
                true
            } else {
                false
            }
        };
        if claimed {
            emit(LlmEvent::Status { phase: "download".into(), progress: Some(0.0) });
            let _guard = DownloadGuard(&st.download);
            // keep the polling snapshot in sync with the streamed events
            let result = download_model(&path, kind, &|ev: LlmEvent| {
                if let LlmEvent::Status { phase, progress } = &ev
                    && phase == "download"
                {
                    let mut download =
                        st.download.lock().unwrap_or_else(|e| e.into_inner());
                    if let Some(state) = download.as_mut() {
                        state.progress = *progress;
                    }
                }
                emit(ev);
            });
            if let Err(message) = &result {
                set_error(&st, message.clone());
            }
            return result;
        }
        // another model is downloading: surface its progress and wait
        if let Some(download) = *st.download.lock().unwrap_or_else(|e| e.into_inner()) {
            emit(LlmEvent::Status { phase: "download".into(), progress: download.progress });
        }
        if std::time::Instant::now() >= deadline {
            return Err("model is still downloading; try again later".into());
        }
        std::thread::sleep(std::time::Duration::from_millis(250));
    }
}

/// Load the backend and the selected model; called under the slot mutex from
/// the generate task. Switching models drops the previous weights first.
fn ensure_loaded(
    slot: &mut EngineSlot,
    kind: ModelKind,
    path: PathBuf,
    emit: &mut dyn FnMut(LlmEvent),
    gpu: GpuMode,
) -> Result<(), String> {
    let ram = total_ram_bytes();
    let marker_blocks = path
        .parent()
        .map(|dir| dir.join("vulkan-crash").exists())
        .unwrap_or(false);
    // llama.cpp's default model params place the model weights in GPU host
    // buffers whenever a Vulkan device is visible, and the scheduler then
    // routes the whole graph to that GPU even with ZERO offloaded layers
    // (the "cpu" mode was never actually CPU - the device log showed
    // Vulkan compute buffers under n_gpu_layers=0). The only reliable
    // pure-CPU switch is to hide the Vulkan devices entirely:
    // GGML_VK_VISIBLE_DEVICES is read once when the backend registry
    // loads, so the visibility is decided by the FIRST model load of the
    // process. An empty string registers the backend with no devices.
    let want_gpu = match gpu {
        GpuMode::Cpu => false,
        GpuMode::Gpu => true,
        GpuMode::Auto => !marker_blocks && ram.map_or(true, |ram| ram >= GPU_OFFLOAD_RAM),
    };
    if std::env::var_os("GGML_VK_VISIBLE_DEVICES").is_none() {
        if want_gpu {
            // leave unset: all devices visible
        } else {
            // safe here: this runs during llama initialization, before any
            // other thread reads the environment
            unsafe {
                std::env::set_var("GGML_VK_VISIBLE_DEVICES", "");
            }
        }
    }

    if slot.backend.is_none() {
        slot.backend =
            Some(LlamaBackend::init().map_err(|e| format!("llama backend init failed: {e}"))?);
    }
    let backend = slot.backend.as_ref().ok_or("backend not ready")?;

    // The load plan follows the device RAM (see the constants at the top):
    // >= 6 GiB gets full GPU offload and mmap; below that the model runs
    // CPU-only with mmap OFF — the direct sequential read avoids the
    // page-fault storm that visibly stalls the whole device, and skipping
    // the GPU entirely removes the flaky-driver class and the large
    // unified-memory allocation. mlock stays OFF everywhere — it would pin
    // 0.8-1.7 GB of weights and can fail on phones with strict
    // RLIMIT_MEMLOCK.
    //
    // The decision happens BEFORE the reuse check: a loaded model whose
    // backend disagrees with the current GPU mode (the user toggled
    // gpu -> cpu) is reloaded, not reused — reusing it would keep running
    // the old backend silently, which is exactly what "the toggle does
    // nothing" bug reports are made of.
    // the marker (a previous death/corruption inside the driver) is honored
    // in Auto and Cpu; an explicit Gpu preference overrides everything
    // except the self test — the user asked for it, maybe the driver got
    // fixed by an update
    let can_offload = match gpu {
        GpuMode::Cpu => false,
        GpuMode::Gpu => backend.supports_gpu_offload(),
        GpuMode::Auto => {
            backend.supports_gpu_offload()
                && !marker_blocks
                && ram.map_or(true, |ram| ram >= GPU_OFFLOAD_RAM)
        }
    };
    let use_mmap = match gpu {
        GpuMode::Cpu => false,
        GpuMode::Gpu => true,
        GpuMode::Auto => ram.map_or(true, |ram| ram >= GPU_OFFLOAD_RAM),
    };

    if slot.model.is_some() && slot.kind == Some(kind) && slot.gpu == can_offload {
        return Ok(());
    }
    if slot.model.is_some() {
        // one model at a time: free the old weights before allocating new.
        // This also covers the backend change above.
        slot.model = None;
        slot.kind = None;
        slot.gpu = false;
    }
    emit(LlmEvent::Status { phase: "load".into(), progress: None });

    // the load flags are pinned explicitly, never left to library defaults:
    // mlock stays OFF everywhere — it would pin 0.8-1.7 GB of weights and
    // can fail on phones with strict RLIMIT_MEMLOCK
    let params = |gpu_layers: u32| {
        LlamaModelParams::default()
            .with_n_gpu_layers(gpu_layers)
            .with_use_mmap(use_mmap)
            .with_use_mlock(false)
    };
    let loaded = if can_offload {
        // write the crash marker BEFORE touching the GPU driver: if the
        // process dies inside it (uncatchable SIGSEGV on some Mali
        // drivers), the next launch finds the marker and goes CPU-only.
        // The marker is removed as soon as the load RETURNS — a graceful
        // error or a completed load must not blacklist the GPU; only a
        // dead process leaves it behind. (The models dir carries it, so
        // ensure_loaded needs no app handle.)
        let marker = path.parent().map(|dir| dir.join("vulkan-crash"));
        if let Some(marker) = &marker {
            let _ = std::fs::write(marker, b"vulkan load in progress");
        }
        let gpu = LlamaModel::load_from_file(backend, &path, &params(1000))
            .map_err(|gpu_err| {
                emit(LlmEvent::Status {
                    phase: "fallback".into(),
                    progress: Some(0.0),
                });
                gpu_err
            })
            .and_then(|model| {
                // a driver that survives the load can still corrupt the
                // compute silently (Mali on some tablets answers in
                // garbage) — verify before trusting it
                match gpu_self_test(&model, backend) {
                    Ok(true) => {
                        if let Some(marker) = &marker {
                            let _ = std::fs::remove_file(marker);
                        }
                        Ok(model)
                    }
                    Ok(false) => {
                        eprintln!(
                            "gpu self test failed: the driver corrupts the \
                             compute, blacklisting it and falling back to \
                             the cpu"
                        );
                        drop(model);
                        if let Some(marker) = marker {
                            // keep the marker: the driver is blacklisted
                            let _ = std::fs::write(
                                &marker,
                                b"gpu self test failed - driver corrupts the compute",
                            );
                        }
                        Err(LlamaModelLoadError::NullResult)
                    }
                    Err(_) => {
                        // the self test could not even run (context failed):
                        // treat the GPU as unusable on this device
                        drop(model);
                        if let Some(marker) = marker {
                            let _ = std::fs::write(
                                &marker,
                                b"gpu self test errored - driver unusable",
                            );
                        }
                        Err(LlamaModelLoadError::NullResult)
                    }
                }
            });
        match gpu {
            Ok(model) => (model, true),
            Err(_) => {
                LlamaModel::load_from_file(backend, &path, &params(0))
                    .map(|m| (m, false))
                    .map_err(|cpu_err| {
                        format!(
                            "the gpu driver produced corrupted results and \
                             the cpu fallback failed too ({cpu_err})"
                        )
                    })?
            }
        }
    } else {
        LlamaModel::load_from_file(backend, &path, &params(0))
            .map(|m| (m, false))
            .map_err(|cpu_err| format!("model load failed (cpu: {cpu_err})"))?
    };

    slot.model = Some(loaded.0);
    slot.kind = Some(kind);
    slot.gpu = loaded.1;
    emit(LlmEvent::Status { phase: "ready".into(), progress: None });
    Ok(())
}

/// Incremental UTF-8 accumulator: llama.cpp token pieces may split multibyte
/// characters, so only flush complete sequences.
struct Utf8Flusher {
    pending: Vec<u8>,
}

impl Utf8Flusher {
    fn new() -> Self {
        Self { pending: Vec::new() }
    }

    fn push(&mut self, bytes: &[u8]) -> String {
        self.pending.extend_from_slice(bytes);
        let mut flushed = String::new();
        while !self.pending.is_empty() {
            match std::str::from_utf8(&self.pending) {
                Ok(valid) => {
                    flushed.push_str(valid);
                    self.pending.clear();
                }
                Err(e) if e.error_len().is_none() => {
                    // incomplete trailing sequence: flush the valid prefix and
                    // keep the tail for the next token
                    let at = e.valid_up_to();
                    if at > 0 {
                        flushed.push_str(&String::from_utf8_lossy(&self.pending[..at]));
                        self.pending.drain(..at);
                    }
                    break;
                }
                Err(e) => {
                    let at = e.valid_up_to();
                    if at > 0 {
                        flushed.push_str(&String::from_utf8_lossy(&self.pending[..at]));
                    }
                    self.pending.drain(..at + e.error_len().unwrap_or(1));
                }
            }
        }
        flushed
    }
}

/// Strips Gemma special-token spellings from user text: `tokenize` runs
/// with parse_special=true (our manual prompt contains the real turn
/// markers), so a literal `<end_of_turn>` or `<eos>` inside a book
/// passage would be parsed as a REAL control token and silently end the
/// turn - the model then answers empty (the "produced no answer" error).
/// Books do contain such literals (escaped HTML in text nodes), so the
/// passage is defused by entity-escaping the angle brackets.
fn sanitize_for_prompt(text: &str) -> String {
    const SPECIALS: [&str; 9] = [
        "<end_of_turn>",
        "<start_of_turn>",
        "<eos>",
        "<bos>",
        "<end_of_image>",
        "<start_of_image>",
        "<image_soft_token>",
        "<pad>",
        "<unk>",
    ];
    let mut out = text.to_string();
    for special in SPECIALS {
        let escaped = special.replace('<', "&lt;").replace('>', "&gt;");
        if out.contains(special) {
            out = out.replace(special, &escaped);
        }
    }
    out
}

fn build_prompt(action: LlmAction, text: &str, lang: &str) -> Result<String, String> {
    // Gemma's format is short and fixed, so it is rendered manually instead
    // of applying the chat template embedded in the GGUF: that metadata
    // varies per repository (unsloth / ggml-org / bartowski) and llama.cpp's
    // mini renderer can drop the message content entirely — the unsloth
    // 270M file rendered "<start_of_turn>user" and nothing else, so the
    // model answered <end_of_turn> immediately (empty answers, garbage on
    // the real device). The manual layout matches what the working
    // templates produce: system merged into the user turn, then the
    // model-turn header the generation continues from.
    let system = "You are a concise reading assistant inside an e-reader app. \
                  Answer briefly and helpfully.";
    let prompt = format!(
        "<start_of_turn>user\n{system}\n\n{}\n\nPassage:\n\"\"\"\n{}\n\"\"\"\
         <end_of_turn>\n<start_of_turn>model\n",
        action.instruction(lang),
        sanitize_for_prompt(text)
    );
    if std::env::var_os("EREADER_DEBUG").is_some() {
        eprintln!("PROMPT: {prompt}");
    }
    Ok(prompt)
}

/// Runs a tiny greedy generation and checks the model still speaks. Some
/// mobile GPU drivers (Mali on Exynos/MediaTek tablets) do not crash under
/// Vulkan — they silently corrupt the compute, and every answer comes out
/// as garbage. A corrupted driver cannot produce "OK" for "Say OK", while
/// a healthy one does it deterministically under greedy sampling.
///
/// Returns true when the output looks sane.
fn gpu_self_test(model: &LlamaModel, backend: &LlamaBackend) -> Result<bool, String> {
    // A copy task over a LONG, chunked prefill: driver corruption that only
    // shows up in the real generation shape (512-token ubatches, chunked
    // prefill, flash attention over long masks) passes short one-batch
    // checks — a tablet Mali driver reproduced a single sentence perfectly
    // and still garbled every real translation. The filler makes the prefill
    // cross the 256-token chunk boundary exactly like build_prompt output
    // does, and the model must reproduce the FIRST sentence from the far
    // end of its context.
    const SENTENCE: &str = "The rain had not stopped for three days, and the \
                            river behind the house had grown wide and brown.";
    let filler = SENTENCE.repeat(10);
    let prompt = format!(
        "<start_of_turn>user\nHere is a text:\n\n{filler}\n\nNow repeat exactly \
         the FIRST sentence of the text above, with no changes and no \
         commentary.<end_of_turn>\n<start_of_turn>model\n"
    );

    let threads = i32::try_from(
        std::thread::available_parallelism()
            .map(|n| n.get())
            .unwrap_or(4)
            .min(8),
    )
    .unwrap_or(4);
    // long enough for the multi-chunk prefill plus the copy
    let ctx_params = LlamaContextParams::default()
        .with_n_ctx(std::num::NonZeroU32::new(1024))
        .with_n_threads(threads)
        .with_n_threads_batch(threads);
    let mut ctx = model
        .new_context(backend, ctx_params)
        .map_err(|e| format!("context failed: {e}"))?;

    let tokens: Vec<LlamaToken> = model.vocab().tokenize(prompt.as_bytes(), true, true);
    // prefill in 256-token chunks exactly like generate() does — the real
    // generation never decodes a long prompt in one batch, and the
    // chunked path is where the corruption shows
    const CHUNK: usize = 256;
    let mut batch = LlamaBatch::new(CHUNK, 1);
    let mut processed = 0usize;
    while processed < tokens.len() {
        let end = (processed + CHUNK).min(tokens.len());
        let last_chunk = end == tokens.len();
        batch.clear();
        for (i, token) in (processed as i32..).zip(tokens[processed..end].iter().copied()) {
            let is_last = last_chunk && i == end as i32 - 1;
            batch.add(token, i, &[0], is_last)
                .map_err(|e| format!("batch failed: {e}"))?;
        }
        ctx.decode(&mut batch)
            .map_err(|e| format!("decode failed: {e}"))?;
        processed = end;
    }

    let mut sampler = LlamaSampler::chain_simple([LlamaSampler::greedy()]);
    let mut out = String::new();
    let mut flusher = Utf8Flusher::new();
    let mut pos = tokens.len() as i32;

    for _ in 0..24 {
        let token: LlamaToken = sampler.sample(&ctx, batch.n_tokens() - 1);
        sampler.accept(token);
        if std::env::var_os("EREADER_DEBUG").is_some() {
            eprintln!(
                "SELFTEST TOKEN {} = {} {:?}",
                pos,
                token,
                model.vocab().token_to_piece(token, true, None)
            );
        }
        if model.vocab().is_eog(token) {
            break;
        }
        let piece = model.vocab().token_to_piece(token, true, None);
        out.push_str(&flusher.push(&piece));

        batch.clear();
        batch.add(token, pos, &[0], true)
            .map_err(|e| format!("batch failed: {e}"))?;
        pos += 1;
        ctx.decode(&mut batch)
            .map_err(|e| format!("decode failed: {e}"))?;
    }

    // sane = the model reproduced the FIRST sentence from the far end of
    // the long context; compare loosely (punctuation and case may vary)
    let lower = out.to_lowercase();
    let sane = lower.contains("rain") && lower.contains("river");
    if std::env::var_os("EREADER_DEBUG").is_some() {
        eprintln!("GPU SELF TEST: {out:?} -> sane: {sane}");
    }
    Ok(sane)
}

fn generate(
    slot: &mut EngineSlot,
    action: LlmAction,
    text: String,
    lang: &str,
    is_cancelled: &dyn Fn() -> bool,
    channel: &Channel<LlmEvent>,
) -> Result<String, String> {
    let model = slot
        .model
        .as_ref()
        .ok_or_else(|| "model not loaded".to_string())?;
    let backend = slot
        .backend
        .as_ref()
        .ok_or_else(|| "backend not ready".to_string())?;

    let prompt = build_prompt(action, &text, lang)?;

    let threads = i32::try_from(std::thread::available_parallelism().map(|n| n.get()).unwrap_or(4).min(8))
        .unwrap_or(4);
    let ctx_params = LlamaContextParams::default()
        .with_n_ctx(std::num::NonZeroU32::new(N_CTX))
        .with_n_threads(threads)
        .with_n_threads_batch(threads);
    let mut ctx = model
        .new_context(backend, ctx_params)
        .map_err(|e| format!("context failed: {e}"))?;

    let tokens: Vec<LlamaToken> = model.vocab().tokenize(prompt.as_bytes(), true, true);
    if tokens.len() > MAX_PROMPT_TOKENS {
        return Err(format!(
            "selection too long ({} tokens, max {MAX_PROMPT_TOKENS}); select less text",
            tokens.len()
        ));
    }

    // decode the prompt in chunks: a full 3k-token prefill on an iGPU takes
    // many seconds, and without chunks a cancel request could not interrupt
    // it (this is what made "a generation is already running" stick)
    const CHUNK: usize = 256;
    let mut batch = LlamaBatch::new(CHUNK, 1);
    let mut processed = 0usize;
    while processed < tokens.len() {
        if is_cancelled() {
            return Err("cancelled".into());
        }
        let end = (processed + CHUNK).min(tokens.len());
        let last_chunk = end == tokens.len();
        batch.clear();
        for (i, token) in (processed as i32..).zip(tokens[processed..end].iter().copied()) {
            let is_last = last_chunk && i == end as i32 - 1;
            batch.add(token, i, &[0], is_last).map_err(|e| format!("batch failed: {e}"))?;
        }
        ctx.decode(&mut batch).map_err(|e| format!("decode failed: {e}"))?;
        processed = end;
    }

    // Translation wants language adherence over creativity — see
    // LlmAction::temperature
    let mut sampler = LlamaSampler::chain_simple([
        LlamaSampler::temp(action.temperature()),
        LlamaSampler::top_p(0.9, 32),
        LlamaSampler::dist(SEED),
    ]);
    // Some passages make the model open with an end-of-turn token (the
    // classic "All rights reserved" is a document terminator in training
    // data), which yields an instant empty answer. The FIRST token is
    // sampled through an EOG-suppressing logit bias so the answer always
    // starts; the regular sampler takes over from the second token on,
    // keeping natural stopping intact.
    let eog_biases: Vec<LlamaLogitBias> = (0..model.vocab().n_tokens())
        .map(LlamaToken)
        .filter(|t| model.vocab().is_eog(*t))
        .map(|t| LlamaLogitBias::new(t, f32::NEG_INFINITY))
        .collect();
    let mut first_sampler = LlamaSampler::chain_simple([
        LlamaSampler::logit_bias(model.vocab().n_tokens(), &eog_biases),
        LlamaSampler::temp(action.temperature()),
        LlamaSampler::top_p(0.9, 32),
        LlamaSampler::dist(SEED),
    ]);
    let mut first = true;

    let mut out = String::new();
    let mut flusher = Utf8Flusher::new();
    let mut pos = processed as i32;
    let mut produced: i32 = 0;
    let mut first_token: Option<LlamaToken> = None;

    loop {
        if is_cancelled() {
            return Err("cancelled".into());
        }
        if produced >= MAX_NEW_TOKENS {
            break;
        }
        let token: LlamaToken = if first {
            // the EOG-suppressing sampler only owns the opening token; its
            // state is discarded, the regular sampler handles everything else
            let token = first_sampler.sample(&ctx, batch.n_tokens() - 1);
            first = false;
            token
        } else {
            sampler.sample(&ctx, batch.n_tokens() - 1)
        };
        sampler.accept(token);
        if first_token.is_none() {
            first_token = Some(token);
        }
        if std::env::var_os("EREADER_DEBUG").is_some() {
            eprintln!(
                "TOKEN {} = {} {:?}",
                produced,
                token,
                model.vocab().token_to_piece(token, true, None)
            );
        }

        if model.vocab().is_eog(token) {
            break;
        }
        let piece = model.vocab().token_to_piece(token, true, None);
        let piece = flusher.push(&piece);
        if std::env::var_os("EREADER_DEBUG").is_some() && !piece.is_empty() {
            eprintln!("RAW PIECE: {:?}", piece);
        }
        if !piece.is_empty() {
            out.push_str(&piece);
            channel.send(LlmEvent::Token { text: piece }).ok();
        }
        batch.clear();
        batch.add(token, pos, &[0], true).map_err(|e| format!("batch failed: {e}"))?;
        pos += 1;
        ctx.decode(&mut batch).map_err(|e| format!("decode failed: {e}"))?;
        produced += 1;
    }
    let out = out.trim().to_string();
    if out.is_empty() {
        // a silent empty answer needs the prompt to debug it: log the tail
        // (what the model actually saw) and the first sampled token — this
        // is how the special-token-in-passage bug was going to be caught
        let tail: String = prompt.chars().rev().take(200).collect();
        eprintln!(
            "llm: empty answer; first sampled token: {}; prompt tail: {}",
            first_token.map(|t| format!("{t}")).unwrap_or_else(|| "none".into()),
            tail.chars().rev().collect::<String>()
        );
        return Err("the model produced no answer; try selecting less text".into());
    }
    Ok(out)
}

/// Reference count over the Android keepalive foreground service: the
/// model download and the generation can overlap (generation waits for the
/// download), so the service stops only when the LAST owner is done. The
/// desktop build makes `set_running` a no-op.
static KEEPALIVE_REFS: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);

fn keepalive_start(app: &AppHandle) {
    use tauri_plugin_keepalive::KeepaliveExt;
    if KEEPALIVE_REFS.fetch_add(1, Ordering::SeqCst) == 0 {
        if let Err(e) = app.keepalive().set_running(true) {
            // visible in adb logcat: a failed keepalive means no foreground
            // protection, which is exactly what the memory-kill debugging
            // needs to know
            eprintln!("keepalive start failed: {e}");
        }
    }
}

fn keepalive_stop(app: &AppHandle) {
    use tauri_plugin_keepalive::KeepaliveExt;
    if KEEPALIVE_REFS.fetch_sub(1, Ordering::SeqCst) == 1 {
        if let Err(e) = app.keepalive().set_running(false) {
            eprintln!("keepalive stop failed: {e}");
        }
    }
}

/// Guards one keepalive reference for the scope it is held in: the
/// constructor takes a reference, the drop releases it.
struct KeepaliveGuard(AppHandle);

impl KeepaliveGuard {
    fn new(app: &AppHandle) -> Self {
        keepalive_start(app);
        Self(app.clone())
    }
}

impl Drop for KeepaliveGuard {
    fn drop(&mut self) {
        keepalive_stop(&self.0);
    }
}

fn run_generate(
    app: AppHandle,
    kind: ModelKind,
    action: LlmAction,
    text: String,
    lang: String,
    gpu_mode: GpuMode,
    channel: Channel<LlmEvent>,
    generation: u64,
) {
    let st = state(&app);
    // Cancel-and-replace: llm_generate has already bumped the generation
    // counter, so wait (bounded) for the previous loop to wind down, then
    // take the slot atomically — two waiting tasks can never both pass.
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(10);
    let _guard = loop {
        match st
            .busy
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        {
            Ok(_) => break BusyGuard(&st.busy),
            Err(_) => {
                // the request was cancelled while it waited for the slot
                if st.generation.load(Ordering::SeqCst) != generation {
                    channel
                        .send(LlmEvent::Error { message: "cancelled".into() })
                        .ok();
                    return;
                }
                if std::time::Instant::now() >= deadline {
                    channel
                        .send(LlmEvent::Error { message: "a generation is already running".into() })
                        .ok();
                    return;
                }
                std::thread::sleep(std::time::Duration::from_millis(25));
            }
        }
    };

    // cancelled when a newer request (or an explicit cancel) bumped the
    // counter after this one took its snapshot
    let is_cancelled = || st.generation.load(Ordering::SeqCst) != generation;

    // a foreground service (Android) keeps the process protected while the
    // model loads and generates: killed mid-load, the whole translation is
    // lost with no error ever reaching the UI
    let _keepalive = KeepaliveGuard::new(&app);

    // the llama.cpp bindings can panic (the code below assumes they might).
    // A panic must not leave the frontend waiting for an answer forever, so
    // the generation runs inside catch_unwind and always ends with a
    // terminal event. This requires unwinding panics — see the release
    // profile in Cargo.toml (panic = "unwind").
    let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        (|| -> Result<String, String> {
            let path = model_location(&app, kind)?;
            ensure_model_available(&app, kind, &|ev: LlmEvent| {
                channel.send(ev).ok();
            }, &is_cancelled)?;

            let st = state(&app);
            {
                // the previous model (if any) is unloaded by ensure_loaded
                let mut info = st.info.lock().unwrap_or_else(|e| e.into_inner());
                info.ready_model = None;
                info.error = None;
            }
            // refuse models the device cannot load: the error must reach
            // the panel as a message, not as a process kill
            if let Some(reason) = kind.unsupported_reason(total_ram_bytes()) {
                return Err(reason);
            }
            let mut slot = st.slot.lock().unwrap_or_else(|e| e.into_inner());
            {
                let mut emit = |ev: LlmEvent| {
                    channel.send(ev).ok();
                };
                ensure_loaded(&mut slot, kind, path, &mut emit, gpu_mode)?;
            }
            {
                let mut info = st.info.lock().unwrap_or_else(|e| e.into_inner());
                info.ready_model = Some(kind);
                info.gpu = slot.gpu;
            }
            generate(&mut slot, action, text, &lang, &is_cancelled, &channel)
        })()
    }))
    .unwrap_or_else(|_| Err("the model engine crashed".into()));

    let st = state(&app);
    match result {
        Ok(text) => {
            // a full GPU generation survived: the driver works on this
            // device, clear the crash marker so future loads may offload
            let gpu_used = st
                .slot
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .gpu;
            if gpu_used {
                if let Ok(marker) = vulkan_crash_marker(&app) {
                    let _ = std::fs::remove_file(&marker);
                }
            }
            channel.send(LlmEvent::Done { text }).ok();
        }
        Err(message) => {
            channel.send(LlmEvent::Error { message: message.clone() }).ok();
            if message != "cancelled" {
                set_error(&st, message);
            }
        }
    }
}

#[tauri::command]
pub fn llm_status(app: AppHandle) -> LlmStatus {
    // never lock `slot` here: a running generation holds it, and the model
    // picker polls this while a result streams
    let st = state(&app);
    let info = st.info.lock().unwrap_or_else(|e| e.into_inner());
    let download = *st.download.lock().unwrap_or_else(|e| e.into_inner());
    let models = ModelKind::ALL
        .iter()
        .map(|kind| LlmModelInfo {
            id: kind.id().into(),
            name: kind.name().into(),
            description: kind.description().into(),
            size_bytes: kind.size_bytes(),
            downloaded: model_location(&app, *kind).map(|p| p.is_file()).unwrap_or(false),
            supported: kind.unsupported_reason(total_ram_bytes()).is_none(),
        })
        .collect();
    LlmStatus {
        ready: info.ready_model.is_some(),
        ready_model: info.ready_model.map(|kind| kind.id().to_string()),
        loading: false,
        busy: st.busy.load(Ordering::Relaxed),
        downloading: download.is_some(),
        download_model: download.map(|d| d.model.id().to_string()),
        download_progress: download.and_then(|d| d.progress),
        gpu: info.gpu,
        error: info.error.clone(),
        models,
    }
}

#[tauri::command]
pub fn llm_cancel(app: AppHandle) {
    let st = state(&app);
    // bump the generation counter: every request that took its snapshot
    // before this point is cancelled, newer ones are not affected
    st.generation.fetch_add(1, Ordering::SeqCst);
}

/// Start downloading a model in the background. The picker polls
/// `llm_status` for progress; errors are surfaced there too.
#[tauri::command]
pub fn llm_prepare(app: AppHandle, model: String) -> Result<(), String> {
    let kind = ModelKind::parse(&model).ok_or_else(|| format!("unknown model: {model}"))?;
    // a retry must not keep showing the previous failure in the picker
    state(&app).info.lock().unwrap_or_else(|e| e.into_inner()).error = None;
    // refuse models the device cannot load instead of letting the OS kill
    // the app half-way through the download
    if let Some(reason) = kind.unsupported_reason(total_ram_bytes()) {
        set_error(&state(&app), reason.clone());
        return Err(reason);
    }
    let task_app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        // a long download is exactly when OEM task killers strike; keep the
        // process foreground for its duration
        let _keepalive = KeepaliveGuard::new(&task_app);
        // a background download is not tied to a generation: it runs to
        // completion even if the user cancels
        let never = || false;
        if let Err(message) = ensure_model_available(
            &task_app,
            kind,
            &|ev: LlmEvent| {
                let _ = task_app.emit("llm-event", ev);
            },
            &never,
        ) {
            // ensure_model_available records the download errors itself,
            // but not the ones raised before it (e.g. the app data dir
            // could not be resolved): record them here too, otherwise
            // the picker would show no error at all
            if message != "cancelled" {
                set_error(&state(&task_app), message);
            }
        }
    });
    Ok(())
}

#[tauri::command]
pub async fn llm_generate(
    app: AppHandle,
    action: String,
    text: String,
    target_lang: Option<String>,
    model: Option<String>,
    gpu_mode: Option<String>,
    on_token: Channel<LlmEvent>,
) -> Result<(), String> {
    let kind = LlmAction::parse(&action).ok_or_else(|| format!("unknown action: {action}"))?;
    let model = model
        .as_deref()
        .map(|id| ModelKind::parse(id).ok_or_else(|| format!("unknown model: {id}")))
        .transpose()?
        .unwrap_or(ModelKind::DEFAULT);
    let st = state(&app);
    if text.trim().is_empty() {
        return Err("nothing selected".into());
    }
    // a new request supersedes the running one: bump the counter FIRST so
    // the running loop sees a different value and winds down, then take
    // the new value as this request's own snapshot (taking it before the
    // bump would make the new request cancel itself)
    if st.busy.load(Ordering::SeqCst) {
        st.generation.fetch_add(1, Ordering::SeqCst);
    }
    let generation = st.generation.load(Ordering::SeqCst);
    let gpu_mode = GpuMode::parse(gpu_mode.as_deref());
    // only used by the translate action; keep it short and printable
    let lang = target_lang
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.chars().take(24).collect::<String>())
        .unwrap_or_else(|| "English".to_string());
    // hard cap: a 1-2B model with 4k context cannot digest whole chapters
    let text = if text.chars().count() > 12000 {
        text.chars().take(12000).collect()
    } else {
        text
    };
    tauri::async_runtime::spawn_blocking(move || {
        run_generate(app, model, kind, text, lang, gpu_mode, on_token, generation)
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Needs the real GGUF and a few seconds of inference; skipped in normal
    /// runs. Run with: `cargo test -- --ignored`
    /// `EREADER_MODEL_PATH`, `EREADER_TEST_MODEL`, `EREADER_TEST_ACTION` and
    /// `EREADER_TEST_LANG` override the probe.
    #[test]
    #[ignore]
    fn generates_with_real_model() {
        let kind = match std::env::var("EREADER_TEST_MODEL").as_deref() {
            Ok("gemma2-2b") => ModelKind::Gemma2_2B,
            Ok("gemma3-270m") => ModelKind::Gemma3_270M,
            _ => ModelKind::Gemma3_1B,
        };
        let gpu_mode = GpuMode::parse(std::env::var("EREADER_TEST_GPU").as_deref().ok());
        let model_path = std::env::var("EREADER_MODEL_PATH").unwrap_or_else(|_| {
            format!("{}/resources/models/{}", env!("CARGO_MANIFEST_DIR"), kind.file_name())
        });
        let action = match std::env::var("EREADER_TEST_ACTION").as_deref() {
            Ok("translate") => LlmAction::Translate,
            Ok("summarize") => LlmAction::Summarize,
            _ => LlmAction::Explain,
        };
        let lang = std::env::var("EREADER_TEST_LANG").unwrap_or_else(|_| "English".into());
        let mut slot = EngineSlot::default();
        let mut emit = |_| {};
        ensure_loaded(&mut slot, kind, PathBuf::from(model_path), &mut emit, gpu_mode)
            .expect("model load");
        eprintln!("gpu offload: {}", slot.gpu);
        let never_cancelled = || false;
        let channel = Channel::<LlmEvent>::new(|_| Ok(()));
        let text = generate(
            &mut slot,
            action,
            std::env::var("EREADER_TEST_TEXT").unwrap_or_else(|_| {
                "The rain had not stopped for three days, and the river behind \
                 the house had grown wide and brown."
                    .into()
            }),
            &lang,
            &never_cancelled,
            &channel,
        )
        .expect("generation");
        eprintln!("generated: {text}");
        assert!(!text.trim().is_empty());
    }

    /// The generation counter must cancel the requests that started before
    /// the bump, and leave the newer ones alone.
    #[test]
    fn generation_counter_cancels_only_older_requests() {
        let st = LlmState::default();

        // a request that takes its snapshot
        let first = st.generation.load(Ordering::SeqCst);
        let is_cancelled = |snapshot: u64| st.generation.load(Ordering::SeqCst) != snapshot;
        assert!(!is_cancelled(first));

        // llm_cancel bumps the counter: the running request is cancelled
        st.generation.fetch_add(1, Ordering::SeqCst);
        assert!(is_cancelled(first));

        // a request started after the cancel takes the new snapshot and is
        // not cancelled by the same cancel
        let second = st.generation.load(Ordering::SeqCst);
        assert!(!is_cancelled(second));

        // a later cancel does cancel it
        st.generation.fetch_add(1, Ordering::SeqCst);
        assert!(is_cancelled(second));
    }

    /// A replacement request must supersede the running one without
    /// cancelling itself: the counter is bumped BEFORE the snapshot.
    #[test]
    fn replacement_request_does_not_cancel_itself() {
        let st = LlmState::default();

        // the running request
        let running = st.generation.load(Ordering::SeqCst);

        // a replacement: bump first, then snapshot (llm_generate)
        st.generation.fetch_add(1, Ordering::SeqCst);
        let replacement = st.generation.load(Ordering::SeqCst);

        let is_cancelled = |snapshot: u64| st.generation.load(Ordering::SeqCst) != snapshot;
        assert!(is_cancelled(running), "the running request must be cancelled");
        assert!(!is_cancelled(replacement), "the replacement must survive");
    }

    /// The translate prompt must anchor the target language at the END of
    /// the instruction: the model attends to the last prompt tokens most,
    /// and a single mention at the start lets it drift into a related
    /// language (Russian -> Ukrainian).
    #[test]
    fn translate_instruction_anchors_the_language_at_the_end() {
        let prompt = LlmAction::Translate.instruction("Russian");
        assert!(prompt.starts_with("Translate the input text into Russian."));
        assert!(prompt.ends_with("Respond in Russian only."));

        // the other actions mention the language once, early on
        let explain = LlmAction::Explain.instruction("Russian");
        assert!(explain.contains("in Russian"));
        assert!(!explain.ends_with("Respond in Russian only."));
        // generative actions must forbid the extra "**Translation:**" block
        // the model likes to append after the answer
        assert!(explain.contains("no translation section"));
        let summarize = LlmAction::Summarize.instruction("Russian");
        assert!(summarize.contains("no translation section"));
    }

    /// Translation is a near-deterministic task and runs cold so the model
    /// does not drift into a related language; the generative actions keep
    /// the explorative 0.7.
    #[test]
    fn translation_runs_colder_than_the_generative_actions() {
        assert_eq!(LlmAction::Translate.temperature(), 0.25);
        assert_eq!(LlmAction::Explain.temperature(), 0.7);
        assert_eq!(LlmAction::Summarize.temperature(), 0.7);
    }

    /// The RAM ladder must stay coherent: the 2B model always needs at
    /// least as much as the 1B one, and the offload thresholds sit above
    /// the smallest supported device.
    #[test]
    fn ram_ladder_is_coherent() {
        assert!(ModelKind::Gemma2_2B.min_ram() > ModelKind::Gemma3_1B.min_ram());
        // the 2B model needs exactly the LOW_RAM threshold: below it the
        // device runs CPU-only and refuses the 2B outright
        assert_eq!(LOW_RAM, ModelKind::Gemma2_2B.min_ram());
        assert!(GPU_OFFLOAD_RAM > LOW_RAM);
    }

    /// `/proc/meminfo` parsing: the MemTotal line is in kB.
    #[cfg(target_os = "linux")]
    #[test]
    fn total_ram_parses_meminfo() {
        // every Linux box has /proc/meminfo; a desktop has far more than
        // the small-device threshold
        let ram = total_ram_bytes();
        assert!(ram.map_or(true, |ram| ram > LOW_RAM), "ram: {ram:?}");
    }

    /// Devices below a model's minimum RAM get a reason that names the
    /// smaller model; at or above it there is nothing to say.
    #[test]
    fn unsupported_reason_names_the_smaller_model() {
        let small = Some(ModelKind::Gemma2_2B.min_ram() - 1);
        let reason = ModelKind::Gemma2_2B.unsupported_reason(small).expect("refused");
        assert!(reason.contains("Gemma 3 1B"), "reason: {reason}");

        assert!(ModelKind::Gemma2_2B
            .unsupported_reason(Some(ModelKind::Gemma2_2B.min_ram()))
            .is_none());
        // unknown RAM (no /proc/meminfo): allow, a desktop has no /proc
        // limits that match a phone
        assert!(ModelKind::Gemma2_2B.unsupported_reason(None).is_none());
    }

    /// The download size check must not rely on the Content-Length header:
    /// the expected size is known from the model registry.
    #[test]
    fn model_sizes_are_known() {
        for kind in ModelKind::ALL {
            assert!(kind.size_bytes() > 0);
        }
        // the two models differ, so a wrong file cannot pass the check
        assert_ne!(ModelKind::Gemma3_1B.size_bytes(), ModelKind::Gemma2_2B.size_bytes());
    }
}
