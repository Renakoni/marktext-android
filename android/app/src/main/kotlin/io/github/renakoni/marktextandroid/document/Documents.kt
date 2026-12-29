package io.github.renakoni.marktextandroid.document

import java.security.MessageDigest

enum class DocumentKind { DRAFT, FILE, RECOVERY }

/** The home screen never needs a body, including for a local draft. Times are UTC millis. */
data class DocumentSummary(
    val id: String,
    val title: String,
    val kind: DocumentKind,
    val updatedAt: Long,
    val sourceUri: String? = null,
    val createdAt: Long = updatedAt,
    val openedAt: Long = updatedAt,
    val lastSavedAt: Long? = null,
    val pinnedAt: Long? = null,
    val displayName: String? = null,
    val accountSession: String? = null,
)

data class StoredDocument(
    val summary: DocumentSummary,
    val markdown: String,
    /** An optimistic write token. Null only before the first local commit. */
    val token: String? = null,
)

// Keep every indexed row small enough for a CursorWindow. UTF-16 bindings also consume
// leading byte-order marks. Neither restriction applies to the chunked Markdown body.
internal fun String.indexable() = length <= 32 * 1024 && !startsWith('\uFEFF') && !startsWith('\uFFFE') &&
    Charsets.UTF_8.newEncoder().canEncode(this)

internal fun draftTitle(markdown: String, name: String?): String {
    if (!name.isNullOrBlank()) return name
    // Never copy an entire first line (e.g. an inline image) into the index.
    val head = markdown.take(128).lineSequence().firstOrNull { it.isNotBlank() }.orEmpty()
    return head.trimStart { it.isWhitespace() || it == '#' || it == '\uFEFF' || it == '\uFFFE' }
        .trimEnd { it.isWhitespace() || it.isHighSurrogate() }.ifEmpty { "Untitled" }
}

internal fun fileId(uri: String, accountSession: String? = null) =
    if (accountSession == null) "android-document:$uri" else "account:$accountSession:$uri"

// Bound the temporary encoding buffers and each SQLite row, not the document.
internal inline fun String.utf8Chunks(consume: (ByteArray) -> Unit) {
    var start = 0
    while (start < length) {
        var end = start + minOf(32 * 1024, length - start)
        if (end < length && this[end - 1].isHighSurrogate()) end--
        consume(encodeToByteArray(start, end, throwOnInvalidSequence = true))
        start = end
    }
}

internal fun sha256(text: String): String {
    val digest = MessageDigest.getInstance("SHA-256")
    text.utf8Chunks(digest::update)
    return digest.digest().joinToString("") { (it.toInt() and 255).toString(16).padStart(2, '0') }
}
