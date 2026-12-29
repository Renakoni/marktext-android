package io.github.renakoni.marktextandroid

import io.github.renakoni.marktextandroid.storage.FileTarget
import io.github.renakoni.marktextandroid.storage.OpenedFile
import io.github.renakoni.marktextandroid.storage.StorageException
import kotlinx.coroutines.CancellationException
import java.io.FileNotFoundException
import java.security.MessageDigest

internal fun <T> storageOperation(failure: String, block: () -> T): T = try {
    block()
} catch (e: CancellationException) {
    throw e
} catch (e: StorageException) {
    throw e
} catch (e: DocumentReadException) {
    throw StorageException(e.code)
} catch (e: CloudProviderException) {
    throw StorageException(e.code)
} catch (_: SecurityException) {
    throw StorageException("DOCUMENT_PERMISSION_LOST")
} catch (_: FileNotFoundException) {
    throw StorageException("DOCUMENT_NOT_FOUND")
} catch (_: Exception) {
    // Remote providers may throw unchecked exceptions containing paths or account data.
    throw StorageException(failure)
}

internal fun localVersion(bytes: ByteArray): String =
    MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }

internal fun decodeDocument(
    bytes: ByteArray,
    target: FileTarget,
    defaultEncoding: String = "utf8",
    autoDetect: Boolean = true,
): OpenedFile {
    val decoded = MarkdownCodec.decode(bytes, defaultEncoding, autoDetect, IcuCharsetSniffer())
    val raw = decoded.markdown
    val lineEnding = when {
        '\r' !in raw -> "lf"
        '\n' !in raw -> "cr"
        raw.replace("\r\n", "").none { it == '\r' || it == '\n' } -> "crlf"
        else -> "lf"
    }
    val version = if (target.uri.startsWith("cloud:")) target.version else localVersion(bytes)
    return OpenedFile(
        target.copy(encoding = decoded.encoding, hasBom = decoded.hasBom, lineEnding = lineEnding, version = version),
        normalizeNewlines(raw),
    )
}

internal fun normalizeNewlines(text: String) =
    if ('\r' in text) text.replace("\r\n", "\n").replace('\r', '\n') else text

internal fun encodeDocument(target: FileTarget, markdown: String): ByteArray {
    val text = normalizeNewlines(markdown)
    val output = when (target.lineEnding) {
        "lf" -> text
        "crlf" -> text.replace("\n", "\r\n")
        "cr" -> text.replace('\n', '\r')
        else -> throw StorageException("DOCUMENT_ENCODING_UNSUPPORTED")
    }
    val encoding = MarkdownCodec.normalizeEncoding(target.encoding)
    if (encoding != target.encoding || (target.hasBom && !encoding.startsWith("utf"))) {
        throw StorageException("DOCUMENT_ENCODING_UNSUPPORTED")
    }
    return MarkdownCodec.encode(output, MarkdownWriteOptions(encoding, target.hasBom))
}

// Called under the SAF lock so an older session cannot race a newer one in this process.
internal fun replaceDocument(io: SafeDocumentWriter.DocumentIo, target: FileTarget, markdown: String): FileTarget {
    val bytes = encodeDocument(target, markdown)
    val backup = io.readBytes()
    if (target.version != localVersion(backup)) throw StorageException("DOCUMENT_CONFLICT")
    SafeDocumentWriter.writeWithBackup(io, bytes, backup)
    return target.copy(version = localVersion(bytes))
}
