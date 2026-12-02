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

// Static server for the headless tests: serves the built app (dist/), the
// sample books and foliate-js from the repo, with an SPA fallback.

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const APP_ROOT = path.resolve(HERE, "../..");

const DIST = process.env.DIST_DIR
  ? path.resolve(process.env.DIST_DIR)
  : path.join(APP_ROOT, "dist");
const BOOKS = process.env.BOOKS_DIR
  ? path.resolve(process.env.BOOKS_DIR)
  : path.join(APP_ROOT, "Books");
const FOLIATE = path.join(APP_ROOT, "node_modules/foliate-js");

const ROOTS = [
  { prefix: "/books/", dir: BOOKS },
  { prefix: "/foliate-js/", dir: FOLIATE },
  { prefix: "/", dir: DIST },
];

const MIME = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
};

const resolveInside = (dir, relative) => {
  const file = path.resolve(dir, relative);
  return file.startsWith(dir + path.sep) ? file : null;
};

export function startServer(port = Number(process.env.PORT ?? 8123)) {
  if (!fs.existsSync(path.join(DIST, "index.html"))) {
    throw new Error(`no built app at ${DIST}; run "pnpm build" first`);
  }

  const server = http.createServer((req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, "http://x").pathname);
    for (const root of ROOTS) {
      if (!pathname.startsWith(root.prefix)) continue;
      const file = resolveInside(root.dir, pathname.slice(root.prefix.length));
      if (!file || !fs.existsSync(file) || !fs.statSync(file).isFile()) continue;
      res.writeHead(200, {
        "Content-Type": MIME[path.extname(file)] ?? "application/octet-stream",
      });
      fs.createReadStream(file).pipe(res);
      return;
    }
    // SPA fallback
    res.writeHead(200, { "Content-Type": "text/html" });
    fs.createReadStream(path.join(DIST, "index.html")).pipe(res);
  });

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      const actual = server.address().port;
      resolve({ server, port: actual, url: `http://127.0.0.1:${actual}` });
    });
  });
}

// Allow `node tests/e2e/server.mjs` for manual runs.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { url } = await startServer();
  console.log(`serving ${DIST} on ${url} (books: ${BOOKS})`);
}
