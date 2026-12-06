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

//! Desktop stub: there is no foreground service outside Android, and the
//! callers must not branch on the platform.

use tauri::{
    AppHandle, Runtime,
    plugin::{PluginApi, PluginHandle},
};

/// No-op handle on the desktop.
pub struct Keepalive<R: Runtime>(Option<PluginHandle<R>>);

pub fn init<R: Runtime>(
    _app: &AppHandle<R>,
    _api: PluginApi<R, ()>,
) -> crate::Result<Keepalive<R>> {
    Ok(Keepalive(None))
}

impl<R: Runtime> Keepalive<R> {
    /// Starts or stops the keepalive foreground service. Desktop: no-op.
    pub fn set_running(&self, _running: bool) -> crate::Result<()> {
        Ok(())
    }
}
