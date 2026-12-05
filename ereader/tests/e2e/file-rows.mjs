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

// Each entry is two lines: the full file name on top, size and modification
// time below. The name must not be ellipsized any more (that was a single
// line), and a folder without stat data keeps a single line.

import { checker, launch, openApp, stubScript } from "./harness.mjs";

const NAME = "The_Complete_Original_Unabridged_Book_Title.epub";
const dirs = {
  "/lib": [
    { name: NAME, isDirectory: false, isFile: true, isSymlink: false },
    { name: "series", isDirectory: true, isFile: false, isSymlink: false },
  ],
};

const check = checker("FILE ROWS");
const browser = await launch("chromium");
const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
page.on("pageerror", (e) =>
  check.fail("pageerror: " + String(e.stack ?? e).slice(0, 200)),
);
await page.addInitScript(stubScript({ folder: "/lib", dirs }));
await openApp(page);

const rowOf = (name) =>
  page.evaluateHandle(
    (n) =>
      [...document.querySelectorAll(".file-row:not(.parent-row)")].find(
        (r) => r.querySelector(".file-row-name")?.textContent === n,
      ),
    name,
  );

// the file row: name on top, meta below, both inside .file-text
const file = await rowOf(NAME);
const layout = await file.evaluate((row) => {
  const name = row.querySelector(".file-row-name");
  const meta = row.querySelector(".file-row-meta");
  const nr = name?.getBoundingClientRect();
  const mr = meta?.getBoundingClientRect();
  const style = name ? getComputedStyle(name) : null;
  return {
    name: name?.textContent ?? null,
    meta: meta?.textContent ?? null,
    whiteSpace: style?.whiteSpace ?? null,
    textOverflow: style?.textOverflow ?? null,
    metaBelow: !!(nr && mr && mr.top >= nr.bottom - 0.5),
    sameLeft: !!(nr && mr && Math.abs(nr.left - mr.left) < 0.5),
    metaLast: row.lastElementChild?.classList.contains("file-text") ?? false,
  };
});
await file.dispose();

if (layout.name !== NAME) {
  check.fail(`name line: expected ${NAME}, got ${layout.name}`);
} else {
  check.ok("the full name is on the first line");
}
if (!/\d+(\.\d+)? (B|KB|MB|GB) · \d{4}\.\d{2}\.\d{2} \d{2}:\d{2}/.test(layout.meta ?? "")) {
  check.fail(`second line should be "size · date", got ${JSON.stringify(layout.meta)}`);
} else {
  check.ok(`second line is size and date: ${layout.meta}`);
}
if (!layout.metaBelow) check.fail("the meta line is not below the name");
else check.ok("the meta line sits below the name");
if (!layout.sameLeft) check.fail("the name and the meta line do not start at the same left edge");
else check.ok("name and meta are left-aligned with each other");
if (layout.whiteSpace !== "normal" || layout.textOverflow === "ellipsis") {
  check.fail(
    `the name is still clipped: white-space=${layout.whiteSpace}, text-overflow=${layout.textOverflow}`,
  );
} else {
  check.ok("the name wraps instead of being ellipsized");
}
if (!layout.metaLast) check.fail("name and meta are not grouped in .file-text");
else check.ok("name and meta share the .file-text column");

// the folder has no stat data, so it shows the name only
const folder = await rowOf("series");
const folderLines = await folder.evaluate((row) => ({
  name: row.querySelector(".file-row-name")?.textContent ?? null,
  meta: row.querySelector(".file-row-meta")?.textContent ?? null,
}));
await folder.dispose();
if (folderLines.name !== "series") {
  check.fail(`folder name: expected series, got ${folderLines.name}`);
} else if (folderLines.meta) {
  check.fail(`folder should have no meta line, got ${folderLines.meta}`);
} else {
  check.ok("a folder without stat data stays one line");
}

// every row still opens the same entry: the icon is in front, the text block
// fills the rest
const iconLeft = await page.evaluate(
  (n) => {
    const row = [...document.querySelectorAll(".file-row:not(.parent-row)")].find(
      (r) => r.querySelector(".file-row-name")?.textContent === n,
    );
    const icon = row.querySelector(".file-icon").getBoundingClientRect();
    const text = row.querySelector(".file-text").getBoundingClientRect();
    return {
      iconRight: icon.right,
      iconHeight: icon.height,
      textHeight: text.height,
      textLeft: text.left,
      textRight: text.right,
      rowRight: row.getBoundingClientRect().right,
    };
  },
  NAME,
);
if (iconLeft.textLeft < iconLeft.iconRight) {
  check.fail("the text overlaps the icon");
} else if (iconLeft.textRight > iconLeft.rowRight + 0.5) {
  check.fail("the text overflows the row");
} else {
  check.ok("icon on the left, text column on the right");
}
if (iconLeft.iconHeight < iconLeft.textHeight - 0.5) {
  check.fail(
    `the icon is shorter than the two lines: ${iconLeft.iconHeight} < ${iconLeft.textHeight}`,
  );
} else {
  check.ok("the icon spans the two-line text block");
}

// a narrow screen wraps the name instead of cutting it off; the row grows,
// the icon stays as tall as two lines
await page.setViewportSize({ width: 420, height: 700 });
const wrapped = await page.evaluate((n) => {
  const row = [...document.querySelectorAll(".file-row:not(.parent-row)")].find(
    (r) => r.querySelector(".file-row-name")?.textContent === n,
  );
  const name = row.querySelector(".file-row-name");
  const style = getComputedStyle(name);
  const line = parseFloat(style.lineHeight);
  return {
    text: name.textContent,
    height: name.getBoundingClientRect().height,
    line,
    scrollWidth: name.scrollWidth,
    clientWidth: name.clientWidth,
  };
}, NAME);
if (wrapped.text !== NAME) check.fail("a wrapped name lost characters");
else if (wrapped.height < wrapped.line * 1.5) {
  check.fail(`the long name did not wrap: ${wrapped.height}px at ${wrapped.line}px/line`);
} else if (wrapped.scrollWidth > wrapped.clientWidth + 1) {
  check.fail("the long name overflows horizontally");
} else {
  check.ok(`a narrow screen wraps the full name (${Math.round(wrapped.height / wrapped.line)} lines)`);
}

await browser.close();
check.done();
