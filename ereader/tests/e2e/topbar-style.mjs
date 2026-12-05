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

// Both top bars (library and reader) must paint `--md-color-panel-top`.
// The rule used to live in the components and in App.dark.scss; because
// main.tsx imports App.scss last, the App.dark rule won - and it used
// `--md-surface-container`, which happens to equal the panel token in the
// current palettes, so the mistake was invisible. Overriding the token
// with a distinctive color proves which one is used.

import { checker, launch, openApp, stubScript } from "./harness.mjs";

const PROBE = "rgb(1, 2, 3)";
const TOKEN = `html:root { --md-color-panel-top: ${PROBE} !important; }`;

const check = checker("TOPBAR STYLE");
const browser = await launch("chromium");

const backgroundColor = (page, selector) =>
  page.$eval(selector, (el) => getComputedStyle(el).backgroundColor);

// 1. the library top bar on desktop
{
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await page.addInitScript(stubScript());
  await openApp(page);
  await page.addStyleTag({ content: TOKEN });
  const bg = await backgroundColor(page, ".navbar.topbar");
  if (bg !== PROBE) {
    check.fail(`library top bar background: expected ${PROBE}, got ${bg}`);
  } else {
    check.ok("library top bar follows --md-color-panel-top");
  }
  await page.close();
}

// 2. the reader top bar (BookReader.scss used to set its own background)
{
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await page.addInitScript(stubScript());
  await openApp(page);
  await page.click(".file-row");
  await page.waitForSelector(".navbar.topbar.topbar-plain", { timeout: 20000 });
  await page.addStyleTag({ content: TOKEN });
  const bg = await backgroundColor(page, ".navbar.topbar.topbar-plain");
  if (bg !== PROBE) {
    check.fail(`reader top bar background: expected ${PROBE}, got ${bg}`);
  } else {
    check.ok("reader top bar follows --md-color-panel-top");
  }
  await page.close();
}

// 3. the mobile portrait palette, where the top bar matches the system bar
{
  const page = await browser.newPage({ viewport: { width: 400, height: 800 } });
  await page.addInitScript(() => document.documentElement.classList.add("mobile"));
  await page.addInitScript(stubScript());
  await openApp(page);
  await page.addStyleTag({ content: TOKEN });
  const bg = await backgroundColor(page, ".navbar.topbar");
  if (bg !== PROBE) {
    check.fail(`mobile top bar background: expected ${PROBE}, got ${bg}`);
  } else {
    check.ok("mobile top bar follows --md-color-panel-top");
  }
  await page.close();
}

await browser.close();
check.done();
