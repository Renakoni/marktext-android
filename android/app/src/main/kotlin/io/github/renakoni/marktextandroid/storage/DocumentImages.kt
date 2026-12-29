package io.github.renakoni.marktextandroid.storage

import android.net.Uri
import java.io.Closeable
import java.io.InputStream
import java.util.concurrent.ConcurrentHashMap

class PickedImage internal constructor(val src: String, val displayName: String, val mimeType: String)

class OriginalImage(val mimeType: String, val stream: InputStream) : Closeable {
    override fun close() = stream.close()
}

internal class ImageSource(val uri: Uri, val mimeType: String)

/** Each editor mount has its own source set, including just-picked images before the next snapshot. */
class DocumentImages internal constructor(
    private val markdown: String,
    private val stream: (Uri) -> InputStream?,
    private val resolve: (String) -> ImageSource?,
) {
    private val inserted = ConcurrentHashMap.newKeySet<String>()

    fun allow(image: PickedImage) {
        inserted.add(image.src)
    }

    private fun source(src: String): ImageSource? {
        if (src.isBlank() || (':' in src && !src.startsWith("marktext-image://", ignoreCase = true))) return null
        if (src !in inserted && !referenced(src)) return null
        return try {
            resolve(src)
        } catch (_: Exception) {
            // A missing or revoked attachment leaves the reference editable.
            null
        }
    }

    /** Blocking. Only for native delivery of a staged copy, never handed to the WebView. */
    fun uri(src: String): Uri? = source(src)?.uri

    /** Blocking. The preview or WebView response owns and closes the returned stream. */
    fun open(src: String): OriginalImage? {
        val image = source(src) ?: return null
        return try {
            stream(image.uri)?.let { OriginalImage(image.mimeType, it) }
        } catch (_: Exception) {
            null
        }
    }

    private fun referenced(src: String): Boolean {
        var start = markdown.indexOf(src)
        while (start >= 0) {
            val before = markdown.getOrNull(start - 1)
            val after = markdown.getOrNull(start + src.length)
            if ((before == null || before.isWhitespace() || before in "(<\"'=") &&
                (after == null || after.isWhitespace() || after in ")>\"'")) return true
            start = markdown.indexOf(src, start + 1)
        }
        return false
    }
}
