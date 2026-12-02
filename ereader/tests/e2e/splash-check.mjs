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

// Splash screen: the static markup renders before any JS and is dismissed
// once the app mounts.

import { artifacts, BASE_URL, checker, launch } from "./harness.mjs";

const check = checker("SPLASH CHECK");
const browser = await launch("chromium");

// part 1: block all JS — the static splash must stay visible
const page = await browser.newPage({ viewport: { width: 600, height: 800 } });
await page.route(/\.js($|\?)/, (route) => route.abort());
await page.goto(BASE_URL, { waitUntil: "domcontentloaded" });
await page.waitForSelector("#splash .splash-name", { timeout: 5000 });
await page.waitForTimeout(800); // image decode + spinner frame
const state = await page.evaluate(() => {
  const name = document.querySelector(".splash-name");
  const icon = document.querySelector(".splash-icon");
  return {
    name: name?.textContent,
    nameFont: name ? getComputedStyle(name).fontSize : null,
    iconH: icon ? +icon.getBoundingClientRect().height.toFixed(1) : null,
  };
});
console.log(JSON.stringify(state));
if (state.name !== "EReader") check.fail("splash name missing: " + state.name);
else check.ok("splash name: " + state.name);
if (!state.iconH) check.fail("splash icon not rendered");
else check.ok("splash icon rendered (" + state.iconH + "px)");
await page.screenshot({ path: artifacts("splash.png") });

// part 2: without blocking, the splash disappears after the app mounts
const page2 = await browser.newPage({ viewport: { width: 600, height: 800 } });
await page2.goto(BASE_URL, { waitUntil: "domcontentloaded" });
await page2.waitForSelector("#splash", { state: "detached", timeout: 15000 });
check.ok("splash dismissed after JS load");

await browser.close();
check.done();
