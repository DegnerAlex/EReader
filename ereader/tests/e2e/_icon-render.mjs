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

// Rasterize the square icon.svg source to a transparent 1024x1024 PNG
// (the square tauri icon source, with the artwork margins preserved).

import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";

const svg = fs.readFileSync("src-tauri/icons/icon.svg");
const b64 = svg.toString("base64");
const browser = await chromium.launch();
const page = await browser.newPage({
  viewport: { width: 1024, height: 1024 },
  deviceScaleFactor: 1,
});
await page.setContent(
  `<body style="margin:0;background:transparent">
     <img src="data:image/svg+xml;base64,${b64}" width="1024" height="1024">
   </body>`,
  { waitUntil: "networkidle" },
);
await page.waitForTimeout(300);
const out = path.resolve("src-tauri/icons/app-icon.png");
await page.locator("img").screenshot({ path: out, omitBackground: true });
await browser.close();
console.log("wrote", out);
