# AGENTS.md

Guidance for AI agents and humans working on **EReaderLLM**, a Tauri 2 e-reader
with a Preact frontend and foliate-js reading engines.

This file is the project-generic source of truth. The app README is the
upstream Tauri template and is not maintained; prefer this file and
`ereader/tests/README.md`.

---

## 1. What the app is

- **Desktop:** Linux (WebKitGTK via Tauri), window 600×800 by default.
- **Mobile:** Android (SAF/scoped-storage folder access, edge-to-edge).
- **Formats:** EPUB, MOBI, AZW3, AZW, FB2, FBZ, CBZ.
- **PDF is not supported.** Do not add PDF UI or PDF tests. The
  `patches/foliate-js@0.0.0.patch` touches foliate's `pdf.js`, but the app
  never advertises PDFs; the file icon case for `pdf` is legacy.
- **Reading modes:**
  - *seamless* (default): the whole book is one continuous scroll flow;
  - *paginated*: foliate's paginator, one section at a time.
  - Fixed-layout (`rendition.layout === "pre-paginated"`) books always use the
    paginator, regardless of the selected flow mode.

### Stack

| Layer | Choice |
| --- | --- |
| Shell | Tauri 2, Rust |
| UI | Preact + `preact/compat`, Bulma 1.x via `react-bulma-components` |
| Icons | `react-icons/fa6` |
| Styles | SCSS, one `<ComponentName>.scss` per component |
| Reading | `foliate-js` (GitHub dependency, patched through pnpm) |
| Persistence | `tauri-plugin-store` (`settings.json`) |
| Mobile storage | `tauri-plugin-scoped-storage` (SAF) |
| Tests | Playwright, headless, mocked Tauri backend |

---

## 2. Repository layout

```
.
├── docker-compose.yaml             dev desktop + frontend services
├── docker-compose.nvidia.yaml      optional NVIDIA GPU override
├── Makefile                        Android init/release targets
├── docker/
│   ├── ereader/Dockerfile          Tauri dev image (Rust, Android SDK/NDK, Vulkan)
│   └── frontend/Dockerfile         Node/pnpm frontend image
└── ereader/
    ├── src/
    │   ├── App.tsx                 app shell: browser <-> reader, settings
    │   ├── main.tsx                mounts App, adds .mobile on Android/iOS
    │   ├── settings.ts             all tauri-plugin-store keys
    │   ├── storage.ts              mobile SAF wrappers + isMobile()
    │   ├── App.scss                M3 tokens, global layout
    │   ├── App.dark.scss           dark palette
    │   ├── App.mobile.scss         mobile palette (html.mobile)
    │   └── components/
    │       ├── FileBrowser.tsx     library: folders, file tree, sorting, book opening
    │       ├── FileBrowser/
    │       │   ├── FileTopbar.tsx  library top bar (folder picker, path, sorts)
    │       │   ├── FileRow.tsx     one library row (icon, name, size · date meta)
    │       │   ├── FileWelcome.tsx empty state before a root is picked
    │       │   └── long-press.ts   long-press tooltip controller (timers, suppress-open)
    │       ├── FileBrowser.scss / .mobile.scss
    │       ├── ReaderControls.tsx  flow toggle, typography, background, model
    │       ├── ReaderControls.scss / .mobile.scss
    │       ├── ModelPicker.tsx     model choice + download progress dialog
    │       ├── ModelPicker/
    │       │   └── ModelRow.tsx    one row of the model list (name, size, progress)
    │       ├── ModelPicker.scss / .mobile.scss
    │       ├── SelectionActions.tsx  AI selection menu + streaming panel
    │       ├── SelectionActions/
    │       │   ├── SelectionMenu.tsx  floating action menu over a selection
    │       │   └── ResultPanel.tsx    streaming result panel (drag, lang chips)
    │       ├── SelectionActions.scss / .mobile.scss
    │       ├── BookReader.tsx      reader shell: parse book, choose engine, chrome
    │       ├── BookReader.scss / .mobile.scss
    │       ├── BookReader/
    │       │   ├── SeamlessReader.tsx   continuous scroll engine
    │       │   ├── PaginatedReader.tsx  foliate paginator wrapper
    │       │   ├── SelectionRunner.ts   AI actions over a selection (stream, rerun, cancel)
    │       │   ├── ReaderTopbar.tsx     reader top bar (back, TOC toggle, settings)
    │       │   ├── TocPanel.tsx         floating table of contents
    │       │   ├── ReaderFooter.tsx     progress bar footer
    │       │   ├── section-dom.ts       section HTML -> DOM + BookSection type
    │       │   ├── flow-metrics.ts      pure fraction/locate/section math
    │       │   ├── background.ts        reading background resolver
    │       │   ├── sentence.ts          click/long-press -> sentence range helpers
    │       │   └── llm.ts               selection actions client + types
    │       └── books.tsx           extensions, icons, TOC flatten, textScaleCss
    ├── src-tauri/
    │   ├── src/lib.rs              plugins registration
    │   ├── src/llm.rs              on-device LLM (llama.cpp) engine + commands
    │   ├── plugins/keepalive/      local Tauri plugin: the Android
    │   │                           foreground service protecting the LLM
    │   │                           load/generation from task killers
    │   ├── capabilities/default.json
    │   ├── tauri.conf.json         identifier me.ergofox.ereader
    │   ├── gen/android/            committed, hand-patched Android project
    │   ├── keystore.jks            gitignored — BACK THIS UP
    │   └── keystore.properties     gitignored — BACK THIS UP
    ├── tests/
    │   ├── README.md               how to run the frontend tests
    │   └── e2e/                    Playwright suite + shared harness
    ├── patches/foliate-js@0.0.0.patch
    ├── package.json                scripts + devDependencies
    └── pnpm-workspace.yaml         patchedDependencies for foliate-js
```

---

## 3. Commands

All frontend commands run inside the `frontend` container with the repo
mounted at `/srv`. `--user root` is used because `node_modules`/`dist` may be
owned by the host user.

| Task | Command |
| --- | --- |
| Dev app | `docker compose up` (Tauri window + Vite) |
| Restart Tauri | `docker compose restart ereader` |
| Typecheck | `docker compose run --rm --no-deps --user root frontend sh -c "cd /srv && npx tsc --noEmit"` |
| Build | `docker compose run --rm --no-deps --user root frontend sh -c "cd /srv && pnpm build"` |
| Frontend tests | `pnpm build` then `pnpm test:e2e` (see §9) |
| Single test | `BASE_URL=http://127.0.0.1:8123 BROWSER=webkit node tests/e2e/<name>.mjs` |
| Rust check | `docker compose run --rm --no-deps ereader cargo check` |
| Android release | `make android-release` (models are not bundled; the picker downloads one on first start) |
| Linux bundles | `make linux-release` (AppImage + deb + rpm + pacman — every bundle type Tauri supports on Linux), or `make linux-release-appimage` / `linux-release-deb` / `linux-release-rpm` / `linux-release-pacman` |
| Clean build output | `make clean-build` (keeps `node_modules`), `make clean` (also removes it) |

Notes:

- `pnpm build` is `tsc && vite build`; a type error blocks the build.
- The `frontend` service runs Vite on **1422** (`npm run dev -- --port 1422`).
  `tauri.conf.json` uses `devUrl: http://localhost:1420` and
  `beforeDevCommand: pnpm dev`, so the Tauri container starts its own Vite on
  **1420** (Vite config port). Both ports exist in the current setup; do not
  "fix" one without checking which process serves the window.
- After SCSS/TSX changes, reload the window (Ctrl+R) or
  `docker compose restart ereader`. HMR alone is not reliable for the Tauri
  webview.
- **CLI / single-instance is desktop-only:** `ereader /path/to/book.epub`
  opens straight into the book (Rust `cli_book` command, polled by App on
  start) and `tauri-plugin-single-instance` forwards the argv of a second
  launch to the running instance via the **host session bus**. The plugin
  and its Cargo dependency are `cfg`-gated out of mobile builds, mirroring
  the Vulkan blocks. The dev container cannot demonstrate the forwarding
  part: the host's dbus-broker resets any connection coming from the
  container (the Wayland socket in the same dir works), so a second dev
  launch opens an independent window. The initial-launch path works in dev
  via `cargo tauri dev -- -- /path/to/book.epub`.
- `docker compose run` may print warnings about orphaned `run-*` containers;
  they are harmless.
- The `ereader` dev image ships Noto fonts (`fonts-noto-core`,
  `fonts-noto-cjk`): the AI panel answers in the languages of
  `TRANSLATE_LANGUAGES`, and the base image's DejaVu alone cannot render
  Devanagari/CJK — those answers showed up blank or as tofu boxes. The Linux
  bundles and Android use the host/system fonts instead.

---

## 4. Frontend architecture

### App shell (`src/App.tsx`)

Single class component that only switches between the two screens. There
are no hooks; the project uses `preact/compat` and class components throughout.

Key state:

```
session, error, llmModel
```

Everything else lives in the screens: the library (folders, file tree,
sorting, opening books) in `FileBrowser`, the reading session in
`BookReader`, the model choice in `ModelPicker`.

Behaviour:

- `session !== null` renders `BookReader`; otherwise `FileBrowser`.
- `FileBrowser` hands over a fully read session
  (`{name, data, positionKey}`) through `onOpenBook`; the shell only stores
  it. The position key is computed there:
  - desktop key = absolute path (`/books/name.epub`);
  - mobile key = `<rootFolderId>/<relative path>`.
- `closeBook` only clears `session` (and closes the model picker): the
  position save and the LLM teardown happen in `BookReader`'s unmount.
- The Android hardware-back handler lives in `BookReader` (its lifetime is
  the session): while the reader is mounted, back closes the book; without
  the handler `MainActivity` moves the task to the background.
- `FileBrowser` unmounts while a book is open and rebuilds its state from
  the store on return (folder, sorts, deep scan are all persisted).

### Library (`FileBrowser.tsx`)

Owns the whole library domain end to end:

- Restores the library root on mount (desktop `getFolder`, mobile
  `getFolderHandle`), plus the name/date sorts and `deepScan`.
- Folder picking: desktop uses the native dialog, mobile the SAF document
  tree picker (`pickFolder` + `saveFolderHandle`, the old handle is
  forgotten). Moving between folders must never change the picked library
  root; only `pickFolder` writes it.
- Listing and watching: `loadFolder` reads a directory (desktop entries are
  enriched with size/mtime via `stat`), `componentDidUpdate` watches the
  current folder with `watchImmediate` (desktop only — SAF trees have no
  change notifications) and debounces reloads (300 ms).
- Deep scan = queue-based recursive walk of the tree, eBooks only.
- Sorting is tri-state: `off -> asc -> desc`; name and date sorts are
  mutually exclusive; folders always come first. `applySorting` takes the
  sort keys explicitly — preact's `setState` does not update `this.state`
  until the next render.
- Opening an entry: directories navigate; an ebook is read here (plain
  `readFile` or `scopedReadFile`) and handed to the shell as a complete
  session through `onOpenBook({name, data, positionKey})`.

Each row is two lines: the full name on top (it wraps, never ellipsized)
and a `size · YYYY.MM.DD HH:MM` line below. A folder without stat data keeps
a single line. The leading icon is 2.4rem so it spans both lines.

- The row classes are `.file-row-name` / `.file-row-meta`, **not**
  `.file-name` / `.file-meta`: Bulma defines its own `.file-name` (file-upload
  widget) with `white-space: nowrap`, `text-overflow: ellipsis` and `1em` side
  padding, which clipped the name and indented it against the meta line.
- Desktop hover shows the same name through the native `title`, and a long
  press (touch/pen, 500 ms without 10 px of movement) shows it in a
  `.file-tooltip` bubble clamped into the viewport.
- The bubble is measured after render (`placeTip`) because a long name wraps
  first; it flips above the row near the bottom edge. It auto-hides after
  2.6 s, on any new press, on scroll and on resize.
- A long press must not open the book on release: `suppressOpen` eats the
  click that follows it. Mobile CSS disables text selection and the native
  callout on rows, so the press only shows the tooltip.

### Reader shell (`src/components/BookReader.tsx`)

Owns the whole reading session — the chrome, the engine choice and the
session state:

- Parses the book once with foliate's `makeBook(new File(...))`.
- Restores the persisted preferences (textScale, lineHeight,
  readingBackground via `normalizeBackground`, tocOpen, translateLang) and
  the saved position (`getReadingPosition(session.positionKey)`) in
  `restoreSessionState()`. The engines mount only after that promise
  resolves (`sessionReady` gate): they read `savedPosition` and the
  typography at mount, a later update would not restore the position.
- `paginated = fixedLayout || flowMode === "paginated"`.
- Renders exactly one engine:
  - `<SeamlessReader ... />` or `<PaginatedReader ... />`.
- Keeps `fraction` from the last `onRelocate` and passes it as
  `initialFraction` when an engine mounts. Engine switch is
  unmount/mount, not an in-place reconfiguration.
- Owns the position lifecycle: `handleRelocate` updates the footer percent
  and debounces the save (1500 ms); the unmount flushes the pending save
  (`closeBook` in App only clears the session).
- Exposes `ReaderEngineHandle` (`go(direction)`, `goTo(href)`) from the active
  engine for keyboard, TOC and footer commands.
- Keyboard: `Escape` closes the book, `ArrowLeft/ArrowRight` call `go(-1|1)`.
- TOC is a floating, content-sized overlay; clicking content closes it.

### Seamless engine (`BookReader/SeamlessReader.tsx`)

The default reading engine. Hard-won details — do not simplify them:

- `mount()` keeps the windowing machine as one mount-scoped closure context
  (`fillChain`, `pending`, `fillEpoch`, `lastSelfWrite`, `lastScrollTop`,
  `lastDirection`): per-mount state shared by the fill, maintain, restore
  and cleanup paths. Only the content-event wiring was extracted into
  `wireContentEvents()` — it talks just to the container, the disposers and
  the props. Do not hoist the machine's variables into instance fields.

- The DOM contains one contiguous range `[first..last]` of sections inside
  `.book-flow`. Sections are appended below or prepended above with **exact**
  `scrollTop` compensation. No height estimates, placeholders or virtualization
  gaps.
- Far-above sections are pruned with an exact subtraction of their height.
- The scroll container is `.reader-container`; `.book-flow` carries font size,
  line height and reading background.
- `wheel` is handled manually (`scrollTop += dy`, `passive: false`) because the
  embedded WebKitGTK does not scroll inner containers on touchpad wheel
  deltas. The programmatic path works on all platforms.
- Self-initiated `scrollTop` writes are suppressed for ~150 ms
  (`lastSelfWrite`), and maintenance is skipped for ~200 ms, to avoid
  re-entrant scroll handling. A 300 ms interval extends backward/forward and
  prunes while a touch gesture is active.
- Restore only happens while `container.scrollTop === 0`, so a user who starts
  scrolling before the seed completes is not yanked back.
- Position restore seeds the range around the target with ascending appends
  (`target-1`, `target`, `target+1`), then applies the exact offset.
- TOC jump resets the contiguous range around the target and clears the flow.
- `onRelocate` reports `fraction`, `cfi`, `sectionIndex`, chapter/TOC info.

### Paginated engine (`BookReader/PaginatedReader.tsx`)

- Wraps `<foliate-view>` and registers it via `import "foliate-js/view.js"`.
- `flowMode: "paginated"` or fixed-layout books use this engine. MOBI-like
  books (`parsed.mobi`) are never treated as fixed-layout, even if the parser
  reports `pre-paginated`.
- Injects `textScaleCss(...)` plus the reading background through the
  renderer's `setStyles()` so text size/line height/font match seamless mode.
- Wheel over the book iframe turns pages: accumulate delta, threshold 80,
  cooldown 150 ms.
- **Position carry-over:** snapshot `this.fraction` into a local
  `carryFraction` **before** `view.init()`. `init()` emits `relocate`
  immediately, and the listener overwrites `this.fraction`; using the field
  afterwards would restore to 0. Then:
  - `init({lastLocation: savedCfi})` when a CFI exists;
  - otherwise `init({showTextStart: !hasSessionFraction})`;
  - `goToFraction(carryFraction)` for an engine switch, or the saved fraction
    for a fresh open.
- `initialFraction` is only read at mount. Do not expect prop updates to
  re-restore position; engines only update typography on update.

### Helpers

- `section-dom.ts`: sanitizes section HTML, namespaces ids/links, builds
  `.seamless-section` wrappers and exposes the `BookSection` type.
- `flow-metrics.ts`: pure math for fraction ↔ section/offset. Keep it pure and
  testable.
- `background.ts`: `resolveBackground()` resolves the `--md-reading-panel`
  preset token to a concrete color (CSS variables do not cross into the
  paginator iframes) and `normalizeBackground()` migrates older saved values.
- `sentence.ts`: `caretAtPoint` / `sentenceAt` / `attachLongPress` — turn a
  click or long-press into the sentence `Range` the AI menu acts on.
- `books.tsx`: `EBOOK_EXTENSIONS` (epub, mobi, azw3, azw, fb2, fbz, cbz),
  `isEbook`, `iconFor`, `flattenToc`, `joinPath`, `textScaleCss`.

### Control strip (`ReaderControls.tsx`)

- The strip owns its actions end to end: it clamps text scale (`0.5..3`) and
  line height (`1.2..2.4`), persists the settings it owns (`saveTextScale`,
  `saveLineHeight`, `saveReadingBackground`) and hands a
  `Partial<ReaderControlsValues>` patch to the parent through one `onChange`.
  `BookReader` forwards it, `App` only does `setState(patch)` — do not add
  per-control callbacks to `App` again.
- `flowMode` is session state (not persisted); the model button stays a plain
  callback because the reader strip does not own the picker dialog.

### Model picker (`ModelPicker.tsx`)

- The dialog owns the model choice end to end: it restores the saved model
  (`getLlmModel`), validates it against `llmStatus` (a stale id falls back to
  the first real model), persists the selection (`saveLlmModel`) and opens
  itself on the first start when the selected model is not downloaded.
- `App` keeps no `modelPickerOpen` state. It holds a `createRef<ModelPicker>`
  handle: the reader toolbar button calls `show()`, `closeBook` calls
  `hide()` (the dialog belongs to the reader session). The effective model
  id flows back through one `onModelChange` callback into `App` state
  (`llmModel`), which the reader engines consume — the picker renders `null`
  while closed but stays mounted, so the restore runs on every start.

### AI selection chrome (`SelectionActions.tsx`)

- The AI action logic lives in `BookReader/SelectionRunner.ts`: a plain
  class owning the request sequencing, the panel-open rerun rule and the
  streamed-text accumulation. `BookReader` wires it through a deps object
  (getters read the *current* state — it may lag a running stream) and only
  mirrors `aiResult`/`selection` patches into its own state.

- The floating menu clamps into the window (`fitMenu` measures after render).
- The result panel is **bottom-anchored**: a long answer grows upward, a
  shorter one shrinks from the top, the bottom edge never moves. Dragging
  stores the *bottom* distance (`pos.y`), not the top, so streamed growth
  stays on-screen; the body scrolls inside `max-height` (flex
  `min-height: 0`).
- Language chips: the current language is accent-filled; the picker strip
  itself stays untinted.

### Mobile storage (`src/storage.ts`)

- The mobile layout is a **platform** property, not a screen-size property.
  `main.tsx` asks Tauri (`@tauri-apps/plugin-os`, `platform()`) and adds
  `html.mobile` for android/ios — so phones AND 10-inch tablets get the
  mobile styles at any resolution, and the desktop never does, even in a
  narrow window. Without Tauri (tests, plain browser) it falls back to the
  UA-based `isMobile()`.
- `storage.ts`'s `isMobile()` still drives the storage APIs (SAF vs plain
  paths); it is UA-based and stays synchronous.
- Desktop uses `@tauri-apps/plugin-dialog` + `@tauri-apps/plugin-fs` with plain
  paths.
- Mobile uses `plugin:scoped-storage|*` (`pick_folder`, `read_dir`,
  `read_file`, `forget_folder`). `read_file` returns `{data: number[]}`; it is
  converted to a real `Uint8Array` because foliate needs bytes.

---

## 5. Persistence

`src/settings.ts` is the only place that touches the store. `LazyStore`
backed by `settings.json` in the app data dir.

| Key | Meaning |
| --- | --- |
| `folder` | desktop library root (absolute path) |
| `folderHandle` | mobile SAF root `{id, name}` |
| `textScale` | font scale, default 1 |
| `lineHeight` | default 1.6 |
| `readingBackground` | content background, default `#ffffff` |
| `tocOpen` | TOC panel visibility |
| `nameSort`, `dateSort` | `off` / `asc` / `desc` |
| `deepScan` | recursive library scan |
| `translateLang` | target language for selection translation |
| `llmModel` | selected on-device model: `gemma3-1b` or `gemma2-2b` |
| `reading:<key>` | per-book `{cfi?, fraction?}` |

`flowMode` is session state only and is not persisted.

Deleting `settings.json` loses the folder, positions and all preferences. Do
not do it casually; the user has lost saved state this way before.

---

## 6. UI and design rules

- Material Design 3 with **neutral surfaces**. Primary purple (`#6750a4`,
  dark `#d0bcff`) only on interactive elements, never as a large background.
- All colours go through semantic `--md-*` / `--bulma-*` tokens in
  `App.scss`, `App.dark.scss`, `App.mobile.scss`. Do not hard-code colours in
  components.
- Mobile panels must match the Android system bars:
  `--md-color-panel-top` / `--md-color-panel-bottom` are tinted on mobile
  (`#fef7ff` / `#fefefe`) and neutral on desktop. These tokens were removed
  once by accident and had to be restored; keep them.
- `.navbar.topbar` paints `var(--md-color-panel-top)` from the global rule in
  `App.dark.scss`; the component stylesheets do not set it. `main.tsx` imports
  `App.scss` **after** `./App`, so the global rule is emitted last and wins
  anyway - a different token there silently overrides the components (this is
  why the top bar used to ignore the panel token). `topbar-style` covers it.
- The reader background preset "Panel color" is `--md-reading-panel`
  (`BookReader/background.ts`), not `--md-surface`: desktop resolves it to the
  panel gray (`#f1f1f3`, `#242428` in dark), mobile to the tinted
  `--md-surface` (`color-mix(in srgb, #fef7ff 26%, #fefefe)`), so the reading
  area blends with the app instead of turning plain white. The preset value is
  a token; `resolveBackground()` turns it into a concrete color because CSS
  variables do not cross into the paginator iframes. Older settings stored a
  surface/panel token and are migrated in memory (`normalizeBackground`).
  `reading-background` covers it.
- Mobile styles are keyed to the `html.mobile` class (platform via Tauri,
  see above), NOT to media queries: no breakpoints anywhere. The overrides
  just nest under `html.mobile { ... }` and win the cascade through the
  extra class.
- Panels are compact on mobile; avoid oversized paddings.
- UI text is English. Dates in the file list are numeric:
  `YYYY.MM.DD HH:MM`.
- SCSS uses `@use "..." as *`, never `@import`. Because `@use` changes
  specificity, global overrides often need `html:root` or `html .selector`.
- One `<ComponentName>.scss` per component; shared/global rules stay in
  `App.scss`. Mobile overrides live in `<ComponentName>.mobile.scss` as a
  `mobile-overrides` mixin that the component stylesheet includes at the very
  bottom — `@use` orders used modules first, so emitting them last is what
  makes them win the cascade at equal specificity.
- Keep semantic token names when deduplicating. Remove dead rules rather than
  leaving both old and new spellings.
- Inactive buttons in the two top bars (file list + reader) and the reader
  controls strip are **flat** (no fill): the bars already carry the surface
  color and state layers show on hover/press only. Active toggles keep the
  `is-primary` accent. The rule lives in `App.dark.scss`
  (`.app .navbar.topbar .button:not(.is-primary)`) plus the strip's own ghost
  rule in `ReaderControls.scss`.

---

## 7. Code conventions

- Class components with `preact/compat`; no hooks.
- Every source file starts with the Apache 2.0 header:
  `Copyright 2026 Alex Degner (alex@ergofox.me)`.
  This applies to `.ts`, `.tsx`, `.scss`, `.rs`, Kotlin, Dockerfiles,
  `Makefile`, compose files and `build.rs`. New files need it too.
- TypeScript is strict with `noUnusedLocals` and `noUnusedParameters`.
- Import types with `import type`. `FoliateBook` is intentionally `any`
  (foliate has no types); keep the eslint suppression if used.
- Do not add PDF support, PDF-specific UI or PDF tests.
- Do not replace exact flow math with estimates ("close enough" causes
  jumping).
- Avoid `document.execCommand`/legacy APIs; foliate already handles
  selection and navigation.

### Adding a Tauri plugin

1. Add the Rust dependency in `src-tauri/Cargo.toml` and register it in
   `src-tauri/src/lib.rs`.
2. Add its permission to `src-tauri/capabilities/default.json`.
3. Add the JS package in `ereader/package.json` and `pnpm install`.
4. Keep the desktop/mobile split in `storage.ts` if the plugin is mobile-only.

---

## 8. Docker / environment

- `docker compose up` starts:
  - `frontend`: Node 22 + pnpm, repo at `/srv`, Vite on 1422, host network;
  - `ereader`: Tauri dev, repo at `/srv`, host network, Wayland/X11 sockets,
    `/dev/dri` (AMD/Intel) or the NVIDIA override, `~/Books` mounted at
    `/srv/Books`, persistent cargo registry volume.
- `docker-compose.nvidia.yaml` is only for NVIDIA hosts with the container
  toolkit; AMD/Intel hosts should skip it (`/dev/dri` already covers
  Vulkan/OpenCL).
- Builds inside the container sometimes need `--user root`; artifacts may end
  up root-owned.
- The Android project assumes XWayland for WebKitGTK drag & drop
  (`GDK_BACKEND=x11`).

---

## 9. Frontend tests

The suite lives in `ereader/tests/e2e/`. It runs against the **built** app and
mocks the Tauri backend in-page, so no display server or Rust build is needed.
See `ereader/tests/README.md` for details.

```sh
pnpm build
pnpm exec playwright install chromium webkit   # once
pnpm test:e2e
```

- Tests: `nav-check`, `sort-check`, `file-tooltip`, `file-rows`,
  `topbar-style`, `reading-background`, `splash-check`, `mobile-toolbar`,
  `ai-selection`, `model-picker`, `scroll-check`, `deep-walk`,
  `scroll-stability`, `internal-links`, `position-persist`,
  `refactor-check` (WebKit + Chromium).
- Shared code: `harness.mjs` (Tauri stub, browser launch, checker),
  `server.mjs` (serves `dist/`, `Books/`, `foliate-js`), `run-all.mjs`.
- The harness stub `llm_generate` mimics `llm.rs`: it streams raw tokens
  (leading/trailing whitespace included) with ~12 ms delays between pieces
  and sends the **trimmed** text in `done`. Tests that assert a finished
  answer must wait for `.ai-result:not(.loading)`; the streaming panel
  assertions rely on this whitespace mismatch, so do not "clean up" the
  stub reply.
- Environment: `BASE_URL`, `BROWSER`, `BOOKS_DIR`, `DIST_DIR`, `PORT`,
  `PLAYWRIGHT_BROWSERS_PATH`.
- The suite needs the sample book
  `Books/Lee_Child_-Jack_Reacher_01_-_Killing_Floor_v5_0.epub`.
- Screenshots go to `tests/e2e/artifacts/` (gitignored).
- Paginated assertions use foliate's `renderer.page`, `renderer.pages` and
  section index, **not** the footer percent: the footer rounds to whole
  numbers, so the first page is 0% and one page is ~0.2%.
- When fixing a bug, add or adjust a test. The refactor test caught a real
  position-carry-over regression that manual checks missed.
- `sort-check` covers the sort buttons (the list must follow the label
  immediately — in preact `setState` does not update `this.state` until the
  next render). `internal-links` covers the merged flow: cross-section links
  keep their target, a click navigates, and the namespaced ids stay unique.

### Known test noise (not failures)

- `documentElement is null` from foliate's paginator during teardown: a
  pending `fonts.ready` callback expands an already-removed iframe.
  `refactor-check` filters it.
- Chromium font CORS warnings from `res:///Data/fonts/...` are desktop font
  paths and are harmless headless.
- `deep-walk` intentionally checks monotonic progress, not `scrollTop`: a
  temporary scroll stall at a prune boundary is expected.

---

## 10. Android

- Identifier: `me.ergofox.ereader`; `minSdk 24`, `targetSdk 37`.
- `make android-release` builds **all four** ABIs Tauri supports:
  `aarch64`, `armv7`, `i686`, `x86_64`. Single-ABI builds:
  `make android-release-aarch64` / `-armv7` / `-i686` / `-x86_64`, or
  override `ANDROID_TARGETS` directly.
- **Vulkan is only compiled into the 64-bit ABIs.** `src-tauri/Cargo.toml`
  has two mutually exclusive `cfg` blocks: `aarch64`/`x86_64` get
  `llama-cpp-2` with the `vulkan` feature, `arm`/`x86` (32-bit) get the
  CPU-only build. Reason: llama.cpp's ggml-vulkan does not compile for
  32-bit targets — the C++ Vulkan headers switch to
  `VK_USE_64_BIT_PTR_DEFINES=0` there, which turns the handle types
  (`vk::Buffer` and friends) into plain `uint64_t` and breaks
  `ggml-vulkan-debug.cpp`. The two cfg blocks must stay disjoint: Cargo
  merges the feature sets of the same crate otherwise.
- `llm.rs` asks `backend.supports_gpu_offload()` before requesting GPU
  layers, so the CPU-only builds do not claim a GPU offload that never
  happened.
- **LLM models:** three GGUFs, the picker lists them smallest first —
  `gemma-3-270m-it-Q8_0.gguf` (292 MB, ggml-org), `gemma-3-1b-it-Q4_K_M.gguf`
  (806 MB, ggml-org) and `gemma-2-2b-it-Q4_K_M.gguf` (1.7 GB, bartowski).
  Stick to ggml-org conversions where possible: the unsloth 270M Q4_K_M
  produced instant `<end_of_turn>` garbage through an otherwise correct
  pipeline.
  They download on demand (Rust `ureq`, progress events on the `llm-event`
  channel and `llm_status` polling, `*.part` temp file + rename on success;
  size validated against `ModelKind::size_bytes`). The model picker
  downloads the selected one on demand; on first start it opens
  automatically if the selected model is missing.
- **GPU preference** (`llmGpu` setting, "auto" | "cpu" | "gpu"): the
  reader controls strip has a three-state GPU button between the model and
  the layout toggles; the mode is sent with every `llm_generate` request.
  `cpu` never touches the GPU, `gpu` forces the offload even below the RAM
  threshold (self test and crash marker still apply), `auto` follows the
  RAM ladder and the marker.
- `src-tauri/gen/android/` is committed and **hand-patched**:
  - release signing in `app/build.gradle.kts` reads
    `src-tauri/keystore.properties`;
  - launcher icons are custom. The source is `src-tauri/icons/icon.svg` —
    the **square** 400×400 SVG (artwork centered at ~56% with margins);
    `cargo tauri icon` takes it directly (`make icons`, which rewrites the
    mipmap PNGs in place). Do NOT use `public/icon.svg` (400×320, 5:4) as the
    source — it has almost no horizontal padding and crops the art. Note:
    the Android `ic_launcher_foreground` is derived from the **trimmed**
    artwork, so it fills the mask-overflow canvas regardless of the source
    padding — the launcher masks only the central ~66%, so the foreground
    still needs an art-size fix there.
  - `MainActivity.kt` applies edge-to-edge system-bar insets and forwards the
    hardware back button to `window.__androidBackHandler`.
- `make android-init` regenerates the project and would discard these patches.
  Run it only on a fresh checkout that has no `gen/android/`.
- Builds can OOM (exit 137). `android-release` already sets
  `GRADLE_OPTS=-Xmx2g`; build one target at a time if it still OOMs.
- The APK is written to:
  `src-tauri/gen/android/app/build/outputs/apk/universal/release/app-universal-release.apk`
  (or per-ABI directories).
- Back up `src-tauri/keystore.jks` and `src-tauri/keystore.properties`; both
  are gitignored and required for release updates.

### Linux release bundles

- `make linux-release` builds the AppImage, deb, rpm and pacman bundles in one go;
  `make linux-release-appimage`, `linux-release-deb` and `linux-release-rpm`
  build a single bundle. All of
  them run `cargo tauri build --bundles …` inside the `ereader` container.
- Output lands in `ereader/src-tauri/target/release/bundle/`. The container
  builds as root, so the Makefile chowns the bundles back to the host user
  (`HOST_UID`/`HOST_GID`) — otherwise they cannot be deleted from the host.
  `make clean-bundles` removes them through the container and works even
  when they are still root-owned.
- The container sets `APPIMAGE_EXTRACT_AND_RUN=1` (see
  `docker-compose.yaml`): linuxdeploy is itself an AppImage and cannot mount
  squashfs without FUSE.
- The LLM models are not bundled into any of the desktop packages either.

### GitHub releases

- The version is read from `ereader/src-tauri/tauri.conf.json` (`"version"`).
- `make release-create` tags the current commit as `v<version>`, pushes the
  tag and creates the GitHub release with generated notes (idempotent: an
  existing release is left alone).
- `make release-upload` uploads the bundles (AppImage, deb, rpm, pacman) and,
  when present, the Android universal APK (all four ABIs packed inside — the
  build does not split per ABI) and the AAB, with `--clobber`.
- `make release` does both. `make release-tag` only creates and pushes the
  tag; `make version` prints the parsed version.
- Requires the GitHub CLI (`gh`) with a logged-in account and push rights on
  the `origin` remote.

### Clean

- `make clean-build` removes the build output only: `src-tauri/target`, the
  gradle caches and the generated `gen/android` files (the tauri build script
  writes `tauri.settings.gradle`, `app/tauri.build.gradle.kts`,
  `app/tauri.properties` and `app/proguard-tauri.pro` on every build), plus
  `dist`, the Playwright artifacts and the stray log files.
- `make clean` does the same and removes `node_modules` as well. Restore them
  with `docker compose run --rm --no-deps frontend sh -c "cd /srv && pnpm install"`.
- The clean targets run **on the host**, no container is needed. Container
  builds still write their files as root: when plain `rm` hits such a
  leftover it fails with "Permission denied" and the target retries the same
  paths once with sudo.
- `make docker-clean` stops and removes only the compose project's containers
  (`frontend`, `ereader` and the project's own orphaned `run-*` containers,
  matched by the compose project label); volumes (the cargo registry cache)
  are kept.
- **Never** delete `src-tauri/keystore.jks` / `keystore.properties` (the
  release signing keys) or the committed `gen/android` project — `make
  android-init` would regenerate it and discard the hand-patched bits.

---

## 11. Gotchas and known issues

- **Search in the selection menu:** the opener plugin requires a URL opener
  on the host; the dev image ships `xdg-utils` and the compose service mounts
  the host runtime dir + session bus (`DBUS_SESSION_BUS_ADDRESS`), so URLs
  open in the HOST's default browser from inside the container. `llm_generate`
  bumps the generation counter when a generation is running; `run_generate`
  then waits (bounded 10 s) and takes the busy slot with a `compare_exchange`
  guarded by a Drop guard, so a panic can never leave `busy=true` and block
  all future requests. The prompt is decoded in 256-token chunks so cancel is
  noticed within one chunk.
- **LLM cancellation is generation-based, not a flag:** `LlmState::generation`
  is a counter, not a boolean. A request snapshots it (`generation` in
  `run_generate`) and is cancelled when the counter moved since. `llm_cancel`
  bumps the counter; `llm_generate` bumps it *before* taking its own
  snapshot, so a new request supersedes the running one without cancelling
  itself. The frontend must NOT send an extra `llm_cancel` before starting a
  replacement — the backend already does it, and a late cancel would kill the
  new request.
- **The release profile uses `panic = "unwind"`, not `"abort"`:** the
  llama.cpp bindings can panic. `run_generate` catches them with
  `catch_unwind` and always sends a terminal `Error` event; with
  `panic = "abort"` the catch would be useless and the app would die.
- **LLM prompt is rendered manually, NOT via the GGUF chat template:** the
  Gemma format is short and fixed (`<start_of_turn>user\n…<end_of_turn>\n
  <start_of_turn>model\n`), so build_prompt formats it directly. The
  GGUF-embedded template metadata varies per repository and llama.cpp's
  mini renderer can drop the message content entirely — the unsloth 270M
  conversion rendered `<start_of_turn>user` alone and the model answered
  `<end_of_turn>` instantly (empty answers, garbage on devices). The
  manual layout merges the system message into the user turn and ends
  with the model-turn header; the tokenizer adds BOS
  (tokenize(..., add_special = true, ...)).
- **LLM model switching:** only one GGUF is loaded at a time. `ensure_loaded`
  drops the previous weights before loading the new model, because two 2B
  models plus compute buffers do not fit in phone RAM. The frontend passes
  `llmModel` to both `llm_prepare` and `llm_generate`.
- **LLM load plan follows device RAM** (`total_ram_bytes()` from
  `/proc/meminfo`): **≥ 6 GiB** gets full GPU offload with mmap; **below
  6 GiB** the model runs CPU-only with mmap OFF — the direct sequential
  read avoids the page-fault storm that visibly stalls the whole device,
  and skipping the GPU removes both the Mali stall/crash class (Exynos
  1380 / Galaxy A35 hung the system for seconds and died during the load)
  and the large unified-memory GPU allocation. There is no partial-offload
  middle ground: it still spikes the memory AND still runs on the flaky
  driver. The 2B model is REFUSED below 4 GiB (`ModelKind::min_ram`,
  enforced in `llm_prepare` and `llm_generate` with a user-facing message,
  and reflected in the picker through `LlmModelInfo.supported`); mlock
  stays off everywhere.
- **llama.cpp "cpu" mode was never CPU — the host-buffer pitfall:** with
  `n_gpu_layers=0` llama.cpp still placed the model weights into
  `Vulkan_Host` host buffers (`llama_model_default_params` has
  `use_extra_bufts=true, no_host=false`; llama-cpp-2 does not expose
  either), and the scheduler routes ops to the backend that contains
  their weights — the whole graph ran on the GPU. The reliable pure-CPU
  switch is hiding the Vulkan devices: `GGML_VK_VISIBLE_DEVICES=""`
  (read once when the backend registry loads — the visibility is decided
  by the first model load of the process). Verify with logcat: a genuine
  CPU load has NO `Vulkan0 compute buffer` / `Vulkan_Host model buffer`
  lines.
- **Vulkan crash marker + self test:** a `vulkan-crash` file in the models
  dir is written before every GPU load attempt. After the load succeeds, a
  LONG COPY-TASK self test runs: ~600 tokens of filler prefilled in
  256-token chunks exactly like the real generation, then 24 greedy tokens
  reproducing the FIRST sentence from the far end of the context (checked
  for "rain" + "river"). A tablet Mali driver passed the earlier short
  one-batch copy but garbled every real translation — corruption in that
  driver shows only in the chunked/flash-attention shape, which the long
  test reproduces. Failure keeps the marker and falls back to the CPU;
  success clears it. A process that dies inside the driver also leaves the
  marker. Verified on RADV: the long copy reproduces the sentence verbatim
  and a full GPU translation comes out correct.
- **LLM keepalive (Android):** `plugins/keepalive` is a local Tauri plugin
  (Rust + Kotlin) holding a quiet foreground service (`dataSync` type,
  notification channel "AI assistant") while a model downloads or
  generates. Rust drives it reference-counted (`KeepaliveGuard` in llm.rs)
  — download and generation may overlap, the service stops with the last
  owner. Desktop builds compile a no-op stub. The Kotlin plugin is
  registered by `register_android_plugin("me.ergofox.ereader.keepalive",
  "KeepalivePlugin")`; the service lives in the plugin's `android/`
  project, not in `gen/android`.
- **LLM downloads:** `llm_prepare` starts a background download and
  `llm_status` polls progress (`downloadModel`, `downloadProgress`, and the
  per-model `downloaded` flag). Downloads are serialized; a second request
  waits for the running one. Never delete `settings.json` to reset this.
  The download is validated against `ModelKind::size_bytes()`, not only
  against the `Content-Length` header: a chunked response would otherwise
  accept a truncated file and rename it to the final path, and the broken
  model would never be re-downloaded.
- **LLM channel ordering:** Tauri `Channel` queues any message whose index
  does not arrive in exact 0..n order; the test stub therefore keeps a
  per-channel sequence counter, not a global one.
- **LLM streaming whitespace:** `llm.rs` streams raw token pieces and sends
  the **trimmed** string in `Done`. The frontend therefore drops leading
  whitespace and holds back a trailing whitespace run while streaming
  (`runAction` in `BookReader.tsx`), so the answer panel never reflows when
  generation finishes. Keep the two sides in sync or the panel visibly
  jumps at done (covered by `ai-selection`).
- **AI result panel sizing:** the panel is bottom-anchored and its drag
  position stores the bottom edge; `ai-result-body` needs flex
  `min-height: 0` or long answers overflow instead of scrolling.

- **Paginator position carry-over:** see §4. `init()` overwrites the fraction;
  snapshot before calling it. A saved CFI is authoritative — do not follow it
  with a `goToFraction`, the fraction is only page-level and would undo the
  exact restore.
- **Paginator teardown:** call `view.close()` (not only `view.remove()`):
  `close()` destroys the renderer, `remove()` leaves its observer and media
  listeners alive in the detached shadow root. The `documentElement`
  exception after the view is removed is noise — do not chase it as a
  pagination bug.
- **Fixed-layout spreads have two iframes:** foliate emits a `load` event per
  frame and the frames are siblings, so their events do not bubble into each
  other. Every loaded frame needs its own wheel/click/selection listeners.
- **Paginator readiness:** `renderer.pages`/`renderer.page` can throw before
  the view is ready; guards must wrap them in `try/catch`.
- **Engine switch:** `initialFraction` is read only at mount. To switch
  engines, unmount and mount; do not try to mutate the current engine's mode.
- **Preact `setState` is asynchronous:** `this.state` is only refreshed by the
  next render, `setState` writes `_nextState`. Never read `this.state` right
  after a `setState` and act on it — pass the new values explicitly (see
  `applySorting` in `App.tsx`).
- **Merged-flow ids are namespaced per section** (`s<index>-<id>`), and a
  cross-section link keeps its target in `data-href` (resolved relative to
  the section it lives in, via the per-section `resolveHref`). A link that
  only carries a fragment must point at an existing id; a TOC jump must clear
  the flow itself (`flow.replaceChildren()`), not just the container.
- **The seamless fraction space matches foliate's:** sections with
  `linear === "no"` do not count towards the progress. `flow-metrics.ts`
  weights them the same way `SectionProgress` does, otherwise the two
  engines compute fractions in different spaces and an engine switch lands
  in a different chapter.
- **Seamless flow:** never append above without compensation, never prepend
  below, never prune without subtracting the removed height. A single wrong
  write causes a visible jump. Two subtleties that caused real bugs:
  pruning must capture `scrollTop` **before** removing the section (the
  browser clamps to the new maximum first, and subtracting afterwards
  underflows to 0, dumping the reader to the start), and the prepend
  compensation must compare the **pre-insertion** top of the next section
  (the post-insertion top already includes the inserted height). Both are
  covered by `scroll-stability`.
- **Wheel:** the manual handler is a workaround, not redundant code. Removing
  it breaks touchpad scrolling on WebKitGTK.
- **Mobile `read_file`:** the plugin returns `number[]`; convert to
  `Uint8Array`.
- **Settings:** never delete `settings.json` during testing; use the mock
  store in tests instead.
- **Foliate patch:** `pnpm-workspace.yaml` applies
  `patches/foliate-js@0.0.0.patch`; it only changes PDF paths/spreads. Keep it
  even though PDF is unsupported, because the dependency is shared.
- **Ports:** 1420 (Tauri/Vite config) vs 1422 (frontend compose service).
- **Root ownership:** files created by container builds may be root-owned; use
  `--user root` consistently for build/typecheck commands. `make clean` /
  `make clean-build` run on the host and retry with sudo when `rm` hits
  root-owned leftovers.
- **pnpm 11+ renamed the build-script allowlist:** `onlyBuiltDependencies` in
  `ereader/pnpm-workspace.yaml` is silently ignored since pnpm 11 — the new
  key is `allowBuilds` (a map of package → boolean). Without it,
  `pnpm install` fails with `ERR_PNPM_IGNORED_BUILDS` (exit code 1) because
  `@parcel/watcher` is not approved to run its install script.
- **No commits of:** `node_modules`, `dist`, `target`, test artifacts,
  keystore files, `settings.json`.

---

## 12. Definition of done

Before reporting a change as complete:

1. `npx tsc --noEmit` is clean.
2. `pnpm build` succeeds.
3. Relevant Playwright tests pass (`pnpm test:e2e` for reader/UI changes).
4. The app was reloaded/restarted and the change was checked visually.
5. New source files (`.ts`, `.tsx`, `.scss`, `.rs`, Kotlin, Dockerfiles,
   `Makefile`, compose) have the Apache header; SCSS follows the
   per-component and mobile-breakpoint rules.
6. No PDF support was added.
7. Persistence keys were not renamed or dropped without a migration.
8. `git status` contains only intended files; do not commit build output,
   keystores or screenshots.
