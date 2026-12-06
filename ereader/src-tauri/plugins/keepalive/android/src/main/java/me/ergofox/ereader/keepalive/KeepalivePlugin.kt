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

package me.ergofox.ereader.keepalive

import android.app.Activity
import android.content.Intent
import androidx.core.content.ContextCompat
import app.tauri.annotation.Command
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.Plugin

/** Bridges the Rust side to [LlmKeepaliveService]. */
@TauriPlugin
class KeepalivePlugin(private val activity: Activity) : Plugin(activity) {
    private fun intent() = Intent(activity, LlmKeepaliveService::class.java)

    @Command
    fun start(invoke: Invoke) {
        ContextCompat.startForegroundService(activity, intent())
        invoke.resolve()
    }

    @Command
    fun stop(invoke: Invoke) {
        activity.stopService(intent())
        invoke.resolve()
    }
}
