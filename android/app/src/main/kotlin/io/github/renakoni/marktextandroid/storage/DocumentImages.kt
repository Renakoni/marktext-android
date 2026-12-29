package io.github.renakoni.marktextandroid.storage

import java.io.Closeable
import java.io.InputStream
import java.util.concurrent.ConcurrentHashMap

class PickedImage internal constructor(val src: String, val displayName: String, val mimeType: String)

class OriginalImage(val mimeType: String, val stream: InputStream) : Closeable {
    override fun close() = stream.close()
}

/** Each editor mount has its own source set, including just-picked images before the next snapshot. */
class DocumentImages internal constructor(
    private val markdown: String,
    private val resolve: (String) -> OriginalImage?,
) {
    private val inserted = ConcurrentHashMap.newKeySet<String>()

    fun allow(image: PickedImage) {
        inserted.add(image.src)
    }

    /** Blocking. The preview or WebView response owns and closes the returned stream. */
    fun open(src: String): OriginalImage? {
        if (!src.startsWith("marktext-image://", ignoreCase = true)) return null
        if (src !in inserted && !referenced(src)) return null
        return resolve(src)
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
