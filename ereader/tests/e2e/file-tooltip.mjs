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

// A long press on a file row shows the full file name in a tooltip: the row
// ellipsizes it, and on a touch screen there is no hover title. The press must
// cancel on movement (that is a scroll), must not open the book on release,
// and the bubble must stay inside a narrow viewport.

import { checker, launch, openApp, stubScript } from "./harness.mjs";

const LONG =
  "The_Extraordinarily_Long_Book_Title_That_Will_Never_Fit_In_A_Phone_List_Row_v2.epub";
const SHORT = "short.epub";

const dirs = {
  "/lib": [
    { name: LONG, isDirectory: false, isFile: true, isSymlink: false },
    { name: SHORT, isDirectory: false, isFile: true, isSymlink: false },
  ],
};

const check = checker("FILE TOOLTIP");
const browser = await launch("chromium");
const page = await browser.newPage({ viewport: { width: 360, height: 640 } });
page.on("pageerror", (e) =>
  check.fail("pageerror: " + String(e.stack ?? e).slice(0, 200)),
);
// the touch long press runs on a mobile platform: the stub reports
// "android", so the mobile row styles (no text selection/callout) apply
await page.addInitScript(stubScript({ folder: "/lib", dirs, mobile: true }));
await openApp(page);

// pointer events are synthesised with pointerType "touch": the handler only
// starts a long press for touch/pen, the mouse keeps the native title tooltip
const pointer = (type, dx = 0, dy = 0) =>
  page.evaluate(
    ({ name, type, dx, dy }) => {
      const row = [...document.querySelectorAll(".file-row")].find(
        (r) => r.querySelector(".file-row-name")?.textContent === name,
      );
      const rect = row.getBoundingClientRect();
      row.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          cancelable: true,
          pointerId: 7,
          pointerType: "touch",
          isPrimary: true,
          button: 0,
          buttons: type === "pointerup" ? 0 : 1,
          clientX: rect.left + 20 + dx,
          clientY: rect.top + rect.height / 2 + dy,
        }),
      );
    },
    { name: LONG, type, dx, dy },
  );

const tipText = () =>
  page
    .$eval(".file-tooltip", (el) => el.textContent)
    .catch(() => null);

// 1. the row carries the full name as its desktop hover title
const title = await page.evaluate((name) => {
  const row = [...document.querySelectorAll(".file-row")].find(
    (r) => r.querySelector(".file-row-name")?.textContent === name,
  );
  return row?.getAttribute("title") ?? null;
}, LONG);
if (title !== LONG) check.fail(`row title: expected ${LONG}, got ${title}`);
else check.ok("row title carries the full name");

// 2. a short press does nothing yet
await pointer("pointerdown");
await page.waitForTimeout(200);
if (await page.$(".file-tooltip")) check.fail("tooltip shown on a short press");
else check.ok("no tooltip before the long-press threshold");
await pointer("pointerup");

// 3. hold for 600 ms: the tooltip appears with the untruncated name
await pointer("pointerdown");
await page.waitForTimeout(650);
if ((await tipText()) !== LONG) {
  check.fail(`tooltip text: expected ${LONG}, got ${await tipText()}`);
} else {
  check.ok("long press shows the full name");
}

// 4. it stays inside the narrow viewport
const box = await page.$eval(".file-tooltip", (el) => {
  const r = el.getBoundingClientRect();
  return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
});
if (box.left < -0.5 || box.right > 360.5) {
  check.fail(`tooltip overflows horizontally: ${JSON.stringify(box)}`);
} else if (box.top < -0.5 || box.bottom > 640.5) {
  check.fail(`tooltip overflows vertically: ${JSON.stringify(box)}`);
} else {
  check.ok("tooltip is clamped into the viewport");
}

// 5. releasing after a long press must not open the book, the tooltip stays
await pointer("pointerup");
await page.evaluate(() => {
  const row = [...document.querySelectorAll(".file-row")].find(
    (r) => r.querySelector(".file-row-name")?.textContent?.endsWith("_v2.epub"),
  );
  row.click();
});
await page.waitForTimeout(300);
if (await page.$(".reader-container")) check.fail("the long press opened the book");
else check.ok("release after a long press does not open the book");
if (!(await page.$(".file-tooltip"))) check.fail("tooltip vanished on release");
else check.ok("tooltip survives the release");

// 6. it dismisses itself after a moment
await page.waitForTimeout(2800);
if (await page.$(".file-tooltip")) check.fail("tooltip did not dismiss itself");
else check.ok("tooltip dismisses itself");

// 7. a tap elsewhere dismisses it at once
await pointer("pointerdown");
await page.waitForTimeout(650);
await page.evaluate(() => {
  document.body.dispatchEvent(
    new PointerEvent("pointerdown", { bubbles: true, pointerType: "touch" }),
  );
});
await page.waitForTimeout(100);
if (await page.$(".file-tooltip")) check.fail("a tap elsewhere did not dismiss it");
else check.ok("a tap elsewhere dismisses the tooltip");

// 8. moving the finger cancels the press: that is a scroll, not a long press
await pointer("pointerdown");
await pointer("pointermove", 0, 40);
await page.waitForTimeout(700);
if (await page.$(".file-tooltip")) check.fail("tooltip shown after a drag");
else check.ok("a drag cancels the long press");
await pointer("pointerup");

await browser.close();
check.done();
