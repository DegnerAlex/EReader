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
import android.net.Uri
import android.provider.OpenableColumns
import androidx.core.content.ContextCompat
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSArray
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import java.io.File

/** Bridges the Rust side to [LlmKeepaliveService] and reads the file
 *  uris that open-with intents deliver into the activity. */
@TauriPlugin
class KeepalivePlugin(private val activity: Activity) : Plugin(activity) {
    private val ioScope = CoroutineScope(Dispatchers.IO)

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

    @InvokeArg
    class UriArgs {
        lateinit var uri: String
    }

    /** the file uri of the activity's current intent, or null */
    @Command
    fun openUri(invoke: Invoke) {
        invoke.resolve(JSObject().apply {
            put("uri", activity.intent?.data?.toString())
        })
    }

    /** reads an arbitrary open-with uri (content:// or file://) through the
     *  content resolver, together with its display name */
    @Command
    fun readUri(invoke: Invoke) {
        val args = invoke.parseArgs(UriArgs::class.java)
        ioScope.launch {
            try {
                val resolver = activity.contentResolver
                val uri = Uri.parse(args.uri)
                val bytes = resolver.openInputStream(uri)?.use { stream ->
                    stream.readBytes()
                } ?: throw IllegalStateException("failed to open $args.uri")
                val name = resolver.query(
                    uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null,
                )?.use { cursor ->
                    if (cursor.moveToFirst()) cursor.getString(0) else null
                } ?: File(uri.lastPathSegment ?: "").name
                invoke.resolve(JSObject().apply {
                    put("name", name)
                    put("data", JSArray(bytes.map { it.toInt() and 0xFF }))
                })
            } catch (error: Throwable) {
                invoke.reject("readUri: ${error.message ?: error.toString()}")
            }
        }
    }
}
