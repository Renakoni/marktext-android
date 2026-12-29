package io.github.renakoni.marktextandroid.storage

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test
import java.io.ByteArrayInputStream

class DocumentImagesTest {
    private val first = "marktext-image://local/a.png"
    private val second = "marktext-image://android/content%3A%2F%2Ftest%2Fb.png"
    private val calls = mutableListOf<String>()

    private fun images(body: String) = DocumentImages(body) { src ->
        calls.add(src)
        OriginalImage("image/png", ByteArrayInputStream(byteArrayOf()))
    }

    @Test
    fun oldOrPartialReferencesNeverOpenAStreamInAnotherMount() {
        val a = images("![A]($first)")
        val b = images("<img src='$second'>\n![B]($first.other.png)")
        assertNotNull(a.open(first))
        assertNull(a.open(second))
        assertNotNull(b.open(second))
        assertNull(b.open(first))
        assertNull(images("file:///data/secret.png").open("file:///data/secret.png"))
        assertEquals(listOf(first, second), calls)
    }

    @Test
    fun aPickedImageBelongsToOnlyTheMountThatAcceptedIt() {
        val firstOpen = images("")
        val reopened = images("")
        firstOpen.allow(PickedImage(first, "a", "image/png"))
        assertNotNull(firstOpen.open(first))
        assertNull(reopened.open(first))
        assertEquals(listOf(first), calls)
    }
}
