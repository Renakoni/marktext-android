package io.github.renakoni.marktextandroid.document

import android.annotation.SuppressLint
import android.content.Context
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebView
import android.webkit.WebViewClient
import kotlin.coroutines.resume
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONTokener

/** A disposable, network-isolated reader for Capacitor's original profile. No app or JS bridge. */
internal object LegacyWebView {
    private const val ORIGIN = "https://localhost/"
    private const val STALL_MS = 15_000L

    @SuppressLint("SetJavaScriptEnabled")
    suspend fun read(context: Context, origin: String = ORIGIN): LegacySource = withContext(Dispatchers.Main.immediate) {
        val unavailable = LegacySource(unavailable = true)
        var view: WebView? = null
        try {
            val reader = WebView(context)
            view = reader
            reader.settings.apply {
                blockNetworkLoads = true
                allowFileAccess = false
                allowContentAccess = false
                domStorageEnabled = true
                javaScriptEnabled = true
            }
            var gone = false
            reader.webViewClient = object : WebViewClient() {
                override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                    gone = true
                    return true
                }
            }
            reader.loadDataWithBaseURL(origin, PAGE, "text/html", "utf-8", null)
            val ready = withTimeoutOrNull(STALL_MS) {
                while (!gone && reader.evaluate("!!window.legacyReady") != "true") delay(30)
                !gone
            }
            if (ready != true) return@withContext unavailable
            LegacySource(
                single = reader.value("draft"),
                drafts = reader.value("drafts"),
                indexed = reader.value("indexed"),
                migrationSource = reader.value("source"),
                handoff = reader.value("editor-recovery-handoff"),
                recents = reader.value("recent-documents"),
                pins = reader.value("pinned-documents"),
                images = reader.value("imported-image-registry"),
                unavailable = reader.evaluate("window.legacyFailed") != "false",
            )
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            unavailable
        } catch (_: LinkageError) {
            unavailable
        } finally {
            view?.destroy()
        }
    }

    private suspend fun WebView.evaluate(script: String): String = checkNotNull(
        withTimeoutOrNull(STALL_MS) {
            suspendCancellableCoroutine { result ->
                evaluateJavascript(script) { value -> result.resume(value) }
            }
        },
    )

    // Only constant key names and numeric offsets enter JavaScript. Never splice user data into it.
    private suspend fun WebView.value(key: String): String? {
        val length = evaluate("window.legacyLength('$key')").toInt()
        if (length < 0) return null
        val text = StringBuilder()
        while (text.length < length) {
            val json = evaluate("window.legacyPart('$key',${text.length})")
            withContext(Dispatchers.Default) {
                val part = JSONTokener(json).nextValue() as String
                check(part.isNotEmpty())
                text.append(part)
            }
        }
        check(text.length == length)
        return withContext(Dispatchers.Default) { text.toString() }
    }

    // ES5 for devices too old to load the editor. Abort any implicit IDB creation on old engines
    // without databases(). Never update a marker, consume a handoff, or open a readwrite transaction.
    private const val PAGE = """
        <!doctype html><meta charset="utf-8"><script>
        (function () {
          var data = {}, prefix = 'marktext-for-android:', dbName = prefix + 'drafts';
          window.legacyFailed = false;
          function done() { window.legacyReady = true; }
          function failed() { window.legacyFailed = true; done(); }
          window.legacyLength = function (key) {
            return typeof data[key] === 'string' ? data[key].length : -1;
          };
          window.legacyPart = function (key, start) {
            var s = data[key], end = start + 32768, last = s.charCodeAt(end - 1);
            if (last >= 0xd800 && last <= 0xdbff && end < s.length) end--;
            return s.slice(start, end);
          };
          ['draft', 'drafts', 'editor-recovery-handoff', 'recent-documents',
           'pinned-documents', 'imported-image-registry'].forEach(function (key) {
            try { data[key] = localStorage.getItem(prefix + key); }
            catch (e) { window.legacyFailed = true; }
          });
          function open() {
            var request, missing = false;
            try { request = indexedDB.open(dbName); } catch (e) { return failed(); }
            request.onupgradeneeded = function () { missing = true; request.transaction.abort(); };
            request.onerror = function () { if (missing) done(); else failed(); };
            request.onblocked = failed;
            request.onsuccess = function () {
              var db = request.result;
              try {
                var tx = db.transaction('snapshots', 'readonly'), store = tx.objectStore('snapshots');
                var drafts = store.get('drafts'), source = store.get('migration-source');
                tx.onabort = failed;
                tx.oncomplete = function () {
                  data.indexed = drafts.result;
                  data.source = source.result;
                  if (data.indexed !== undefined && typeof data.indexed !== 'string') return failed();
                  done();
                };
              } catch (e) { failed(); }
              finally { db.close(); }
            };
          }
          try {
            if (indexedDB.databases) {
              indexedDB.databases().then(function (list) {
                if (list.some(function (db) { return db.name === dbName; })) open();
                else done();
              }, failed);
            } else open();
          } catch (e) { failed(); }
        })();
        </script>
    """
}
