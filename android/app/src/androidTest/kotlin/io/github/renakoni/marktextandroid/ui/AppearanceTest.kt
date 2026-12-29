package io.github.renakoni.marktextandroid.ui

import android.graphics.Bitmap
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasScrollToIndexAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
import androidx.test.ext.junit.runners.AndroidJUnit4
import io.github.renakoni.marktextandroid.ui.theme.MarkTextTheme
import io.github.renakoni.marktextandroid.ui.theme.Paper
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class AppearanceTest {
    @get:Rule val compose = createComposeRule()

    @Test fun selectingLanguageAndThemeUpdatesTheCurrentScreen() {
        var settings by mutableStateOf(UiSettings(language = UiLanguage.SIMPLIFIED))
        compose.setContent {
            MarkTextTheme(settings) {
                SettingsScreen(settings, { settings = it }, {})
            }
        }
        compose.onNode(hasScrollToIndexAction()).performScrollToNode(hasText("界面语言"))
        compose.onNodeWithText("界面语言").performClick()
        compose.onNodeWithText("English").performClick()
        compose.onNodeWithText("Language").assertIsDisplayed()
        compose.onNodeWithContentDescription("Back").performClick()
        compose.onNode(hasScrollToIndexAction()).performScrollToNode(hasText("Theme"))
        compose.onNodeWithText("Theme").performClick()
        compose.onNode(hasScrollToIndexAction()).performScrollToNode(hasText("Sea Glass"))
        compose.onNodeWithText("Sea Glass").performClick()
        compose.runOnIdle { assertEquals(Paper.SEA_GLASS, settings.paper) }
    }

    @Test fun missingImageOnlyOffersRecoveryActions() {
        var chosen = false
        compose.setContent {
            MarkTextTheme(UiSettings(language = UiLanguage.ENGLISH)) {
                ImagePreview("id", "Map", null, {}, error = "Missing", onShareOriginal = {},
                    onChooseImageFolder = { chosen = true })
            }
        }
        compose.onNodeWithContentDescription("Share").assertDoesNotExist()
        compose.onNodeWithText("Choose the document folder").performClick()
        compose.runOnIdle { assertEquals(true, chosen) }
    }

    @Test fun previewResetsOnImageChangeAndKeepsTheShareChoicesSeparate() {
        var id by mutableStateOf("a")
        var shared = ""
        compose.setContent {
            val bitmap = remember { Bitmap.createBitmap(20, 10, Bitmap.Config.ARGB_8888).asImageBitmap() }
            MarkTextTheme(UiSettings(language = UiLanguage.ENGLISH)) {
                ImagePreview(id, "River", bitmap, {}, onSharePng = { shared = "png" },
                    onShareOriginal = { shared = "original" })
            }
        }
        compose.onNodeWithContentDescription("Zoom out").assertIsNotEnabled()
        compose.onNodeWithContentDescription("Zoom in").performClick()
        compose.onNodeWithText("150%").assertIsDisplayed()
        compose.runOnIdle { id = "b" }
        compose.onNodeWithText("100%").assertIsDisplayed()
        compose.onNodeWithContentDescription("Share").performClick()
        compose.onNodeWithText("Share as PNG").assertIsDisplayed()
        compose.onNodeWithText("Share original").performClick()
        compose.runOnIdle { assertEquals("original", shared) }
    }
}
