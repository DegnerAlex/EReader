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

// Internal links in the seamless engine: a link to another section file
// must keep its target. The link rewriting used to drop the file name of
// "chapter2.xhtml#intro", turning it into a fragment of the current
// section, and a link without a fragment was resolved against the OPF root
// instead of the section it lives in.

import { BOOK_PATH, checker, launch, openApp, stubScript } from "./harness.mjs";

const check = checker("INTERNAL LINKS");
const browser = await launch("webkit");
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
page.on("pageerror", (e) =>
  check.fail("pageerror: " + String(e.stack ?? e).slice(0, 200)),
);
await page.addInitScript(stubScript({ saved: { [`reading:${BOOK_PATH}`]: { fraction: 0.02 } } }));
await openApp(page);
await page.click(".file-row");
await page.waitForSelector(".reader-container", { state: "attached", timeout: 45000 });
await page.waitForTimeout(2500);

// the sample book starts with the section that carries the cross-section
// links; wait until they are rendered
await page.waitForFunction(
  () => document.querySelectorAll(".book-flow a[href]").length > 0,
  { timeout: 15000 },
);
const links = await page.evaluate(() => {
  const out = [];
  for (const a of document.querySelectorAll(".book-flow a[href]")) {
    const href = a.getAttribute("href") ?? "";
    const dataHref = a.getAttribute("data-href");
    if (!dataHref) continue;
    out.push({ href, dataHref, text: (a.textContent ?? "").trim() });
  }
  return out;
});

// the sections are merged into one document; every link to another file
// must carry its target in data-href instead of being flattened into a
// fragment of the current section
const broken = await page.evaluate(() => {
  const out = [];
  for (const a of document.querySelectorAll(".book-flow a[href]")) {
    const href = a.getAttribute("href") ?? "";
    // a cross-section link carries its target in data-href and uses "#" as
    // the href; only a local fragment must point at an existing id
    if (a.getAttribute("data-href")) continue;
    if (!href.startsWith("#") || href === "#") continue;
    const id = href.slice(1);
    // a namespaced id must exist in the merged document
    if (!document.querySelector(`[id="${CSS.escape(id)}"]`)) {
      out.push({ href, text: (a.textContent ?? "").trim() });
    }
  }
  return out;
});

if (links.length === 0) {
  check.fail("the book has cross-section links, but none were rendered");
} else if (broken.length) {
  check.fail("links pointing at missing ids: " + JSON.stringify(broken.slice(0, 3)));
} else {
  const bad = links.filter(
    (l) => !l.dataHref || l.dataHref === "#" || l.dataHref === l.href,
  );
  if (bad.length) {
    check.fail("links lost their target: " + JSON.stringify(bad.slice(0, 3)));
  } else {
    check.ok(
      `${links.length} cross-section links keep their target (e.g. ${links[0].dataHref})`,
    );
  }
  // the target must point at another section, not at the current one
  const withFrag = links.filter((l) => l.dataHref.includes("#"));
  if (withFrag.length) {
    check.ok(
      `${withFrag.length} of them keep the fragment (e.g. ${withFrag[0].dataHref})`,
    );
  }
}

// clicking a cross-section link must navigate to the target section
const clicked = await page.evaluate(() => {
  const a = [...document.querySelectorAll(".book-flow a[data-href]")][0];
  if (!a) return null;
  return { dataHref: a.getAttribute("data-href"), text: (a.textContent ?? "").trim() };
});
if (clicked) {
  const before = await page.evaluate(() =>
    [...document.querySelectorAll(".seamless-section")].map((s) => s.dataset.index).join(","),
  );
  await page.click(".book-flow a[data-href]");
  await page.waitForTimeout(1500);
  const after = await page.evaluate(() => ({
    rendered: [...document.querySelectorAll(".seamless-section")]
      .map((s) => s.dataset.index)
      .join(","),
    // the target fragment must exist in the newly rendered section
    hasFrag: !!document.querySelector(
      `[id$="-ch01"], [data-foliate-id="ch01"]`,
    ),
  }));
  if (after.rendered === before) {
    check.fail(`clicking ${clicked.dataHref} did not change the rendered range`);
  } else {
    check.ok(
      `clicking ${clicked.dataHref} navigated (${before} -> ${after.rendered})`,
    );
  }
  if (after.hasFrag) {
    check.ok("the target fragment is present in the merged document");
  } else {
    check.fail("the target fragment was not found after the jump");
  }
}

// the ids of the merged document must be namespaced per section, otherwise
// two sections with the same anchor id would collide
const dupes = await page.evaluate(() => {
  const seen = new Map();
  for (const el of document.querySelectorAll(".book-flow [id]")) {
    seen.set(el.id, (seen.get(el.id) ?? 0) + 1);
  }
  return [...seen.entries()].filter(([, n]) => n > 1).map(([id]) => id);
});
if (dupes.length) {
  check.fail("duplicate ids in the merged flow: " + dupes.slice(0, 3).join(", "));
} else {
  check.ok("no duplicate ids in the merged flow");
}

await browser.close();
check.done();
