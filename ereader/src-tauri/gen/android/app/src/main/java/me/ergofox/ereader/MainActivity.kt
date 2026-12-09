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

package me.ergofox.ereader

import android.content.Intent
import android.os.Bundle
import android.view.View
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat

class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    // edge-to-edge is enforced on Android 15+: keep the webview out of the
    // system bars by padding the content view with the bar insets
    ViewCompat.setOnApplyWindowInsetsListener(
      findViewById<View>(android.R.id.content)
    ) { view, insets ->
      val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
      view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
      WindowInsetsCompat.CONSUMED
    }
    // the web page decides what the hardware back button does: the app
    // registers window.__androidBackHandler and returns true when it
    // handled the event (e.g. closing the reader); otherwise the task
    // moves to the background
    onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
      override fun handleOnBackPressed() {
        val webview = findWebView(window.decorView)
        if (webview == null) {
          moveTaskToBack(true)
          return
        }
        webview.evaluateJavascript(
          "(function () { return typeof window.__androidBackHandler === 'function' ? window.__androidBackHandler() : false })()"
        ) { result ->
          if (result != "true") runOnUiThread { moveTaskToBack(true) }
        }
      }
    })
    // cold start through an open-with intent: the uri is re-deliverable via
    // activity.intent, the frontend picks it up with take_open_uri
    openWithIntent(intent)
  }

  // a warm start (the task already exists) delivers the file through
  // onNewIntent; forward it into the running webview
  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    // activity.intent is what the take_open_uri command reads on boot
    setIntent(intent)
    openWithIntent(intent)
  }

  /** forwards the file uri into the webview when it is already running;
   *  cold start relies on activity.intent (take_open_uri) instead */
  private fun openWithIntent(intent: Intent?) {
    val uri = intent?.data?.toString() ?: return
    val webview = findWebView(window.decorView) ?: return
    val escaped = uri.replace("\\", "\\\\").replace("'", "\\'")
    webview.evaluateJavascript(
      "(function (u) { window.__androidOpenUri = u; " +
        "if (typeof window.__androidOpenUriHandler === 'function') { " +
        "window.__androidOpenUriHandler(u); window.__androidOpenUri = null; } })('$escaped')",
      null,
    )
  }

  private fun findWebView(view: View): WebView? {
    if (view is WebView) return view
    if (view is android.view.ViewGroup) {
      for (i in 0 until view.childCount) {
        findWebView(view.getChildAt(i))?.let { return it }
      }
    }
    return null
  }
}
