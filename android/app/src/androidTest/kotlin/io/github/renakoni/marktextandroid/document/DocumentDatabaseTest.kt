package io.github.renakoni.marktextandroid.document

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import io.github.renakoni.marktextandroid.storage.FileTarget
import java.io.ByteArrayOutputStream
import java.util.UUID
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class DocumentDatabaseTest {
    private val context = InstrumentationRegistry.getInstrumentation().targetContext
    private val name = "n5-test-${UUID.randomUUID()}.db"
    private lateinit var db: DocumentDatabase
    private lateinit var store: DocumentStore
    private val old = LegacySource(
        single = "\uFEFF# 旧单稿\r\n\r\n空格  \r\n\t\n",
        drafts = "indexeddb:v1",
        indexed = """[{"id":"empty","displayName":"清空","markdown":""},
            {"id":"android-recovery:content://test/hidden","markdown":"![图](marktext-image://local/hidden.png)\r\n"}]""",
    )

    @Before fun reopen() {
        if (::db.isInitialized) db.close()
        db = DocumentDatabase.build(context, name)
        store = DocumentStore(db)
    }

    @After fun release() {
        db.close()
        context.deleteDatabase(name)
    }

    @Test fun interruptedCopyVerificationAndActivationAreAtomicAndRetryable() = runBlocking {
        for (stage in listOf(
            "BEFORE INSERT ON document_parts",
            "BEFORE INSERT ON legacy_imports",
            "AFTER INSERT ON legacy_imports WHEN NEW.`key` = 'legacy-complete-v1'",
        )) {
            db.openHelper.writableDatabase.execSQL(
                "CREATE TEMP TRIGGER fail $stage BEGIN SELECT RAISE(ABORT, 'test interruption'); END",
            )
            val error = runCatching { store.importOnce { old } }.exceptionOrNull()
            assertTrue("Expected the injected rollback", error is android.database.sqlite.SQLiteException)
            reopen()
            assertTrue(store.documents.first().isEmpty())
        }
        assertEquals(ImportReport(3, emptySet()), store.importOnce { old })
        reopen()
        assertEquals(old.single, store.read("legacy-draft")!!.markdown)
        assertEquals("旧单稿", store.read("legacy-draft")!!.summary.title)
        val empty = store.read("empty")!!
        assertEquals("", empty.markdown)
        assertEquals("清空", empty.summary.title)
        val recovery = store.read("android-recovery:content://test/hidden")!!
        assertEquals("content://test/hidden", recovery.summary.sourceUri)
        assertEquals("![图](marktext-image://local/hidden.png)\r\n", recovery.markdown)
        store.commit(empty.copy(markdown = "重开后修改 🚲\r\n"))
        reopen()
        assertEquals(ImportReport(0, emptySet()), store.importOnce { error("Do not re-read the WebView") })
        assertEquals("重开后修改 🚲\r\n", store.read("empty")!!.markdown)
        assertEquals(3, store.documents.first().size)

        val exported = ByteArrayOutputStream()
        assertEquals(3, store.exportDrafts(exported))
        val copies = LegacySource(drafts = exported.toString("UTF-8")).parse()
        assertTrue(copies.issues.isEmpty())
        assertEquals(3, copies.documents.size)
        for (copy in copies.documents) {
            val stored = store.read(copy.summary.id)!!
            assertEquals(stored.summary.displayName, copy.summary.displayName)
            assertEquals(stored.summary.sourceUri, copy.summary.sourceUri)
            assertEquals(stored.markdown, copy.markdown)
        }
    }

    @Test fun partialRetryDoesNotReplaceNativeEditsOrResurrectRemovedCopies() = runBlocking {
        val broken = old.copy(indexed = null)
        assertFalse(store.importOnce { broken }.complete)
        val local = store.read("legacy-draft")!!
        store.commit(local.copy(markdown = "native"))
        reopen()
        assertEquals(ImportReport(0, setOf(ImportIssue.MISSING_SNAPSHOT)), store.importOnce { broken })
        assertEquals("native", store.read("legacy-draft")!!.markdown)
        store.remove("legacy-draft")
        val reports = List(2) { async { store.importOnce { old } } }.awaitAll()
        assertEquals(2, reports.sumOf { it.imported })
        assertNull(store.read("legacy-draft"))
        assertEquals(2, store.documents.first().size)
    }

    @Test fun malformedSiblingDoesNotBlockTheFirstCopyOrItsRetry() = runBlocking {
        val damaged = old.copy(indexed = """[{"id":"bad","markdown":"\ud800!"}]""")
        assertEquals(ImportReport(1, setOf(ImportIssue.DRAFTS)), store.importOnce { damaged })
        reopen()
        assertEquals(old.single, store.read("legacy-draft")!!.markdown)
        assertNull(store.read("bad"))
        val repaired = damaged.copy(indexed = """[{"id":"bad","markdown":"已修复 🚲"}]""")
        assertEquals(ImportReport(1, emptySet()), store.importOnce { repaired })
        assertEquals("已修复 🚲", store.read("bad")!!.markdown)
        assertEquals(2, store.documents.first().size)
    }

    @Test fun longBodiesStayOutOfRecentsAndOnlyChangedChunksAreReplaced() = runBlocking {
        val text = "a".repeat(32767) + "🚲\u0000\n![图](data:image/png;base64," + "b".repeat(6_400_000) + ")\r\n"
        val doc = StoredDocument(DocumentSummary("large", "large", DocumentKind.DRAFT, 1), text)
        val saved = store.commit(doc)
        reopen()
        assertEquals(text, store.read("large")!!.markdown)
        assertEquals(1, store.documents.first().size)
        assertFalse(store.renameDraft("large", text))
        assertEquals("large", store.documents.first().single().title)
        val sql = db.openHelper.writableDatabase
        sql.execSQL("""CREATE TEMP TRIGGER protect_prefix BEFORE INSERT ON document_parts
            WHEN NEW.documentId = 'large' AND NEW.part = 0 BEGIN SELECT RAISE(ABORT, 'rewrote prefix'); END""")
        val tail = store.commit(saved.copy(markdown = text + "最后"))
        assertTrue(runCatching { store.commit(tail.copy(markdown = "破坏")) }.isFailure)
        reopen()
        assertEquals(text + "最后", store.read("large")!!.markdown)
        val cleared = store.commit(tail.copy(markdown = ""))
        assertEquals("", store.read("large")!!.markdown)
        assertTrue(runCatching { store.commit(tail) }.isFailure)
        assertEquals(cleared, store.read("large"))
    }

    @Test fun damagedBodyIsNotSilentlyReplacedByAnEmptyDraft() = runBlocking {
        store.commit(StoredDocument(DocumentSummary("lost", "标题", DocumentKind.DRAFT, 1), "正文"))
        db.openHelper.writableDatabase.execSQL("DELETE FROM document_parts")
        reopen()
        assertTrue(runCatching { store.read("lost") }.isFailure)
        assertEquals("标题", store.documents.first().single().title)
        val small = StoredDocument(DocumentSummary("small", "草稿", DocumentKind.DRAFT, 2), "独立")
        store.commit(small)
        assertEquals("独立", store.read("small")!!.markdown)
    }

    @Test fun unreadableDatabaseIsNotDeletedOrReplaced() = runBlocking {
        db.close()
        val original = "damaged database test".repeat(512).toByteArray()
        val file = context.getDatabasePath(name)
        file.parentFile!!.mkdirs()
        file.writeBytes(original)
        reopen()
        assertTrue(runCatching { store.read("id") }.isFailure)
        assertTrue(file.readBytes().contentEquals(original))
    }

    @Test fun competingCommitsRequireTheOriginalTokenAndPreserveMetadata() = runBlocking {
        val base = store.commit(StoredDocument(DocumentSummary("id", "草稿", DocumentKind.DRAFT, 1), "前"))
        store.setPinned("id", true)
        store.renameDraft("id", "命名")
        val edits = (1..2).map { async { runCatching { store.commit(base.copy(markdown = it.toString())) } } }
        assertEquals(1, edits.awaitAll().count { it.isSuccess })
        val winner = store.read("id")!!
        assertEquals("命名", winner.summary.title)
        assertTrue(winner.summary.pinnedAt != null)
        assertTrue(store.remove("id"))
        assertTrue(runCatching { store.commit(winner) }.isFailure)
        assertNull(store.read("id"))
    }

    @Test fun providerRenameMovesPinsAndReferencesButNeverMergesRecoveryBodies() = runBlocking {
        val oldUri = "content://test/before"
        val uri = "content://test/after"
        val before = DocumentSummary(fileId(oldUri), "before.md", DocumentKind.FILE, 1, oldUri)
        val next = FileTarget(uri, "after.md", "utf8", false, "V", true, true)
        store.remember(before)
        store.setPinned(before.id, true)
        store.remember(DocumentSummary(fileId(uri), "other.md", DocumentKind.FILE, 2, uri))
        for (source in listOf(oldUri, uri)) {
            val draft = DocumentSummary("android-recovery:$source", "copy", DocumentKind.RECOVERY, 1, source)
            store.commit(StoredDocument(draft, "draft:$source"))
        }
        val opened = store.read("android-recovery:$oldUri")!!
        assertTrue(store.renamedFile(before, next))
        assertFalse(store.renamedFile(before, next))
        store.commit(opened)
        reopen()
        val rows = store.documents.first()
        assertEquals(3, rows.size)
        val renamed = rows.single { it.kind == DocumentKind.FILE }
        assertTrue(renamed.pinnedAt != null)
        assertEquals("after.md", renamed.title)
        assertEquals(fileId(uri), renamed.id)
        assertTrue(rows.all { it.sourceUri == uri })
        for (source in listOf(oldUri, uri)) {
            assertEquals("draft:$source", store.read("android-recovery:$source")!!.markdown)
        }
        assertTrue(store.renamedFile(renamed, next.copy(persisted = false)))
        assertEquals(2, store.documents.first().size)
        val output = ByteArrayOutputStream()
        store.exportDrafts(output)
        val exported = LegacySource(drafts = output.toString("UTF-8")).parse()
        assertEquals(2, exported.documents.size)
        assertTrue(exported.documents.all { it.summary.sourceUri == uri })
    }

    @Test fun staleOrUnboundCloudRenameCannotBorrowAnAccountOrRestoreARemovedEntry() = runBlocking {
        val uri = "cloud:onedrive:42"
        val previous = DocumentSummary(fileId(uri, "a"), "file.md", DocumentKind.FILE, 1, uri, accountSession = "a")
        val target = FileTarget(uri, "new.md", "utf8", false, "V", true, true, accountSession = "a")
        store.remember(previous)
        assertFalse(store.renamedFile(previous, target.copy(accountSession = "b")))
        assertTrue(store.renamedFile(previous, target))
        assertFalse(store.renamedFile(previous, target.copy(displayName = "slow.md")))
        val actual = store.documents.first().single()
        assertEquals("new.md", actual.title)
        assertEquals("a", actual.accountSession)
        store.remove(actual.id)
        assertFalse(store.renamedFile(actual, target))
        assertTrue(store.documents.first().isEmpty())
    }
}
