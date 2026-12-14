# Frontend tests

Headless Playwright tests for the reading UI. They run against the **built**
app (`dist/`) served by a tiny static server, and replace the Tauri backend
with an in-page stub, so neither Rust nor a display server is required.

## Requirements

- `dist/` built with `pnpm build`
- the sample book `Books/Lee_Child_-Jack_Reacher_01_-_Killing_Floor_v5_0.epub`
- Playwright browsers (`chromium` and `webkit`)

```sh
pnpm install
pnpm exec playwright install chromium webkit
pnpm build
pnpm test:e2e
```

In the dev container `Books/` is the mounted host library, so the sample book
must exist there. Point the tests elsewhere with `BOOKS_DIR=/path/to/books`.

## Running a single test

Start the server, then run a test with the server URL:

```sh
node tests/e2e/server.mjs &
BASE_URL=http://127.0.0.1:8123 BROWSER=webkit node tests/e2e/refactor-check.mjs
```

`run-all.mjs` starts its own server on an ephemeral port, so no manual setup
is needed for the full suite.

## What is covered

| test | browser | checks |
| --- | --- | --- |
| `nav-check.mjs` | Chromium | folder navigation stays inside the library root, `..` visibility, no store drift |
| `sort-check.mjs` | Chromium | the sort buttons re-sort the list immediately (the label and the order never disagree) |
| `file-tooltip.mjs` | Chromium | a long press on a row shows the full file name, stays inside a narrow viewport, cancels on a drag and does not open the book |
| `file-rows.mjs` | Chromium | every entry is two lines: the full name wraps above size and modification time |
| `topbar-style.mjs` | Chromium | both top bars paint `--md-color-panel-top` (library, reader, mobile palette) |
| `reading-background.mjs` | Chromium | the background swatches repaint both engines; "Panel color" is the panel gray on desktop and the tinted `--md-surface` on mobile |
| `splash-check.mjs` | Chromium | static splash renders before JS and is dismissed after mount |
| `mobile-toolbar.mjs` | WebKit | gear keeps the back button's inset on the right in both mobile orientations |
| `ai-selection.mjs` | WebKit | selection pops the AI menu (in-window placement, streaming panel, translate language chips) |
| `model-picker.mjs` | WebKit | first-start model prompt, descriptions, download progress, persisted choice, toolbar switcher |
| `scroll-check.mjs` | WebKit | wheel input scrolls the seamless engine, progress moves forward |
| `deep-walk.mjs` | WebKit | scrolling deep into chapters and back, monotonic progress, no stalls |
| `scroll-stability.mjs` | WebKit | long fast scroll from the middle of the book: windowing never resets the position to 0 |
| `internal-links.mjs` | WebKit | cross-section links keep their target and navigate, the namespaced ids stay unique |
| `position-persist.mjs` | WebKit | per-book position survives close/reopen |
| `translation-marker.mjs` | WebKit | a self-translation block appended by the model is cut off at the marker, the panel keeps the answer |
| `refactor-check.mjs` | WebKit + Chromium | engine switch, position carry-over, arrow-key paging, TOC jump |

## Environment

| variable | default | meaning |
| --- | --- | --- |
| `BASE_URL` | `http://127.0.0.1:8123` | app under test |
| `BROWSER` | `webkit` | `webkit` or `chromium` |
| `BOOKS_DIR` | `../Books` | directory served as `/books/` |
| `DIST_DIR` | `../dist` | built app served as `/` |
| `PORT` | `8123` | port for a standalone `server.mjs` |
| `PLAYWRIGHT_BROWSERS_PATH` | Playwright default | where browsers are installed |

Screenshots are written to `tests/e2e/artifacts/` (gitignored).

## Notes

- The paginator's footer percentage is rounded to whole numbers, so it is 0%
  for the first page. Paginated assertions use foliate's own `page`, `pages`
  and section counters instead.
- A `documentElement is null` error during engine teardown is foliate noise
  from a pending `fonts.ready` callback; it is filtered by `refactor-check`.
