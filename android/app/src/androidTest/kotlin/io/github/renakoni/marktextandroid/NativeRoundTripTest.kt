package io.github.renakoni.marktextandroid

import android.app.Activity
import android.content.Intent
import android.graphics.Bitmap
import android.os.Build
import android.webkit.WebView
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createEmptyComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import io.github.renakoni.marktextandroid.app.WorkspaceModel
import io.github.renakoni.marktextandroid.app.share
import io.github.renakoni.marktextandroid.delivery.ShareFormat
import io.github.renakoni.marktextandroid.document.SaveResult
import io.github.renakoni.marktextandroid.document.SaveStatus
import java.io.File
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeNotNull
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** A clean install, a real provider grant and a fresh app process for each launch. */
@RunWith(AndroidJUnit4::class)
class NativeRoundTripTest {
    @get:Rule val compose = createEmptyComposeRule()
    private val app = InstrumentationRegistry.getInstrumentation().targetContext
    private val uri = TestDocumentProvider.editableUri()
    private val flags = Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION or
        Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
    private val image = "marktext-image://local/trail.png"
    private val original = "起点\n\n![图]($image)\n\n终点\n"

    @Test
    fun writableFileSurvivesForceStopAndColdExternalOpen() {
        val phase = InstrumentationRegistry.getArguments().getString("sessionPhase")
        assumeNotNull(phase)
        assertEquals("io.github.renakoni.marktextandroid.debug", app.packageName)
        val edit = phase == "edit"
        val fallback = phase == "fallback"
        if (fallback && Build.VERSION.SDK_INT >= 28) WebView.disableWebView()
        val resolver = app.contentResolver
        val launch = Intent(app, MainActivity::class.java)
        if (edit) {
            val imports = File(app.filesDir, ImageFiles.IMPORTED_IMAGE_DIRECTORY)
            assertTrue(imports.isDirectory || imports.mkdirs())
            File(imports, "trail.png").outputStream().use {
                val bitmap = Bitmap.createBitmap(2, 2, Bitmap.Config.ARGB_8888)
                assertTrue(bitmap.compress(Bitmap.CompressFormat.PNG, 100, it))
            }
            checkNotNull(resolver.openOutputStream(uri, "wt")).use { it.write(encoded(original)) }
            resolver.call(uri, "grantEditable", null, null)
        } else {
            assertTrue(phase == "coldOpen" || fallback)
            assertTrue(resolver.persistedUriPermissions.any { it.uri == uri && it.isReadPermission })
            launch.setAction(Intent.ACTION_VIEW).setDataAndType(uri, "text/markdown")
        }
        ActivityScenario.launch<MainActivity>(launch).use { scenario ->
            lateinit var model: WorkspaceModel
            scenario.onActivity { model = it.workspace }
            if (edit) {
                compose.waitUntil(20_000) { model.documents.value != null }
                compose.onNodeWithText(app.getString(R.string.ui_open)).performClick()
                compose.onNodeWithText(app.getString(R.string.ui_device)).assertIsDisplayed()
                // Supply a DocumentsUI-style result from our separately installed test provider.
                scenario.onActivity {
                    checkNotNull(model.files).picked(Activity.RESULT_OK, Intent().setData(uri).addFlags(flags))
                }
            }
            // Advance Compose frames while the file picker is leaving and the WebView mounts.
            compose.waitUntil(20_000) { model.current.value != null || model.notice != null }
            val editor = checkNotNull(model.current.value) {
                "Open failed in $phase: notice=${model.notice}, opening=${model.opening}, picker=${model.files != null}"
            }.editor.controller
            compose.waitUntil(30_000) { editor.ready || editor.problem != null }
            runBlocking {
                val text = withContext(Dispatchers.Main) {
                    withTimeout(30_000) { checkWorkspace(model, edit, fallback) }
                }
                val bytes = checkNotNull(resolver.openInputStream(uri)).use { it.readBytes() }
                assertArrayEquals(encoded(text), bytes)
                val stored = model.storage.read(uri.toString())
                assertEquals(text, stored.markdown)
                val attachment = checkNotNull(model.storage.images(text, stored.target).open(image))
                attachment.use {
                    assertEquals("image/png", it.mimeType)
                    assertEquals(0x89, it.stream.read())
                }
                if (!edit) {
                    val copy = withContext(Dispatchers.Main) {
                        model.share(checkNotNull(model.current.value), ShareFormat.Markdown, false)
                    }
                    val received = SharePreparationInstrumentationTest.receive(copy.intent)
                    assertArrayEquals(text.toByteArray(), received.getByteArray("bytes"))
                }
            }
        }
    }

    private suspend fun checkWorkspace(model: WorkspaceModel, edit: Boolean, fallback: Boolean): String {
        val workspace = checkNotNull(model.current.value)
        val target = checkNotNull(workspace.state.target)
        assertEquals(uri.toString(), target.uri)
        assertTrue(target.persisted && target.canWrite && target.hasBom)
        assertEquals("crlf", target.lineEnding)
        val editor = workspace.editor.controller
        if (edit) assertEquals(original, workspace.state.initialMarkdown)
        if (fallback) assertTrue(editor.problem != null)
        if (!fallback && Build.VERSION.SDK_INT >= 33) {
            assertTrue("Editor did not load on a modern WebView", editor.ready)
            if (edit) {
                editor.command("focus")
                editor.command("insertText", "text" to "回程🚲")
                model.session.state.filterNotNull().first { it.revision > 0 && !it.pendingComposition }
            }
        }
        val snapshot = checkNotNull(model.session.snapshot())
        val text = snapshot.markdown
        if (Build.VERSION.SDK_INT >= 33) assertTrue(text.contains("回程🚲"))
        else assertEquals(original, text)
        assertTrue(text.contains("起点") && text.contains(image) && text.contains("终点"))
        assertEquals(SaveResult.SAVED, model.session.save())
        assertTrue(model.session.isCurrent(snapshot))
        assertEquals(SaveStatus.CLEAN, model.session.state.value?.status)
        return text
    }

    private fun encoded(text: String) = ("\uFEFF" + text.replace("\n", "\r\n")).toByteArray()
}
