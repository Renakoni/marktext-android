package io.github.renakoni.marktextandroid.storage

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class RelativeImageTest {
    @Test
    fun decodesEachNameWithoutChangingSpacesPlusOrParentheses() {
        assertEquals(listOf("图片", "图 + 1(正).png"), relativeImagePath("./图片/%E5%9B%BE%20+%201(正).png"))
        assertEquals(listOf("cover.jpg"), relativeImagePath("assets/../cover.jpg"))
        assertEquals(listOf("a#b.webp"), relativeImagePath("a%23b.webp"))
    }

    @Test
    fun refusesSchemeAbsoluteTraversalMalformedAndAmbiguousPaths() {
        for (src in listOf(
            "", ".", "/outside.png", "\\outside.png", "https://example.invalid/photo.jpg",
            "file:///data/a.png", "content://test/a.png", "data:image/png;base64,x",
            "C:%5Csecret.png", "..%2Foutside.png", "../outside.png", "%2E%2E/outside.png",
            "img/../../outside.png", "a//b.png", "first%5Csecond.jpg", "a%00b.png",
            "a.png?redirect=1", "#fragment", "invalid%zz.png", "a/%FF.jpg", "assets/",
        )) assertNull(src, relativeImagePath(src))
    }
}
