package io.github.renakoni.marktextandroid.document

import io.github.renakoni.marktextandroid.storage.FileTarget
import io.github.renakoni.marktextandroid.storage.OpenedFile
import io.github.renakoni.marktextandroid.storage.StorageException
import java.io.IOException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class DocumentSessionTest {
    private val target = FileTarget("cloud:onedrive:42", "稿.md", "utf16le", true, "A", true, true, "account", "crlf")
    private val file = DocumentInput.file(OpenedFile(target, "初稿"))
    private val store = MemoryStore()

    private class MemoryStore : SessionStore {
        val local = mutableMapOf<String, StoredDocument>()
        val history = mutableListOf<DocumentSummary>()
        var fail = false
        var failIndex = false
        var waitFor: CompletableDeferred<Unit>? = null
        var commits = 0

        override suspend fun commit(document: StoredDocument): StoredDocument {
            waitFor?.await()
            if (fail) throw IOException()
            check(local[document.summary.id]?.token == document.token)
            return document.copy(token = (++commits).toString()).also { local[it.summary.id] = it }
        }

        override suspend fun remember(summary: DocumentSummary) {
            if (failIndex) throw IOException()
            history += summary
        }

        override suspend fun removeRecovery(id: String, token: String) {
            if (local[id]?.token == token) local.remove(id)
        }
    }

    private class Editor(val session: DocumentSession) : SessionEditor {
        val id = session.state.value!!.sessionId
        var copy = EditorSnapshot(id, 0, session.state.value!!.initialMarkdown)
        var refuseClose = false
        var snapshotFailed = false
        var captured: Long? = null
        var closed = false
        var snapshots = 0
        var waitFor: CompletableDeferred<Unit>? = null
        init { session.attach(id, this) }

        fun edit(revision: Long, text: String, composing: Boolean = false) {
            copy = EditorSnapshot(id, revision, text, composing)
            session.changed(id, revision, composing)
        }

        override suspend fun snapshot(): EditorSnapshot {
            snapshots++
            if (snapshotFailed) throw IOException("renderer gone")
            val before = copy
            waitFor?.await()
            captured = before.revision
            return before
        }

        override suspend fun close(revision: Long): Boolean {
            closed = !refuseClose && revision == captured && revision == copy.revision && !copy.pendingComposition
            return closed
        }
    }

    private fun TestScope.session(
        write: suspend (FileTarget, String) -> FileTarget = { file, _ -> file },
    ) = DocumentSession(backgroundScope, store, write).apply { autosaveDelayMillis = null }

    @Test fun lateReadAndErrorDoNotTouchTheNewDocumentOrHistory() = runTest {
        val session = session()
        val slow = CompletableDeferred<DocumentInput>()
        val first = async { session.open { slow.await() } }
        runCurrent()
        session.cancelOpen()
        val failing = CompletableDeferred<DocumentInput>()
        val second = async { session.open { failing.await() } }
        runCurrent()
        assertEquals(OpenResult.OPENED, session.open { DocumentInput.blank() })
        val active = Editor(session)
        active.edit(1, "B")
        slow.complete(file)
        failing.completeExceptionally(IOException())
        assertEquals(OpenResult.SUPERSEDED, first.await())
        assertEquals(OpenResult.SUPERSEDED, second.await())
        assertEquals(active.id, session.state.value!!.sessionId)
        assertEquals("B", session.snapshot()!!.markdown)
        assertTrue(store.history.none { it.sourceUri == target.uri })
    }

    @Test fun aReadOfTheSameTargetThatOverlapsASaveMustNotRestoreTheOldBytes() = runTest {
        val session = session { file, _ -> file.copy(version = "new") }
        session.open { file }
        val editor = Editor(session)
        val reply = CompletableDeferred<DocumentInput>()
        val reopen = async { session.open { reply.await() } }
        runCurrent()
        editor.edit(1, "已经保存的新版")
        assertEquals(SaveResult.SAVED, session.save())
        reply.complete(file)
        assertEquals(OpenResult.SUPERSEDED, reopen.await())
        assertFalse(editor.closed)
        assertEquals("new", session.state.value!!.target?.version)
        assertEquals("已经保存的新版", session.snapshot()!!.markdown)

        // A final capture may also beat the renderer's change notification.
        editor.copy = EditorSnapshot(editor.id, 2, "迟到的编辑")
        assertEquals(OpenResult.SUPERSEDED, session.open { file })
        assertFalse(editor.closed)
        assertEquals("迟到的编辑", session.snapshot()!!.markdown)
        assertEquals(2L, session.state.value!!.savedRevision)
    }

    @Test fun delayedFileWriteCoalescesAndOnlyAdvancesItsOwnBaseVersion() = runTest {
        val writes = mutableListOf<Pair<FileTarget, String>>()
        val release = CompletableDeferred<Unit>()
        val latest = CompletableDeferred<Unit>()
        val session = session { file, markdown ->
            writes += file to markdown
            if (markdown == "七") release.await() else latest.await()
            file.copy(version = if (markdown == "七") "B" else "C")
        }
        session.open { file }
        val editor = Editor(session)
        editor.edit(7, "七")
        val first = async { session.save() }
        val duplicate = async { session.save() }
        runCurrent()
        first.cancel()
        assertEquals("七", store.local.values.single().markdown)
        editor.edit(8, "八")
        val background = async { session.save() }
        val back = async { session.exit() }
        runCurrent()
        assertEquals("八", store.local.values.single().markdown)
        assertEquals(listOf(target to "七"), writes)
        assertFalse(editor.closed)
        assertFalse(session.state.value!!.status == SaveStatus.CLEAN)
        release.complete(Unit)
        assertTrue(first.isCancelled)
        assertEquals(SaveResult.SUPERSEDED, duplicate.await())
        assertEquals("八", store.local.values.single().markdown)
        assertTrue(session.state.value!!.recovered)
        latest.complete(Unit)
        assertEquals(SaveResult.SAVED, background.await())
        assertTrue(back.await())
        assertEquals(listOf(target to "七", target.copy(version = "B") to "八"), writes)
        assertTrue(editor.closed)
        assertTrue(store.local.isEmpty())
        assertNull(session.state.value)
    }

    @Test fun aConfirmedWriteAlsoRetiresAnOlderCheckpointWhenTheLatestLocalCommitFailed() = runTest {
        val session = session { file, text ->
            if (text == "旧版") throw IOException()
            file.copy(version = "B")
        }
        session.open { file }
        val editor = Editor(session)
        editor.edit(1, "旧版")
        assertEquals(SaveResult.FAILED, session.save())
        assertEquals("旧版", store.local.values.single().markdown)
        store.fail = true
        store.failIndex = true
        editor.edit(2, "最新")
        assertEquals(SaveResult.SAVED, session.save())
        assertEquals(SaveStatus.CLEAN, session.state.value!!.status)
        assertTrue(session.state.value!!.indexFailed)
        assertEquals("B", session.state.value!!.target?.version)
        assertTrue(store.local.isEmpty())
    }

    @Test fun aLateCheckpointCannotAdvertiseARecoveryAfterTheFileWasSaved() = runTest {
        val written = CompletableDeferred<Unit>()
        val session = session { file, _ -> written.await(); file.copy(version = "B") }
        session.open { file }
        val editor = Editor(session)
        editor.copy = EditorSnapshot(editor.id, 1, "先于通知的编辑")
        store.fail = true
        val first = async { session.save() }
        runCurrent()
        store.fail = false
        store.waitFor = CompletableDeferred()
        val retry = async { session.save() }
        runCurrent()
        written.complete(Unit)
        runCurrent()
        store.waitFor!!.complete(Unit)
        assertEquals(SaveResult.SAVED, first.await())
        assertEquals(SaveResult.SAVED, retry.await())
        assertTrue(store.local.isEmpty())
        assertEquals(SaveStatus.CLEAN, session.state.value!!.status)
        assertFalse(session.state.value!!.recovered)
    }

    @Test fun aStalledProviderAndLocalCommitOnlyCaptureAndWriteTheLatestQueuedRevision() = runTest {
        val gate = CompletableDeferred<Unit>()
        val requests = mutableListOf<String>()
        val session = session { file, text ->
            requests += text
            gate.await()
            file.copy(version = text)
        }
        session.open { file }
        val editor = Editor(session)
        val saves = (1L..30L).map { revision ->
            if (revision == 2L) store.waitFor = CompletableDeferred()
            editor.edit(revision, "r$revision")
            async { session.save() }.also { runCurrent() }
        }
        assertEquals(2, editor.snapshots)
        store.waitFor!!.complete(Unit)
        runCurrent()
        assertEquals(3, editor.snapshots)
        assertEquals(listOf("r1"), requests)
        assertEquals("r30", store.local.values.single().markdown)
        gate.complete(Unit)
        assertEquals(List(29) { SaveResult.SUPERSEDED } + SaveResult.SAVED, saves.awaitAll())
        assertEquals(listOf("r1", "r30"), requests)
        assertEquals("r30", session.state.value!!.target?.version)
        assertTrue(store.local.isEmpty())
    }

    @Test fun oldWriteAfterReopeningSameUriCannotClearNewRecoveryOrDirtyState() = runTest {
        val release = CompletableDeferred<Unit>()
        val nextRelease = CompletableDeferred<Unit>()
        val session = session { file, text ->
            if (text == "旧会话") release.await() else nextRelease.await()
            file.copy(version = text)
        }
        session.open { file }
        val old = Editor(session)
        old.edit(1, "旧会话")
        val first = async { session.save() }
        runCurrent()
        assertTrue(session.exit(keepRecovery = true))
        session.open { file }
        val current = Editor(session)
        current.edit(1, "新会话")
        val next = async { session.save() }
        runCurrent()
        assertTrue(store.local.values.any { it.markdown == "新会话" })
        old.edit(99, "过期")
        release.complete(Unit)
        assertEquals(SaveResult.SUPERSEDED, first.await())
        assertTrue(session.state.value!!.recovered)
        assertEquals(SaveStatus.SAVING, session.state.value!!.status)
        assertEquals("A", session.state.value!!.target?.version)
        assertEquals(setOf("旧会话", "新会话"), store.local.values.map { it.markdown }.toSet())
        nextRelease.complete(Unit)
        assertEquals(SaveResult.SAVED, next.await())
        assertEquals("旧会话", store.local.values.single().markdown)
        assertEquals("新会话", session.state.value!!.target?.version)
        assertEquals(current.id, session.state.value!!.sessionId)
        assertEquals("新会话", session.snapshot()!!.markdown)
        assertFalse(current.closed)
    }

    @Test fun staleCloudConflictDoesNotMarkAnUnrelatedDraftAsFailed() = runTest {
        val release = CompletableDeferred<Unit>()
        val session = session { _, _ ->
            release.await()
            throw StorageException("CLOUD_DOCUMENT_CONFLICT")
        }
        session.open { file }
        Editor(session).edit(1, "已保护的修订")
        val saving = async { session.save() }
        runCurrent()
        assertTrue(session.exit(keepRecovery = true))
        session.open { DocumentInput.blank() }
        Editor(session).edit(1, "另一篇")
        val state = session.state.value!!
        release.complete(Unit)
        assertEquals(SaveResult.SUPERSEDED, saving.await())
        assertEquals(state, session.state.value)
        assertEquals("已保护的修订", store.local.values.single().markdown)
    }

    @Test fun cleanExitAndSharingRequireAStableNonComposingSnapshot() = runTest {
        val session = session()
        session.open { DocumentInput.blank() }
        val editor = Editor(session)
        editor.snapshotFailed = true
        assertFalse(session.exit())
        assertEquals(SaveStatus.FAILED, session.state.value!!.status)
        editor.snapshotFailed = false
        assertEquals(SaveResult.SAVED, session.save())
        editor.edit(1, "pin", true)
        assertNull(session.snapshot())
        assertEquals(SaveResult.COMPOSING, session.save())
        assertFalse(session.exit())
        assertFalse(editor.closed)
        assertEquals(0, store.commits)
        editor.edit(1, "拼")
        editor.refuseClose = true
        assertFalse(session.exit())
        assertEquals("拼", store.local.values.single().markdown)
        editor.refuseClose = false
        assertTrue(session.exit())
        assertEquals(1, store.commits)
    }

    @Test fun failedWriteAndRecoveryBlockReplacementAndDirtyDiscard() = runTest {
        val session = session { _, _ -> throw StorageException("CLOUD_DOCUMENT_CONFLICT") }
        session.open { file }
        val editor = Editor(session)
        editor.edit(1, "在写")
        store.fail = true
        assertEquals(OpenResult.BLOCKED, session.open { DocumentInput.blank() })
        assertEquals(SaveStatus.CONFLICT, session.state.value!!.status)
        assertFalse(session.state.value!!.recovered)
        assertFalse(session.exit(keepRecovery = true))
        editor.edit(2, "还在写")
        assertFalse(session.discard(editor.id, 1))
        assertFalse(editor.closed)
        store.fail = false
        assertEquals(SaveResult.CONFLICT, session.save())
        assertTrue(session.state.value!!.recovered)
        assertTrue(session.exit(keepRecovery = true))
        assertEquals("还在写", store.local.values.single().markdown)
    }

    @Test fun aCancelledOrOutdatedSaveAsCannotRetargetAnEditedDraft() = runTest {
        val session = session()
        session.open { DocumentInput.blank() }
        val editor = Editor(session)
        editor.edit(1, "第一版")
        assertEquals(SaveResult.CANCELLED, session.saveAs { _, _ -> null })
        val result = session.saveAs { snapshot, original ->
            assertNull(original)
            assertEquals("第一版", snapshot.markdown)
            editor.edit(2, "新输入")
            target
        }
        assertEquals(SaveResult.COPIED, result)
        assertNull(session.state.value!!.target)
        assertFalse(editor.closed)
        assertEquals(SaveResult.SAVED, session.saveAs { _, _ -> target })
        assertTrue(editor.closed)
        assertEquals(target, session.state.value!!.target)
        assertEquals("新输入", session.state.value!!.initialMarkdown)
        assertEquals("新输入", store.local.values.single().markdown)
    }

    @Test fun unmountedImportIsPreservedButPristineBlankDoesNotCreateAnEmptyRow() = runTest {
        val session = session()
        session.open { DocumentInput.blank() }
        assertTrue(session.exit())
        assertTrue(store.local.isEmpty())
        session.open { DocumentInput.imported("题".repeat(40_000), "  \r\n") }
        assertNull(store.local.values.single().summary.displayName)
        assertEquals("  \r\n", store.local.values.single().markdown)
        val editor = Editor(session)
        editor.edit(1, "")
        assertTrue(session.exit())
        assertEquals("", store.local.values.single().markdown)
    }

    @Test fun boundedAutosaveDoesNotStarveDuringContinuousEditsAndNeverWritesComposition() = runTest {
        val session = session()
        session.autosaveDelayMillis = 500
        session.open { DocumentInput.blank() }
        val editor = Editor(session)
        repeat(15) {
            editor.edit(it + 1L, "编辑$it")
            advanceTimeBy(400)
        }
        assertEquals(1, store.commits)
        editor.edit(16, "应", true)
        advanceTimeBy(6000)
        assertEquals(1, store.commits)
        editor.edit(17, "应该")
        advanceTimeBy(501)
        assertEquals(2, store.commits)
        assertEquals("应该", store.local.values.single().markdown)
    }

    @Test fun discardConfirmsThePromptRevisionWithoutAutosavingBehindIt() = runTest {
        val session = session()
        session.autosaveDelayMillis = 200
        session.open { DocumentInput.blank() }
        val editor = Editor(session)
        editor.edit(1, "放弃这一版")
        val gate = CompletableDeferred<Unit>()
        editor.waitFor = gate
        val discard = async { session.discard(editor.id, 1) }
        runCurrent()
        advanceTimeBy(500)
        gate.complete(Unit)
        assertTrue(discard.await())
        runCurrent()
        assertTrue(editor.closed)
        assertTrue(store.local.isEmpty())
    }

    @Test fun changesWhileConfirmingDiscardKeepTheNewerTextAndRestoreAutosave() = runTest {
        val session = session()
        session.autosaveDelayMillis = 200
        session.open { DocumentInput.blank() }
        val editor = Editor(session)
        editor.edit(1, "旧")
        val gate = CompletableDeferred<Unit>()
        editor.waitFor = gate
        val discard = async { session.discard(editor.id, 1) }
        runCurrent()
        editor.edit(2, "保留新输入")
        gate.complete(Unit)
        assertFalse(discard.await())
        assertFalse(editor.closed)
        advanceTimeBy(201)
        assertEquals("保留新输入", store.local.values.single().markdown)
    }

    @Test fun discardingAfterAFailedCheckpointKeepsTheLastDurableCopy() = runTest {
        val session = session { _, _ -> throw IOException() }
        session.open { file }
        val editor = Editor(session)
        editor.edit(1, "正文")
        assertEquals(SaveResult.CANCELLED, session.saveAs { _, _ -> null })
        assertEquals(SaveStatus.DIRTY, session.state.value!!.status)
        assertTrue(session.state.value!!.recovered)
        editor.edit(2, "最新")
        store.fail = true
        assertFalse(session.exit(keepRecovery = true))
        assertEquals(SaveStatus.FAILED, session.state.value!!.status)
        assertFalse(session.state.value!!.recovered)
        assertFalse(editor.closed)
        assertTrue(session.discard(editor.id, 2))
        assertEquals("正文", store.local.values.single().markdown)
    }

    @Test fun staleSnapshotCannotMarkTheNextRevisionAsFailedOrSaved() = runTest {
        val session = session()
        session.open { DocumentInput.blank() }
        val editor = Editor(session)
        val gate = CompletableDeferred<Unit>()
        editor.waitFor = gate
        editor.edit(1, "相同")
        val save = async { session.save() }
        runCurrent()
        editor.edit(2, "相同")
        gate.complete(Unit)
        assertEquals(SaveResult.SUPERSEDED, save.await())
        assertEquals(SaveStatus.DIRTY, session.state.value!!.status)
        assertTrue(store.local.isEmpty())
        assertEquals(SaveResult.SAVED, session.save())
        assertEquals(2L, session.state.value!!.savedRevision)
    }

    @Test fun changingASettingDuringCommitDoesNotCancelTheTransaction() = runTest {
        val session = session()
        session.autosaveDelayMillis = 100
        session.open { DocumentInput.blank() }
        val editor = Editor(session)
        store.waitFor = CompletableDeferred()
        editor.edit(1, "同样")
        advanceTimeBy(101)
        assertEquals(SaveStatus.SAVING, session.state.value!!.status)
        session.autosaveDelayMillis = null
        editor.edit(2, "同样")
        store.waitFor!!.complete(Unit)
        runCurrent()
        assertEquals(1, store.commits)
        assertEquals(SaveStatus.DIRTY, session.state.value!!.status)
        assertTrue(session.exit())
        assertEquals(2, store.commits)
    }

    @Test fun remoteReadOnlyAndConflictingVersionsLeaveIndependentRecoveries() = runTest {
        var writes = 0
        val session = session { file, _ -> writes++; file.copy(accountSession = "different") }
        session.open { DocumentInput.file(OpenedFile(target.copy(canWrite = false, accountSession = "other"), "")) }
        Editor(session).edit(1, "只读稿")
        assertEquals(SaveResult.READ_ONLY, session.save())
        assertEquals(0, writes)
        assertTrue(session.exit(keepRecovery = true))
        session.open { file }
        assertEquals(listOf("other", target.accountSession), store.history.map { it.accountSession })
        assertEquals(2, store.history.map { it.id }.distinct().size)
        Editor(session).edit(1, "冲突稿")
        assertEquals(SaveResult.CONFLICT, session.save())
        assertEquals(target, session.state.value!!.target)
        assertEquals(setOf("只读稿", "冲突稿"), store.local.values.map { it.markdown }.toSet())
    }

    @Test fun blockedIncomingKeepsTheCurrentEditorAndOnlyQueuesTheNewestIntent() = runTest {
        val session = session { _, _ -> throw IOException() }
        session.open { file }
        val editor = Editor(session)
        editor.edit(1, "原件")
        store.fail = true
        val incoming = session.incoming
        incoming.submit(DocumentInput.imported("1", "一"))
        val first = incoming.blocked.value!!
        assertEquals("1", first.title)
        assertFalse(first.recovered)
        incoming.submit(DocumentInput.imported("2", "二"))
        incoming.submit(DocumentInput.imported("3", "三"))
        assertEquals("原件", session.snapshot()!!.markdown)
        assertFalse(editor.closed)
        incoming.resolve(first, IncomingChoice.CANCEL)
        val last = incoming.blocked.value!!
        assertEquals("3", last.title)
        incoming.resolve(first, IncomingChoice.DISCARD)
        editor.edit(2, "修改后的原件")
        incoming.resolve(last, IncomingChoice.DISCARD)
        assertFalse(editor.closed)
        store.fail = false
        incoming.resolve(incoming.blocked.value!!, IncomingChoice.KEEP_RECOVERY)
        assertTrue(editor.closed)
        assertNull(incoming.blocked.value)
        assertEquals("三", session.snapshot()!!.markdown)
        assertEquals(setOf("修改后的原件", "三"), store.local.values.map { it.markdown }.toSet())
    }

    @Test fun incomingDuringDestinationPickerWaitsUntilCancellation() = runTest {
        val session = session()
        session.open { DocumentInput.blank() }
        val editor = Editor(session)
        editor.edit(1, "原件")
        session.saveAs { _, _ ->
            session.incoming.submit(DocumentInput.imported("2", "新稿"))
            assertFalse(editor.closed)
            null
        }
        assertTrue(editor.closed)
        assertEquals("新稿", session.state.value!!.initialMarkdown)
        assertEquals(setOf("原件", "新稿"), store.local.values.map { it.markdown }.toSet())
    }
}
