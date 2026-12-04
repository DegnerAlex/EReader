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

// Report the opaque/alpha bounding box of the icon sources and a few
// generated outputs, so the padding loss is visible in numbers.

import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";

const files = [
  "src-tauri/icons/app-icon.png",
  "src-tauri/icons/icon.png",
  "src-tauri/icons/128x128.png",
  "src-tauri/icons/android/mipmap-xxxhdpi/ic_launcher_foreground.png",
];

const browser = await chromium.launch();
const page = await browser.newPage();
for (const rel of files) {
  const p = path.resolve(rel);
  if (!fs.existsSync(p)) { console.log(rel, "missing"); continue; }
  const buf = fs.readFileSync(p).toString("base64");
  const info = await page.evaluate(async (b64) => {
    const img = new Image();
    img.src = "data:image/png;base64," + b64;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = img.width; c.height = img.height;
    const ctx = c.getContext("2d");
    ctx.drawImage(img, 0, 0);
    const d = ctx.getImageData(0, 0, img.width, img.height).data;
    let minX = img.width, minY = img.height, maxX = -1, maxY = -1;
    for (let y = 0; y < img.height; y++) {
      for (let x = 0; x < img.width; x++) {
        if (d[(y * img.width + x) * 4 + 3] > 8) {
          if (x < minX) minX = x;
          if (y < minY) minY = y;
          if (x > maxX) maxX = x;
          if (y > maxY) maxY = y;
        }
      }
    }
    return { w: img.width, h: img.height, box: [minX, minY, maxX, maxY] };
  }, buf);
  const [minX, minY, maxX, maxY] = info.box;
  const pad = {
    left: minX, top: minY,
    right: info.w - 1 - maxX, bottom: info.h - 1 - maxY,
  };
  console.log(rel, JSON.stringify({ ...info, pad }));
}
await browser.close();
