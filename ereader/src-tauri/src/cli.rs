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

// CLI integration: `ereader /path/to/book.epub` opens the app straight into
// the book. The frontend polls `cli_book` on start (no race with the window
// load) and listens for `cli-open-book` events that the single-instance
// plugin forwards from a second launch of the binary.

// the emit/window plumbing is only used by the desktop forwarding path
#[cfg(not(any(target_os = "android", target_os = "ios")))]
use tauri::{Emitter, Manager};

// ebook extensions, mirroring books.tsx
const EBOOK_EXTENSIONS: [&str; 7] = ["epub", "mobi", "azw3", "azw", "fb2", "fbz", "cbz"];

/// the first command line argument that names an existing ebook file
pub fn book_from_args<I: Iterator<Item = String>>(args: I) -> Option<String> {
    args.skip(1)
        .find(|arg| {
            let path = std::path::Path::new(arg);
            path.is_file()
                && path
                    .extension()
                    .is_some_and(|ext| {
                        EBOOK_EXTENSIONS.contains(&ext.to_string_lossy().to_lowercase().as_str())
                    })
        })
}

/// ask the running frontend to open the book; only the desktop
/// single-instance callback has a second process to forward from
#[cfg(not(any(target_os = "android", target_os = "ios")))]
pub fn open_book(app: &tauri::AppHandle, path: &str) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.emit("cli-open-book", path);
    }
}

/// the book requested by this process's own command line (null: none)
#[tauri::command]
pub fn cli_book() -> Option<String> {
    book_from_args(std::env::args())
}

/// the file uri the current activity intent carries (Android open-with);
/// null when the app was started from the launcher. The frontend consumes
/// it once on boot; warm intents reach it through MainActivity's JS bridge
#[tauri::command]
pub async fn take_open_uri(app: tauri::AppHandle) -> Result<Option<String>, String> {
    #[cfg(target_os = "android")]
    {
        use tauri_plugin_keepalive::KeepaliveExt;
        tauri::async_runtime::spawn_blocking(move || {
            app.keepalive()
                .open_uri()
                .map_err(|e| format!("take_open_uri: {e}"))
        })
        .await
        .map_err(|e| format!("take_open_uri: {e}"))?
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        Ok(None)
    }
}

/// reads a file delivered through an open-with intent (Android: the uri
/// goes through the content resolver; the bytes arrive as one entry per
/// byte, 0..255)
#[tauri::command]
pub async fn read_intent_file(
    app: tauri::AppHandle,
    uri: String,
) -> Result<IntentFile, String> {
    #[cfg(target_os = "android")]
    {
        use tauri_plugin_keepalive::KeepaliveExt;
        tauri::async_runtime::spawn_blocking(move || {
            app.keepalive()
                .read_uri(&uri)
                .map(|file| IntentFile {
                    name: file.name,
                    data: file.data,
                })
                .map_err(|e| format!("read_intent_file: {e}"))
        })
        .await
        .map_err(|e| format!("read_intent_file: {e}"))?
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, uri);
        Err("intent files are only supported on mobile".into())
    }
}

/// the payload of [`read_intent_file`] as the frontend receives it
#[derive(serde::Serialize)]
pub struct IntentFile {
    pub name: String,
    pub data: Vec<u32>,
}
