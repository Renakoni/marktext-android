package io.github.renakoni.marktextandroid.document

import android.annotation.SuppressLint
import android.webkit.WebView
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import java.util.UUID
import kotlin.coroutines.resume
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class LegacyWebViewTest {
    private val context = InstrumentationRegistry.getInstrumentation().targetContext
    // Never seed the app's real origin, even on debug builds.
    private val origin = "https://n5-${UUID.randomUUID()}.invalid/"

    @Test fun readsOnlyTheOldOriginWithoutRetiringAnySource() = runBlocking {
        assertTrue(context.packageName.endsWith(".debug"))
        seed()
        val before = LegacyWebView.read(context, origin)
        assertEquals("\uFEFF旧稿\r\n  ", before.single)
        assertEquals("indexeddb:v1", before.drafts)
        assertEquals("missing", before.migrationSource)
        val parsed = before.parse()
        assertTrue(parsed.issues.toString(), parsed.issues.isEmpty())
        assertEquals(3, parsed.documents.size)
        val draft = parsed.documents.single { it.summary.id == "idb" }
        assertEquals("a".repeat(32767) + "🚲\u0000\r\n结束", draft.markdown)
        assertEquals("重载稿", parsed.documents.single { it.summary.kind == DocumentKind.RECOVERY }.markdown)
        assertEquals(before, LegacyWebView.read(context, origin))
    }

    @SuppressLint("SetJavaScriptEnabled")
    private suspend fun seed() = withContext(Dispatchers.Main) {
        val view = WebView(context)
        try {
            view.settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                blockNetworkLoads = true
            }
            view.loadDataWithBaseURL(origin, """
                <!doctype html><meta charset="utf-8"><script>
                var p = 'marktext-for-android:';
                localStorage.setItem(p+'draft', '\uFEFF旧稿\r\n  ');
                localStorage.setItem(p+'drafts', 'indexeddb:v1');
                localStorage.setItem(p+'editor-recovery-handoff',
                    JSON.stringify({documentState:{id:'reload',markdown:'重载稿'}}));
                var req = indexedDB.open(p+'drafts', 1);
                req.onupgradeneeded = function() { req.result.createObjectStore('snapshots'); };
                req.onsuccess = function() {
                    var db = req.result, tx = db.transaction('snapshots','readwrite'), store = tx.objectStore('snapshots');
                    store.put(JSON.stringify([{id:'idb', markdown:Array(32768).join('a')+'🚲\u0000\r\n结束'}]), 'drafts');
                    store.put('missing', 'migration-source');
                    tx.oncomplete = function() { db.close(); window.seeded = true; };
                };
                </script>
            """, "text/html", "utf-8", null)
            withTimeout(30_000L) {
                do {
                    delay(30)
                    val result = suspendCancellableCoroutine<String> { continuation ->
                        view.evaluateJavascript("!!window.seeded") { continuation.resume(it) }
                    }
                } while (result != "true")
            }
        } finally {
            view.destroy()
        }
    }
}
