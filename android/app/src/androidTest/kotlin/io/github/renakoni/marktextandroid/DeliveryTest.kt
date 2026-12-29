package io.github.renakoni.marktextandroid

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class DeliveryTest {
    private val app = InstrumentationRegistry.getInstrumentation().targetContext
    private val delivery = AndroidDelivery(app) { error("Local copies do not need any linked URI permissions") }

    @Test
    fun identicalRelativePathsInDifferentDocumentsUseTheirOwnGrants() = runBlocking {
        val src = "photos/route.png"
        val markdown = "![map]($src)\n\n`$src`"
        val start = markdown.indexOf(src)
        var resolved = 0
        val notes = (1..2).map { number ->
            val uri = TestDocumentProvider.uriFor("route-$number.png")
            checkNotNull(app.contentResolver.openOutputStream(uri, "wt")).use {
                val bitmap = Bitmap.createBitmap(number, 1, Bitmap.Config.ARGB_8888)
                assertTrue(bitmap.compress(Bitmap.CompressFormat.PNG, 100, it))
            }
            DeliveryDocument("Same.md", markdown, listOf(start until start + src.length)) {
                assertEquals(src, it)
                resolved++
                uri
            }
        }
        val excluded = delivery.markdown(notes, attach = true, zip = true, includeLinked = false)
        assertTrue(excluded.missingImages)
        assertEquals(0, resolved)
        val included = delivery.markdown(notes, attach = true, zip = true, includeLinked = true)
        assertFalse(included.missingImages)
        assertEquals(2, resolved)
        val files = SharePreparationInstrumentationTest.unzip(SharePreparationInstrumentationTest.receive(included.intent))
        assertEquals("![map](assets/Image.png)\n\n`$src`", files.getValue("Same.md").decodeToString())
        assertEquals("![map](assets/Image%202.png)\n\n`$src`", files.getValue("Same 2.md").decodeToString())
        for ((index, name) in listOf("Image.png", "Image 2.png").withIndex()) {
            val bytes = files.getValue("assets/$name")
            assertEquals(index + 1, BitmapFactory.decodeByteArray(bytes, 0, bytes.size).width)
        }
    }

    @Test
    fun receivingAppCanDecodeThePreviewWithoutAccessToTheSource() = runBlocking {
        val copy = delivery.png(Bitmap.createBitmap(11, 8, Bitmap.Config.ARGB_8888))
        val result = SharePreparationInstrumentationTest.receive(copy.intent)
        assertEquals("image/png", result.getString("type"))
        val bytes = checkNotNull(result.getByteArray("bytes"))
        assertEquals(11, BitmapFactory.decodeByteArray(bytes, 0, bytes.size).width)
    }
}
