package io.github.renakoni.marktextandroid.storage

data class CloudState(
    val provider: String,
    val available: Boolean,
    val accountName: String?,
    val accountSession: String?,
)

data class CloudEntry(
    val id: String,
    val name: String,
    val folder: Boolean,
    val size: Long?,
    val modifiedAt: String?,
)

enum class CloudPick { SIGN_IN, DOCUMENT, FOLDER }

data class CloudLogin(
    val requestId: String,
    val state: CloudState,
    val pickedId: String?,
    val pick: CloudPick,
)
