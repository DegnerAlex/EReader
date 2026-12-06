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

import { render } from "preact";
import { platform } from "@tauri-apps/plugin-os";
import App from "./App";
import { isMobile } from "./storage";

import "bulma/css/bulma.min.css";
import "./App.scss";

// The mobile layout is a platform property, not a screen-size property:
// every Android/iOS device gets it at any resolution — phones and 10-inch
// tablets alike — while the desktop never does, not even in a narrow
// window. The platform comes from Tauri (the os plugin injects it
// synchronously before any script runs); without Tauri (tests, a plain
// browser) the user-agent decides.
try {
    const p = platform();
    if (p === "android" || p === "ios") {
        document.documentElement.classList.add("mobile");
    }
} catch {
    if (isMobile()) document.documentElement.classList.add("mobile");
}

render(<App />, document.getElementById("root")!);
