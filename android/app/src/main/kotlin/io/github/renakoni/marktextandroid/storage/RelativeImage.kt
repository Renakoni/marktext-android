package io.github.renakoni.marktextandroid.storage

import java.net.URLDecoder

/** Resolve one document-relative destination, never a filesystem path or an arbitrary URI. */
internal fun relativeImagePath(src: String): List<String>? {
    if (src.isBlank() || '?' in src || '#' in src || ':' in src) return null
    val names = mutableListOf<String>()
    for (segment in src.split('/')) {
        val name = try {
            URLDecoder.decode(segment.replace("+", "%2B"), "UTF-8")
        } catch (_: IllegalArgumentException) {
            return null
        }
        if (name.isEmpty() || name.any { it.isISOControl() || it in "/\\:\uFFFD" }) return null
        when (name) {
            "." -> continue
            ".." -> if (names.isEmpty()) return null else names.removeAt(names.lastIndex)
            else -> names.add(name)
        }
    }
    return names.takeIf { it.isNotEmpty() }
}
