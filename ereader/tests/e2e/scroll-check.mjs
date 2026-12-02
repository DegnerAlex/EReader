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

// Seamless engine: real wheel input must scroll the container and advance
// the footer progress. Guards the manual wheel -> scrollTop handler.

import {
  artifacts,
  BOOK_PATH,
  checker,
  launch,
  openApp,
  stubScript,
} from "./harness.mjs";

const check = checker("SCROLL CHECK");
const browser = await launch();
const page = await browser.newPage({ viewport: { width: 600, height: 800 } });
page.on("pageerror", (e) =>
  check.fail("pageerror: " + String(e.stack ?? e).slice(0, 200)),
);
await page.addInitScript(
  stubScript({ saved: { [`reading:${BOOK_PATH}`]: { fraction: 0.02 } } }),
);
await openApp(page);
await page.click(".file-row");
await page.waitForSelector(".reader-container", {
  state: "attached",
  timeout: 45000,
});
await page.waitForTimeout(4000);

const state = () =>
  page.evaluate(() => ({
    scrollTop: Math.round(
      document.querySelector(".reader-container").scrollTop,
    ),
    scrollH: document.querySelector(".reader-container").scrollHeight,
    progress:
      document.querySelector(".reader-progress")?.getAttribute("value") ?? null,
    rendered: [...document.querySelectorAll(".seamless-section")]
      .map((el) => el.dataset.index)
      .join(","),
  }));

const start = await state();
console.log("start:", JSON.stringify(start));

const box = await page.evaluate(() => {
  const r = document.querySelector(".reader-container").getBoundingClientRect();
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
});
await page.mouse.move(box.x, box.y);
for (let k = 0; k < 24; k++) {
  await page.mouse.wheel(0, 240);
  await page.waitForTimeout(150);
  if (k % 3 === 2) console.log("tick", k, JSON.stringify(await state()));
}

const end = await state();
console.log("end:", JSON.stringify(end));
if (end.scrollTop <= start.scrollTop) {
  check.fail(`wheel did not scroll: ${start.scrollTop} -> ${end.scrollTop}`);
} else {
  check.ok(`wheel scrolled ${start.scrollTop} -> ${end.scrollTop}`);
}
if (Number(end.progress) < Number(start.progress)) {
  check.fail(`progress went backwards: ${start.progress} -> ${end.progress}`);
} else {
  check.ok(`progress ${start.progress} -> ${end.progress}`);
}
if (Number(end.progress) <= 2) check.fail("progress did not advance at all");

await page.screenshot({ path: artifacts("scroll-check.png") });
await browser.close();
check.done();
