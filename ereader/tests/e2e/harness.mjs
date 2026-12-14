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
  llmDownloaded = true,
  /** platform:os|platform reply; "android" adds the mobile layout class */
  mobile = false,
} = {}) {
  const config = JSON.stringify({ folder, entries, dirs, saved, track, llmDownloaded, mobile });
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
    const callbacks = new Map();
    let callbackSeq = 0;
    window.__readDirs = [];
    window.__storeSets = [];
    window.__llmRequests = [];
    window.__llmPrepared = [];
    window.__llmCancel = 0;
    // on-device models: both are "installed" unless a test asks otherwise
    const llmDownloadedSet = new Set(cfg.llmDownloaded ? ["gemma3-1b", "gemma2-2b"] : []);
    let llmDownloading = null;
    let llmProgress = 0;
    const llmModels = [
      {
        id: "gemma3-270m",
        name: "Gemma 3 270M IT",
        description: "Tiny and quick (0.25 GB). Runs on any device; short answers, simplest quality.",
        sizeBytes: 253115424,
      },
      {
        id: "gemma3-1b",
        name: "Gemma 3 1B IT",
        description: "Fast and light (0.8 GB). Best for phones and quick help; simpler answers on difficult text.",
        sizeBytes: 806058240,
      },
      {
        id: "gemma2-2b",
        name: "Gemma 2 2B IT",
        description: "Better explanations and translations (1.7 GB), but uses more RAM and is slower on phones.",
        sizeBytes: 1708582752,
      },
    ];
    window.__clipboardWrites = [];
    window.__openedUrls = [];
    // the os plugin injects the platform synchronously before page scripts;
    // the frontend keys the mobile layout class to it
    window.__TAURI_OS_PLUGIN_INTERNALS__ = {
      platform: cfg.mobile ? "android" : "linux",
    };
    window.__TAURI_INTERNALS__ = {
      metadata: {},
      transformCallback: (cb) => {
        const id = ++callbackSeq;
        callbacks.set(id, cb);
        return id;
      },
      invoke: async (cmd, args = {}) => {
        if (cmd === "plugin:os|platform") {
          // unreachable in practice: the os plugin exposes the platform
          // synchronously via __TAURI_OS_PLUGIN_INTERNALS__ (set below)
          return cfg.mobile ? "android" : "linux";
        }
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
        if (cmd.includes("clipboard-manager")) {
          window.__clipboardWrites.push(args.data ?? args.text ?? "");
          return null;
        }
        if (cmd.includes("opener|open_url") || cmd.includes("opener|open")) {
          window.__openedUrls.push(args.path ?? args.url ?? "");
          return null;
        }
        if (cmd.includes("watch") || cmd.includes("unwatch")) return 1;
        if (cmd === "llm_status") {
          return {
            ready: llmDownloadedSet.has("gemma3-1b"),
            readyModel: llmDownloadedSet.has("gemma3-1b") ? "gemma3-1b" : null,
            loading: false,
            busy: false,
            downloading: llmDownloading != null,
            downloadModel: llmDownloading,
            downloadProgress: llmDownloading != null ? llmProgress : null,
            gpu: false,
            error: null,
            models: llmModels.map((m) => ({ ...m, downloaded: llmDownloadedSet.has(m.id) })),
          };
        }
        if (cmd === "llm_prepare") {
          window.__llmPrepared.push(args.model);
          if (!llmDownloadedSet.has(args.model)) {
            llmDownloading = args.model;
            llmProgress = 0;
            const timer = setInterval(() => {
              llmProgress = Math.min(1, llmProgress + 0.34);
              if (llmProgress >= 1) {
                clearInterval(timer);
                llmDownloadedSet.add(llmDownloading);
                llmDownloading = null;
              }
            }, 300);
          }
          return null;
        }
        if (cmd === "llm_cancel") {
          window.__llmCancel += 1;
          return null;
        }
        if (cmd === "llm_generate") {
          window.__llmRequests.push({
            action: args.action,
            text: args.text,
            targetLang: args.targetLang ?? null,
            model: args.model ?? null,
          });
          // per-channel message index: the Channel class queues anything
          // that does not arrive in exact 0..n order
          const seqs = new Map();
          const push = (ev) => {
            const ch = args.onToken;
            const id = ch?.id ?? ch?.__TAURI_CHANNEL__?.id;
            const cb = id != null ? callbacks.get(id) : null;
            const i = seqs.get(id) ?? 0;
            seqs.set(id, i + 1);
            cb?.({ index: i, message: ev });
          };
          const words = String(args.text ?? "").split(/\\s+/).filter(Boolean).slice(0, 8);
          // mimic the real backend: it streams raw tokens (leading/trailing
          // whitespace included) and sends the trimmed text in done.
          // window.__llmStubReply lets a test override the reply once (used
          // by the translation-marker guard test).
          const reply = window.__llmStubReply ?? ("\\n\\n  STUB ANSWER: " + words.join(" ") + "\\n\\n");
          window.__llmStubReply = null;
          push({ type: "status", phase: "ready" });
          for (const part of reply.split(/(?<= )/)) {
            // yield between tokens so the UI renders intermediate frames,
            // like the real streaming loop does
            await new Promise((r) => setTimeout(r, 12));
            push({ type: "token", text: part });
          }
          push({ type: "done", text: reply.trim() });
          return null;
        }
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
