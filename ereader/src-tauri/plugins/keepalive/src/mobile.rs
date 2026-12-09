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

    /// The file uri of the activity's current intent (`None` when the app
    /// was not opened through an open-with intent).
    ///
    /// # Errors
    ///
    /// Returns [`crate::Error::PluginInvoke`] if the keepalive plugin is not
    /// registered.
    #[cfg(target_os = "android")]
    pub fn open_uri(&self) -> crate::Result<Option<String>> {
        let Some(handle) = &self.0 else {
            return Ok(None);
        };
        handle
            .run_mobile_plugin::<OpenUriReply>("openUri", serde_json::json!({}))
            .map(|reply| reply.uri)
            .map_err(Into::into)
    }

    /// Reads a file uri delivered through an open-with intent.
    ///
    /// # Errors
    ///
    /// Returns the plugin invoke error (read failures surface from the
    /// Kotlin side through it).
    #[cfg(target_os = "android")]
    pub fn read_uri(&self, uri: &str) -> crate::Result<OpenedFile> {
        let Some(handle) = &self.0 else {
            return Ok(OpenedFile {
                name: String::new(),
                data: Vec::new(),
            });
        };
        handle
            .run_mobile_plugin::<OpenedFile>(
                "readUri",
                serde_json::json!({ "uri": uri }),
            )
            .map_err(Into::into)
    }
}

/// A file delivered through an open-with intent: its display name and the
/// bytes read from the content resolver (one entry per byte, 0..255).
#[derive(serde::Deserialize)]
pub struct OpenedFile {
    pub name: String,
    pub data: Vec<u32>,
}

#[derive(serde::Deserialize)]
struct OpenUriReply {
    uri: Option<String>,
}
