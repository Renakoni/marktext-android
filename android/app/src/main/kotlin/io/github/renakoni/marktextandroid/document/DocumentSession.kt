package io.github.renakoni.marktextandroid.document

import io.github.renakoni.marktextandroid.storage.FileTarget
import io.github.renakoni.marktextandroid.storage.OpenedFile
import io.github.renakoni.marktextandroid.storage.StorageException
import io.github.renakoni.marktextandroid.storage.StorageFailure
import java.util.UUID
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/**
 * One owner per workspace. Call on the main thread with the ViewModel's main scope.
 * The editor and providers suspend independently. Only an acknowledged close unmounts the editor.
 */
class DocumentSession(
    private val scope: CoroutineScope,
    private val store: SessionStore,
    private val write: suspend (FileTarget, String) -> FileTarget,
) {
    private val current = MutableStateFlow<SessionState?>(null)
    val state = current.asStateFlow()
    val incoming = IncomingDocuments(this)
    internal val choosingDestination get() = active?.choosing == true
    private var active: Editing? = null
    private var nextSession = 0L
    private var transition = 0L
    private val switching = Mutex()
    private val writes = mutableMapOf<String, Mutex>()
    private var idle: Job? = null
    private var deadline: Job? = null

    var autosaveDelayMillis: Long? = 1000
        set(value) {
            require(value == null || value >= 0)
            field = value
            stopTimers()
            schedule()
        }

    private inner class Editing(input: DocumentInput) {
        val local = Mutex()
        val recoveryId = "recovery:" + UUID.randomUUID()
        var token = input.source.token
        var checkpointRevision: Long? = null
        var latest: EditorSnapshot? = null
        var editor: SessionEditor? = null
        var saving: Pair<Long, Deferred<SaveResult>>? = null
        var choosing = false
        var ui = SessionState(
            ++nextSession, input.source.summary.copy(openedAt = System.currentTimeMillis()),
            input.source.markdown, input.target, savedRevision = if (input.needsCommit) null else 0,
            status = if (input.needsCommit) SaveStatus.DIRTY else SaveStatus.CLEAN,
        )
            set(value) {
                field = value
                if (active === this) current.value = value
            }

        fun owns(revision: Long) = active === this && ui.revision == revision && !ui.pendingComposition
    }

    fun cancelOpen() { transition++ }

    suspend fun open(load: suspend () -> DocumentInput): OpenResult {
        val request = ++transition
        val atRead = active?.ui
        val input = attempt { load() } ?: return if (request == transition) OpenResult.FAILED else OpenResult.SUPERSEDED
        return switching.withLock {
            if (request != transition) return OpenResult.SUPERSEDED
            val previous = active
            val sameSource = atRead?.takeIf { it.document.id == input.source.summary.id }
            val left = leave(request, keepRecovery = false, sameSource)
            if (request != transition || (sameSource != null && sameSource.savedRevision != previous?.ui?.savedRevision)) {
                return OpenResult.SUPERSEDED
            }
            if (!left) return OpenResult.BLOCKED
            activate(input)
            OpenResult.OPENED
        }
    }

    private suspend fun activate(input: DocumentInput) {
        val edit = Editing(input)
        active = edit
        current.value = edit.ui
        // A temporary grant or shared text can be our only copy. Its first commit must not
        // depend on the state collector having mounted a functioning renderer.
        if (input.needsCommit) checkpoint(edit, initial = true)
        else if (input.target != null || input.source.token != null) remember(edit)
    }

    fun attach(sessionId: Long, editor: SessionEditor) {
        active?.takeIf { it.ui.sessionId == sessionId }?.editor = editor
    }

    fun changed(sessionId: Long, revision: Long, pendingComposition: Boolean) {
        val edit = active ?: return
        val before = edit.ui
        if (before.sessionId != sessionId || revision < before.revision) return
        if (revision == before.revision && pendingComposition == before.pendingComposition) return
        val clean = revision == before.savedRevision && !pendingComposition
        edit.ui = before.copy(
            revision = revision, pendingComposition = pendingComposition,
            status = if (clean) SaveStatus.CLEAN else SaveStatus.DIRTY,
            recovered = !clean && !pendingComposition && edit.checkpointRevision == revision && before.target != null,
        )
        if (pendingComposition || clean) stopTimers() else schedule()
    }

    private fun schedule() {
        val delayMs = autosaveDelayMillis ?: return
        if (current.value?.status != SaveStatus.DIRTY || current.value?.pendingComposition == true) return
        idle?.cancel()
        idle = scope.launch {
            delay(maxOf(1, delayMs))
            idle = null
            save()
        }
        // Debounce bursts but also checkpoint during uninterrupted typing.
        if (deadline == null) deadline = scope.launch {
            delay(maxOf(5000L, delayMs))
            deadline = null
            save()
        }
    }

    private fun stopTimers() {
        idle?.cancel()
        deadline?.cancel()
        idle = null
        deadline = null
    }

    fun isCurrent(snapshot: EditorSnapshot): Boolean {
        val edit = active ?: return false
        return !snapshot.pendingComposition && snapshot.sessionId == edit.ui.sessionId && edit.owns(snapshot.revision)
    }

    suspend fun snapshot(): EditorSnapshot? {
        val edit = active ?: return null
        if (edit.ui.pendingComposition) return null
        val editor = edit.editor
        val copy = if (editor != null) attempt { editor.snapshot() } ?: return null
        else if (edit.ui.revision == 0L) EditorSnapshot(edit.ui.sessionId, 0, edit.ui.initialMarkdown)
        else return null
        if (active !== edit || editor !== edit.editor || copy.sessionId != edit.ui.sessionId ||
            copy.revision < edit.ui.revision
        ) return null
        if (copy.revision > edit.ui.revision || copy.pendingComposition) {
            changed(copy.sessionId, copy.revision, copy.pendingComposition)
        }
        return copy.takeIf(::isCurrent)
    }

    suspend fun save(): SaveResult {
        val edit = active ?: return SaveResult.NO_DOCUMENT
        if (edit.ui.pendingComposition) return SaveResult.COMPOSING
        stopTimers()
        val revision = edit.ui.revision
        val running = edit.saving
        if (running != null && running.first == revision && !running.second.isCompleted) return running.second.await()
        // A cancelled debounce timer or UI waiter must not cancel a write already in progress.
        val saving = scope.async(start = CoroutineStart.LAZY) { persist(edit, revision) }
        edit.saving = revision to saving
        return saving.await()
    }

    private suspend fun persist(edit: Editing, requested: Long): SaveResult {
        val revision = checkpoint(edit, requested)?.revision ?: return unavailable(edit, requested)
        if (!edit.owns(revision)) return SaveResult.SUPERSEDED
        if (edit.ui.savedRevision == revision) return SaveResult.SAVED
        val uri = edit.ui.target?.uri ?: return SaveResult.FAILED
        val queue = writes.getOrPut(uri) { Mutex() }
        try {
            // Waiting writes retain only a revision. Intervening edits collapse to the latest body.
            return queue.withLock {
                if (!edit.owns(revision)) return SaveResult.SUPERSEDED
                if (edit.ui.savedRevision == revision) return SaveResult.SAVED
                val target = checkNotNull(edit.ui.target)
                val copy = checkNotNull(edit.latest)
                if (!target.canWrite) return failed(edit, StorageFailure.READ_ONLY)
                val result = try {
                    write(target, copy.markdown)
                } catch (error: Exception) {
                    currentCoroutineContext().ensureActive()
                    if (!edit.owns(revision)) return SaveResult.SUPERSEDED
                    return failed(edit, (error as? StorageException)?.kind ?: StorageFailure.IO)
                }
                if (active !== edit) return SaveResult.SUPERSEDED
                if (result.uri != target.uri || result.accountSession != target.accountSession) {
                    return if (edit.owns(revision)) failed(edit, StorageFailure.CONFLICT) else SaveResult.SUPERSEDED
                }
                // The next edit must use the version returned by our own write, even if its text is newer.
                val now = System.currentTimeMillis()
                edit.ui = edit.ui.copy(
                    target = result, savedRevision = revision,
                    document = edit.ui.document.copy(updatedAt = now, lastSavedAt = now),
                    status = if (edit.owns(revision)) SaveStatus.CLEAN else edit.ui.status,
                    recovered = edit.checkpointRevision != revision && edit.ui.recovered, failure = null,
                )
                if (edit.latest?.revision == revision) edit.latest = null
                remember(edit)
                retireRecovery(edit, revision)
                if (edit.owns(revision)) SaveResult.SAVED else SaveResult.SUPERSEDED
            }
        } finally {
            if (!queue.isLocked) writes.remove(uri, queue)
        }
    }

    // Local commits are serialized independently of slow providers. A pending cloud write must
    // never prevent a newer recovery from reaching Room before the process is killed.
    private suspend fun checkpoint(
        edit: Editing,
        requested: Long? = null,
        initial: Boolean = false,
    ): EditorSnapshot? = edit.local.withLock {
        // Drop obsolete queued saves before asking the renderer to copy the document again.
        if (active !== edit || (requested != null && requested != edit.ui.revision)) return null
        val copy = if (initial) EditorSnapshot(edit.ui.sessionId, 0, edit.ui.initialMarkdown) else snapshot() ?: return null
        val revision = copy.revision
        val before = edit.ui
        if (before.savedRevision == revision) {
            edit.ui = before.copy(status = SaveStatus.CLEAN, recovered = false, failure = null)
            return copy
        }
        if (requested != null || before.target == null) edit.ui = before.copy(status = SaveStatus.SAVING)
        if (before.target != null) edit.latest = copy
        if (edit.checkpointRevision == revision) return copy
        val now = System.currentTimeMillis()
        val summary = if (before.target == null) before.document.copy(
            title = draftTitle(copy.markdown, before.document.displayName), updatedAt = now, lastSavedAt = now,
        ) else DocumentSummary(
            edit.recoveryId, before.document.title, DocumentKind.RECOVERY, now, before.target.uri,
            displayName = before.document.title, accountSession = before.target.accountSession,
        )
        val stored = attempt { store.commit(StoredDocument(summary, copy.markdown, edit.token)) }
        if (stored != null) {
            edit.token = stored.token
            edit.checkpointRevision = revision
            if (before.target == null) {
                edit.ui = edit.ui.copy(
                    document = stored.summary, savedRevision = revision,
                    status = if (edit.owns(revision)) SaveStatus.CLEAN else edit.ui.status, failure = null,
                )
            } else if (edit.owns(revision) && edit.ui.savedRevision != revision) {
                edit.ui = edit.ui.copy(recovered = true)
            }
        } else if ((before.target == null || requested == null) && edit.owns(revision)) {
            failed(edit, StorageFailure.IO)
        }
        copy
    }

    private suspend fun retireRecovery(edit: Editing, revision: Long, discard: Boolean = false) = edit.local.withLock {
        val token = edit.token ?: return@withLock
        // A newer provider write can succeed even if its local checkpoint failed.
        // Retire only this session's copy, never a revision ahead of the acknowledgement.
        val checkpoint = edit.checkpointRevision ?: return@withLock
        if (edit.ui.target == null || checkpoint > revision) return@withLock
        // A discard confirms only the prompted revision. It does not confirm a provider write.
        if (discard && checkpoint != revision) return@withLock
        if (attempt { store.removeRecovery(edit.recoveryId, token) } == null) {
            edit.ui = edit.ui.copy(indexFailed = true)
        } else {
            edit.token = null
            edit.checkpointRevision = null
        }
    }

    private suspend fun remember(edit: Editing) {
        if (attempt { store.remember(edit.ui.document) } == null) edit.ui = edit.ui.copy(indexFailed = true)
    }

    private fun unavailable(edit: Editing, startedAt: Long): SaveResult = when {
        active !== edit || startedAt != edit.ui.revision -> SaveResult.SUPERSEDED
        edit.ui.pendingComposition -> SaveResult.COMPOSING
        else -> failed(edit, StorageFailure.IO)
    }

    private fun failed(edit: Editing, failure: StorageFailure): SaveResult {
        val (status, result) = when (failure) {
            StorageFailure.CONFLICT -> SaveStatus.CONFLICT to SaveResult.CONFLICT
            StorageFailure.READ_ONLY -> SaveStatus.READ_ONLY to SaveResult.READ_ONLY
            else -> SaveStatus.FAILED to SaveResult.FAILED
        }
        edit.ui = edit.ui.copy(status = status, failure = failure)
        return result
    }

    suspend fun exit(keepRecovery: Boolean = false): Boolean {
        val request = ++transition
        return switching.withLock { leave(request, keepRecovery) }
    }

    private suspend fun leave(request: Long, keepRecovery: Boolean, sameSource: SessionState? = null): Boolean {
        val edit = active ?: return request == transition
        while (request == transition && active === edit) {
            val before = edit.ui.revision
            val safeToClose = if (keepRecovery && edit.ui.target != null) {
                checkpoint(edit) != null && (edit.ui.savedRevision == before || edit.ui.recovered)
            } else save() == SaveResult.SAVED
            if (request != transition || edit.ui.pendingComposition) return false
            if (before != edit.ui.revision) continue
            if (!safeToClose) return false
            // Even a clean-looking file can receive an edit during the read or final snapshot.
            // Do not unmount it in favor of bytes read before its most recent commit.
            if (sameSource != null && sameSource.savedRevision != before) return false
            return close(edit, before)
        }
        return false
    }

    private suspend fun close(edit: Editing, revision: Long): Boolean {
        if (!edit.owns(revision)) return false
        val editor = edit.editor
        if (editor != null && attempt { editor.close(revision) } != true) return false
        if (!edit.owns(revision)) return false
        stopTimers()
        active = null
        current.value = null
        return true
    }

    suspend fun discard(sessionId: Long, revision: Long): Boolean = switching.withLock {
        val edit = active ?: return false
        if (edit.ui.sessionId != sessionId || !edit.owns(revision)) return false
        // The editor only accepts close for a revision it actually returned. Confirm the
        // exact prompt without turning discard into a save while the renderer responds.
        stopTimers()
        try {
            if (snapshot()?.revision != revision || !close(edit, revision)) return false
            transition++
            retireRecovery(edit, revision, discard = true)
            true
        } finally {
            if (active === edit) schedule()
        }
    }

    suspend fun saveAs(create: suspend (EditorSnapshot, FileTarget?) -> FileTarget?): SaveResult {
        val edit = active ?: return SaveResult.NO_DOCUMENT
        if (edit.choosing) return SaveResult.CANCELLED
        edit.choosing = true
        try {
            val startedAt = edit.ui.revision
            val copy = checkpoint(edit) ?: return unavailable(edit, startedAt)
            if (!isCurrent(copy)) return SaveResult.SUPERSEDED
            val target = try {
                create(copy, edit.ui.target) ?: return if (active === edit) SaveResult.CANCELLED else SaveResult.SUPERSEDED
            } catch (_: Exception) {
                currentCoroutineContext().ensureActive()
                return if (active === edit) SaveResult.FAILED else SaveResult.SUPERSEDED
            }
            return switching.withLock {
                if (!target.persisted || !isCurrent(copy) || !close(edit, copy.revision)) return SaveResult.COPIED
                transition++
                activate(DocumentInput.file(OpenedFile(target, copy.markdown)))
                retireRecovery(edit, copy.revision)
                SaveResult.SAVED
            }
        } finally {
            edit.choosing = false
            incoming.resume()
        }
    }

    private suspend inline fun <T> attempt(block: () -> T): T? = try {
        block()
    } catch (_: Exception) {
        currentCoroutineContext().ensureActive()
        null
    }
}
