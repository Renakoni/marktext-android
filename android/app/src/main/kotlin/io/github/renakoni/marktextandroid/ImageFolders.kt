package io.github.renakoni.marktextandroid

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.DocumentsContract
import android.provider.DocumentsContract.Document
import androidx.core.content.edit
import io.github.renakoni.marktextandroid.storage.FileTarget
import io.github.renakoni.marktextandroid.storage.StorageException
import io.github.renakoni.marktextandroid.storage.relativeImagePath

/** A tree is usable only for the document whose direct parent the user selected. */
internal class ImageFolders(context: Context, private val access: SafAccess) {
    private val resolver = context.contentResolver
    private val prefs = context.getSharedPreferences("document_grants", Context.MODE_PRIVATE)

    fun bind(target: FileTarget, data: Intent) {
        val doc = contentUri(target.uri)
        val tree = contentUri(data.dataString)
        val documentId = try {
            DocumentsContract.getDocumentId(doc)
        } catch (_: IllegalArgumentException) {
            throw StorageException("INVALID_IMAGE_FOLDER")
        }
        if (!DocumentsContract.isTreeUri(tree) || tree.authority != doc.authority ||
            children(tree, DocumentsContract.getTreeDocumentId(tree)).none { it.id == documentId }) {
            throw StorageException("INVALID_IMAGE_FOLDER")
        }
        resolver.takePersistableUriPermission(tree, Intent.FLAG_GRANT_READ_URI_PERMISSION)
        if (access.persisted(tree)?.isReadPermission != true) throw StorageException("IMAGE_PERMISSION_LOST")
        prefs.edit { putString("folder:" + target.uri, tree.toString()) }
    }

    fun renamed(previous: Uri, current: Uri) {
        if (previous == current || previous.authority != current.authority) return
        val tree = prefs.all["folder:$previous"] as? String ?: return
        // resolve() still verifies that the new provider ID is a direct child of this tree.
        prefs.edit {
            remove("folder:$previous")
            putString("folder:$current", tree)
        }
    }

    fun resolve(target: FileTarget, src: String): Uri? {
        val names = relativeImagePath(src) ?: return null
        val tree = prefs.getString("folder:" + target.uri, null)?.let(::contentUri) ?: return null
        val doc = contentUri(target.uri)
        if (tree.authority != doc.authority || access.persisted(tree)?.isReadPermission != true) return null
        val documentId = DocumentsContract.getDocumentId(doc)

        // Provider IDs are opaque. Walk exact child names and reject duplicate-name ambiguity.
        var id = DocumentsContract.getTreeDocumentId(tree)
        for ((index, name) in names.withIndex()) {
            val items = children(tree, id)
            if (index == 0 && items.none { it.id == documentId }) return null
            val child = items.singleOrNull { it.name == name } ?: return null
            val directory = index != names.lastIndex
            if (directory != (child.mime == Document.MIME_TYPE_DIR)) return null
            if (!directory && !child.mime.startsWith("image/") && !SharePreparation.hasSupportedImageExtension(name)) {
                return null
            }
            id = child.id
        }
        return DocumentsContract.buildDocumentUriUsingTree(tree, id)
    }

    private data class Child(val id: String, val name: String, val mime: String)

    private fun children(tree: Uri, parent: String): List<Child> {
        val uri = DocumentsContract.buildChildDocumentsUriUsingTree(tree, parent)
        val columns = arrayOf(Document.COLUMN_DOCUMENT_ID, Document.COLUMN_DISPLAY_NAME, Document.COLUMN_MIME_TYPE)
        val cursor = resolver.query(uri, columns, null, null, null) ?: throw StorageException("IMAGE_FOLDER_UNAVAILABLE")
        return cursor.use {
            if (it.extras.getBoolean(DocumentsContract.EXTRA_LOADING)) throw StorageException("IMAGE_FOLDER_UNAVAILABLE")
            val id = it.getColumnIndexOrThrow(Document.COLUMN_DOCUMENT_ID)
            val name = it.getColumnIndexOrThrow(Document.COLUMN_DISPLAY_NAME)
            val mime = it.getColumnIndexOrThrow(Document.COLUMN_MIME_TYPE)
            buildList {
                while (it.moveToNext()) {
                    add(Child(it.getString(id), it.getString(name), it.getString(mime).orEmpty()))
                }
            }
        }
    }
}
