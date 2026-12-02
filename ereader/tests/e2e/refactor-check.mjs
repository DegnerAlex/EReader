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

// Reader refactor: engine switch (seamless <-> paginated), position
// carry-over, keyboard page turns and TOC jumps.
//
// Note on metrics: the footer percent is rounded to whole numbers, so it is
// useless for paginated mode (first page = 0%, one page ~0.2%). Paginated
// assertions therefore use foliate's own page/page-count/section counters.

import {
  BOOK_PATH,
  BROWSER,
  checker,
  launch,
  openApp,
  stubScript,
} from "./harness.mjs";

const check = checker(`REFACTOR CHECK [${BROWSER}]`);
const browser = await launch();
const page = await browser.newPage({ viewport: { width: 600, height: 800 } });
page.on("pageerror", (e) => {
  const text = String(e.stack ?? e);
  // teardown race inside foliate-js: a pending fonts.ready callback expands
  // an already removed iframe. Only noise, the view is gone by then.
  if (/documentElement/.test(text)) {
    console.log("[teardown-noise]", text.split("\n")[0].slice(0, 120));
    return;
  }
  check.fail("pageerror: " + text.slice(0, 200));
});
page.on("console", (m) => {
  if (m.type() === "error") {
    console.log("[console.error]", m.text().slice(0, 200));
  }
});

await page.addInitScript(
  stubScript({ saved: { [`reading:${BOOK_PATH}`]: { fraction: 0.02 } } }),
);
await openApp(page);
await page.click(".file-row");
await page.waitForSelector(".seamless-section", { timeout: 45000 });
await page.waitForTimeout(3000);

const snapshot = () =>
  page.evaluate(() => {
    const container = document.querySelector(".reader-container");
    const view = document.querySelector("foliate-view");
    const renderer = view?.renderer;
    let contents = [];
    try {
      contents = renderer?.getContents?.() ?? [];
    } catch {
      contents = [];
    }
    let pages = null;
    let page = null;
    try {
      pages = renderer?.pages ?? null;
    } catch {
      pages = null;
    }
    try {
      page = renderer?.page ?? null;
    } catch {
      page = null;
    }
    return {
      scrollTop: Math.round(container?.scrollTop ?? -1),
      sections: document.querySelectorAll(".seamless-section").length,
      foliate: document.querySelectorAll("foliate-view").length,
      pages,
      page,
      section: contents[0]?.index ?? null,
      docOk: !!contents[0]?.doc?.documentElement,
      progress: Number(
        document.querySelector(".reader-progress")?.getAttribute("value") ?? -1,
      ),
    };
  });

const waitPaginatorReady = () =>
  page.waitForFunction(
    () => {
      const view = document.querySelector("foliate-view");
      const renderer = view?.renderer;
      try {
        const contents = renderer?.getContents?.() ?? [];
        return !!(renderer?.pages > 0 && contents[0]?.doc?.documentElement);
      } catch {
        return false;
      }
    },
    undefined,
    { timeout: 30000 },
  );

// 1. start in the seamless engine at the saved 2%
const s0 = await snapshot();
console.log("start:", JSON.stringify(s0));
if (s0.sections < 1) check.fail("no seamless sections");
if (s0.foliate !== 0) check.fail("foliate view mounted in scrolled mode");
if (Math.abs(s0.progress - 2) > 1) {
  check.fail(`saved position not restored: ${s0.progress}%`);
}

// 2. switch to the paginator
await page.click(".gear-btn");
await page.waitForSelector(".flow-btn", { timeout: 5000 });
await page.click(".flow-btn");
await page.waitForSelector("foliate-view", { timeout: 30000 });
await waitPaginatorReady();
// goToFraction() loads the target section asynchronously; wait until the
// footer reflects the carried-over position instead of guessing a delay
await page
  .waitForFunction(
    (prev) =>
      Math.abs(
        Number(
          document.querySelector(".reader-progress")?.getAttribute("value") ??
            0,
        ) - prev,
      ) <= 1,
    s0.progress,
    { timeout: 20000 },
  )
  .catch(() => {});
await page.waitForTimeout(500);
const s1 = await snapshot();
console.log("paginated:", JSON.stringify(s1));
if (s1.foliate !== 1) check.fail("foliate view missing after switch");
if (s1.sections !== 0) {
  check.fail("seamless sections still present in paginated mode");
}
if (!s1.docOk) check.fail("paginator document is not ready");
if (Math.abs(s1.progress - s0.progress) > 1) {
  check.fail(
    `position not carried into paginated mode: ${s0.progress}% -> ${s1.progress}%`,
  );
}

// 3. keyboard navigation must turn pages
await page.keyboard.press("ArrowRight");
await page.waitForTimeout(1200);
const s2 = await snapshot();
console.log("after ArrowRight:", JSON.stringify(s2));
if (s2.page === s1.page && s2.section === s1.section) {
  check.fail(
    `ArrowRight did not turn a page (page ${s1.page}, section ${s1.section})`,
  );
}
await page.keyboard.press("ArrowLeft");
await page.waitForTimeout(1200);
const s3 = await snapshot();
console.log("after ArrowLeft:", JSON.stringify(s3));
if (s3.page !== s1.page || s3.section !== s1.section) {
  check.fail(
    `ArrowLeft did not go back (expected page ${s1.page}/section ${s1.section}, got ${s3.page}/${s3.section})`,
  );
}

// 4. back to the seamless engine: position must survive
await page.click(".flow-btn");
await page.waitForSelector(".seamless-section", { timeout: 30000 });
await page.waitForTimeout(2500);
const s4 = await snapshot();
console.log("back to scrolled:", JSON.stringify(s4));
if (s4.foliate !== 0) check.fail("foliate view still mounted after switching back");
if (s4.sections < 1) check.fail("seamless sections missing after switching back");
if (Math.abs(s4.progress - s3.progress) > 1) {
  check.fail(
    `position not carried back: paginated ${s3.progress}% -> scrolled ${s4.progress}%`,
  );
}

// 5. TOC jump in the seamless engine
await page.click(".toc-toggle");
await page.waitForSelector(".toc-panel .menu-list li", { timeout: 5000 });
const items = await page.$$(".toc-panel .menu-list li");
if (items.length < 5) check.fail("unexpected TOC length: " + items.length);
await items[Math.min(8, items.length - 1)].click();
await page.waitForTimeout(2500);
const s5 = await snapshot();
console.log("after TOC jump:", JSON.stringify(s5));
if (s5.progress <= s4.progress + 1) {
  check.fail(`TOC jump did not advance: ${s4.progress}% -> ${s5.progress}%`);
}
if (s5.sections < 1) check.fail("no sections after TOC jump");

await browser.close();
check.done();
