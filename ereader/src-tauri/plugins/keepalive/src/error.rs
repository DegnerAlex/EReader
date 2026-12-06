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

/// Errors raised while talking to the mobile plugin.
#[derive(Debug, thiserror::Error)]
pub enum Error {
    /// The mobile plugin call failed.
    #[cfg(mobile)]
    #[error(transparent)]
    PluginInvoke(#[from] tauri::plugin::mobile::PluginInvokeError),

    /// A desktop build never raises keepalive errors; the variant only
    /// keeps the enum non-empty.
    #[cfg(desktop)]
    #[error("the keepalive plugin has no desktop implementation")]
    Unreachable,
}

/// Result alias for the plugin API.
pub type Result<T> = std::result::Result<T, Error>;
