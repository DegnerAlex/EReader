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

// First start with no on-device model: the picker asks which model to
// download, shows the download progress, persists the choice, and the reader
// toolbar can reopen it to switch models.

import { artifacts, checker, launch, openApp, stubScript } from "./harness.mjs";

const check = checker("MODEL PICKER");
const browser = await launch("webkit");
const page = await browser.newPage({ viewport: { width: 1000, height: 760 } });
page.on("pageerror", (e) =>
  check.fail("pageerror: " + String(e.stack ?? e).slice(0, 200)),
);
await page.addInitScript(
  stubScript({ folder: "/books", track: true, llmDownloaded: false }),
);
await openApp(page);

// 1) no model installed: the startup picker opens with all three choices,
//    sorted by size ascending (smallest on top)
await page.waitForSelector(".model-picker", { timeout: 5000 });
const names = await page.$$eval(".model-row .model-name", (els) =>
  els.map((e) => e.textContent),
);
if (
  names.join(",") !==
  "Gemma 3 270M IT,Gemma 3 1B IT,Gemma 2 2B IT"
) {
  check.fail("models missing: " + names.join(","));
} else {
  check.ok("startup picker lists all models, smallest first");
}
const descriptions = await page.$$eval(".model-row .model-description", (els) =>
  els.map((e) => e.textContent ?? ""),
);
if (
  !descriptions[0]?.includes("Tiny and quick") ||
  !descriptions[1]?.includes("Fast and light") ||
  !descriptions[2]?.includes("Better explanations")
) {
  check.fail("model descriptions missing");
} else {
  check.ok("descriptions explain the trade-offs");
}

// 2) picking an uninstalled model starts the download and shows progress
await page.click(".model-row:nth-child(3)");
await page.waitForFunction(
  () => window.__llmPrepared?.includes("gemma2-2b"),
  { timeout: 3000 },
);
const startingModel = await page.$eval(".model-row:nth-child(3) .model-name", (e) => e.textContent);
if (startingModel !== "Gemma 2 2B IT") {
  check.fail("wrong model requested: " + startingModel);
} else {
  check.ok("downloading the selected model");
}
const hasProgress = await page
  .waitForSelector(".model-row:nth-child(3) .model-progress", { timeout: 3000 })
  .then(() => true)
  .catch(() => false);
if (!hasProgress) {
  check.fail("download progress bar missing");
} else {
  check.ok("download progress bar visible");
  await page.screenshot({ path: artifacts("model-download.png") });
}

// 3) the choice is persisted and the popup dismisses itself once ready
await page.waitForSelector(".model-picker", { state: "detached", timeout: 8000 });
const saved = await page.evaluate(() =>
  window.__storeSets.find(([key]) => key === "llmModel")?.[1] ?? null,
);
if (saved !== "gemma2-2b") {
  check.fail("llmModel not persisted: " + String(saved));
} else {
  check.ok("selected model persisted as default");
}
check.ok("popup closed after the download finished");

// 4) the reader toolbar reopens the picker and shows the active model
await page.click(".file-row");
await page.waitForSelector(".reader", { timeout: 20000 });
await page.click(".gear-btn");
await page.waitForSelector(".model-btn", { timeout: 5000 });
const toolbarLabel = await page.$eval(".model-btn .model-btn-label", (e) => e.textContent);
if (toolbarLabel !== "Gemma 2 2B") {
  check.fail("toolbar model label wrong: " + String(toolbarLabel));
} else {
  check.ok("toolbar shows Gemma 2 2B");
}
await page.click(".model-btn");
await page.waitForSelector(".model-picker .model-row.active", { timeout: 3000 });
const activeName = await page.$eval(".model-picker .model-row.active .model-name", (e) => e.textContent);
if (activeName !== "Gemma 2 2B IT") {
  check.fail("active model wrong: " + String(activeName));
} else {
  check.ok("toolbar picker marks Gemma 2 2B as default");
}

await page.screenshot({ path: artifacts("model-picker.png") });

// 5) closing the book also closes the model popup
await page.keyboard.press("Escape");
await page.waitForSelector(".reader", { state: "detached", timeout: 5000 });
const pickerAfterClose = await page.$(".model-picker");
if (pickerAfterClose) {
  check.fail("model popup stayed open after closing the book");
} else {
  check.ok("closing the book dismissed the model popup");
}

await browser.close();
check.done();
