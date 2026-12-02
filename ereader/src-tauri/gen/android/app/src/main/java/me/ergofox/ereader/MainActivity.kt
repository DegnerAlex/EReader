package me.ergofox.ereader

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
