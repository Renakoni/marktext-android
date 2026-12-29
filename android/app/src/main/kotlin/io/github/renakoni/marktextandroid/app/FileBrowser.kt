package io.github.renakoni.marktextandroid.app

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import androidx.activity.compose.LocalActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.res.stringResource
import io.github.renakoni.marktextandroid.NativeStorage
import io.github.renakoni.marktextandroid.R
import io.github.renakoni.marktextandroid.storage.CloudLogin
import io.github.renakoni.marktextandroid.storage.CloudPick
import io.github.renakoni.marktextandroid.storage.FileTarget
import io.github.renakoni.marktextandroid.storage.StorageException
import io.github.renakoni.marktextandroid.storage.StorageIntents
import io.github.renakoni.marktextandroid.ui.CloudAccount
import io.github.renakoni.marktextandroid.ui.CloudFolder
import io.github.renakoni.marktextandroid.ui.FileAction
import io.github.renakoni.marktextandroid.ui.FileEntry
import io.github.renakoni.marktextandroid.ui.FilesScreen
import io.github.renakoni.marktextandroid.ui.FilesState
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

@Composable
internal fun FilesPage(browser: FileBrowser) {
    val activity = checkNotNull(LocalActivity.current)
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) {
        browser.picked(it.resultCode, it.data)
    }
    FilesScreen(
        browser.state.copy(notice = if (browser.failed) stringResource(R.string.workspace_location_failed) else null),
        onBack = browser::back,
        onAction = { browser.act(it, activity, picker::launch) },
    )
}

/** One picker per open or save request. Only the destination crosses the activity boundary. */
internal class FileBrowser(
    private val storage: NativeStorage,
    private val scope: CoroutineScope,
    private val title: String?,
) {
    sealed interface Destination {
        data class Device(val data: Intent) : Destination
        data class Cloud(val folder: CloudFolder, val idOrName: String) : Destination
    }

    val choice = CompletableDeferred<Destination?>()
    var state by mutableStateOf(FilesState(accounts(), saveAsName = title))
        private set
    var failed by mutableStateOf(false)
        private set
    private var retry: FileAction? = null
    private var login: Pair<String, String>? = null
    private var loading: Job? = null
    private val parents = mutableListOf<CloudFolder?>()

    private fun accounts() = listOf("onedrive" to "OneDrive", "googledrive" to "Google Drive").map { (id, name) ->
        try {
            val account = storage.cloud.state(id)
            CloudAccount(id, name, account.available, account.accountName, account.accountSession)
        } catch (_: StorageException) {
            CloudAccount(id, name, available = false)
        }
    }

    fun act(action: FileAction, activity: Activity, launch: (Intent) -> Unit) {
        if (state.busy || choice.isCompleted) return
        if (action == FileAction.Retry) {
            retry?.let { act(it, activity, launch) }
            return
        }
        failed = false
        retry = action
        state = state.copy(busy = true)
        try {
            when (action) {
                is FileAction.Cloud -> {
                    val account = action.account
                    val session = account.accountSession
                    if (account.provider == "onedrive" && session != null) {
                        list(CloudFolder(account.provider, session, null, emptyList(), emptyList()))
                    } else {
                        val pick = when {
                            account.provider == "onedrive" -> CloudPick.SIGN_IN
                            title == null -> CloudPick.DOCUMENT
                            else -> CloudPick.FOLDER
                        }
                        login = account.provider to storage.cloud.start(activity, account.provider, pick)
                    }
                }
                is FileAction.Disconnect -> runRequest {
                    storage.cloud.disconnect(action.account.provider, checkNotNull(action.account.accountSession))
                }
                is FileAction.Open -> {
                    val folder = action.folder
                    val entry = action.entry
                    if (entry.folder) list(folder.copy(id = entry.id, path = folder.path + entry.name, entries = emptyList()))
                    else choice.complete(Destination.Cloud(folder, entry.id))
                }
                is FileAction.Save -> choice.complete(Destination.Cloud(action.folder, action.name))
                FileAction.Retry -> Unit
                FileAction.Device -> launch(title?.let(StorageIntents::createDocument) ?: StorageIntents.openDocument())
            }
        } catch (_: ActivityNotFoundException) {
            loginFailed()
        } catch (_: SecurityException) {
            loginFailed()
        } catch (_: StorageException) {
            loginFailed()
        }
    }

    fun picked(code: Int, data: Intent?) {
        if (choice.isCompleted) return
        try {
            val result = StorageIntents.result(code, data)
            if (result == null) state = state.copy(busy = false)
            else choice.complete(Destination.Device(result))
        } catch (_: StorageException) {
            loginFailed()
        }
    }

    fun onResume() {
        val (provider, request) = login ?: return
        if (storage.cloud.cancel(provider, request, onlyWaiting = true)) {
            login = null
            state = state.copy(busy = false)
        }
    }

    fun signedIn(result: CloudLogin) {
        if (login != (result.state.provider to result.requestId) || choice.isCompleted) return
        login = null
        val session = result.state.accountSession ?: return loginFailed()
        val folder = CloudFolder(result.state.provider, session, result.pickedId, emptyList(), emptyList())
        when (result.pick) {
            CloudPick.SIGN_IN -> list(folder)
            CloudPick.DOCUMENT -> choice.complete(Destination.Cloud(folder, checkNotNull(result.pickedId)))
            CloudPick.FOLDER -> enter(folder)
        }
    }

    fun loginFailed() {
        login = null
        failed = true
        state = state.copy(busy = false, accounts = accounts())
    }

    private fun list(folder: CloudFolder) = runRequest {
        val entries = storage.cloud.list(folder.provider, folder.accountSession, folder.id)
        enter(folder.copy(entries = entries.map { FileEntry(it.id, it.name, it.folder, it.size) }))
    }

    private fun enter(folder: CloudFolder) {
        parents.add(state.folder)
        state = state.copy(accounts = accounts(), folder = folder, busy = false)
    }

    private fun runRequest(block: suspend () -> Unit) {
        loading = scope.launch {
            try {
                block()
                state = state.copy(busy = false, accounts = accounts())
            } catch (_: StorageException) {
                loginFailed()
            }
        }
    }

    fun back() {
        if (choice.isCompleted) return
        if (state.folder == null) return close()
        loading?.cancel()
        failed = false
        state = state.copy(folder = parents.removeAt(parents.lastIndex), busy = false)
    }

    fun close() {
        loading?.cancel()
        login?.let { (provider, request) -> storage.cloud.cancel(provider, request) }
        login = null
        choice.complete(null)
    }

    suspend fun read(picked: Destination) = when (picked) {
        is Destination.Device -> storage.openPicked(picked.data)
        is Destination.Cloud -> storage.read("cloud:${picked.folder.provider}:${picked.idOrName}", picked.folder.accountSession)
    }

    suspend fun save(markdown: String, previous: FileTarget?): FileTarget? {
        val encoding = previous?.encoding ?: "utf8"
        val bom = previous?.hasBom ?: false
        val ending = previous?.lineEnding ?: "lf"
        return when (val picked = choice.await()) {
            null -> null
            is Destination.Device -> storage.createPicked(picked.data, markdown, encoding, bom, ending)
            is Destination.Cloud -> storage.cloud.create(
                picked.folder.provider, picked.folder.accountSession, picked.folder.id, picked.idOrName,
                markdown, encoding, bom, ending,
            )
        }
    }
}
