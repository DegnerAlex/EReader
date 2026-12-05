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

// The sort buttons must re-sort the list immediately. In preact,
// `setState` only writes `_nextState` — `this.state` is refreshed by the
// next render — so reading it right after a `setState` sorted by the
// previous key and the list lagged one click behind the label.

import { checker, launch, openApp, stubScript } from "./harness.mjs";

const dirs = {
  "/lib": [
    { name: "zebra.epub", isDirectory: false, isFile: true, isSymlink: false },
    { name: "alpha.epub", isDirectory: false, isFile: true, isSymlink: false },
    { name: "middle.epub", isDirectory: false, isFile: true, isSymlink: false },
  ],
};

const check = checker("SORT BUTTON");
const browser = await launch("chromium");
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
page.on("pageerror", (e) =>
  check.fail("pageerror: " + String(e.stack ?? e).slice(0, 200)),
);
await page.addInitScript(stubScript({ folder: "/lib", dirs, track: true }));
await openApp(page);
await page.waitForSelector(".file-row", { timeout: 15000 });

const names = () =>
  page.$$eval(".file-row .file-row-name", (els) =>
    els.map((e) => e.textContent).filter((n) => n !== ".."),
  );
const label = (n) =>
  page.$eval(
    `.sort-slot .button:nth-child(${n})`,
    (el) => el.getAttribute("title"),
  );

const expect = async (what, want) => {
  const got = await names();
  if (got.join(",") !== want) {
    check.fail(`${what}: expected ${want}, got ${got.join(",")}`);
  } else {
    check.ok(`${what}: ${got.join(",")}`);
  }
};

// the default sort is by name ascending
await expect("initial", "alpha.epub,middle.epub,zebra.epub");

// first click on "Name": descending, and the list must follow at once
await page.click(".sort-slot .button:nth-child(1)");
await page.waitForTimeout(250);
await expect("name descending", "zebra.epub,middle.epub,alpha.epub");
if ((await label(1)) !== "Sorted by name, descending") {
  check.fail("wrong label after the first click: " + (await label(1)));
} else {
  check.ok("label says descending");
}

// second click: off (falls back to ascending)
await page.click(".sort-slot .button:nth-child(1)");
await page.waitForTimeout(250);
await expect("name off (ascending)", "alpha.epub,middle.epub,zebra.epub");

// "Modified" sorts by date; the stub has no mtime, so the order is the
// input order — the point is that the list changes when the key changes
await page.click(".sort-slot .button:nth-child(2)");
await page.waitForTimeout(250);
if ((await label(2)) !== "Sorted by date, oldest first") {
  check.fail("wrong date label: " + (await label(2)));
} else {
  check.ok("label says date ascending");
}

// and the name sort must be off now (the two sorts are exclusive)
if ((await label(1)) !== "Sort by name") {
  check.fail("name sort should be off after using the date sort");
} else {
  check.ok("name sort reset to off");
}

await browser.close();
check.done();
