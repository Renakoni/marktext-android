package io.github.renakoni.marktextandroid

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.util.Xml
import io.github.renakoni.marktextandroid.storage.OriginalImage
import io.github.renakoni.marktextandroid.storage.PickedImage
import io.github.renakoni.marktextandroid.storage.StorageException
import org.xmlpull.v1.XmlPullParser
import java.io.File
import java.io.IOException
import java.util.UUID

internal class NativeImages(private val app: Context, private val access: SafAccess) {
    private val resolver = app.contentResolver
    private val directory = File(app.filesDir, ImageFiles.IMPORTED_IMAGE_DIRECTORY)

    fun pick(data: Intent, link: Boolean): PickedImage {
        val uri = contentUri(data.dataString)
        val name = access.name(uri)
        val mime = access.mime(uri, data.type)
        if (link) {
            val type = inspect(uri, mime, name)
            access.persistImage(uri)
            return PickedImage("marktext-image://android/" + Uri.encode(uri.toString()), name, type)
        }

        if (!directory.isDirectory && !directory.mkdirs() && !directory.isDirectory) throw IOException()
        val pending = File.createTempFile("image-", ".pending", directory)
        try {
            ImageFiles.copyImage(resolver, uri, pending)
            val type = inspect(Uri.fromFile(pending), mime, name)
            val file = File(directory, UUID.randomUUID().toString() + ImageFiles.extensionForImageMimeType(type))
            if (!pending.renameTo(file)) throw IOException()
            return PickedImage("marktext-image://local/" + Uri.encode(file.name), name, type)
        } finally {
            pending.delete()
        }
    }

    // Inspect the bytes, not a filename supplied by an external app. Never decode a full-size bitmap.
    private fun inspect(uri: Uri, mime: String, name: String): String {
        ImageShare.rasterType(resolver, uri)?.let { return it }
        if (mime == "image/svg+xml" || name.endsWith(".svg", ignoreCase = true)) {
            resolver.openInputStream(uri)?.use { input ->
                val xml = Xml.newPullParser()
                xml.setInput(input, null)
                if (xml.nextTag() == XmlPullParser.START_TAG && xml.name == "svg") return "image/svg+xml"
            }
        }
        throw StorageException("UNSUPPORTED_IMAGE")
    }

    fun open(src: String): OriginalImage? {
        try {
            val uri = SharePreparation.originalImageUri(app, src, access::linkedImages) ?: return null
            val type = when {
                uri.scheme == "file" -> when (uri.lastPathSegment?.substringAfterLast('.')?.lowercase()) {
                    "jpg", "jpeg" -> "image/jpeg"
                    "png" -> "image/png"
                    "gif" -> "image/gif"
                    "webp" -> "image/webp"
                    "svg" -> "image/svg+xml"
                    else -> return null
                }
                else -> inspect(uri, access.mime(uri), access.name(uri))
            }
            return resolver.openInputStream(uri)?.let { OriginalImage(type, it) }
        } catch (_: Exception) {
            // A removed file or a revoked grant leaves the Markdown reference editable.
            return null
        }
    }
}
