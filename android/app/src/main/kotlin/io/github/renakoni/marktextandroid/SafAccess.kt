package io.github.renakoni.marktextandroid

import android.content.Context
import android.content.Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
import android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION
import android.content.Intent.FLAG_GRANT_WRITE_URI_PERMISSION
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Process
import android.provider.DocumentsContract
import android.provider.DocumentsContract.Document
import android.provider.OpenableColumns
import androidx.core.content.edit
import androidx.core.net.toUri
import io.github.renakoni.marktextandroid.storage.StorageException
import java.io.FileNotFoundException

internal fun contentUri(value: String?): Uri {
    if (value.isNullOrBlank() || value != value.trim() || value.any { it.isISOControl() }) {
        throw StorageException("INVALID_SOURCE_URI")
    }
    val uri = value.toUri()
    if (uri.scheme != "content" || uri.authority.isNullOrBlank()) throw StorageException("INVALID_SOURCE_URI")
    return uri
}

internal class SafAccess(private val context: Context) {
    private val resolver = context.contentResolver
    private val prefs = context.getSharedPreferences("document_grants", Context.MODE_PRIVATE)

    fun name(uri: Uri): String {
        val column = OpenableColumns.DISPLAY_NAME
        val name = resolver.query(uri, arrayOf(column), null, null, null)?.use { cursor ->
            val index = cursor.getColumnIndex(column)
            if (index >= 0 && cursor.moveToFirst()) cursor.getString(index) else null
        }
        return name?.trim()?.takeIf { it.isNotEmpty() } ?: uri.lastPathSegment.orEmpty()
    }

    fun mime(uri: Uri, fallback: String? = null): String =
        IncomingIntentParser.normalizeMimeType(resolver.getType(uri) ?: fallback).substringBefore(';').trim()

    private fun flags(uri: Uri): Int? = try {
        resolver.query(uri, arrayOf(Document.COLUMN_FLAGS), null, null, null)?.use { cursor ->
            val index = cursor.getColumnIndex(Document.COLUMN_FLAGS)
            if (index >= 0 && cursor.moveToFirst() && !cursor.isNull(index)) cursor.getInt(index) else null
        }
    } catch (_: IllegalArgumentException) {
        // A plain content provider may reject a DocumentsContract-only projection.
        null
    }

    fun supportsWrite(uri: Uri): Boolean =
        flags(uri)?.let { it and Document.FLAG_SUPPORTS_WRITE != 0 } ?: !DocumentsContract.isDocumentUri(context, uri)

    fun supportsRename(uri: Uri): Boolean = DocumentsContract.isDocumentUri(context, uri) &&
        (flags(uri) ?: 0) and Document.FLAG_SUPPORTS_RENAME != 0

    /** A stale create result may point at a large, non-empty document. Probe only the first byte. */
    fun requireEmptyDocument(uri: Uri, flags: Int) {
        val empty = try {
            resolver.openInputStream(uri)?.use { it.read() == -1 }
                ?: throw StorageException("DOCUMENT_WRITE_FAILED")
        } catch (missing: FileNotFoundException) {
            // Some providers allocate the file on first write. Require both an explicit write
            // grant and a reported zero size before trusting an unreadable create result.
            if (flags and FLAG_GRANT_WRITE_URI_PERMISSION == 0) throw missing
            val size = OpenableColumns.SIZE
            resolver.query(uri, arrayOf(size), null, null, null)?.use {
                val index = it.getColumnIndex(size)
                if (index < 0 || !it.moveToFirst() || it.isNull(index)) throw missing
                it.getLong(index) == 0L
            } ?: throw missing
        }
        if (!empty) throw StorageException("DOCUMENT_CONFLICT")
    }

    fun hasPermission(uri: Uri, mode: Int): Boolean =
        context.checkUriPermission(uri, Process.myPid(), Process.myUid(), mode) == PackageManager.PERMISSION_GRANTED

    fun persisted(uri: Uri) = resolver.persistedUriPermissions.firstOrNull { it.uri == uri }

    fun persistDocument(uri: Uri, flags: Int) {
        if (flags and FLAG_GRANT_PERSISTABLE_URI_PERMISSION == 0) return
        val read = flags and FLAG_GRANT_READ_URI_PERMISSION != 0
        val write = flags and FLAG_GRANT_WRITE_URI_PERMISSION != 0
        if (!read && !write) return
        val mode = (if (read) FLAG_GRANT_READ_URI_PERMISSION else 0) or
            (if (write) FLAG_GRANT_WRITE_URI_PERMISSION else 0)
        try {
            resolver.takePersistableUriPermission(uri, mode)
        } catch (_: SecurityException) {
            // Some providers offer a durable read but only temporary write access.
            if (!read || !write) return
            try {
                resolver.takePersistableUriPermission(uri, FLAG_GRANT_READ_URI_PERMISSION)
            } catch (_: SecurityException) {
                return
            }
        }
        synchronized(DocumentGrantPolicy::class.java) {
            val ledger = completeLedger() ?: return
            record(ledger, uri, DocumentGrantPolicy.Kind.DOCUMENT)
        }
    }

    fun persistImage(uri: Uri) = synchronized(DocumentGrantPolicy::class.java) {
        val ledger = completeLedger() ?: throw StorageException("INVALID_GRANT_LEDGER")
        try {
            resolver.takePersistableUriPermission(uri, FLAG_GRANT_READ_URI_PERMISSION)
        } catch (_: SecurityException) {
            throw StorageException("IMAGE_PERMISSION_LOST")
        }
        if (persisted(uri)?.isReadPermission != true) throw StorageException("IMAGE_PERMISSION_LOST")
        record(ledger, uri, DocumentGrantPolicy.Kind.IMAGE)
    }

    private fun serializedLedger(): String? = try {
        prefs.getString("ledger", "")
    } catch (_: ClassCastException) {
        null
    }

    private fun completeLedger() = serializedLedger()?.let { DocumentGrantPolicy.parseCompleteLedger(it) }

    fun linkedImages(): Map<String, Uri> =
        SharePreparation.readableImageLinks(resolver, DocumentGrantPolicy.parseLedger(serializedLedger()))

    private fun record(ledger: MutableMap<String, DocumentGrantPolicy.Entry>, uri: Uri, kind: DocumentGrantPolicy.Kind) {
        DocumentGrantPolicy.recordTaken(ledger, uri.toString(), kind, System.currentTimeMillis())
        prefs.edit { putString("ledger", DocumentGrantPolicy.serializeLedger(ledger)) }
    }
}
