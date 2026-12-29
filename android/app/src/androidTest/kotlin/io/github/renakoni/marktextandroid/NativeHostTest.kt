package io.github.renakoni.marktextandroid

import android.content.Intent
import android.net.Uri
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.filters.SdkSuppress
import io.github.renakoni.marktextandroid.document.DocumentKind
import io.github.renakoni.marktextandroid.document.EditorSnapshot
import io.github.renakoni.marktextandroid.document.SaveResult
import io.github.renakoni.marktextandroid.document.SaveStatus
import io.github.renakoni.marktextandroid.document.SessionEditor
import java.io.IOException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class NativeHostTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()

    @Test
    fun opensEditorAndReturnsHome() {
        val activity = compose.activity
        val model = activity.workspace
        compose.waitUntil(20_000) { model.documents.value != null }
        val newDocument = compose.onNodeWithText(activity.getString(R.string.ui_new))
        newDocument.assertIsDisplayed().performClick()
        compose.waitUntil(15_000) { model.current.value != null }
        val first = checkNotNull(model.current.value)
        compose.onNodeWithText(activity.getString(R.string.ui_untitled)).assertIsDisplayed()
        compose.onNodeWithContentDescription(activity.getString(R.string.editor_back)).performClick()
        compose.waitUntil(15_000) { model.current.value == null }
        newDocument.assertIsDisplayed().performClick()
        compose.waitUntil(15_000) { model.current.value != null }
        assertTrue(first.editor !== model.current.value?.editor)
        compose.runOnIdle { activity.onBackPressedDispatcher.onBackPressed() }
        compose.waitUntil(15_000) { model.current.value == null }
        newDocument.assertIsDisplayed()
    }

    @Test
    fun filesCanBeCancelledAndSharedTextSurvivesReturningHome() {
        val activity = compose.activity
        val model = activity.workspace
        compose.waitUntil(20_000) { model.documents.value != null }
        compose.onNodeWithText(activity.getString(R.string.ui_open)).performClick()
        compose.onNodeWithText(activity.getString(R.string.ui_device)).assertIsDisplayed()
        // A second tap can reach the library while the file dialog is mounting.
        compose.runOnIdle { model.open() }
        assertNull(model.session.state.value)
        compose.onNodeWithContentDescription(activity.getString(R.string.ui_back)).performClick()
        compose.waitUntil(5_000) { model.files == null }
        val text = "# 外部文稿 🚲\n\n原样保留  \n下一行"
        compose.runOnIdle {
            activity.startActivity(Intent(activity, MainActivity::class.java)
                .setAction(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text))
        }
        compose.waitUntil(20_000) { model.current.value?.state?.status == SaveStatus.CLEAN }
        val current = checkNotNull(model.current.value)
        assertEquals(DocumentKind.DRAFT, current.state.document.kind)
        assertEquals("外部文稿 🚲", current.state.document.title)
        assertEquals(text, current.state.initialMarkdown)
        compose.onNodeWithContentDescription(activity.getString(R.string.editor_back)).performClick()
        compose.waitUntil(15_000) { model.current.value == null }
        runBlocking {
            assertEquals(text, model.store.read(current.state.document.id)?.markdown)
            assertTrue(model.store.remove(current.state.document.id))
        }
    }

    @Test
    @SdkSuppress(minSdkVersion = 33)
    fun cancellingQueuedSharesAfterSnapshotFailureKeepsTheOriginalEditable() {
        val activity = compose.activity
        val model = activity.workspace
        val session = model.session
        compose.runOnIdle {
            session.autosaveDelayMillis = null
            model.open()
        }
        compose.waitUntil(30_000) { model.current.value?.editor?.controller?.ready == true }
        val original = checkNotNull(model.current.value)
        val id = original.state.sessionId
        val editor = original.editor.controller
        val prompts = session.incoming.blocked
        fun send(title: String) = model.receive(Intent(Intent.ACTION_SEND).setType("text/plain")
            .putExtra(Intent.EXTRA_TITLE, title).putExtra(Intent.EXTRA_TEXT, "来自其他应用"))
        fun onMain(block: suspend () -> Unit) = runBlocking(Dispatchers.Main) { withTimeout(20_000) { block() } }

        onMain {
            editor.command("focus")
            editor.command("insertText", "text" to "原稿")
            assertTrue(checkNotNull(session.snapshot()).markdown.contains("原稿"))
            // Neither a draft nor a recovery copy can be written without this revision.
            session.attach(id, object : SessionEditor {
                override suspend fun snapshot(): EditorSnapshot = throw IOException("snapshot unavailable")
                override suspend fun close(revision: Long): Boolean = error("must keep this editor")
            })
            send("first.md")
        }
        compose.waitUntil(10_000) { prompts.value?.title == "first.md" }
        assertFalse(checkNotNull(prompts.value).recovered)
        compose.runOnIdle { send("second.md") }
        val stay = compose.onNodeWithText(activity.getString(R.string.workspace_stay))
        stay.performScrollTo().performClick()
        compose.waitUntil(10_000) { prompts.value?.title == "second.md" }
        stay.performScrollTo().performClick()
        compose.waitUntil(10_000) { prompts.value == null }
        onMain {
            assertTrue(original.editor === model.current.value?.editor)
            session.attach(id, original.editor)
            editor.command("focus")
            editor.command("insertText", "text" to "续写")
            assertEquals(SaveResult.SAVED, session.save())
            val saved = checkNotNull(model.store.read(original.state.document.id))
            assertTrue(saved.markdown.contains("原稿") && saved.markdown.contains("续写"))
            assertTrue(session.exit())
            assertTrue(model.store.remove(original.state.document.id))
        }
    }

    @Test
    fun debugPackageOwnsOnlyItsProviderAndOAuthCallbacks() {
        val activity = compose.activity
        val pkg = activity.packageName
        assertTrue(pkg.endsWith(".debug"))
        val pm = activity.packageManager
        val provider = requireNotNull(pm.resolveContentProvider("$pkg.fileprovider", 0))
        assertFalse(provider.exported)
        assertTrue(provider.grantUriPermissions)
        val google = GoogleDriveClient.redirectSchemeFor(activity.getString(R.string.googledrive_client_id))
        for (url in listOf("$pkg://oauth/onedrive", "$google:/oauth2redirect")) {
            val redirect = Intent(Intent.ACTION_VIEW, Uri.parse(url))
                .addCategory(Intent.CATEGORY_BROWSABLE).setPackage(pkg)
            assertEquals(MainActivity::class.java.name, redirect.resolveActivity(pm)?.className)
        }
    }
}
