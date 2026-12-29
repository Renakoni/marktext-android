package io.github.renakoni.marktextandroid

import android.content.Intent
import android.net.Uri
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.test.ext.junit.runners.AndroidJUnit4
import io.github.renakoni.marktextandroid.document.DocumentKind
import io.github.renakoni.marktextandroid.document.SaveStatus
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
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
        compose.onNodeWithContentDescription(activity.getString(R.string.editor_back)).assertIsDisplayed().performClick()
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
        assertEquals(text, current.state.initialMarkdown)
        compose.onNodeWithContentDescription(activity.getString(R.string.editor_back)).performClick()
        compose.waitUntil(15_000) { model.current.value == null }
        runBlocking {
            assertEquals(text, model.store.read(current.state.document.id)?.markdown)
            assertTrue(model.store.remove(current.state.document.id))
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
