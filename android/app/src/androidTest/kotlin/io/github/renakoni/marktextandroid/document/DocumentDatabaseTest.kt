package io.github.renakoni.marktextandroid.document

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import io.github.renakoni.marktextandroid.storage.FileTarget
import io.github.renakoni.marktextandroid.storage.OpenedFile
import java.util.UUID
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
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

    @Before fun reopen() {
        if (::db.isInitialized) db.close()
        db = DocumentDatabase.build(context, name)
        store = DocumentStore(db)
    }

    @After fun release() {
        db.close()
        context.deleteDatabase(name)
    }

    @Test fun interruptedCommitRestoresThePreviousBodyAndTokenOnReopen() = runBlocking {
        val summary = DocumentSummary("draft", "草稿", DocumentKind.DRAFT, 1)
        val first = store.commit(StoredDocument(summary, "\uFEFF" + "段落".repeat(40_000) + "\r\n"))
        db.openHelper.writableDatabase.execSQL("""CREATE TEMP TRIGGER interrupt BEFORE UPDATE ON documents
            WHEN NEW.token != OLD.token BEGIN SELECT RAISE(ABORT, 'interrupted before metadata'); END""")
        val next = first.copy(markdown = "# 新版 🚲\r\n")
        val error = runCatching { store.commit(next) }.exceptionOrNull()
        assertTrue(error is android.database.sqlite.SQLiteException)
        reopen()
        assertEquals(first, store.read("draft"))
        val committed = store.commit(next)
        reopen()
        assertEquals(committed, store.read("draft"))
    }

    @Test fun stoppingDuringAFileWriteKeepsTheNewestCheckpointAfterReopen() = runBlocking {
        val target = FileTarget("content://test/file", "稿.md", "utf8", false, "A", true, true)
        val latest = "\uFEFF# 最新修订 🚲\r\n末尾空格  \r\n"
        val owner = launch {
            val writing = CompletableDeferred<Unit>()
            val session = DocumentSession(this, store) { _, text ->
                assertEquals("第一版", text)
                writing.complete(Unit)
                awaitCancellation()
            }
            session.autosaveDelayMillis = null
            session.open { DocumentInput.file(OpenedFile(target, "原件")) }
            val id = session.state.value!!.sessionId
            var copy = EditorSnapshot(id, 1, "第一版")
            session.attach(id, object : SessionEditor {
                override suspend fun snapshot() = copy
                override suspend fun close(revision: Long) = error("Unexpected close")
            })
            session.changed(id, 1, false)
            launch { session.save() }
            writing.await()
            copy = EditorSnapshot(id, 2, latest)
            session.changed(id, 2, false)
            session.save()
        }
        try {
            withTimeout(15_000) {
                store.documents.first { rows ->
                    val recovery = rows.singleOrNull { it.kind == DocumentKind.RECOVERY }
                    recovery != null && store.read(recovery.id)?.markdown == latest
                }
            }
        } finally {
            owner.cancelAndJoin()
        }
        reopen()
        val rows = store.documents.first()
        val recovery = rows.single { it.kind == DocumentKind.RECOVERY }
        assertEquals(target.uri, recovery.sourceUri)
        assertEquals(latest, store.read(recovery.id)!!.markdown)
        assertNull(store.read(rows.single { it.kind == DocumentKind.FILE }.id))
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
        val copies = listOf(oldUri, uri).associateWith { UUID.randomUUID().toString() }
        for ((source, id) in copies) {
            val draft = DocumentSummary(id, "copy", DocumentKind.RECOVERY, 1, source)
            store.commit(StoredDocument(draft, "draft:$source"))
        }
        val opened = store.read(copies.getValue(oldUri))!!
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
        for ((source, id) in copies) {
            assertEquals("draft:$source", store.read(id)!!.markdown)
        }
        assertTrue(store.renamedFile(renamed, next.copy(persisted = false)))
        val recoveries = store.documents.first()
        assertEquals(2, recoveries.size)
        assertTrue(recoveries.all { it.kind == DocumentKind.RECOVERY && it.sourceUri == uri })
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
