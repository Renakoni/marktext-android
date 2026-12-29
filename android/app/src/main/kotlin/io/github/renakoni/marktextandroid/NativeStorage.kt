package io.github.renakoni.marktextandroid

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.DocumentsContract
import androidx.core.content.edit
import io.github.renakoni.marktextandroid.storage.DocumentImages
import io.github.renakoni.marktextandroid.storage.FileTarget
import io.github.renakoni.marktextandroid.storage.IncomingDocument
import io.github.renakoni.marktextandroid.storage.OpenedFile
import io.github.renakoni.marktextandroid.storage.PickedImage
import io.github.renakoni.marktextandroid.storage.StorageException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext

internal fun markdownName(name: String): String = SharePreparation.normalizeSuggestedMarkdownName(name)

// All instances in this process share the check/backup/write boundary, including after rotation.
private val safLock = Mutex()

/** Storage returns candidates. Only the document session may adopt a target or advance its version. */
class NativeStorage(context: Context) {
    private val app = context.applicationContext
    private val resolver = app.contentResolver
    private val access = SafAccess(app)
    private val attachments = NativeImages(app, access)
    private val settings = app.getSharedPreferences("markdown_settings", Context.MODE_PRIVATE)
    val cloud by lazy { NativeCloud(app, ::decode) }

    fun configureEncoding(defaultEncoding: String, autoDetect: Boolean) {
        settings.edit {
            putString("defaultEncoding", MarkdownCodec.normalizeEncoding(defaultEncoding))
            putBoolean("autoDetectEncoding", autoDetect)
        }
    }

    private fun decode(bytes: ByteArray, target: FileTarget): OpenedFile = decodeDocument(
        bytes, target,
        settings.getString("defaultEncoding", "utf8") ?: "utf8",
        settings.getBoolean("autoDetectEncoding", true),
    )

    private suspend fun <T> local(failure: String, action: () -> T): T = withContext(Dispatchers.IO) {
        safLock.withLock { storageOperation(failure, action) }
    }

    suspend fun read(uri: String, accountSession: String? = null): OpenedFile =
        if (uri.startsWith("cloud:")) cloud.read(uri, accountSession)
        else local("DOCUMENT_READ_FAILED") { open(contentUri(uri)) }

    suspend fun openPicked(data: Intent): OpenedFile = local("DOCUMENT_READ_FAILED") {
        open(contentUri(data.dataString), data)
    }

    private fun open(uri: Uri, data: Intent? = null, external: Boolean = false): OpenedFile {
        val name = access.name(uri)
        val mime = access.mime(uri, data?.type)
        val supported = when {
            !external -> IncomingIntentParser.isMarkdownCandidate(name, mime)
            data?.action == Intent.ACTION_SEND -> IncomingIntentParser.isSharedStreamMarkdownCandidate(uri, name, mime)
            else -> IncomingIntentParser.isOpenWithMarkdownCandidate(uri, name, mime)
        }
        if (!supported) throw StorageException("UNSUPPORTED_DOCUMENT")
        val bytes = ContentResolverDocumentIo(resolver, uri).readBytes()
        val opened = decode(bytes, FileTarget(uri.toString(), name, "utf8", false, null, false, false))
        // Only acquire durable access after accepting and decoding the file.
        if (data != null) access.persistDocument(uri, data.flags)
        val trustedWrite = !external && data != null && data.flags and Intent.FLAG_GRANT_WRITE_URI_PERMISSION != 0
        return opened.copy(target = withAccess(opened.target, uri, trustedWrite))
    }

    private fun withAccess(target: FileTarget, uri: Uri, pickedWrite: Boolean = false): FileTarget {
        val grant = access.persisted(uri)
        val writable = pickedWrite || grant?.isWritePermission == true ||
            access.hasPermission(uri, Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
        return target.copy(
            canWrite = writable && access.supportsWrite(uri),
            persisted = grant?.isReadPermission == true,
        )
    }

    suspend fun write(target: FileTarget, markdown: String): FileTarget {
        if (target.uri.startsWith("cloud:")) return cloud.write(target, markdown)
        return local("DOCUMENT_WRITE_FAILED") {
            val uri = contentUri(target.uri)
            if (!target.canWrite || !access.supportsWrite(uri)) throw StorageException("DOCUMENT_WRITE_PERMISSION_MISSING")
            if (!IncomingIntentParser.isMarkdownCandidate(access.name(uri), access.mime(uri))) {
                throw StorageException("UNSUPPORTED_DOCUMENT")
            }
            replaceDocument(ContentResolverDocumentIo(resolver, uri), target, markdown)
        }
    }

    suspend fun createPicked(
        data: Intent,
        markdown: String,
        encoding: String = "utf8",
        hasBom: Boolean = false,
        lineEnding: String = "lf",
    ): FileTarget = local("DOCUMENT_WRITE_FAILED") {
        val uri = contentUri(data.dataString)
        if (!access.supportsWrite(uri)) throw StorageException("DOCUMENT_WRITE_PERMISSION_MISSING")
        val target = FileTarget(uri.toString(), access.name(uri), encoding, hasBom, null, true, false, lineEnding = lineEnding)
        val bytes = encodeDocument(target, markdown)
        access.requireEmptyDocument(uri, data.flags)
        SafeDocumentWriter.write(ContentResolverDocumentIo(resolver, uri), bytes, false)
        access.persistDocument(uri, data.flags)
        withAccess(target.copy(version = localVersion(bytes)), uri, pickedWrite = true)
    }

    suspend fun rename(target: FileTarget, name: String): FileTarget =
        if (target.uri.startsWith("cloud:")) cloud.rename(target, name)
        else local("DOCUMENT_RENAME_FAILED") { renameLocal(target, name) }

    private fun renameLocal(target: FileTarget, name: String): FileTarget {
        if (name.isBlank()) throw StorageException("INVALID_DOCUMENT_NAME")
        val uri = contentUri(target.uri)
        if (!access.supportsRename(uri)) throw StorageException("DOCUMENT_RENAME_UNSUPPORTED")
        if (target.version != localVersion(ContentResolverDocumentIo(resolver, uri).readBytes())) {
            throw StorageException("DOCUMENT_CONFLICT")
        }
        val suggested = markdownName(name)
        val renamed = DocumentsContract.renameDocument(resolver, uri, suggested)
            ?: throw StorageException("DOCUMENT_RENAME_FAILED")
        attachments.folders.renamed(uri, renamed)
        val changed = target.copy(uri = renamed.toString(), displayName = suggested, persisted = false, canWrite = false)
        var modes = Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
        if (access.hasPermission(renamed, Intent.FLAG_GRANT_READ_URI_PERMISSION)) {
            modes = modes or Intent.FLAG_GRANT_READ_URI_PERMISSION
        }
        if (access.hasPermission(renamed, Intent.FLAG_GRANT_WRITE_URI_PERMISSION)) {
            modes = modes or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
        }
        access.persistDocument(renamed, modes)
        return try {
            withAccess(changed.copy(displayName = access.name(renamed)), renamed)
        } catch (_: SecurityException) {
            // The rename already succeeded. The UI must retire the old URI and request a new grant.
            changed
        }
    }

    /** Temporary streams and shared text must become named drafts before the original grant can vanish. */
    suspend fun incoming(intent: Intent): IncomingDocument? = local("DOCUMENT_READ_FAILED") {
        val parsed = IncomingIntentParser.parse(intent)
        when (parsed.kind) {
            IncomingIntentParser.Kind.IGNORED -> null
            IncomingIntentParser.Kind.SHARE_TEXT -> IncomingDocument(
                markdownName(parsed.rawTitle), normalizeNewlines(parsed.text), null,
            )
            IncomingIntentParser.Kind.SHARE_STREAM, IncomingIntentParser.Kind.OPEN_WITH_DOCUMENT -> {
                val opened = open(contentUri(parsed.uri.toString()), intent, external = true)
                IncomingDocument(opened.target.displayName, opened.markdown, opened.target.takeIf { it.persisted })
            }
            else -> throw StorageException(parsed.code)
        }
    }

    suspend fun pickImage(data: Intent, link: Boolean = false): PickedImage = withContext(Dispatchers.IO) {
        storageOperation("IMAGE_IMPORT_FAILED") { attachments.pick(data, link) }
    }

    suspend fun bindImageFolder(target: FileTarget, data: Intent): Unit = withContext(Dispatchers.IO) {
        storageOperation("IMAGE_FOLDER_UNAVAILABLE") { attachments.folders.bind(target, data) }
    }

    fun images(markdown: String, target: FileTarget? = null): DocumentImages =
        DocumentImages(markdown, resolver::openInputStream) { src -> attachments.resolve(src, target) }

    /** Called from a worker thread by ZIP, print and original-image delivery. */
    fun linkedImages(): Map<String, Uri> = access.linkedImages()
}
