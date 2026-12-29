package io.github.renakoni.marktextandroid.document

import android.content.Context
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue

/** Called on the instrumentation thread after installing the candidate over v0.2.1. */
object LegacyUpgradeCheck {
    @JvmStatic
    fun verify(context: Context) {
        check(context.packageName.endsWith(".debug"))
        runBlocking {
            val store = DocumentStore.open(context)
            val report = store.importLegacy(context)
            assertTrue(report.issues.toString(), report.complete)
            val draft = checkNotNull(store.read("edit"))
            assertEquals("山路", draft.summary.title)
            assertEquals(1781956800000L, draft.summary.createdAt)
            assertEquals("\uFEFF路口  \r\n\r\n末尾 🚲\t\r\n", draft.markdown)
            val recovery = checkNotNull(store.read("android-recovery:content://test/hidden"))
            assertEquals(DocumentKind.RECOVERY, recovery.summary.kind)
            assertEquals("content://test/hidden", recovery.summary.sourceUri)
            assertEquals("# Recovery\r\n\r\n![hidden](marktext-image://local/hidden.png)\r\n", recovery.markdown)
            val beforeRetry = store.documents.first()
            assertEquals(ImportReport(0, emptySet()), store.importLegacy(context))
            assertEquals(beforeRetry, store.documents.first())
            assertEquals(draft, store.read("edit"))
            assertEquals(recovery, store.read(recovery.summary.id))
        }
    }
}
