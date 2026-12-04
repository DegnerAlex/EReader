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
mod llm;

#[tauri::command]
fn greet(name: &str) -> String {
    format!("Hello, {}! You've been greeted from Rust!", name)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_store::Builder::new().build())
        // mobile only: SAF-backed folder picker and file access (no-op stubs
        // on desktop)
        .plugin(tauri_plugin_scoped_storage::init())
        // selection popup: copy selection to the clipboard
        .plugin(tauri_plugin_clipboard_manager::init())
        .manage(llm::LlmState::default())
        .invoke_handler(tauri::generate_handler![
            greet,
            llm::llm_status,
            llm::llm_prepare,
            llm::llm_generate,
            llm::llm_cancel
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
