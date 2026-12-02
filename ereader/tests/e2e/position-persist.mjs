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

// Per-book position persistence: open at 25%, scroll, close, reopen — the
// restored position must match the saved one.

import {
  artifacts,
  BOOK_PATH,
  checker,
  launch,
  openApp,
  stubScript,
} from "./harness.mjs";

const check = checker("POSITION PERSISTENCE");
const browser = await launch();
const page = await browser.newPage({ viewport: { width: 600, height: 800 } });
page.on("pageerror", (e) =>
  check.fail("pageerror: " + String(e.stack ?? e).slice(0, 200)),
);
await page.addInitScript(
  stubScript({ saved: { [`reading:${BOOK_PATH}`]: { fraction: 0.25 } } }),
);
await openApp(page);

const state = () =>
  page.evaluate(() => ({
    progress:
      document.querySelector(".reader-progress")?.getAttribute("value") ?? null,
    scrollTop: Math.round(
      document.querySelector(".reader-container")?.scrollTop ?? -1,
    ),
    reader: !!document.querySelector(".reader"),
  }));

// 1) open the book fresh
await page.click(".file-row");
await page.waitForSelector(".reader-container", {
  state: "attached",
  timeout: 45000,
});
await page.waitForTimeout(3000);
console.log("fresh open:", JSON.stringify(await state()));

// 2) scroll down with the wheel
const box = await page.evaluate(() => {
  const r = document.querySelector(".reader-container").getBoundingClientRect();
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
});
await page.mouse.move(box.x, box.y);
for (let k = 0; k < 30; k++) {
  await page.mouse.wheel(0, 240);
  await page.waitForTimeout(90);
}
const beforeClose = await state();
console.log("before close:", JSON.stringify(beforeClose));
const savedProgress = Number(beforeClose.progress ?? 0);
if (savedProgress <= 0) check.fail("progress did not advance");

// 3) close the book (back button)
await page.click(".back-btn");
await page.waitForSelector(".file-row", { timeout: 10000 });
await page.waitForTimeout(500);

// 4) reopen the same book
await page.click(".file-row");
await page.waitForSelector(".reader-container", {
  state: "attached",
  timeout: 45000,
});
await page.waitForTimeout(4000);
const afterReopen = await state();
console.log("after reopen:", JSON.stringify(afterReopen));

const restored = Number(afterReopen.progress ?? 0);
const ok =
  restored > 0 &&
  Math.abs(restored - savedProgress) <= Math.max(2, savedProgress * 0.35) &&
  afterReopen.scrollTop > 100;
if (!ok) {
  check.fail(`saved ${savedProgress}% -> restored ${restored}%`);
} else {
  check.ok(`saved ${savedProgress}% -> restored ${restored}%`);
}

await page.screenshot({ path: artifacts("position-reopen.png") });
await browser.close();
check.done();
