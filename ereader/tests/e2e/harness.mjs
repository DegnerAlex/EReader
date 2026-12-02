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

// Shared plumbing for the headless frontend tests: a mocked Tauri backend
// (plugin-store + fs + watch), browser launch helpers and the common
// ok:/FAIL: reporter.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, webkit } from "playwright";

export const BOOK = "Lee_Child_-Jack_Reacher_01_-_Killing_Floor_v5_0.epub";
export const BOOK_PATH = "/books/" + BOOK;
export const BASE_URL = process.env.BASE_URL ?? "http://127.0.0.1:8123";
export const BROWSER = process.env.BROWSER ?? "webkit";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ARTIFACTS_DIR = path.join(HERE, "artifacts");

export const bookEntry = {
  name: BOOK,
  isDirectory: false,
  isFile: true,
  isSymlink: false,
};

// In-page stand-in for the Tauri backend. `saved` seeds the plugin-store
// (keys are exactly what settings.ts reads), `dirs` maps read_dir paths to
// entries, `track` records store writes and read_dir calls for assertions.
export function stubScript({
  folder = "/books",
  entries = [bookEntry],
  dirs = null,
  saved = {},
  track = false,
} = {}) {
  const config = JSON.stringify({ folder, entries, dirs, saved, track });
  return `(() => {
    const cfg = ${config};
    const initial = new Map([
      ["folder", cfg.folder],
      ["textScale", 1],
      ["lineHeight", 1.6],
      ["readingBackground", "#ffffff"],
      ["tocOpen", false],
      ...Object.entries(cfg.saved),
    ]);
    const stores = new Map();
    window.__readDirs = [];
    window.__storeSets = [];
    window.__TAURI_INTERNALS__ = {
      metadata: {},
      transformCallback: () => 1,
      invoke: async (cmd, args = {}) => {
        if (cmd.includes("store|load")) {
          const rid = 100;
          stores.set(rid, new Map(initial));
          return rid;
        }
        if (cmd.includes("store|get")) {
          const s = stores.get(args.rid);
          const v = s?.get(args.key);
          return [v ?? null, v !== undefined];
        }
        if (cmd.includes("store|set") || cmd.includes("store|save")) {
          stores.get(args.rid)?.set(args.key, args.value);
          if (cfg.track) window.__storeSets.push([args.key, args.value]);
          return null;
        }
        if (cmd.includes("read_dir")) {
          window.__readDirs.push(args.path);
          if (cfg.dirs) return cfg.dirs[args.path] ?? [];
          return cfg.entries;
        }
        if (cmd.includes("|stat")) {
          return {
            isDirectory: false, isFile: true, isSymlink: false,
            size: 602810, mtime: "2026-08-28T18:35:00Z",
          };
        }
        if (cmd.includes("read_file")) {
          const name = String(args.path).split("/").pop();
          const resp = await fetch("/books/" + encodeURIComponent(name));
          const buf = await resp.arrayBuffer();
          return new Uint8Array(buf);
        }
        if (cmd.includes("watch") || cmd.includes("unwatch")) return 1;
        return null;
      },
    };
  })();`;
}

export async function launch(name = BROWSER) {
  const driver = name === "chromium" ? chromium : webkit;
  return driver.launch();
}

export function artifacts(name) {
  fs.mkdirSync(ARTIFACTS_DIR, { recursive: true });
  return path.join(ARTIFACTS_DIR, name);
}

export async function openApp(page, { timeout = 20000 } = {}) {
  await page.goto(BASE_URL, { waitUntil: "load" });
  await page.waitForSelector(".file-row", { timeout });
}

// Collects failures, prints the usual ok:/FAIL: lines and sets the exit
// code. Every test ends with `checker.done()`.
export function checker(label) {
  let failures = 0;
  return {
    fail: (message) => {
      failures += 1;
      console.log("FAIL:", message);
    },
    ok: (message) => console.log("ok:", message),
    done: () => {
      if (failures) console.log(`${label} FAILED (${failures})`);
      else console.log(`${label} PASSED`);
      process.exitCode = failures ? 1 : 0;
      return failures;
    },
  };
}
