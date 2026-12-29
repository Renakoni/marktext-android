package io.github.renakoni.marktextandroid.ui

data class CloudAccount(
    val provider: String,
    val displayName: String,
    val available: Boolean,
    val accountName: String? = null,
    val accountSession: String? = null,
)

data class FileEntry(val id: String, val name: String, val folder: Boolean, val size: Long? = null)

data class CloudFolder(
    val provider: String,
    val accountSession: String,
    val id: String?,
    val path: List<String>,
    val entries: List<FileEntry>,
)

data class FilesState(
    val accounts: List<CloudAccount> = emptyList(),
    val folder: CloudFolder? = null,
    val busy: Boolean = false,
    val notice: String? = null,
    /** Null to open. Otherwise choose a destination for a copy with this suggested name. */
    val saveAsName: String? = null,
    val progress: String? = null,
) {
    // Never show the previous account's entries while a new session is loading.
    internal val folderAccount: CloudAccount?
        get() = folder?.let { current ->
            accounts.firstOrNull {
                it.available && it.provider == current.provider && it.accountSession == current.accountSession
            }
        }
}

sealed interface FileAction {
    data object Device : FileAction
    data object BrowseAll : FileAction
    data class Cloud(val account: CloudAccount) : FileAction
    data class Disconnect(val account: CloudAccount) : FileAction
    data class Open(val folder: CloudFolder, val entry: FileEntry) : FileAction
    data class Save(val folder: CloudFolder, val name: String) : FileAction
    data object Retry : FileAction
}
