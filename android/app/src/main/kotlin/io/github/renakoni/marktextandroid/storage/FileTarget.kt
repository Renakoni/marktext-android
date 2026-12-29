package io.github.renakoni.marktextandroid.storage

import java.io.IOException

/** Version and account belong to this open, even if another reader opens the same URI. */
data class FileTarget(
    val uri: String,
    val displayName: String,
    val encoding: String,
    val hasBom: Boolean,
    val version: String?,
    val canWrite: Boolean,
    val persisted: Boolean,
    val accountSession: String? = null,
    val lineEnding: String = "lf",
)

data class OpenedFile(val target: FileTarget, val markdown: String)

enum class StorageFailure {
    CONFLICT, READ_ONLY, PERMISSION_LOST, NOT_FOUND, ENCODING, ACCOUNT, UNSUPPORTED, IO,
}

/** Only stable codes cross into the UI. Provider exceptions may include private URIs. */
class StorageException(val code: String) : IOException(code) {
    val kind: StorageFailure = when (code) {
        "DOCUMENT_CONFLICT", "CLOUD_DOCUMENT_CONFLICT", "CLOUD_NAME_EXISTS",
        "CLOUD_VERSION_MISSING" -> StorageFailure.CONFLICT
        "DOCUMENT_WRITE_PERMISSION_MISSING", "CLOUD_PERMISSION_DENIED" -> StorageFailure.READ_ONLY
        "DOCUMENT_PERMISSION_LOST", "IMAGE_PERMISSION_LOST" -> StorageFailure.PERMISSION_LOST
        "DOCUMENT_NOT_FOUND", "CLOUD_DOCUMENT_NOT_FOUND", "IMAGE_NOT_FOUND" -> StorageFailure.NOT_FOUND
        "DOCUMENT_ENCODING_FAILED", "DOCUMENT_ENCODING_UNSUPPORTED" -> StorageFailure.ENCODING
        "CLOUD_NOT_CONNECTED", "CLOUD_ACCOUNT_CHANGED", "CLOUD_AUTH_EXPIRED", "CLOUD_AUTH_FAILED",
        "CLOUD_AUTH_IN_PROGRESS", "CLOUD_AUTH_CANCELED" -> StorageFailure.ACCOUNT
        "CLOUD_PROVIDER_UNKNOWN", "CLOUD_PROVIDER_UNAVAILABLE", "CLOUD_OPERATION_UNSUPPORTED",
        "CLOUD_CLIENT_ID_MISSING", "DOCUMENT_RENAME_UNSUPPORTED", "INVALID_SOURCE_URI",
        "INVALID_SHARE_SOURCE_URI", "INVALID_SHARE_INTENT", "INVALID_OPEN_WITH_INTENT",
        "UNSUPPORTED_DOCUMENT", "UNSUPPORTED_OPEN_WITH_DOCUMENT", "UNSUPPORTED_SHARE_DOCUMENT",
        "INVALID_IMAGE_FOLDER", "INVALID_CLOUD_FILE_ID", "UNSUPPORTED_IMAGE" -> StorageFailure.UNSUPPORTED
        else -> StorageFailure.IO
    }
}
