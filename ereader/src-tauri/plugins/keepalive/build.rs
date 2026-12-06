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

const COMMANDS: &[&str] = &[];

fn main() {
    // the android path makes the build script emit `cargo:android_library_path`,
    // which the app's build script turns into the gradle include of this
    // plugin's android project — without it the Kotlin plugin never ships
    tauri_plugin::Builder::new(COMMANDS)
        .android_path("android")
        .build();
}
