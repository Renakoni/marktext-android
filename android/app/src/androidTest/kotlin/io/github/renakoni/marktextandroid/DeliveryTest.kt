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
            val original = delivery.image(src)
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
    fun exportedPngAndPdfAreReadableInTheReceivingApp() = runBlocking {
        val png = receive(delivery.png(Bitmap.createBitmap(11, 8, Bitmap.Config.ARGB_8888)))
        assertEquals(11, BitmapFactory.decodeByteArray(png, 0, png.size).width)
        val pdf = delivery.pdf("路线.md", "<!doctype html><h1>路线</h1><p>First stop</p>")
        assertFalse(pdf.missingImages)
        assertEquals("路线.pdf", pdf.intent.getStringExtra(Intent.EXTRA_TITLE))
        val received = SharePreparationInstrumentationTest.receive(pdf.intent)
        assertEquals(1, received.getInt("pages"))
    }

    private fun receive(copy: PreparedShare): ByteArray =
        checkNotNull(SharePreparationInstrumentationTest.receive(copy.intent).getByteArray("bytes"))
}
