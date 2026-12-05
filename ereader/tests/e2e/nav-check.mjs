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

// Folder navigation stays inside the library root: no ".." at the root,
// ".." inside a subfolder, and no read_dir or store write outside /lib.

import { checker, launch, openApp, stubScript } from "./harness.mjs";

const dirs = {
  "/lib": [
    { name: "sub", isDirectory: true, isFile: false, isSymlink: false },
    {
      name: "root-book.epub",
      isDirectory: false,
      isFile: true,
      isSymlink: false,
    },
  ],
  "/lib/sub": [
    {
      name: "deep-book.epub",
      isDirectory: false,
      isFile: true,
      isSymlink: false,
    },
  ],
};

const check = checker("NAV CHECK");
const browser = await launch("chromium");
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
page.on("pageerror", (e) =>
  check.fail("pageerror: " + String(e.stack ?? e).slice(0, 200)),
);
await page.addInitScript(
  stubScript({ folder: "/lib", dirs, track: true }),
);
await openApp(page);

// 1) at the root: no ".." row, two entries visible
await page.waitForSelector(".file-row", { timeout: 15000 });
const names0 = await page.$$eval(".file-row .file-row-name", (els) =>
  els.map((e) => e.textContent),
);
const bookOnly = names0.filter((n) => n !== "..");
const parentRows0 = await page.$$eval(".parent-row", (els) => els.length);
if (bookOnly.join(",") !== "sub,root-book.epub") {
  check.fail("root list wrong: " + bookOnly.join(","));
} else {
  check.ok("root list: " + bookOnly.join(","));
}
if (parentRows0 !== 0) check.fail("'..' row visible at root");
else check.ok("no '..' row at root");

// 2) descend into "sub"
await page.click(".file-row:first-child");
await page
  .waitForFunction(
    () =>
      [...document.querySelectorAll(".file-row .file-row-name")].some(
        (e) => e.textContent === "deep-book.epub",
      ),
    { timeout: 5000 },
  )
  .catch(() => {});
const names1 = await page.$$eval(".file-row .file-row-name", (els) =>
  els.map((e) => e.textContent).filter((n) => n !== ".."),
);
if (names1.join(",") !== "deep-book.epub") {
  check.fail("sub list wrong: " + names1.join(","));
} else {
  check.ok("descended: " + names1.join(","));
}

// 3) ".." row present and works
const parentRows1 = await page.$$eval(".parent-row", (els) => els.length);
if (parentRows1 !== 1) {
  check.fail("'..' row missing inside subfolder");
} else {
  check.ok("'..' row present inside subfolder");
  await page.click(".parent-row");
  await page
    .waitForFunction(
      () =>
        [...document.querySelectorAll(".file-row .file-row-name")].some(
          (e) => e.textContent === "root-book.epub",
        ),
      { timeout: 5000 },
    )
    .catch(() => {});
  const names2 = await page.$$eval(".file-row .file-row-name", (els) =>
    els.map((e) => e.textContent).filter((n) => n !== ".."),
  );
  if (!names2.includes("root-book.epub")) {
    check.fail("going up failed: " + names2.join(","));
  } else {
    check.ok("went up to the root: " + names2.join(","));
  }
  const parentRows2 = await page.$$eval(".parent-row", (els) => els.length);
  if (parentRows2 !== 0) check.fail("'..' row still visible at root");
  else check.ok("'..' hidden again at root");
}

// 4) read_dir never called outside /lib
const readDirs = await page.evaluate(() => window.__readDirs);
const outside = readDirs.filter((p) => !p.startsWith("/lib"));
if (outside.length) check.fail("read_dir outside root: " + outside.join(", "));
else check.ok("all read_dir calls inside the root: " + readDirs.join(", "));

// 5) navigation must not overwrite the saved library root
const folderSets = await page.evaluate(() =>
  (window.__storeSets ?? [])
    .filter(([key]) => key === "folder")
    .map(([, value]) => value),
);
const drifted = folderSets.filter((v) => v !== "/lib");
if (drifted.length) check.fail("folder drifted in store: " + drifted.join(", "));
else check.ok(`store keeps the picked root (${folderSets.length} writes)`);

await browser.close();
check.done();
