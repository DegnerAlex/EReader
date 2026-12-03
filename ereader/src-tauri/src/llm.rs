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

//! On-device LLM support (Qwen3.5-0.8B GGUF via llama.cpp).
//!
//! The model powers the selection actions in the reader (explain, translate,
//! summarize). One bundled GGUF is resolved per platform:
//! - desktop: `$RESOURCE/resources/models/qwen3.5-0.8b-q4_0.gguf` with a
//!   `CARGO_MANIFEST_DIR` fallback for `cargo tauri dev`;
//! - Android: APK assets are not filesystem paths, so the GGUF is extracted
//!   once from the asset into the app data dir through the JNI AssetManager.
//!
//! Generation streams tokens to the frontend through a Tauri `Channel` and
//! can be cancelled at any token boundary. If loading the model with GPU
//! offload fails (missing/broken Vulkan driver), the load is retried on CPU.

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

use serde::Serialize;
use tauri::{ipc::Channel, AppHandle, Manager, State};

use llama_cpp_2::context::params::LlamaContextParams;
use llama_cpp_2::llama_backend::LlamaBackend;
use llama_cpp_2::llama_batch::LlamaBatch;
use llama_cpp_2::model::{LlamaChatMessage, LlamaChatTemplate, LlamaModel};
use llama_cpp_2::model::params::LlamaModelParams;
use llama_cpp_2::sampling::LlamaSampler;
use llama_cpp_2::token::LlamaToken;

const MODEL_ASSET_PATH: &str = "resources/models/qwen3.5-0.8b-q4_0.gguf";
#[cfg_attr(not(target_os = "android"), allow(dead_code))]
const MODEL_FILE_NAME: &str = "qwen3.5-0.8b-q4_0.gguf";
const N_CTX: u32 = 4096;
const MAX_PROMPT_TOKENS: usize = 3072;
const MAX_NEW_TOKENS: i32 = 512;
const SEED: u32 = 1234;
// Qwen3.5 think-block tags (split so they are never written as one literal)
const THINK_OPEN: &str = concat!("<", "think", ">");
const THINK_CLOSE: &str = concat!("<", "/think", ">");

/// Releases the generation slot even when a task panics mid-generation
/// (llama.cpp bindings can panic): without it a single panic would block
/// every future request with "a generation is already running".
struct BusyGuard<'a>(&'a AtomicBool);

impl Drop for BusyGuard<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

/// Qwen3.5 is a thinking model: it emits `<think>…</think>` before the real
/// answer. Streaming-aware filter that suppresses the block, tolerating tags
/// split across token boundaries.
struct ThinkFilter {
    in_think: bool,
    buf: String,
}

impl ThinkFilter {
    fn new() -> Self {
        Self { in_think: false, buf: String::new() }
    }

    /// Largest byte index <= `at` that lies on a UTF-8 char boundary.
    fn char_cut(&self, at: usize) -> usize {
        let mut cut = at.min(self.buf.len());
        while cut > 0 && !self.buf.is_char_boundary(cut) {
            cut -= 1;
        }
        cut
    }

    /// Feed one flushed text piece, return the visible part.
    fn feed(&mut self, piece: &str) -> String {
        self.buf.push_str(piece);
        let mut visible = String::new();
        loop {
            if self.in_think {
                if let Some(end) = self.buf.find(THINK_CLOSE) {
                    self.buf.drain(..end + THINK_CLOSE.len());
                    self.in_think = false;
                } else {
                    // inside think: discard the reasoning, keep only a
                    // possible partial closing tag at the tail
                    let len = self.buf.len();
                    let mut from = len.saturating_sub(THINK_CLOSE.len() - 1);
                    while from < len && !self.buf.is_char_boundary(from) {
                        from += 1;
                    }
                    self.buf.drain(..from);
                    break;
                }
            } else if let Some(start) = self.buf.find(THINK_OPEN) {
                visible.push_str(&self.buf[..start]);
                self.buf.drain(..start + THINK_OPEN.len());
                self.in_think = true;
            } else if let Some(end) = self.buf.find(THINK_CLOSE) {
                // thinking is disabled via prefill, yet the model sometimes
                // still emits a stray closing tag mid-answer — drop just the
                // tag and keep the surrounding answer text
                visible.push_str(&self.buf[..end]);
                self.buf.drain(..end + THINK_CLOSE.len());
            } else {
                // hold back a possible partial opening OR closing tag (the
                // closing tag is the longer one)
                let cut = self.char_cut(self.buf.len().saturating_sub(THINK_CLOSE.len() - 1));
                visible.push_str(&self.buf[..cut]);
                self.buf.drain(..cut);
                break;
            }
        }
        visible
    }

    /// Flush whatever remains after generation ended.
    fn finish(&mut self) -> String {
        let rest = std::mem::take(&mut self.buf);
        if self.in_think {
            String::new()
        } else {
            rest
        }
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

    fn instruction(self, lang: &str) -> String {
        match self {
            Self::Explain => format!(
                "Explain what the following passage from a book means. \
                 Write the explanation in {lang}. Keep it to 2-4 sentences."
            ),
            Self::Translate => format!(
                "Translate the following passage into {lang}. Output only \
                 the translation, no notes."
            ),
            Self::Summarize => format!(
                "Summarize the following passage from a book. Write the \
                 summary in {lang}. Keep it to 2-3 sentences."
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

/// Snapshot for `llm_status`.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LlmStatus {
    pub ready: bool,
    pub loading: bool,
    pub busy: bool,
    pub gpu: bool,
    pub error: Option<String>,
}

/// llama.cpp is a process-global C library: keep one backend + model in a
/// mutex and never share raw pointers across threads. A fresh context is
/// created per generation, which resets the KV cache for free.
struct EngineSlot {
    backend: Option<LlamaBackend>,
    model: Option<LlamaModel>,
    gpu: bool,
    loading: bool,
    error: Option<String>,
}

impl Default for EngineSlot {
    fn default() -> Self {
        Self { backend: None, model: None, gpu: false, loading: false, error: None }
    }
}

pub struct LlmState {
    slot: Mutex<EngineSlot>,
    busy: AtomicBool,
    cancel: AtomicBool,
}

impl Default for LlmState {
    fn default() -> Self {
        Self { slot: Mutex::new(EngineSlot::default()), busy: AtomicBool::new(false), cancel: AtomicBool::new(false) }
    }
}

fn state(app: &AppHandle) -> State<'_, LlmState> {
    app.state::<LlmState>()
}

fn set_error(slot: &mut EngineSlot, message: String) {
    slot.error = Some(message.clone());
}

/// Resolve where the GGUF lives (or should live) on this platform.
fn model_location(app: &AppHandle) -> Result<PathBuf, String> {
    #[cfg(target_os = "android")]
    {
        let dir = app
            .path()
            .app_data_dir()
            .map_err(|e| format!("no app data dir: {e}"))?;
        return Ok(dir.join("models").join(MODEL_FILE_NAME));
    }
    #[cfg(not(target_os = "android"))]
    {
        let resolved = app
            .path()
            .resolve(MODEL_ASSET_PATH, tauri::path::BaseDirectory::Resource)
            .ok();
        if let Some(path) = resolved {
            if path.is_file() {
                return Ok(path);
            }
        }
        // `cargo tauri dev` does not copy bundle resources next to the binary.
        Ok(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join(MODEL_ASSET_PATH))
    }
}

/// Copy the bundled GGUF out of the APK into a real file so llama.cpp can
/// open it. `asset://localhost/` is the only access path Tauri gives us on
/// Android, and C stdio cannot read it.
#[cfg(target_os = "android")]
fn extract_model_from_asset(
    asset_path: &str,
    out_path: &PathBuf,
    emit: &dyn Fn(LlmEvent),
) -> Result<(), String> {
    use std::fs;
    use std::io::Write;
    use jni::objects::{JObject, JValue};
    use jni::JavaVM;

    if out_path.exists() {
        return Ok(());
    }

    let actx = ndk_context::android_context();
    let vm = unsafe { JavaVM::from_raw(actx.vm().cast()) }
        .map_err(|e| format!("no JavaVM: {e}"))?;
    let mut env = vm
        .attach_current_thread()
        .map_err(|e| format!("cannot attach JNI thread: {e}"))?;
    let context = unsafe { JObject::from_raw(actx.context().cast()) };

    let manager = env
        .call_method(&context, "getAssets", "()Landroid/content/res/AssetManager;", &[])
        .and_then(|v| v.l())
        .map_err(|e| format!("getAssets failed: {e}"))?;
    let name = env
        .new_string(asset_path)
        .map_err(|e| format!("bad asset name: {e}"))?;
    let stream = env
        .call_method(&manager, "open", "(Ljava/lang/String;)Ljava/io/InputStream;", &[(&name).into()])
        .and_then(|v| v.l())
        .map_err(|e| format!("AssetManager.open failed: {e}"))?;

    let total = env
        .call_method(&stream, "available", "()I", &[])
        .and_then(|v| v.i())
        .unwrap_or(0);
    let buf_len: usize = 256 * 1024;
    let jbuf = env
        .new_byte_array(i32::try_from(buf_len).map_err(|e| format!("buffer too big: {e}"))?)
        .map_err(|e| format!("no byte array: {e}"))?;

    if let Some(parent) = out_path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("cannot create dir: {e}"))?;
    }
    let mut file = fs::File::create(out_path).map_err(|e| format!("cannot create file: {e}"))?;

    let mut written: i64 = 0;
    // JNI byte arrays are jbyte (i8); convert into a u8 scratch for std::fs
    let mut jscratch = vec![0i8; buf_len];
    let mut scratch = vec![0u8; buf_len];
    loop {
        let n = env
            .call_method(&stream, "read", "([B)I", &[JValue::Object(&jbuf)])
            .and_then(|v| v.i())
            .map_err(|e| format!("read failed: {e}"))?;
        if n <= 0 {
            break;
        }
        let n = usize::try_from(n).unwrap_or(0);
        env.get_byte_array_region(&jbuf, 0, &mut jscratch[..n])
            .map_err(|e| format!("array copy failed: {e}"))?;
        for (dst, src) in scratch[..n].iter_mut().zip(jscratch[..n].iter()) {
            *dst = *src as u8;
        }
        file.write_all(&scratch[..n]).map_err(|e| format!("write failed: {e}"))?;
        written += i64::try_from(n).unwrap_or(0);
        if total > 0 && written % (8 * buf_len as i64) < buf_len as i64 {
            emit(LlmEvent::Status {
                phase: "extract".into(),
                progress: Some(written as f32 / total as f32),
            });
        }
    }
    file.flush().ok();    env.call_method(&stream, "close", "()V", &[]).ok();

    if written == 0 {
        return Err("asset was empty".into());
    }
    Ok(())
}

/// Load the backend and the model once; called under the slot mutex from the
/// generate task.
fn ensure_loaded(
    slot: &mut EngineSlot,
    path: PathBuf,
    emit: &mut dyn FnMut(LlmEvent),
) -> Result<(), String> {
    if slot.backend.is_some() && slot.model.is_some() {
        return Ok(());
    }
    emit(LlmEvent::Status { phase: "load".into(), progress: None });

    let backend = LlamaBackend::init().map_err(|e| format!("llama backend init failed: {e}"))?;

    // GPU offload first; a broken/missing Vulkan device shows up as a load
    // error, so fall back to pure CPU instead of dying.
    let gpu_params = LlamaModelParams::default().with_n_gpu_layers(1000);
    let loaded = LlamaModel::load_from_file(&backend, &path, &gpu_params)
        .map(|m| (m, true))
        .or_else(|gpu_err| {
            emit(LlmEvent::Status {
                phase: "fallback".into(),
                progress: Some(0.0),
            });
            LlamaModel::load_from_file(&backend, &path, &LlamaModelParams::default())
                .map(|m| (m, false))
                .map_err(|cpu_err| format!("model load failed (gpu: {gpu_err}, cpu: {cpu_err})"))
        })?;

    slot.backend = Some(backend);
    slot.model = Some(loaded.0);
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

fn build_prompt(
    model: &LlamaModel,
    action: LlmAction,
    text: &str,
    lang: &str,
) -> Result<String, String> {
    let template: LlamaChatTemplate = model
        .chat_template(None)
        .map_err(|e| format!("no chat template: {e}"))?;
    let system = LlamaChatMessage::new(
        "system".into(),
        "You are a concise reading assistant inside an e-reader app. \
         Answer briefly and helpfully."
            .into(),
    )
    .map_err(|e| format!("chat message failed: {e}"))?;
    let user = LlamaChatMessage::new(
        "user".into(),
        format!(
            "{}\n\nPassage:\n\"\"\"\n{text}\n\"\"\"",
            action.instruction(lang)
        ),
    )
    .map_err(|e| format!("chat message failed: {e}"))?;
    let mut prompt = model
        .apply_chat_template(&template, &[system, user], true)
        .map_err(|e| format!("chat template failed: {e}"))?;
    // Qwen3.5 is a thinking model. llama.cpp's template engine does not
    // accept the `enable_thinking` kwarg, so prefill an immediately closed
    // think block: the model answers directly instead of streaming its
    // reasoning (the ThinkFilter stays as a safety net).
    if !prompt.contains(THINK_OPEN) {
        prompt.push_str(THINK_OPEN);
        prompt.push_str("\n\n");
        prompt.push_str(THINK_CLOSE);
        prompt.push_str("\n\n");
    }
    if std::env::var_os("EREADER_DEBUG").is_some() {
        let tail: String = prompt.chars().rev().take(160).collect();
        eprintln!("PROMPT TAIL: {}", tail.chars().rev().collect::<String>());
    }
    Ok(prompt)
}

fn generate(
    slot: &mut EngineSlot,
    action: LlmAction,
    text: String,
    lang: &str,
    cancel: &AtomicBool,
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

    let prompt = build_prompt(model, action, &text, lang)?;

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
        if cancel.load(Ordering::Relaxed) {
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

    let mut sampler = LlamaSampler::chain_simple([
        LlamaSampler::temp(0.7),
        LlamaSampler::top_p(0.9, 32),
        LlamaSampler::dist(SEED),
    ]);

    let mut out = String::new();
    let mut flusher = Utf8Flusher::new();
    let mut think = ThinkFilter::new();
    let mut pos = processed as i32;
    let mut produced: i32 = 0;

    loop {
        if cancel.load(Ordering::Relaxed) {
            return Err("cancelled".into());
        }
        if produced >= MAX_NEW_TOKENS {
            break;
        }
        let token: LlamaToken = sampler.sample(&ctx, batch.n_tokens() - 1);
        sampler.accept(token);

        if model.vocab().is_eog(token) {
            break;
        }
        let piece = model.vocab().token_to_piece(token, true, None);
        let piece = flusher.push(&piece);
        if std::env::var_os("EREADER_DEBUG").is_some() && !piece.is_empty() {
            eprintln!("RAW PIECE: {:?}", piece);
        }
        let piece = think.feed(&piece);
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
    let tail = think.finish();
    if !tail.is_empty() {
        out.push_str(&tail);
        channel.send(LlmEvent::Token { text: tail }).ok();
    }
    let out = out.trim().to_string();
    if out.is_empty() {
        return Err("the model produced no answer; try selecting less text".into());
    }
    Ok(out)
}

fn run_generate(
    app: AppHandle,
    action: LlmAction,
    text: String,
    lang: String,
    channel: Channel<LlmEvent>,
) {
    let st = state(&app);
    // Cancel-and-replace: llm_generate has already raised the cancel flag,
    // so wait (bounded) for the previous loop to wind down, then take the
    // slot atomically — two waiting tasks can never both pass.
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(10);
    let _guard = loop {
        match st
            .busy
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        {
            Ok(_) => break BusyGuard(&st.busy),
            Err(_) => {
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
    st.cancel.store(false, Ordering::SeqCst);

    let result = (|| -> Result<String, String> {
        let path = model_location(&app)?;
        if !path.is_file() {
            #[cfg(target_os = "android")]
            {
                let st = state(&app);
                let mut slot = st.slot.lock().unwrap_or_else(|e| e.into_inner());
                if slot.model.is_none() {
                    let emit = |ev: LlmEvent| {
                        channel.send(ev).ok();
                    };
                    extract_model_from_asset(MODEL_ASSET_PATH, &path, &emit)?;
                }
                slot.loading = false;
                drop(slot);
            }
            #[cfg(not(target_os = "android"))]
            {
                return Err(format!("model file not found at {}", path.display()));
            }
        }

        let st = state(&app);
        let mut slot = st.slot.lock().unwrap_or_else(|e| e.into_inner());
        {
            let mut emit = |ev: LlmEvent| {
                channel.send(ev).ok();
            };
            ensure_loaded(&mut slot, path, &mut emit)?;
        }
        generate(&mut slot, action, text, &lang, &st.cancel, &channel)
    })();

    let st = state(&app);
    match result {
        Ok(text) => {
            channel.send(LlmEvent::Done { text }).ok();
        }
        Err(message) => {
            channel.send(LlmEvent::Error { message: message.clone() }).ok();
            let mut slot = st.slot.lock().unwrap_or_else(|e| e.into_inner());
            if message != "cancelled" {
                set_error(&mut slot, message);
            }
        }
    }
}

#[tauri::command]
pub fn llm_status(app: AppHandle) -> LlmStatus {
    let st = state(&app);
    let slot = st.slot.lock().unwrap_or_else(|e| e.into_inner());
    LlmStatus {
        ready: slot.model.is_some(),
        loading: slot.loading,
        busy: st.busy.load(Ordering::Relaxed),
        gpu: slot.gpu,
        error: slot.error.clone(),
    }
}

#[tauri::command]
pub fn llm_cancel(app: AppHandle) {
    let st = state(&app);
    st.cancel.store(true, Ordering::Relaxed);
}

#[tauri::command]
pub async fn llm_generate(
    app: AppHandle,
    action: String,
    text: String,
    target_lang: Option<String>,
    on_token: Channel<LlmEvent>,
) -> Result<(), String> {
    let kind = LlmAction::parse(&action).ok_or_else(|| format!("unknown action: {action}"))?;
    let st = state(&app);
    if text.trim().is_empty() {
        return Err("nothing selected".into());
    }
    if st.busy.load(Ordering::SeqCst) {
        // ask the running loop to wind down; run_generate waits for it
        st.cancel.store(true, Ordering::SeqCst);
    }
    // only used by the translate action; keep it short and printable
    let lang = target_lang
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.chars().take(24).collect::<String>())
        .unwrap_or_else(|| "English".to_string());
    // hard cap: a 0.8B model with 4k context cannot digest whole chapters
    let text = if text.chars().count() > 12000 {
        text.chars().take(12000).collect()
    } else {
        text
    };
    tauri::async_runtime::spawn_blocking(move || run_generate(app, kind, text, lang, on_token));
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    // ThinkFilter: tags split across token boundaries, stray closing tags
    #[test]
    fn think_filter_suppresses_split_tags() {
        let mut f = ThinkFilter::new();
        let mut out = String::new();
        for piece in ["<th", "ink> скрытые размышления", "</th", "ink>", " и", "ответ"] {
            out.push_str(&f.feed(piece));
        }
        out.push_str(&f.finish());
        assert_eq!(out, " иответ");
    }

    #[test]
    fn think_filter_drops_stray_close_tag() {
        let mut f = ThinkFilter::new();
        let mut out = String::new();
        // thinking is disabled, yet a lone closing tag slips into the answer
        for piece in ["« Это\n", "</th", "ink>", "собственно ответ"] {
            out.push_str(&f.feed(piece));
        }
        out.push_str(&f.finish());
        assert_eq!(out, "« Это\nсобственно ответ");
    }

    #[test]
    fn think_filter_keeps_cyrillic_intact() {
        let mut f = ThinkFilter::new();
        let mut out = String::new();
        for piece in ["Утром ", "прошло ", "девять ", "дней."] {
            out.push_str(&f.feed(piece));
        }
        out.push_str(&f.finish());
        assert_eq!(out, "Утром прошло девять дней.");
    }

    /// Needs the real 563 MB GGUF and a few seconds of inference; skipped in
    /// normal runs. Run with: `cargo test -- --ignored`
    /// `EREADER_TEST_ACTION` / `EREADER_TEST_LANG` override the probe action.
    #[test]
    #[ignore]
    fn generates_with_real_model() {
        let model_path = std::env::var("EREADER_MODEL_PATH")
            .unwrap_or_else(|_| {
                format!("{}/resources/models/{MODEL_FILE_NAME}", env!("CARGO_MANIFEST_DIR"))
            });
        let action = match std::env::var("EREADER_TEST_ACTION").as_deref() {
            Ok("translate") => LlmAction::Translate,
            Ok("summarize") => LlmAction::Summarize,
            _ => LlmAction::Explain,
        };
        let lang = std::env::var("EREADER_TEST_LANG").unwrap_or_else(|_| "English".into());
        let mut slot = EngineSlot::default();
        let mut emit = |_| {};
        ensure_loaded(&mut slot, PathBuf::from(model_path), &mut emit).expect("model load");
        eprintln!("gpu offload: {}", slot.gpu);
        let cancel = AtomicBool::new(false);
        let channel = Channel::<LlmEvent>::new(|_| Ok(()));
        let text = generate(
            &mut slot,
            action,
            "The rain had not stopped for three days, and the river behind \
             the house had grown wide and brown."
                .into(),
            &lang,
            &cancel,
            &channel,
        )
        .expect("generation");
        eprintln!("generated: {text}");
        assert!(!text.trim().is_empty());
    }
}
