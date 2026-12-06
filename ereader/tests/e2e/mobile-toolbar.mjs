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

// Mobile reader toolbar: the gear must keep the same inset from the right
// edge as the back button does from the left, in both orientations, and the
// title must stay centered between the TOC and the gear.

import { checker, launch, openApp, stubScript } from "./harness.mjs";

const check = checker("MOBILE TOOLBAR");
const browser = await launch("webkit");

const VIEWPORTS = [
  { width: 400, height: 800, name: "portrait" },
  { width: 800, height: 400, name: "landscape" },
];

for (const viewport of VIEWPORTS) {
  const page = await browser.newPage({
    viewport: { width: viewport.width, height: viewport.height },
  });
  page.on("pageerror", (e) =>
    check.fail("pageerror: " + String(e.stack ?? e).slice(0, 200)),
  );
  await page.addInitScript(
    stubScript({
      saved: {
        "reading:/books/Lee_Child_-Jack_Reacher_01_-_Killing_Floor_v5_0.epub":
          { fraction: 0.02 },
      },
      mobile: true,
    }),
  );
  await openApp(page);
  await page.click(".file-row");
  await page.waitForSelector(".seamless-section", { timeout: 45000 });
  await page.waitForTimeout(600);

  const box = await page.evaluate(() => {
    const rect = (selector) =>
      document.querySelector(selector).getBoundingClientRect();
    const back = rect(".back-btn");
    const gear = rect(".gear-btn");
    const toc = rect(".toc-toggle");
    const title = rect(".book-title");
    return {
      backLeft: back.left,
      gearRight: innerWidth - gear.right,
      titleCenter: (title.left + title.right) / 2,
      freeCenter: (toc.right + gear.left) / 2,
    };
  });
  console.log(viewport.name, JSON.stringify(box));

  if (Math.abs(box.backLeft - box.gearRight) > 1) {
    check.fail(
      `${viewport.name}: gear inset ${box.gearRight}px does not match back inset ${box.backLeft}px`,
    );
  } else {
    check.ok(`${viewport.name}: gear inset matches back (${box.gearRight}px)`);
  }
  if (box.gearRight < 8) {
    check.fail(`${viewport.name}: gear is flush against the edge`);
  }
  if (Math.abs(box.titleCenter - box.freeCenter) > 1.5) {
    check.fail(
      `${viewport.name}: title is not centered (${box.titleCenter} vs ${box.freeCenter})`,
    );
  } else {
    check.ok(`${viewport.name}: title centered between TOC and gear`);
  }

  await page.close();
}

await browser.close();
check.done();
