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
- **Dark palette** included.
- **Phone layout** for both orientations, edge-to-edge with the Android
  system bars; the hardware back button closes the reader.

### On-device AI

Select any text in the book — a click picks the sentence, a long press does
the same on a phone — and a floating menu appears next to it.

| Action | What it does |
| --- | --- |
| **Explain** | Explains the passage in plain language |
| **Translate** | Translates it into one of 12 languages (English, Russian, German, French, Spanish, Italian, Ukrainian, Polish, Portuguese, Turkish, Chinese, Japanese) |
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

## Download

Grab the latest build from the
[GitHub Releases page](https://github.com/DegnerAlex/EReader/releases):

- `app-universal-release.apk` — Android (aarch64, signed release build);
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

Release bundles are built the same way, through the Makefile:

```sh
make linux-release       # AppImage + deb + rpm
make appimage            # or a single bundle
make deb
make rpm
```

The Android APK is built for every supported ABI (`aarch64`, `armv7`,
`i686`, `x86_64`):

```sh
make android-release
```

Generated files are removed with:

```sh
make clean-build     # build output only
make clean           # build output + node_modules
```

Releases are published with the GitHub CLI — the version comes from
`ereader/src-tauri/tauri.conf.json`:

```sh
make release-create      # tag v<version> + create the GitHub release
make release-upload      # upload the bundles to the release
make release             # both
```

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
| [llama-cpp-2](https://crates.io/crates/llama-cpp-2) | llama.cpp bindings for the on-device Gemma models (Vulkan feature on Linux and Android) |
| [ureq](https://crates.io/crates/ureq) | blocking HTTPS client for the one-time model download (pure rustls, no OpenSSL) |
| [serde](https://serde.rs/) | IPC payloads and settings |
