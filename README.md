# EReader

A cross-platform e-reader for Linux and Android, built with Tauri 2, Preact
and [foliate-js](https://github.com/johnfactotum/foliate-js), with an
on-device AI assistant (Gemma via llama.cpp) — no account, no cloud, no
telemetry.

<img width="600" alt="image" src="https://github.com/user-attachments/assets/cd23aa61-d980-4f68-9921-52cbc50e040a" />


## Features

### Reading

| Mode | Description |
| --- | --- |
| **Seamless** *(default)* | The whole book is one continuous scroll flow. Sections are loaded, appended and pruned on demand with exact scroll compensation, so the text never jumps while you read. |
| **Paginated mode** | foliate's paginator, one page at a time — the wheel and touch swipes turn pages. Fixed-layout books always use this engine. |

- **Switch engines at any time** — the reading position carries over.
- **Your place is remembered** — the position (CFI plus a fallback fraction)
  is stored per book and restored when you reopen it.
- **Table of contents** — a floating overlay with nested chapters; click an
  entry to jump there.
- **Progress footer** — a progress bar with a percentage readout.
- **Keyboard** (desktop) — `←` / `→` turn the page, `Esc` closes the open
  overlay or the book.
- **Full title on tap** — the top bar truncates the name; tapping it shows
  the full file name in a clamped bubble.
- **GPU acceleration, your call** — a three-state button in the settings
  strip (Auto / CPU / GPU) with a per-device RAM plan and a self-check that
  keeps misbehaving GPU drivers from producing garbage.

### Typography

Fine-tune the text in the settings strip. All of it applies to both engines
and is remembered between sessions.

| Setting | Range |
| --- | --- |
| Text size | 0.5× – 3× (with a reset button) |
| Line spacing | 1.2 – 2.4 |
| Reading background | white, panel color, gray paper, yellowed paper |

### Interface

- **Material Design 3** with neutral surfaces — the accent color is used
  only for interactive elements.
- **Dark palette** follows the system setting automatically.
- **Phone layout** for both orientations, edge-to-edge with the Android
  system bars; the hardware back button closes the reader.

### Library

- **Folder-based** — pick a library root once (native dialog on the desktop,
  the Android storage picker on phones); it is remembered and restored on the
  next start.
- **Navigate folders in place** — subfolders are listed first, then the book
  files; the current path is shown in the top bar with an up button.
- **Sorting** — by name or by date, each tri-state (off → ascending →
  descending), folders always first. The choice is remembered.
- **Deep scan** — optionally walk the whole tree recursively and list every
  e-book under the root, wherever it sits.
- **Readable rows** — every row shows the full (wrapping, never clipped)
  file name plus a `size · date` line; on touch devices a long press shows
  the full name in a tooltip bubble.
- **Live folder** — on the desktop the open folder is watched and the list
  refreshes itself when files appear or change.
- **Pull-to-refresh** — on phones the list reloads when you swipe it down
  from the top, with a spinner while the folder is being re-read.

### Command line (desktop)

```sh
ereader /path/to/book.epub     # opens the book instead of the library
```

A book path argument skips the library and opens the book right away. A
second launch forwards the path to the running instance (single-instance),
so every book ends up in the same window.

### On-device AI

Select any text in the book — a click picks the sentence, a long press does
the same on a phone — and a floating menu appears next to it.

| Action | What it does |
| --- | --- |
| **Explain** | Explains the passage in plain language |
| **Translate** | Translates it into one of 32 languages (Germanic, Romance, Slavic, other European, Arabic, Hebrew, Hindi and East Asian — the full list lives in the language chips of the answer panel) |
| **Summarize** | Gives a short summary of the passage |
| **Copy** | Copies the selection to the clipboard |
| **Search** | Opens a web search for the selection in the system browser |

**Models** — the assistant runs fully locally on Gemma via llama.cpp:

| Model | Size | Best for |
| --- | --- | --- |
| `Gemma 3 1B IT` (Q4_K_M) | 806 MB | Fast and light — phones and quick lookups |
| `Gemma 2 2B IT` (Q4_K_M) | 1.7 GB | Better explanations and translations, but more RAM and slower on phones |

- **No models are bundled.** On first start a picker shows the available
  models with their size and trade-offs; the selected one is downloaded on
  demand with a progress bar and stored in the app data directory.
- **Switch models at any time** from the reader toolbar — only one model is
  kept in memory, so switching frees the previous weights first.
- **Vulkan GPU offload** on desktop and Android, with automatic CPU fallback.

**While it answers**

- Answers **stream token by token** into a panel anchored to the bottom edge:
  a long answer grows upward and stays on screen, a shorter one shrinks from
  the top without moving the bottom edge.
- The panel can be dragged by its header, and its text follows the book's
  text size.
- The target language can be changed while the panel is open — the
  translation is re-run immediately — and the choice is remembered.
- Generation can be cancelled at any token boundary; a new request replaces
  the running one.

**Privacy** — nothing leaves the device. No account, no cloud, no telemetry;
the only network access in the whole app is the one-time model download.

### Formats

- **EPUB** (2 and 3), **MOBI**, **AZW3**, **AZW**, **FB2**, **FBZ** and **CBZ**
  — all parsed locally by foliate-js.
- Reflowable books (EPUB, MOBI, FB2) are rendered with selectable text and
  adjustable typography.
- Fixed-layout books (CBZ) are detected automatically and always use the
  paginated engine, so every page is shown pixel-accurate.

## Supported platforms

### Android

| | |
| --- | --- |
| Minimum version | Android 7.0 (API 24) |
| Target API | 37 |
| ABIs | `aarch64` (arm64-v8a), `armv7` (armeabi-v7a), `i686` (x86), `x86_64` |
| GPU offload | Vulkan on the 64-bit ABIs (`aarch64`, `x86_64`); the 32-bit builds run CPU-only |

- The release `apk` is universal: one file covers all four ABIs.
- The `.aab` bundle is the same build for Google Play uploads.
- Edge-to-edge layout for both orientations; the hardware back button is
  wired to the app.
- **Open with any e-book file**: the app registers itself for `epub`,
  `mobi`, `azw3`, `azw`, `fb2`, `fbz` and `cbz` — tapping a book in a file
  manager, mail client or messenger opens it straight in the reader; the
  reading position is kept per file (same file → same place).

### Linux (x86_64)

| Package | Fits |
| --- | --- |
| `.AppImage` | Any glibc distro — download, `chmod +x`, run |
| `.deb` | Debian, Ubuntu, Mint and derivatives |
| `.rpm` | Fedora, openSUSE, RHEL and derivatives |

- GPU offload uses Vulkan; machines without Vulkan drivers fall back to the
  CPU automatically.
- No packaging-format-specific services: the app is self-contained.

## Download

Grab the latest build from the
[GitHub Releases page](https://github.com/DegnerAlex/EReader/releases):

- `app-universal-release.apk` — Android, direct installation (all four ABIs,
  signed release build);
- `app-universal-release.aab` — Android App Bundle, for uploading to
  Google Play;
- desktop bundles for Linux (`.deb` / `.AppImage` / `.rpm`).

On first start the app asks which AI model to download; nothing else needs
configuring.

## Development

The whole toolchain (Rust, Node, Android SDK/NDK, Vulkan) lives in Docker —
no local installs required. Two services run the dev app:

| Service | What it does |
| --- | --- |
| `ereader` | Tauri dev app: Rust + llama.cpp, the window (Wayland/X11), Vite on **1420**; `~/Books` is mounted at `/srv/Books` |
| `frontend` | Node 22 + pnpm, repo at `/srv`, Vite dev server on **1422** |

```sh
docker compose up        # starts the Tauri window + Vite
```

The frontend has a headless Playwright suite (WebKit + Chromium, the Tauri
backend is stubbed in-page, so no display server or Rust build is needed):

```sh
docker compose run --rm --no-deps --user root frontend sh -c \
    "cd /srv && pnpm build && pnpm test:e2e"
```

See `ereader/tests/README.md` for the details.

Everything else — release bundles, Android builds, cleaning and the GitHub
release flow — goes through the `Makefile` in the repo root; its targets are
documented in the comments right in the file.

Notes:

- The Tauri window is served from port **1420** (its own Vite, started by
  `tauri.conf.json`); the `frontend` service runs an additional Vite on
  **1422**.
- After SCSS/TSX changes reload the window (`Ctrl+R`) or
  `docker compose restart ereader` — plain HMR is not reliable in the
  WebKitGTK webview.
- NVIDIA hosts need the compose override: `docker compose -f
  docker-compose.yaml -f docker-compose.nvidia.yaml up`.
- `AGENTS.md` is the authoritative architecture/build guide for agents and
  humans.

## Libraries

### Frontend

| Library | Purpose |
| --- | --- |
| [preact](https://preactjs.com/) + `preact/compat` | UI framework (class components, React-compatible API) |
| [react-bulma-components](https://www.npmjs.com/package/react-bulma-components) / [Bulma 1.x](https://bulma.io/) | component library + CSS framework, themed with Material Design 3 tokens |
| [react-icons](https://react-icons.github.io/react-icons/) | icons (FontAwesome 6) |
| [foliate-js](https://github.com/johnfactotum/foliate-js) | book parsing and the paginated reading engine (patched via pnpm) |
| [@tauri-apps/api](https://v2.tauri.app/) | Tauri IPC and the official Tauri plugins (dialog, fs, store, opener, clipboard, scoped-storage) |
| [prop-types](https://www.npmjs.com/package/prop-types) | runtime requirement of react-bulma-components (`react` itself is aliased to `preact/compat`) |
| [sass-embedded](https://www.npmjs.com/package/sass-embedded) | SCSS compilation |
| [vite](https://vitejs.dev/) + `@preact/preset-vite` | dev server / bundler |
| [typescript](https://www.typescript.org/) | strict type checking |
| [playwright](https://playwright.dev/) | headless e2e test suite (WebKit + Chromium) |

### Rust (`src-tauri`)

| Crate | Purpose |
| --- | --- |
| [tauri](https://v2.tauri.app/) 2 | app shell, window, IPC commands and official plugins (dialog, fs, store, opener, clipboard, scoped-storage) |
| [tauri-plugin-single-instance](https://v2.tauri.app/plugin/single-instance/) | desktop only: a second launch forwards its argv (the book path) to the running window |
| [llama-cpp-2](https://crates.io/crates/llama-cpp-2) | llama.cpp bindings for the on-device Gemma models (Vulkan feature on Linux and Android) |
| [ureq](https://crates.io/crates/ureq) | blocking HTTPS client for the one-time model download (pure rustls, no OpenSSL) |
| [serde](https://serde.rs/) | IPC payloads and settings |
