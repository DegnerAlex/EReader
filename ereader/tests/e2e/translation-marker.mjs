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

// Gemma sometimes appends a "**Translation:**" block (a self-translation of
// the answer into the book language) after explain/summarize answers. The
// runner must cut the answer at the marker and finalize the panel instead of
// showing the extra block (and not lose the panel when it cancels the run).

import {
  BOOK_PATH,
  checker,
  launch,
  openApp,
  stubScript,
} from "./harness.mjs";

const check = checker("TRANSLATION MARKER");
const browser = await launch("webkit");
const page = await browser.newPage({viewport: {width: 600, height: 800}});
page.on("pageerror", (e) => check.fail("pageerror: " + String(e).slice(0, 200)));

await page.addInitScript(stubScript({track: true}));
await openApp(page);
await page.click(".file-row");
await page.waitForSelector(".seamless-section", {timeout: 45000});
await page.waitForTimeout(600);

// select text programmatically and end the gesture with a pointerup, the
// same way ai-selection drives the menu
const selection = await page.evaluate(() => {
  const flow = document.querySelector(".book-flow");
  const walker = document.createTreeWalker(flow, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode();
  while (node && !node.textContent.trim()) node = walker.nextNode();
  if (!node) return null;
  (node.parentElement).scrollIntoView({block: "center"});
  const text = node.textContent;
  const start = text.indexOf(text.trim()[0]);
  const range = document.createRange();
  range.setStart(node, start);
  range.setEnd(node, Math.min(start + 40, text.length));
  const sel = document.getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
  document
    .querySelector(".reader-container")
    .dispatchEvent(new PointerEvent("pointerup", {bubbles: true}));
  return text.slice(start, start + 40);
});
if (!selection) check.fail("could not select any text in the flow");

await page.waitForSelector(".ai-menu", {timeout: 3000});

// the stub answers with the answer text plus the unwanted self-translation
// block; the runner must cut everything from the marker on
const stubReply = "A short and clear explanation of the passage.\n\n"
    + "**Translation:** Полный само-перевод ответа, который не должен попасть в панель.";
await page.evaluate((reply) => {
  window.__llmStubReply = reply;
}, stubReply);

await page.click(".ai-menu-btn"); // Explain is the first item
await page.waitForSelector(".ai-result", {timeout: 3000});
await page.waitForSelector(".ai-result:not(.loading)", {timeout: 10000});

const result = await page.evaluate(() => ({
  title: document.querySelector(".ai-result-title")?.textContent ?? "",
  body: document.querySelector(".ai-result-body")?.textContent ?? "",
}));

if (!/Explanation/i.test(result.title)) {
  check.fail(`unexpected panel title: ${JSON.stringify(result.title)}`);
} else {
  check.ok("panel opened for the explain action");
}

const body = result.body.trim();
const expected = "A short and clear explanation of the passage.";

if (body !== expected) {
  check.fail(`panel kept the translation block: ${JSON.stringify(body)}`);
} else {
  check.ok("the answer is shown without the **Translation:** block");
}

if (/Перевод|Translation/i.test(body)) {
  check.fail("the self-translation text leaked into the panel");
} else {
  check.ok("no self-translation text in the panel");
}

await browser.close();
check.done();
