/*
 * Copyright 2026 Alex Degner (alex@ergofox.me)
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

// Learn more about Tauri commands at https://tauri.app/develop/calling-rust/
mod cli;
mod llm;

// single-instance + argv forwarding are desktop-only: a second launch of
// the binary hands its command line to the running instance instead of
// opening a second window (mirrors the cfg-gated Vulkan blocks in
// Cargo.toml)
#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn with_single_instance(builder: tauri::Builder<tauri::Wry>) -> tauri::Builder<tauri::Wry> {
    builder.plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
        if let Some(path) = cli::book_from_args(argv.into_iter()) {
            cli::open_book(app, &path);
        }
    }))
}

#[cfg(any(target_os = "android", target_os = "ios"))]
fn with_single_instance(builder: tauri::Builder<tauri::Wry>) -> tauri::Builder<tauri::Wry> {
    builder
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // single-instance must be the first plugin: it owns the early exit of
    // secondary launches
    with_single_instance(tauri::Builder::default())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_store::Builder::new().build())
        // mobile only: SAF-backed folder picker and file access (no-op stubs
        // on desktop)
        .plugin(tauri_plugin_scoped_storage::init())
        // selection popup: copy selection to the clipboard
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_os::init())
        .plugin(tauri_plugin_keepalive::init())
        .manage(llm::LlmState::default())
        .invoke_handler(tauri::generate_handler![
            llm::llm_status,
            llm::llm_prepare,
            llm::llm_generate,
            llm::llm_cancel,
            cli::cli_book,
            cli::take_open_uri,
            cli::read_intent_file
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
