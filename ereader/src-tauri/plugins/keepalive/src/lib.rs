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

//! Keeps the process protected while the on-device LLM loads or generates.
//!
//! On Android a model load is a multi-second, memory-hungry operation. The
//! system may kill the process in the middle of it (LMK on tight-RAM
//! devices, OEM task killers when the user leaves the app), losing the
//! download or the generation. While the plugin is "running" it holds a
//! foreground service with a notification, which raises the process
//! priority so the system reclaims other processes first.
//!
//! The plugin exposes no webview commands; it is driven from Rust only
//! (`Keepalive::set_running`), reference-counted on the caller side.

use tauri::{
    Manager, Runtime,
    plugin::{Builder, TauriPlugin},
};

mod error;

#[cfg(desktop)]
mod desktop;
#[cfg(mobile)]
mod mobile;

pub use error::{Error, Result};

#[cfg(desktop)]
pub use desktop::Keepalive;
#[cfg(mobile)]
pub use mobile::OpenedFile;
#[cfg(mobile)]
pub use mobile::Keepalive;

/// Extensions to [`tauri::App`], [`tauri::AppHandle`] and friends to reach
/// the keepalive handle.
pub trait KeepaliveExt<R: Runtime> {
    /// Returns the keepalive handle.
    fn keepalive(&self) -> &Keepalive<R>;
}

impl<R: Runtime, T: Manager<R>> KeepaliveExt<R> for T {
    fn keepalive(&self) -> &Keepalive<R> {
        self.state::<Keepalive<R>>().inner()
    }
}

/// Initializes the plugin.
pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("keepalive")
        .setup(|app, api| {
            #[cfg(mobile)]
            let keepalive = mobile::init(app, api)?;
            #[cfg(desktop)]
            let keepalive = desktop::init(app, api)?;
            app.manage(keepalive);
            Ok(())
        })
        .build()
}
