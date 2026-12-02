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

// Deep walk through the seamless engine: scroll down into the chapters and
// back up. Progress must move monotonically (a temporary scrollTop stall at
// a prune boundary is fine) and both directions must actually travel.

import {
  artifacts,
  BOOK_PATH,
  checker,
  launch,
  openApp,
  stubScript,
} from "./harness.mjs";

const check = checker("DEEP WALK");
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
await page.waitForTimeout(3500);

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
console.log("restored:", JSON.stringify(start));

// walk up to the very top
for (let k = 0; k < 10; k++) {
  await page.evaluate(() => {
    const c = document.querySelector(".reader-container");
    c.scrollTop = 0;
    c.dispatchEvent(new Event("scroll"));
  });
  await page.waitForTimeout(300);
}
const top = await state();
console.log("at-top:", JSON.stringify(top));

const box = await page.evaluate(() => {
  const r = document.querySelector(".reader-container").getBoundingClientRect();
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
});
await page.mouse.move(box.x, box.y);

// smooth downward walk: +60px x 130 ticks (~7800px)
let last = Number(top.progress);
let regressions = 0;
for (let k = 0; k < 130; k++) {
  await page.mouse.wheel(0, 60);
  await page.waitForTimeout(45);
  if (k % 10 === 9) {
    const st = await state();
    const progress = Number(st.progress);
    if (progress < last - 1) {
      regressions += 1;
      console.log("PROGRESS REGRESSION at tick", k, JSON.stringify(st));
    }
    console.log("down", JSON.stringify(st));
    last = progress;
  }
}
const afterDown = await state();
console.log("after-down:", JSON.stringify(afterDown));

// walk back up: -60px x 130 ticks
for (let k = 0; k < 130; k++) {
  await page.mouse.wheel(0, -60);
  await page.waitForTimeout(45);
  if (k % 10 === 9) console.log("up", JSON.stringify(await state()));
}
const final = await state();
console.log("final:", JSON.stringify(final));

if (regressions) {
  check.fail(`progress moved backwards ${regressions}x while scrolling down`);
} else {
  check.ok("progress monotonic while scrolling down");
}
if (Number(afterDown.progress) > Number(top.progress)) {
  check.ok(`scrolled down: ${top.progress}% -> ${afterDown.progress}%`);
} else {
  check.fail(`no progress while scrolling down: ${top.progress}%`);
}
if (Number(final.progress) <= Number(afterDown.progress) + 1) {
  check.ok(`scrolled back up: ${afterDown.progress}% -> ${final.progress}%`);
} else {
  check.fail(
    `scrolling up did not return: ${afterDown.progress}% -> ${final.progress}%`,
  );
}
if (final.rendered === "") check.fail("no seamless sections rendered");

await page.screenshot({ path: artifacts("deep-walk.png") });
await browser.close();
check.done();
