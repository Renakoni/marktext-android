package io.github.renakoni.marktextandroid

import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

class DeliveryDocumentTest {
    @Test
    fun onlyPassesTheSelectedUtf16RangeAndKeepsEmbeddedData() {
        val source = "marktext-image://local/a.png"
        val data = "data:image/png;base64,AA=="
        val markdown = "🚲 `$source` ![]($source) ![]($data)"
        val target = markdown.lastIndexOf(source)
        val embedded = markdown.indexOf(data)
        val input = DeliveryDocument(
            "Example.md", markdown,
            listOf(target until target + source.length, embedded until embedded + data.length),
        ).asJson()
        assertEquals(markdown, input.getString("markdown"))
        val ranges = input.getJSONArray("imageRanges")
        assertEquals(1, ranges.length())
        assertEquals(target, ranges.getJSONObject(0).getInt("start"))
        assertEquals(target + source.length, ranges.getJSONObject(0).getInt("end"))
    }

    @Test
    fun rejectsMalformedOrOverlappingTargetsBeforeReadingAttachments() {
        for (ranges in listOf(listOf(-1..1), listOf(1..0), listOf(0..3), listOf(0..1, 1..2))) {
            assertThrows(IllegalArgumentException::class.java) {
                DeliveryDocument("Example", "abc", ranges).asJson()
            }
        }
    }
}
