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
import io.github.renakoni.marktextandroid.storage.StorageException

internal fun contentUri(value: String?): Uri {
    if (value.isNullOrBlank() || value != value.trim() || value.any { it.isISOControl() }) {
        throw StorageException("INVALID_SOURCE_URI")
    }
    val uri = Uri.parse(value)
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
        record(uri, DocumentGrantPolicy.Kind.DOCUMENT)
    }

    fun persistImage(uri: Uri) {
        try {
            resolver.takePersistableUriPermission(uri, FLAG_GRANT_READ_URI_PERMISSION)
        } catch (_: SecurityException) {
            throw StorageException("IMAGE_PERMISSION_LOST")
        }
        if (persisted(uri)?.isReadPermission != true) throw StorageException("IMAGE_PERMISSION_LOST")
        record(uri, DocumentGrantPolicy.Kind.IMAGE)
    }

    fun linkedImages(): Map<String, Uri> =
        SharePreparation.readableImageLinks(resolver, DocumentGrantPolicy.parseLedger(prefs.getString("ledger", "")))

    private fun record(uri: Uri, kind: DocumentGrantPolicy.Kind) = synchronized(DocumentGrantPolicy::class.java) {
        val ledger = DocumentGrantPolicy.parseCompleteLedger(prefs.getString("ledger", "").orEmpty())
        if (ledger == null) {
            if (kind == DocumentGrantPolicy.Kind.IMAGE) throw StorageException("INVALID_GRANT_LEDGER")
            return@synchronized
        }
        DocumentGrantPolicy.recordTaken(ledger, uri.toString(), kind, System.currentTimeMillis())
        prefs.edit().putString("ledger", DocumentGrantPolicy.serializeLedger(ledger)).apply()
    }
}
