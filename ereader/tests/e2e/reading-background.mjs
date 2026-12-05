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

// The background swatches must repaint the reading area immediately, in both
// engines. "Panel color" is `--md-reading-panel`: the desktop panel gray and,
// on mobile, the tinted `--md-surface` (App.mobile.scss) - never plain white,
// which is what the White preset is for. Settings saved by older builds
// stored a surface token and must be migrated.

import { checker, launch, openApp, stubScript } from "./harness.mjs";

const check = checker("READING BACKGROUND");
const browser = await launch("chromium");

// resolve a token the way the app does: through a real element, so var()
// chains and color-mix() are computed by the engine
const resolveToken = (page, token) =>
  page.evaluate((name) => {
    const probe = document.createElement("div");
    probe.style.background = `var(${name})`;
    document.body.append(probe);
    const color = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return color;
  }, token);

const flowBg = (page) =>
  page.$eval(".book-flow", (el) => getComputedStyle(el).backgroundColor);

const activeSwatch = (page) =>
  page.$eval(".swatch.active", (el) => el.className);

// 1. a value saved by an older build migrates to the panel preset
{
  const page = await browser.newPage({ viewport: { width: 1000, height: 800 } });
  await page.addInitScript(
    stubScript({ saved: { readingBackground: "var(--md-surface-container)" } }),
  );
  await openApp(page);
  await page.click(".file-row");
  await page.waitForSelector(".book-flow", { timeout: 30000 });
  await page.click(".gear-btn");
  await page.waitForSelector(".swatch-btn");

  const panel = await resolveToken(page, "--md-reading-panel");
  const bg = await flowBg(page);
  if (bg !== panel) {
    check.fail(`legacy panel value: expected ${panel}, got ${bg}`);
  } else {
    check.ok("a legacy saved value resolves to the panel color");
  }
  if (!(await activeSwatch(page)).includes("swatch-panel")) {
    check.fail("the panel swatch is not active after migration");
  } else {
    check.ok("the panel swatch is active after migration");
  }

  // 2. the presets repaint at once and are distinct from each other
  await page.click(".swatch-btn:nth-child(1)"); // white
  await page.waitForTimeout(300);
  if ((await flowBg(page)) !== "rgb(255, 255, 255)") {
    check.fail(`white preset: got ${await flowBg(page)}`);
  } else {
    check.ok("white repaints the reading area");
  }

  await page.click(".swatch-btn:nth-child(2)"); // panel
  await page.waitForTimeout(300);
  const panelBg = await flowBg(page);
  if (panelBg !== panel) {
    check.fail(`panel preset: expected ${panel}, got ${panelBg}`);
  } else if (panelBg === "rgb(255, 255, 255)") {
    check.fail("the desktop panel preset is the same color as white");
  } else {
    check.ok(`panel repaints the reading area (${panelBg})`);
  }

  await page.click(".swatch-btn:nth-child(3)"); // gray
  await page.waitForTimeout(300);
  if ((await flowBg(page)) !== "rgb(224, 224, 221)") {
    check.fail(`gray preset: got ${await flowBg(page)}`);
  } else {
    check.ok("gray repaints the reading area");
  }

  // 3. the paginated engine repaints its container too
  await page.click(".flow-btn");
  await page.waitForSelector("foliate-view", { timeout: 30000 });
  await page.waitForTimeout(800);
  await page.click(".swatch-btn:nth-child(4)"); // yellow
  await page.waitForTimeout(500);
  const container = await page.$eval(
    ".reader-container",
    (el) => getComputedStyle(el).backgroundColor,
  );
  if (container !== "rgb(234, 224, 192)") {
    check.fail(`paginated container: expected yellow, got ${container}`);
  } else {
    check.ok("the paginated engine repaints its background");
  }
  await page.close();
}

// 4. mobile portrait: the panel preset is the tinted surface, not white
{
  const page = await browser.newPage({ viewport: { width: 400, height: 800 } });
  await page.addInitScript(() => document.documentElement.classList.add("mobile"));
  await page.addInitScript(stubScript());
  await openApp(page);
  await page.click(".file-row");
  await page.waitForSelector(".book-flow", { timeout: 30000 });
  await page.click(".gear-btn");
  await page.waitForSelector(".swatch-btn");

  const surface = await resolveToken(page, "--md-surface");
  const panel = await resolveToken(page, "--md-reading-panel");
  if (panel !== surface) {
    check.fail(`mobile panel token: expected ${surface}, got ${panel}`);
  } else {
    check.ok("the mobile panel preset follows --md-surface");
  }

  await page.click(".swatch-btn:nth-child(2)"); // panel
  await page.waitForTimeout(400);
  const bg = await flowBg(page);
  if (bg !== surface) {
    check.fail(`mobile panel preset: expected ${surface}, got ${bg}`);
  } else if (bg === "rgb(255, 255, 255)") {
    check.fail("the mobile panel preset is plain white");
  } else {
    check.ok(`mobile panel preset follows the tinted surface (${bg})`);
  }
  await page.close();
}

// 5. mobile landscape uses the same tinted surface
{
  const page = await browser.newPage({ viewport: { width: 800, height: 400 } });
  await page.addInitScript(() => document.documentElement.classList.add("mobile"));
  await page.addInitScript(stubScript());
  await openApp(page);
  await page.click(".file-row");
  await page.waitForSelector(".book-flow", { timeout: 30000 });
  await page.click(".gear-btn");
  await page.waitForSelector(".swatch-btn");
  await page.click(".swatch-btn:nth-child(2)"); // panel
  await page.waitForTimeout(400);
  const surface = await resolveToken(page, "--md-surface");
  const bg = await flowBg(page);
  if (bg !== surface) {
    check.fail(`mobile landscape panel preset: expected ${surface}, got ${bg}`);
  } else {
    check.ok("mobile landscape panel preset follows the tinted surface");
  }
  await page.close();
}

await browser.close();
check.done();
