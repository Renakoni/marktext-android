package io.github.renakoni.marktextandroid.storage

import android.app.Activity
import android.content.Intent
import android.os.Build
import android.provider.DocumentsContract
import io.github.renakoni.marktextandroid.contentUri
import io.github.renakoni.marktextandroid.markdownName

data class IncomingDocument(val displayName: String?, val markdown: String, val target: FileTarget?)

/** Keep the document snapshot in the owning session. Only a suggested name goes to DocumentsUI. */
object StorageIntents {
    private const val READ = Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
    private const val EDIT = READ or Intent.FLAG_GRANT_WRITE_URI_PERMISSION

    fun openDocument(): Intent = Intent(Intent.ACTION_OPEN_DOCUMENT)
        .addCategory(Intent.CATEGORY_OPENABLE)
        .setType("*/*")
        .putExtra(Intent.EXTRA_MIME_TYPES, arrayOf(
            "text/markdown", "text/x-markdown", "text/plain", "application/octet-stream",
        ))
        .addFlags(EDIT)

    fun createDocument(name: String): Intent = Intent(Intent.ACTION_CREATE_DOCUMENT)
        .addCategory(Intent.CATEGORY_OPENABLE)
        .setType("text/markdown")
        .putExtra(Intent.EXTRA_TITLE, markdownName(name))
        .addFlags(EDIT)

    fun pickImage(): Intent = Intent(Intent.ACTION_OPEN_DOCUMENT)
        .addCategory(Intent.CATEGORY_OPENABLE)
        .setType("image/*")
        .putExtra(Intent.EXTRA_MIME_TYPES, arrayOf(
            "image/jpeg", "image/png", "image/gif", "image/webp", "image/svg+xml",
        ))
        .addFlags(READ)

    fun imageFolder(target: FileTarget): Intent {
        val doc = contentUri(target.uri)
        return Intent(Intent.ACTION_OPEN_DOCUMENT_TREE)
            .addFlags(READ or Intent.FLAG_GRANT_PREFIX_URI_PERMISSION)
            .apply {
                if (Build.VERSION.SDK_INT >= 26) putExtra(DocumentsContract.EXTRA_INITIAL_URI, doc)
            }
    }

    fun result(resultCode: Int, data: Intent?): Intent? {
        if (resultCode != Activity.RESULT_OK) return null
        if (data?.data == null) throw StorageException("DOCUMENT_URI_MISSING")
        return data
    }
}
