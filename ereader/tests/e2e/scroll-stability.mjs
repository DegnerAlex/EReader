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

// Long fast scroll from deep inside the book: windowing maintenance
// (pruning above / prepending above) must never collapse scrollTop to 0 —
// a prune used to subtract from the browser-clamped scrollTop and dump the
// reader back to the start of the book.

import {
  artifacts,
  BOOK_PATH,
  checker,
  launch,
  openApp,
  stubScript,
} from "./harness.mjs";

const check = checker("SCROLL STABILITY");
const browser = await launch();
const page = await browser.newPage({ viewport: { width: 600, height: 800 } });
page.on("pageerror", (e) =>
  check.fail("pageerror: " + String(e.stack ?? e).slice(0, 200)),
);
await page.addInitScript(
  stubScript({ saved: { [`reading:${BOOK_PATH}`]: { fraction: 0.5 } } }),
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
    progress: Number(
      document.querySelector(".reader-progress")?.getAttribute("value") ?? -1,
    ),
  }));

const box = await page.evaluate(() => {
  const r = document.querySelector(".reader-container").getBoundingClientRect();
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
});
await page.mouse.move(box.x, box.y);

const start = await state();
console.log("start:", JSON.stringify(start));

// fast downward walk far past the first prune boundaries
let prev = start;
let regressions = 0;
for (let k = 0; k < 330; k++) {
  await page.mouse.wheel(0, 90);
  await page.waitForTimeout(18);
  if (k % 5 === 4) {
    const st = await state();
    if (st.scrollTop === 0 && prev.scrollTop > 2000) {
      regressions += 1;
      console.log("SCROLL RESET at tick", k, "prev", JSON.stringify(prev), "now", JSON.stringify(st));
    }
    if (prev.progress > 5 && st.progress < prev.progress - 5) {
      regressions += 1;
      console.log("PROGRESS REGRESSION at tick", k, "prev", JSON.stringify(prev), "now", JSON.stringify(st));
    }
    prev = st;
  }
}
const afterDown = await state();
console.log("after-down:", JSON.stringify(afterDown));

// and back up again the same way
for (let k = 0; k < 260; k++) {
  await page.mouse.wheel(0, -90);
  await page.waitForTimeout(18);
  if (k % 5 === 4) {
    const st = await state();
    if (st.scrollTop === 0 && prev.scrollTop > 2000) {
      regressions += 1;
      console.log("SCROLL RESET at tick", k, "prev", JSON.stringify(prev), "now", JSON.stringify(st));
    }
    prev = st;
  }
}
const afterUp = await state();
console.log("after-up:", JSON.stringify(afterUp));

if (regressions) {
  check.fail(`windowing reset the position ${regressions}x while scrolling`);
} else {
  check.ok("no position reset during a long fast scroll");
}
if (afterDown.progress > start.progress + 5) {
  check.ok(`scrolled down: ${start.progress}% -> ${afterDown.progress}%`);
} else {
  check.fail(`no downward progress: ${JSON.stringify(afterDown)}`);
}
if (afterUp.progress <= afterDown.progress - 3) {
  check.ok(`scrolled back up: ${afterDown.progress}% -> ${afterUp.progress}%`);
} else {
  check.fail(`upward scroll did not travel: ${JSON.stringify(afterUp)}`);
}

await page.screenshot({ path: artifacts("scroll-stability.png") });
await browser.close();
check.done();
