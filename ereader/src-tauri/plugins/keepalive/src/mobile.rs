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

use tauri::{
    AppHandle, Runtime,
    plugin::{PluginApi, PluginHandle},
};

#[cfg(target_os = "android")]
const PLUGIN_IDENTIFIER: &str = "me.ergofox.ereader.keepalive";

/// Handle to the Android keepalive plugin. `None` when the Kotlin side
/// could not be registered: the keepalive is a protection, not a feature —
/// a failed registration must degrade to the old (unprotected) behavior,
/// never abort the app at startup.
pub struct Keepalive<R: Runtime>(Option<PluginHandle<R>>);

/// Initializes the Kotlin plugin classes. Registration failures are logged
/// and swallowed on purpose: the app must start even if the keepalive
/// cannot be set up.
pub fn init<R: Runtime>(
    _app: &AppHandle<R>,
    api: PluginApi<R, ()>,
) -> crate::Result<Keepalive<R>> {
    #[cfg(target_os = "android")]
    {
        match api.register_android_plugin(PLUGIN_IDENTIFIER, "KeepalivePlugin") {
            Ok(handle) => Ok(Keepalive(Some(handle))),
            Err(e) => {
                eprintln!("keepalive plugin unavailable: {e}");
                Ok(Keepalive(None))
            }
        }
    }
    #[cfg(not(target_os = "android"))]
    unreachable!("the mobile module is only compiled on mobile");
}

impl<R: Runtime> Keepalive<R> {
    /// Starts (`true`) or stops (`false`) the foreground service that keeps
    /// the process protected while the model loads or generates.
    ///
    /// # Errors
    ///
    /// Propagates the plugin invoke error; callers decide whether a failed
    /// keepalive is fatal (it is not: the call site ignores it, the worst
    /// case is the old kill behavior).
    pub fn set_running(&self, running: bool) -> crate::Result<()> {
        let Some(handle) = &self.0 else {
            return Ok(());
        };
        handle
            .run_mobile_plugin(if running { "start" } else { "stop" }, serde_json::json!({}))
            .map(|_: serde_json::Value| ())
            .map_err(Into::into)
    }
}
