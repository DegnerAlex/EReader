// Copyright 2026 Alex Degner (alex@ergofox.me)
//
// Licensed under the Apache License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
//     http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.

// Runs the whole headless suite: starts a static server for the built app
// on an ephemeral port and executes each test in its own process, so a
// crash in one browser does not take down the rest.

import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { startServer } from "./server.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));

// Reader tests run on WebKit (the desktop engine); UI-only tests run on
// Chromium, and the engine switch is verified on both.
const CASES = [
  { file: "nav-check.mjs", browser: "chromium" },
  { file: "sort-check.mjs", browser: "chromium" },
  { file: "file-tooltip.mjs", browser: "chromium" },
  { file: "file-rows.mjs", browser: "chromium" },
  { file: "topbar-style.mjs", browser: "chromium" },
  { file: "reading-background.mjs", browser: "chromium" },
  { file: "splash-check.mjs", browser: "chromium" },
  { file: "mobile-toolbar.mjs", browser: "webkit" },
  { file: "ai-selection.mjs", browser: "webkit" },
  { file: "model-picker.mjs", browser: "webkit" },
  { file: "scroll-check.mjs", browser: "webkit" },
  { file: "deep-walk.mjs", browser: "webkit" },
  { file: "scroll-stability.mjs", browser: "webkit" },
  { file: "internal-links.mjs", browser: "webkit" },
  { file: "position-persist.mjs", browser: "webkit" },
  { file: "translation-marker.mjs", browser: "webkit" },
  { file: "refactor-check.mjs", browser: "webkit" },
  { file: "refactor-check.mjs", browser: "chromium" },
];

const { server, url } = await startServer(0);
console.log(`serving the built app on ${url}`);

let failed = 0;
for (const { file, browser } of CASES) {
  console.log(`\n── ${file} (${browser})`);
  const code = await new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(HERE, file)], {
      stdio: "inherit",
      env: { ...process.env, BASE_URL: url, BROWSER: browser },
    });
    child.on("exit", (value) => resolve(value ?? 1));
  });
  if (code !== 0) failed += 1;
}

server.close();
if (failed) console.log(`\nE2E FAILED (${failed}/${CASES.length})`);
else console.log(`\nE2E PASSED (${CASES.length}/${CASES.length})`);
process.exitCode = failed ? 1 : 0;
