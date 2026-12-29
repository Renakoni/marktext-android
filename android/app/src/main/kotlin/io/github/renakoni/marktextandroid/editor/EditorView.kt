package io.github.renakoni.marktextandroid.editor

import android.annotation.SuppressLint
import android.content.Context
import android.os.Build
import android.view.KeyEvent
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.annotation.RequiresApi
import androidx.compose.runtime.snapshotFlow
import androidx.core.view.SoftwareKeyboardControllerCompat
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebMessageCompat
import androidx.webkit.WebViewAssetLoader
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import java.io.InputStream
import java.net.URLDecoder
import java.util.UUID
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONException
import org.json.JSONObject

data class EditorImage(val mimeType: String, val stream: InputStream)

/** The document-scoped resolver still checks the reference, MIME type and SAF grant. */
internal fun isDocumentImage(src: String): Boolean {
    if (src.startsWith("marktext-image://local/") || src.startsWith("marktext-image://android/")) return true
    val path = try {
        URLDecoder.decode(src.replace("+", "%2B"), "UTF-8")
    } catch (_: IllegalArgumentException) {
        return false
    }
    return path.isNotBlank() && !path.startsWith('/') && ':' !in path && '\\' !in path &&
        path.none(Char::isISOControl) && ".." !in path.split('/')
}

/** For sequential exports from the home screen, where no workspace is attached. */
suspend fun inspectImages(context: Context, markdown: String): List<EditorImageRange> =
    withContext(Dispatchers.Main.immediate) {
        val editor = EditorController(0, markdown) { _, _, _ -> }
        val view = EditorView(context, editor, null, { _, _ -> }, { false })
        try {
            view.start(context.resources.configuration.locales[0].toLanguageTag())
            snapshotFlow { editor.ready || editor.problem != null }.first { it }
            if (!editor.ready) throw EditorFailure("NOT_OPEN")
            val copy = editor.snapshot()
            val result = editor.export(copy.revision)
            if (!editor.close(copy.revision)) throw EditorFailure("STALE_REVISION")
            result.images
        } finally {
            view.release()
        }
    }

private const val ORIGIN = "https://appassets.androidplatform.net"
private const val ASSETS = "/assets/muyu/"
private const val PAGE = "$ORIGIN${ASSETS}index.html"

// Fixed transport only. Document contents and command arguments never become JavaScript.
private const val MOUNT = """
(function() {
    if (self !== top || location.href !== '$PAGE' ||
        !Element.prototype.replaceChildren || !Array.prototype.at || !Object.hasOwn) return false;
    const host = window.MarkTextPort;
    const start = () => window.muyu.mount({
        listen: callback => {
            host.onmessage = e => callback(e.data);
            return () => { host.onmessage = null; };
        },
        send: data => host.postMessage(data)
    });
    if (window.muyu) start();
    else window.addEventListener('muyu-ready', start, { once: true });
    return true;
})()
"""

/** Owns one WebView. No filesystem, content provider or internet access from the page. */
@SuppressLint("ViewConstructor")
internal class EditorView(
    context: Context,
    private val controller: EditorController,
    private val openImage: ((String) -> EditorImage?)?,
    onTarget: (String, String) -> Unit,
    private val shortcut: (Int) -> Boolean,
) : FrameLayout(context) {
    private val port = controller.connect(onTarget)
    private val imageBase = "/muyu-images/${UUID.randomUUID()}/"
    private val assets = WebViewAssetLoader.Builder()
        .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(context))
        .build()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val incoming = Channel<Pair<String, JavaScriptReplyProxy>>(Channel.UNLIMITED)
    private var browser: WebView? = null
    @Volatile private var released = false

    @SuppressLint("SetJavaScriptEnabled")
    fun start(locale: String) {
        try {
            if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
                val web = WebView(context)
                browser = web
                web.isSaveEnabled = false
                web.settings.apply {
                    javaScriptEnabled = true
                    allowFileAccess = false
                    allowContentAccess = false
                    blockNetworkLoads = true
                    textZoom = 100 // Compose passes the scaled font size via the style command.
                }
                web.webViewClient = if (Build.VERSION.SDK_INT >= 26) RendererClient() else LocalClient()
                WebViewCompat.addWebMessageListener(web, "MarkTextPort", setOf(ORIGIN)) {
                    view, message, origin, main, reply ->
                    if (!released && main && origin.toString() == ORIGIN && view.url == PAGE &&
                        message.type == WebMessageCompat.TYPE_STRING) {
                        message.data?.let { incoming.trySend(it to reply) }
                    }
                }
                addView(web, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
                web.requestFocus()
                web.loadUrl(PAGE)
            } else {
                release(EditorProblem.Unsupported)
                return
            }
        } catch (_: LinkageError) {
            // A disabled provider can fail inside AndroidX's lazy class initializer.
            release(EditorProblem.Unsupported)
            return
        } catch (_: RuntimeException) {
            // A disabled or missing provider can fail before the first navigation.
            release(EditorProblem.Unsupported)
            return
        }
        scope.launch {
            // Keep snapshot parsing off the UI thread without reordering changes and replies.
            for ((raw, reply) in incoming) {
                val message = withContext(Dispatchers.Default) {
                    try { JSONObject(raw) } catch (_: JSONException) { null }
                } ?: continue
                port.receive(message, reply::postMessage)
            }
        }
        scope.launch {
            try {
                controller.open(port, imageBase, locale)
            } catch (failure: EditorFailure) {
                release(if (failure.code == "UNSUPPORTED_PROTOCOL") EditorProblem.Unsupported else EditorProblem.Load)
            }
        }
    }

    private open inner class LocalClient : WebViewClient() {
        private var mounted = false

        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = true

        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse {
            val uri = request.url
            val path = uri.encodedPath.orEmpty()
            if (!released && request.method == "GET" && uri.scheme == "https" &&
                uri.encodedAuthority == WebViewAssetLoader.DEFAULT_DOMAIN && uri.encodedQuery == null) {
                if (uri.toString() == PAGE && request.isForMainFrame ||
                    !request.isForMainFrame && path.startsWith("${ASSETS}assets/") &&
                    '%' !in path && ".." !in path && '\\' !in path) {
                    assets.shouldInterceptRequest(uri)?.let { return it }
                } else if (!request.isForMainFrame && openImage != null && path.startsWith(imageBase)) {
                    val src = android.net.Uri.decode(path.removePrefix(imageBase))
                    if (isDocumentImage(src)) {
                        openImage.invoke(src)?.let { image ->
                            if (!released && image.mimeType.startsWith("image/")) {
                                return WebResourceResponse(image.mimeType, null, 200, "OK",
                                    mapOf("Cache-Control" to "no-store", "X-Content-Type-Options" to "nosniff"),
                                    image.stream)
                            }
                            image.stream.close()
                        }
                    }
                }
            }
            return WebResourceResponse("text/plain", "UTF-8", 404, "Not Found", emptyMap(), null)
        }

        override fun onPageFinished(view: WebView, url: String) {
            if (released || mounted || url != PAGE) return
            mounted = true
            view.evaluateJavascript(MOUNT) {
                if (it != "true") release(EditorProblem.Unsupported)
            }
        }

        override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
            if (request.isForMainFrame) release(EditorProblem.Load)
        }

        override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, error: WebResourceResponse) {
            if (request.isForMainFrame) release(EditorProblem.Load)
        }
    }

    @RequiresApi(26)
    private inner class RendererClient : LocalClient() {
        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            release(EditorProblem.Renderer)
            return true
        }
    }

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        if (event.action == KeyEvent.ACTION_DOWN && event.repeatCount == 0 && controller.ready) {
            if (event.hasModifiers(KeyEvent.META_CTRL_ON) && shortcut(event.keyCode)) return true
            if (event.keyCode == KeyEvent.KEYCODE_TAB && event.hasNoModifiers() &&
                controller.state.mode != EditorMode.Read && browser?.onCheckIsTextEditor() == false) {
                return shortcut(KeyEvent.KEYCODE_TAB)
            }
        }
        return super.dispatchKeyEvent(event)
    }

    suspend fun showKeyboard() {
        val web = browser ?: return
        web.requestFocus()
        // Calling focus again can collapse a selection made with Android's handles.
        if (!web.onCheckIsTextEditor()) controller.command("focus")
        web.post {
            if (!released) SoftwareKeyboardControllerCompat(web).show()
        }
    }

    fun afterPaint(show: () -> Unit) {
        browser?.postVisualStateCallback(0, object : WebView.VisualStateCallback() {
            override fun onComplete(requestId: Long) {
                if (!released) show()
            }
        })
    }

    fun pause() = browser?.onPause()
    fun resume() = browser?.onResume()

    fun unmount(recreating: Boolean) {
        if (!recreating || released) {
            release()
            return
        }
        // onPause starts a save, but the WebView can detach before its reply arrives.
        // Keep this channel alive for the final committed text, including an edit
        // that has not reached the normal idle checkpoint yet.
        scope.launch {
            try {
                controller.finishForRecreation()
            } catch (_: EditorFailure) {
                // An unconfirmed revision enters recovery when disconnected.
            } finally {
                release()
            }
        }
    }

    fun release(problem: EditorProblem? = null) {
        if (released) return
        released = true
        scope.cancel()
        incoming.cancel()
        controller.disconnect(port, problem)
        browser?.let {
            removeView(it)
            it.destroy()
        }
        browser = null
    }
}
