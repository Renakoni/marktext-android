package io.github.renakoni.marktextandroid

import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import java.io.ByteArrayInputStream
import java.io.File
import java.util.zip.ZipInputStream
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertArrayEquals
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
    fun delayedZipReceiverSeesOnlyTheSelectedImageTarget() = runBlocking {
        val imports = File(app.filesDir, ImageFiles.IMPORTED_IMAGE_DIRECTORY).apply { mkdirs() }
        val image = File.createTempFile("trail ", ".png", imports)
        try {
            val bitmap = Bitmap.createBitmap(3, 2, Bitmap.Config.ARGB_8888)
            image.outputStream().use { assertTrue(bitmap.compress(Bitmap.CompressFormat.PNG, 100, it)) }
            val bytes = image.readBytes()
            val src = "marktext-image://local/${Uri.encode(image.name)}"
            val markdown = "🚲 `$src`\n\n![trail]($src)"
            val start = markdown.lastIndexOf(src)
            val document = DeliveryDocument("Note.md", markdown, listOf(start until start + src.length))
            val original = delivery.image(checkNotNull(NativeStorage(app).images(markdown).uri(src)))
            val zip = delivery.markdown(listOf(document), attach = true, zip = true, includeLinked = false)
            assertFalse(zip.missingImages)
            assertEquals(Intent.ACTION_CHOOSER, zip.chooser(app).action)
            assertTrue(image.delete())
            val missing = delivery.markdown(listOf(document), attach = true, zip = true, includeLinked = false)
            assertTrue(missing.missingImages)
            val plain = delivery.markdown(listOf(document), attach = false, zip = false, includeLinked = false)
            assertFalse(plain.missingImages)
            assertArrayEquals(markdown.toByteArray(), receive(plain))
            assertArrayEquals(bytes, receive(original))
            ZipInputStream(ByteArrayInputStream(receive(zip))).use { input ->
                assertEquals("Note.md", input.nextEntry.name)
                assertEquals("🚲 `$src`\n\n![trail](assets/${Uri.encode(image.name)})", input.readBytes().decodeToString())
                assertEquals("assets/${image.name}", input.nextEntry.name)
                assertArrayEquals(bytes, input.readBytes())
                assertTrue(input.nextEntry == null)
            }
        } finally {
            image.delete()
        }
    }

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
        ZipInputStream(ByteArrayInputStream(receive(included))).use { input ->
            assertEquals("Same.md", input.nextEntry.name)
            assertEquals("![map](assets/Image.png)\n\n`$src`", input.readBytes().decodeToString())
            assertEquals("Same 2.md", input.nextEntry.name)
            assertEquals("![map](assets/Image%202.png)\n\n`$src`", input.readBytes().decodeToString())
            for (width in 1..2) {
                assertTrue(input.nextEntry.name.startsWith("assets/"))
                val bytes = input.readBytes()
                assertEquals(width, BitmapFactory.decodeByteArray(bytes, 0, bytes.size).width)
            }
            assertTrue(input.nextEntry == null)
        }
    }

    @Test
    fun exportedPngAndPdfAreReadableInTheReceivingApp() = runBlocking {
        val png = receive(delivery.png(Bitmap.createBitmap(11, 8, Bitmap.Config.ARGB_8888)))
        assertEquals(11, BitmapFactory.decodeByteArray(png, 0, png.size).width)
        val pdf = delivery.pdf("路线.md", "<!doctype html><h1>路线</h1><p>First stop</p>") { null }
        assertFalse(pdf.missingImages)
        assertEquals("路线.pdf", pdf.intent.getStringExtra(Intent.EXTRA_TITLE))
        val received = SharePreparationInstrumentationTest.receive(pdf.intent)
        assertEquals(1, received.getInt("pages"))
    }

    private fun receive(copy: PreparedShare): ByteArray =
        checkNotNull(SharePreparationInstrumentationTest.receive(copy.intent).getByteArray("bytes"))
}
