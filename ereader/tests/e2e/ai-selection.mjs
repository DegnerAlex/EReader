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

// Selection actions popup: selecting text in the reader must pop the AI menu
// right away, an action must stream a stub answer into the result panel and
// Escape must peel the overlays instead of closing the book.

import {
  BOOK,
  BOOK_PATH,
  checker,
  launch,
  openApp,
  stubScript,
} from "./harness.mjs";

const check = checker("AI SELECTION");
const browser = await launch("webkit");
const page = await browser.newPage({viewport: {width: 600, height: 800}});
page.on("pageerror", (e) => check.fail("pageerror: " + String(e).slice(0, 200)));

await page.addInitScript(stubScript({track: true}));
await openApp(page);
await page.click(".file-row");
await page.waitForSelector(".seamless-section", {timeout: 45000});
await page.waitForTimeout(600);

// select the first sentence of the visible flow programmatically and end the
// gesture with a pointerup, exactly like a real mouse/touch selection
const selection = await page.evaluate(() => {
  const flow = document.querySelector(".book-flow");
  const walker = document.createTreeWalker(flow, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode();
  while (node && !node.textContent.trim()) node = walker.nextNode();
  if (!node) return null;
  (node.parentElement).scrollIntoView({block: "center"});
  const text = node.textContent;
  const start = text.indexOf(text.trim()[0]);
  const end = Math.min(start + 40, text.length);
  const range = document.createRange();
  range.setStart(node, start);
  range.setEnd(node, end);
  const sel = document.getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
  const container = document.querySelector(".reader-container");
  container.dispatchEvent(new PointerEvent("pointerup", {bubbles: true}));
  return text.slice(start, end);
});
if (!selection) check.fail("could not select any text in the flow");
else check.ok(`selected "${selection.slice(0, 24)}…"`);

await page.waitForSelector(".ai-menu", {timeout: 3000});
check.ok("ai menu appeared after selection");

const labels = await page.evaluate(() =>
  [...document.querySelectorAll(".ai-menu-btn")].map((b) => b.textContent.trim()),
);
if (labels.join(",") !== "Explain,Translate,Summarize,Copy,Search") {
  check.fail("unexpected menu items: " + labels.join(","));
} else {
  check.ok("vertical menu shows all five icon+label items");
}

// copy: the selection lands on the clipboard and the menu dismisses
await page.click(".ai-copy-btn");
await page.waitForSelector(".ai-menu", {state: "detached", timeout: 3000});
const copied = await page.evaluate(() => window.__clipboardWrites?.[0]);
// WebKit normalizes the selection string (e.g. drops a trailing space);
// compare without edge whitespace
if (copied?.trim() !== selection.trim()) {
  check.fail("copy wrote the wrong text: copied=" + JSON.stringify(copied) + " expected=" + JSON.stringify(selection));
} else {
  check.ok("copy button wrote the selection to the clipboard");
}

await page.waitForTimeout(200);
await page.evaluate(() => {
  const flow = document.querySelector(".book-flow");
  const walker = document.createTreeWalker(flow, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode();
  while (node && !node.textContent.trim()) node = walker.nextNode();
  const range = document.createRange();
  range.setStart(node, 0);
  range.setEnd(node, Math.min(30, node.textContent.length));
  const sel = document.getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
  document
    .querySelector(".reader-container")
    .dispatchEvent(new PointerEvent("pointerup", {bubbles: true}));
});
await page.waitForSelector(".ai-menu", {timeout: 3000});
await page.click(".ai-search-btn");
await page.waitForSelector(".ai-menu", {state: "detached", timeout: 3000});
const opened = await page.evaluate(() => window.__openedUrls?.[0]);
if (!opened || !opened.includes("duckduckgo.com") || !opened.includes(encodeURIComponent("Praise"))) {
  check.fail("web search did not open the expected URL: " + JSON.stringify(opened));
} else {
  check.ok("search button opened a web search for the selection");
}

await page.waitForTimeout(200);
await page.evaluate(() => {
  const flow = document.querySelector(".book-flow");
  const walker = document.createTreeWalker(flow, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode();
  while (node && !node.textContent.trim()) node = walker.nextNode();
  const range = document.createRange();
  range.setStart(node, 0);
  range.setEnd(node, Math.min(30, node.textContent.length));
  const sel = document.getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
  document
    .querySelector(".reader-container")
    .dispatchEvent(new PointerEvent("pointerup", {bubbles: true}));
});
await page.waitForSelector(".ai-menu", {timeout: 3000});

// menu floats above the selection, not under it
const geometry = await page.evaluate(() => {
  const menu = document.querySelector(".ai-menu").getBoundingClientRect();
  const sel = document.getSelection().getRangeAt(0).getBoundingClientRect();
  return {menuTop: menu.top, menuBottom: menu.bottom, selTop: sel.top};
});
if (geometry.menuBottom > geometry.selTop + 12) {
  check.fail(`menu overlaps the selection (${JSON.stringify(geometry)})`);
} else {
  check.ok("menu floats above the selection");
}

// the popup must never leave the window, even when the selection sits at
// the very bottom edge (or below the fold)
const bottomCase = await page.evaluate(() => {
  const container = document.querySelector(".reader-container");
  container.scrollTop = container.scrollHeight; // bottom of the flow
  return new Promise((resolve) => setTimeout(() => {
    const flow = document.querySelector(".book-flow");
    const walker = document.createTreeWalker(flow, NodeFilter.SHOW_TEXT);
    let node = walker.lastChild();
    while (node && !(node.nodeType === 3 && node.textContent.trim())) node = walker.previousNode();
    if (!node) return resolve(null);
    const range = document.createRange();
    range.selectNodeContents(node);
    const sel = document.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    container.dispatchEvent(new PointerEvent("pointerup", {bubbles: true}));
    // give the component's own fit pass (rAF after the state update) time
    // to apply its correction before measuring
    setTimeout(() => {
      const menu = document.querySelector(".ai-menu");
      if (!menu) return resolve(null);
      const r = menu.getBoundingClientRect();
      resolve({
        left: r.left, top: r.top, right: r.right, bottom: r.bottom,
        vw: innerWidth, vh: innerHeight,
      });
    }, 150);
  }, 400));
});
if (!bottomCase) {
  check.fail("menu did not appear for a bottom-edge selection");
} else if (
  bottomCase.left < 8 || bottomCase.top < 8 ||
  bottomCase.right > bottomCase.vw - 8 || bottomCase.bottom > bottomCase.vh - 8
) {
  check.fail("menu outside the window: " + JSON.stringify(bottomCase));
} else {
  check.ok("bottom-edge selection keeps the menu inside the window");
}

// ── click / long-press on a word selects the whole sentence ───────────────
await page.keyboard.press("Escape");
await page.waitForSelector(".ai-menu", {state: "detached", timeout: 3000});

const clickPoint = await page.evaluate(() => {
  const flow = document.querySelector(".book-flow");
  const walker = document.createTreeWalker(flow, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode();
  while (node && node.textContent.trim().split(/\s+/).length < 12) node = walker.nextNode();
  if (!node) return null;
  (node.parentElement).scrollIntoView({block: "center"});
  // aim at the middle of the 6th word of the paragraph
  const words = node.textContent.trim().split(/\s+/);
  const text = node.textContent;
  const at = text.indexOf(words[5]);
  const range = document.createRange();
  range.setStart(node, at);
  range.setEnd(node, at + words[5].length);
  const r = range.getBoundingClientRect();
  return {x: r.left + r.width / 2, y: r.top + r.height / 2};
});
if (!clickPoint) check.fail("no sentence-rich paragraph found for the click test");
else {
  await page.mouse.click(clickPoint.x, clickPoint.y);
  await page.waitForSelector(".ai-menu", {timeout: 3000});
  const sentence = await page.evaluate(() => document.getSelection().toString());
  const words = sentence.trim().split(/\s+/).filter(Boolean).length;
  if (words < 4) {
    check.fail(`click selected too little: ${JSON.stringify(sentence)} (${words} words)`);
  } else {
    check.ok(`click on a word selected the sentence (${words} words)`);
  }
}

// long-press (500 ms hold) does the same without a click event
await page.keyboard.press("Escape");
await page.waitForSelector(".ai-menu", {state: "detached", timeout: 3000});
await page.mouse.move(clickPoint.x, clickPoint.y);
await page.mouse.down();
await page.waitForTimeout(700);
const longPressed = await page.evaluate(() => !!document.querySelector(".ai-menu"));
await page.mouse.up();
if (!longPressed) {
  check.fail("long-press did not select the sentence");
} else {
  check.ok("long-press on a word selected the sentence");
}
await page.keyboard.press("Escape");
await page.waitForSelector(".ai-menu", {state: "detached", timeout: 3000});

// reopen a plain selection so the following action tests have a menu
await page.evaluate(() => {
  const flow = document.querySelector(".book-flow");
  const walker = document.createTreeWalker(flow, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode();
  while (node && !node.textContent.trim()) node = walker.nextNode();
  const range = document.createRange();
  range.setStart(node, 0);
  range.setEnd(node, Math.min(30, node.textContent.length));
  const sel = document.getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
  document
    .querySelector(".reader-container")
    .dispatchEvent(new PointerEvent("pointerup", {bubbles: true}));
});
await page.waitForSelector(".ai-menu", {timeout: 3000});

// record the panel height on every stream update, so the "done" moment can
// be checked for a reflow jump
await page.evaluate(() => {
  window.__panelHeights = [];
  new MutationObserver(() => {
    const p = document.querySelector(".ai-result");
    if (p) {
      window.__panelHeights.push({
        h: Math.round(p.getBoundingClientRect().height),
        loading: p.classList.contains("loading"),
      });
    }
  }).observe(document.body, {
    subtree: true, childList: true, characterData: true, attributes: true,
  });
});

await page.click(".ai-menu-btn:first-child");
await page.waitForSelector(".ai-result", {timeout: 3000});
// the stub now streams with real delays: wait for the generation to finish
await page.waitForFunction(
    () => {
        const p = document.querySelector(".ai-result");
        return !!p && !p.classList.contains("loading");
    },
    {timeout: 15000},
);
const result = await page.evaluate(() => ({
  title: document.querySelector(".ai-result-title").textContent,
  body: document.querySelector(".ai-result-body").textContent,
  request: window.__llmRequests?.[0],
}));
if (result.title !== "Explanation") check.fail("wrong result title: " + result.title);
else check.ok("result title: Explanation");
if (!result.body.startsWith("STUB ANSWER:")) {
  check.fail("streamed answer missing, got: " + result.body.slice(0, 40));
} else {
  check.ok("stub answer streamed into the panel");
}

// the panel size must not jump when generation finishes: the streamed text
// is rendered without the whitespace the backend trims at done, so the last
// streaming frame and the final frame have the same height
const heights = await page.evaluate(() => {
  const loading = window.__panelHeights.filter((e) => e.loading);
  return {
    lastStreaming: loading.length ? loading[loading.length - 1].h : null,
    final: Math.round(
      document.querySelector(".ai-result").getBoundingClientRect().height,
    ),
  };
});
if (
  heights.lastStreaming == null ||
  Math.abs(heights.lastStreaming - heights.final) > 1
) {
  check.fail(
    `panel height jumped at done: ${JSON.stringify(heights)}`,
  );
} else {
  check.ok(`panel height stable at done (${heights.final}px)`);
}
if (result.request?.action !== "explain") {
  check.fail("wrong backend action: " + JSON.stringify(result.request));
} else if (!result.request?.text?.trim()) {
  check.fail("backend received empty selection text");
} else if (result.request.targetLang !== "English") {
  check.fail("explain should carry the default answer language: " + JSON.stringify(result.request));
} else if (result.request.model !== "gemma3-1b") {
  check.fail("wrong on-device model: " + JSON.stringify(result.request));
} else {
  check.ok("backend got action=explain, language English, model gemma3-1b");
}

// the result window is bottom-anchored: a long answer grows upward and stays
// inside the screen, a shorter one shrinks from the top without moving the
// bottom edge
const panelGeometry = await page.evaluate(() => {
  const panel = document.querySelector(".ai-result");
  const body = document.querySelector(".ai-result-body");
  const rect = (el) => {
    const r = el.getBoundingClientRect();
    return {top: r.top, bottom: r.bottom, height: r.height};
  };
  const before = rect(panel);
  body.textContent = "A long translation. ".repeat(400);
  const tall = rect(panel);
  const tallBody = {scroll: body.scrollHeight, client: body.clientHeight};
  body.textContent = "Short answer.";
  const short = rect(panel);
  return {vh: window.innerHeight, before, tall, short, tallBody};
});
if (Math.abs(panelGeometry.tall.bottom - panelGeometry.before.bottom) > 1) {
  check.fail(`long answer moved the panel bottom: ${JSON.stringify(panelGeometry)}`);
} else if (panelGeometry.tall.height <= panelGeometry.before.height) {
  check.fail(`long answer did not grow the panel: ${JSON.stringify(panelGeometry)}`);
} else if (panelGeometry.tall.top < 8) {
  check.fail(`long answer left the top of the screen: ${JSON.stringify(panelGeometry)}`);
} else if (panelGeometry.tallBody.scroll <= panelGeometry.tallBody.client) {
  check.fail(`long answer did not scroll inside the panel: ${JSON.stringify(panelGeometry)}`);
} else {
  check.ok("long answer grows the panel upward, inside the screen");
}
if (Math.abs(panelGeometry.short.bottom - panelGeometry.before.bottom) > 1) {
  check.fail(`short answer moved the panel bottom: ${JSON.stringify(panelGeometry)}`);
} else if (panelGeometry.short.height >= panelGeometry.tall.height) {
  check.fail(`short answer did not shrink the panel: ${JSON.stringify(panelGeometry)}`);
} else {
  check.ok("short answer shrinks from the top, bottom edge stays put");
}

// Escape peels the result panel, then the book stays open
await page.keyboard.press("Escape");
await page.waitForSelector(".ai-result", {state: "detached", timeout: 3000});
const stillOpen = await page.evaluate(() => !!document.querySelector(".reader-container"));
if (!stillOpen) {
  check.fail("book closed on Escape while the result panel was open");
} else {
  check.ok("escape closed the panel, book stays open");
}

// a fresh selection re-opens the menu after the panel was dismissed
await page.evaluate(() => {
  const flow = document.querySelector(".book-flow");
  const walker = document.createTreeWalker(flow, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode();
  while (node && !node.textContent.trim()) node = walker.nextNode();
  (node.parentElement).scrollIntoView({block: "center"});
  const range = document.createRange();
  range.setStart(node, 0);
  range.setEnd(node, Math.min(30, node.textContent.length));
  const sel = document.getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
  document
    .querySelector(".reader-container")
    .dispatchEvent(new PointerEvent("pointerup", {bubbles: true}));
});
await page.waitForSelector(".ai-menu", {timeout: 3000});
await page.click(".ai-menu-btn:nth-child(3)");
await page.waitForSelector(".ai-result", {timeout: 3000});
await page.waitForFunction(
    () => {
        const p = document.querySelector(".ai-result");
        return !!p && !p.classList.contains("loading");
    },
    {timeout: 15000},
);
const second = await page.evaluate(() => ({
  title: document.querySelector(".ai-result-title").textContent,
  request: window.__llmRequests?.[1],
}));
if (second.title !== "Summary") check.fail("second action wrong title: " + second.title);
else check.ok("second selection ran summarize");

// with the panel open, a new selection reruns the same action right away —
// no menu click needed
const third = await page.evaluate(() => {
  const flow = document.querySelector(".book-flow");
  const walker = document.createTreeWalker(flow, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode();
  while (node && !node.textContent.trim()) node = walker.nextNode();
  (node.parentElement).scrollIntoView({block: "center"});
  const range = document.createRange();
  range.setStart(node, 5);
  range.setEnd(node, Math.min(50, node.textContent.length));
  const sel = document.getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
  document
    .querySelector(".reader-container")
    .dispatchEvent(new PointerEvent("pointerup", {bubbles: true}));
  return window.__llmRequests?.[2];
});
// rerun is async: wait until the second generation finished streaming
await page.waitForFunction(
    () => {
        const p = document.querySelector(".ai-result");
        return !!p && !p.classList.contains("loading") &&
            document.querySelector(".ai-result-body")?.textContent.startsWith("STUB ANSWER:");
    },
    {timeout: 15000},
);
const thirdResult = await page.evaluate(() => ({
  title: document.querySelector(".ai-result-title").textContent,
  body: document.querySelector(".ai-result-body").textContent,
}));
if (third?.action !== "summarize") {
  check.fail("panel-open selection did not rerun: " + JSON.stringify(third));
} else if (thirdResult.title !== "Summary" || !thirdResult.body.startsWith("STUB ANSWER:")) {
  check.fail("panel did not refresh: " + JSON.stringify(thirdResult));
} else {
  check.ok("panel-open selection reran summarize immediately");
}

// language choice in the translate panel: pick another language and the
// same text is translated again with the new targetLang
await page.keyboard.press("Escape");
await page.waitForSelector(".ai-result", {state: "detached", timeout: 3000});
await page.evaluate(() => {
  const flow = document.querySelector(".book-flow");
  const walker = document.createTreeWalker(flow, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode();
  while (node && !node.textContent.trim()) node = walker.nextNode();
  (node.parentElement).scrollIntoView({block: "center"});
  const range = document.createRange();
  range.setStart(node, 0);
  range.setEnd(node, Math.min(30, node.textContent.length));
  const sel = document.getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
  document
    .querySelector(".reader-container")
    .dispatchEvent(new PointerEvent("pointerup", {bubbles: true}));
});
await page.waitForSelector(".ai-menu", {timeout: 3000});
await page.click(".ai-menu-btn:nth-child(2)");
await page.waitForSelector(".ai-lang-btn", {timeout: 3000});
await page.click(".ai-lang-btn");
await page.waitForSelector(".ai-lang-picker", {timeout: 3000});
await page.click('.ai-lang-option:text-is("Russian")');
await page.waitForSelector(".ai-lang-picker", {state: "detached", timeout: 3000});
await page.waitForTimeout(400);
const langState = await page.evaluate(() => ({
  title: document.querySelector(".ai-result-title").textContent,
  langBtn: document.querySelector(".ai-lang-btn")?.textContent.trim(),
  request: window.__llmRequests?.[window.__llmRequests.length - 1],
  persisted: window.__storeSets?.find(([k]) => k === "translateLang"),
}));
if (langState.title !== "Translation") {
  check.fail("translate panel title wrong: " + langState.title);
} else if (langState.langBtn !== "Russian") {
  check.fail("chip does not show the chosen language: " + langState.langBtn);
} else if (langState.request?.targetLang !== "Russian") {
  check.fail("language change did not rerun with targetLang: " + JSON.stringify(langState.request));
} else if (langState.persisted?.[1] !== "Russian") {
  check.fail("translateLang not persisted: " + JSON.stringify(langState.persisted));
} else {
  check.ok("language chips rerun translate and persist (Russian)");
}

// the language choice applies to explain too: switch it inside the open
// Explain panel and the same text is re-explained in the new language
await page.keyboard.press("Escape");
await page.waitForSelector(".ai-result", {state: "detached", timeout: 3000});
await page.evaluate(() => {
  const flow = document.querySelector(".book-flow");
  const walker = document.createTreeWalker(flow, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode();
  while (node && !node.textContent.trim()) node = walker.nextNode();
  (node.parentElement).scrollIntoView({block: "center"});
  const range = document.createRange();
  range.setStart(node, 0);
  range.setEnd(node, Math.min(30, node.textContent.length));
  const sel = document.getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
  document
    .querySelector(".reader-container")
    .dispatchEvent(new PointerEvent("pointerup", {bubbles: true}));
});
await page.waitForSelector(".ai-menu", {timeout: 3000});
await page.click(".ai-menu-btn:nth-child(1)");
await page.waitForSelector(".ai-lang-btn", {timeout: 3000});
await page.click(".ai-lang-btn");
await page.waitForSelector(".ai-lang-picker", {timeout: 3000});
await page.click('.ai-lang-option:text-is("German")');
await page.waitForTimeout(400);
const explainLang = await page.evaluate(() => ({
  title: document.querySelector(".ai-result-title").textContent,
  request: window.__llmRequests?.[window.__llmRequests.length - 1],
}));
if (explainLang.title !== "Explanation") {
  check.fail("explain panel title wrong: " + explainLang.title);
} else if (explainLang.request?.targetLang !== "German") {
  check.fail("explain did not rerun in German: " + JSON.stringify(explainLang.request));
} else {
  check.ok("explain panel supports the language choice (German)");
}

await page.screenshot({path: (await import("node:path")).resolve("./tests/e2e/artifacts/ai-selection.png")});
await browser.close();
check.done();
