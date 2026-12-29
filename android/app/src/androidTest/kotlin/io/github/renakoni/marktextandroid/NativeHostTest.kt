package io.github.renakoni.marktextandroid

import android.content.Intent
import android.net.Uri
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.test.ext.junit.runners.AndroidJUnit4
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
        val newDocument = compose.onNodeWithText(activity.getString(R.string.app_new))
        newDocument.assertIsDisplayed().performClick()
        compose.onNodeWithText(activity.getString(R.string.app_home)).assertIsDisplayed().performClick()
        newDocument.assertIsDisplayed().performClick()
        compose.runOnIdle { activity.onBackPressedDispatcher.onBackPressed() }
        newDocument.assertIsDisplayed()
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
