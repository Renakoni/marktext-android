package io.github.renakoni.marktextandroid.app

import android.app.Application
import android.content.Intent
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import io.github.renakoni.marktextandroid.AndroidDelivery
import io.github.renakoni.marktextandroid.NativeStorage
import io.github.renakoni.marktextandroid.R
import io.github.renakoni.marktextandroid.SafAccess
import io.github.renakoni.marktextandroid.contentUri
import io.github.renakoni.marktextandroid.document.DocumentInput
import io.github.renakoni.marktextandroid.document.DocumentKind
import io.github.renakoni.marktextandroid.document.DocumentSession
import io.github.renakoni.marktextandroid.document.DocumentStore
import io.github.renakoni.marktextandroid.document.DocumentSummary
import io.github.renakoni.marktextandroid.document.EditorSnapshot
import io.github.renakoni.marktextandroid.document.IncomingChoice
import io.github.renakoni.marktextandroid.document.IncomingPrompt
import io.github.renakoni.marktextandroid.document.OpenResult
import io.github.renakoni.marktextandroid.document.SaveResult
import io.github.renakoni.marktextandroid.document.SessionEditor
import io.github.renakoni.marktextandroid.document.SessionState
import io.github.renakoni.marktextandroid.editor.EditorController
import io.github.renakoni.marktextandroid.editor.EditorSelection
import io.github.renakoni.marktextandroid.storage.OpenedFile
import io.github.renakoni.marktextandroid.storage.StorageException
import java.io.File
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.flow.runningFold
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch

/** This binding follows a session, even across a configuration change or a save dialog. */
internal class EditorBinding(state: SessionState, session: DocumentSession, storage: NativeStorage) : SessionEditor {
    val controller = EditorController(state.sessionId, state.initialMarkdown, session::changed)
    val images = storage.images(state.initialMarkdown, state.target)

    class ImageRequest(val selection: EditorSelection?, val link: Boolean)
    var imageRequest: ImageRequest? = null

    init {
        session.attach(state.sessionId, this)
    }

    override suspend fun snapshot(): EditorSnapshot = controller.snapshot().let {
        EditorSnapshot(it.sessionId, it.revision, it.markdown, it.pendingComposition)
    }

    override suspend fun close(revision: Long) = controller.close(revision)
}

internal data class Workspace(val state: SessionState, val editor: EditorBinding)

internal class WorkspaceModel(private val app: Application) : AndroidViewModel(app) {
    val storage = NativeStorage(app)
    val store = DocumentStore.open(app)
    val session = DocumentSession(viewModelScope, store, storage::write)
    val delivery = AndroidDelivery(app, storage::linkedImages)
    val current = session.state.runningFold(null as Workspace?) { previous, state ->
        state?.let {
            val editor = previous?.takeIf { it.state.sessionId == state.sessionId }?.editor
                ?: EditorBinding(state, session, storage)
            Workspace(state, editor)
        }
    }.stateIn(viewModelScope, SharingStarted.Eagerly, null)

    var notice by mutableStateOf<Int?>(null)
    var importing by mutableStateOf(false)
        private set
    var importIncomplete by mutableStateOf(false)
        private set
    var exporting by mutableStateOf(false)
        private set
    var libraryBusy by mutableStateOf(false)
        private set
    var opening by mutableStateOf(false)
        private set
    var files by mutableStateOf<FileBrowser?>(null)
        private set
    val documents = store.documents.catch {
        notice = R.string.workspace_read_failed
        emit(emptyList())
    }.stateIn(viewModelScope, SharingStarted.Eagerly, null)

    private var request = 0L
    private val incoming = Channel<Pair<Long, Intent>>(Channel.CONFLATED)

    init {
        recover()
        viewModelScope.launch {
            for ((owner, intent) in incoming) {
                try {
                    val doc = storage.incoming(intent) ?: continue
                    if (owner != request) continue
                    val input = doc.target?.let { DocumentInput.file(OpenedFile(it, doc.markdown)) }
                        ?: DocumentInput.imported(doc.displayName, doc.markdown)
                    if (files?.state?.saveAsName == null) files?.close()
                    session.incoming.submit(input)
                } catch (_: StorageException) {
                    if (owner == request) notice = R.string.workspace_read_failed
                }
            }
        }
    }

    fun receive(intent: Intent) {
        if (storage.cloud.isRedirect(intent)) {
            val browser = files
            viewModelScope.launch {
                try {
                    val login = storage.cloud.complete(intent)
                    if (login != null && browser === files) browser?.signedIn(login)
                } catch (_: StorageException) {
                    if (browser === files) browser?.loginFailed()
                }
            }
        } else {
            if (opening) cancelOpen()
            incoming.trySend(request to intent)
        }
    }

    fun recover() {
        if (importing) return
        importing = true
        viewModelScope.launch {
            val report = store.importLegacy(app)
            importIncomplete = !report.complete
            if (report.imported > 0) notice = R.string.workspace_recovered
            importing = false
        }
    }

    fun open(summary: DocumentSummary? = null) = openInput {
        when (summary?.kind) {
            null -> DocumentInput.blank()
            DocumentKind.FILE -> DocumentInput.file(storage.read(checkNotNull(summary.sourceUri), summary.accountSession))
            else -> DocumentInput.local(checkNotNull(store.read(summary.id)))
        }
    }

    private fun openInput(load: suspend () -> DocumentInput) {
        val owner = ++request
        notice = null
        opening = true
        viewModelScope.launch {
            val result = session.open(load)
            if (owner != request) return@launch
            opening = false
            if (result == OpenResult.FAILED) notice = R.string.workspace_read_failed
        }
    }

    fun cancelOpen() {
        ++request
        session.cancelOpen()
        opening = false
    }

    fun resolve(prompt: IncomingPrompt, choice: IncomingChoice) {
        viewModelScope.launch { session.incoming.resolve(prompt, choice) }
    }

    fun rename(summary: DocumentSummary, name: String) = editLibrary {
        if (summary.kind == DocumentKind.DRAFT) return@editLibrary renameDraft(summary.id, name)
        if (summary.kind != DocumentKind.FILE) return@editLibrary false
        val original = storage.read(checkNotNull(summary.sourceUri), summary.accountSession)
        if (session.state.value != null || this@WorkspaceModel.documents.value?.contains(summary) != true) return@editLibrary false
        val target = storage.rename(original.target, name)
        if (!target.persisted) notice = R.string.workspace_permission
        renamedFile(summary, target)
    }

    fun editLibrary(action: suspend DocumentStore.() -> Boolean) {
        if (libraryBusy) return
        libraryBusy = true
        viewModelScope.launch {
            try {
                if (!store.action()) notice = R.string.workspace_library_failed
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                notice = R.string.workspace_library_failed
            } finally {
                libraryBusy = false
            }
        }
    }

    fun exportDrafts(data: Intent) {
        if (exporting) return
        exporting = true
        viewModelScope.launch {
            try {
                val active = session.state.value
                if (active != null && active.target == null) check(session.save() == SaveResult.SAVED)
                withContext(Dispatchers.IO) {
                    val uri = contentUri(data.dataString)
                    val file = File.createTempFile("drafts-", ".json", app.cacheDir)
                    try {
                        file.outputStream().use { store.exportDrafts(it) }
                        SafAccess(app).requireEmptyDocument(uri, data.flags)
                        checkNotNull(app.contentResolver.openOutputStream(uri, "wt")).use { output ->
                            file.inputStream().use { it.copyTo(output) }
                        }
                    } finally {
                        file.delete()
                    }
                }
                notice = R.string.workspace_exported
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                notice = R.string.workspace_save_failed
            } finally {
                exporting = false
            }
        }
    }

    fun saveInBackground() {
        if (session.state.value != null && files == null) viewModelScope.launch { session.save() }
    }

    fun save() {
        viewModelScope.launch {
            if (session.save() == SaveResult.COMPOSING) notice = R.string.editor_composing
        }
    }

    fun browse(saveAs: Boolean) {
        if (files != null) return
        cancelOpen()
        val current = session.state.value
        val title = if (saveAs) current?.document?.title ?: return else null
        val browser = FileBrowser(storage, viewModelScope, title)
        files = browser
        viewModelScope.launch {
            try {
                if (saveAs) {
                    val result = session.saveAs { snapshot, target ->
                        browser.save(snapshot.markdown, target)
                    }
                    notice = when (result) {
                        SaveResult.COPIED -> R.string.workspace_copy_saved
                        SaveResult.COMPOSING -> R.string.editor_composing
                        SaveResult.FAILED, SaveResult.CONFLICT, SaveResult.READ_ONLY -> R.string.workspace_save_failed
                        else -> null
                    }
                } else {
                    val picked = browser.choice.await() ?: return@launch
                    if (session.state.value == null) openInput { DocumentInput.file(browser.read(picked)) }
                }
            } finally {
                browser.close()
                files = null
            }
        }
    }
}
