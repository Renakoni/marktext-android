package io.github.renakoni.marktextandroid

import io.github.renakoni.marktextandroid.storage.FileTarget
import io.github.renakoni.marktextandroid.storage.StorageException
import io.github.renakoni.marktextandroid.storage.StorageFailure
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertThrows
import org.junit.Test
import java.io.ByteArrayOutputStream
import java.io.IOException

class DocumentBytesTest {
    private val text = "# 旧稿\n![花](marktext-image://local/flower.png)\n"
    private val format = FileTarget("content://test/a", "a.md", "utf16le", true, null, true, true, lineEnding = "crlf")

    @Test
    fun editPreservesBomNewlinesAndPrivateImageReference() {
        val original = byteArrayOf(-1, -2) + text.replace("\n", "\r\n").toByteArray(Charsets.UTF_16LE)
        val io = MemoryFile(original)
        val opened = decodeDocument(original, format.copy(encoding = "utf8", hasBom = false, lineEnding = "lf"))
        assertEquals(text, opened.markdown)
        assertEquals(format.copy(version = localVersion(original)), opened.target)

        val edited = text.replace("旧稿", "新")
        val saved = replaceDocument(io, opened.target, edited)
        assertArrayEquals(byteArrayOf(-1, -2) + edited.replace("\n", "\r\n").toByteArray(Charsets.UTF_16LE), io.bytes)
        assertNotEquals(opened.target.version, saved.version)
        assertEquals(1, io.reads)
        assertEquals(saved.version, localVersion(io.bytes))
        assertEquals(edited, decodeDocument(io.bytes, saved).markdown)
    }

    @Test
    fun backgroundReadCannotAuthorizeAnOlderEditorOrAnUnversionedTarget() {
        val io = MemoryFile("version A".toByteArray())
        val editor = decodeDocument(io.bytes, format).target
        io.bytes = "version B".toByteArray()
        val background = decodeDocument(io.bytes, format).target
        assertNotEquals(editor.version, background.version)
        for (target in listOf(editor, editor.copy(version = null), editor.copy(version = "*"))) {
            val error = assertThrows(StorageException::class.java) { replaceDocument(io, target, text) }
            assertEquals(StorageFailure.CONFLICT, error.kind)
        }
        assertEquals("version B", io.bytes.decodeToString())
        assertEquals(0, io.opens)
    }

    @Test
    fun encodingFailureCannotTruncateTheFile() {
        val io = MemoryFile("original".toByteArray())
        val original = decodeDocument(io.bytes, format).target
        for (target in listOf(
            original.copy(encoding = "ascii"),
            original.copy(encoding = "unknown"),
            original.copy(encoding = "shiftjis", hasBom = true),
        )) {
            val error = assertThrows(StorageException::class.java) {
                storageOperation("DOCUMENT_WRITE_FAILED") { replaceDocument(io, target, text) }
            }
            assertEquals(StorageFailure.ENCODING, error.kind)
        }
        assertEquals(0, io.opens)
    }

    @Test
    fun rollbackRestoresTheSameBytesThatPassedTheVersionCheck() {
        val original = "original".toByteArray()
        val io = MemoryFile(original)
        val target = decodeDocument(original, format).target
        io.failOnce = true
        assertThrows(IOException::class.java) { replaceDocument(io, target, "new") }
        assertArrayEquals(original, io.bytes)
        assertEquals(1, io.reads)
        assertEquals(2, io.opens)
    }

    @Test
    fun loneCarriageReturnsRoundTripAndMixedLineEndingsNormalizeToLf() {
        for ((input, expected) in listOf("a\rb\r" to "cr", "a\nb\n" to "lf", "a\r\nb\n" to "lf")) {
            val opened = decodeDocument(input.toByteArray(), format)
            assertEquals("a\nb\n", opened.markdown)
            assertEquals(expected, opened.target.lineEnding)
            assertEquals(if (expected == "cr") input else "a\nb\n", encodeDocument(opened.target, opened.markdown).decodeToString())
        }
    }

    private class MemoryFile(var bytes: ByteArray) : SafeDocumentWriter.DocumentIo {
        var opens = 0
        var reads = 0
        var failOnce = false

        override fun readBytes() = bytes.also { reads++ }

        override fun openWrite(): SafeDocumentWriter.WriteHandle {
            opens++
            bytes = byteArrayOf()
            return object : SafeDocumentWriter.WriteHandle {
                val pending = ByteArrayOutputStream()
                override fun write(content: ByteArray) = pending.write(content)
                override fun length() = pending.size().toLong()
                override fun sync() {
                    if (failOnce) {
                        failOnce = false
                        throw IOException()
                    }
                }
                override fun abort(reason: String?) = Unit
                override fun commit() { bytes = pending.toByteArray() }
            }
        }
    }
}
