package io.github.renakoni.marktextandroid.ui

import android.graphics.Bitmap
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasScrollToIndexAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import androidx.test.ext.junit.runners.AndroidJUnit4
import io.github.renakoni.marktextandroid.ui.theme.MarkTextTheme
import io.github.renakoni.marktextandroid.ui.theme.Paper
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class AppearanceTest {
    @get:Rule val compose = createComposeRule()

    @Test fun narrowChineseTitleWrapsWithoutShrinkingOrHidingTheActions() {
        val title = "山地城市的公共空间与步行路线观察记录（冬季补充）"
        val draft = HomeDocument("a", title, HomeKind.DRAFT, 2)
        compose.setContent {
            CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, 2f)) {
                MarkTextTheme(UiSettings(paper = Paper.CADMIUM, language = UiLanguage.SIMPLIFIED)) {
                    HomeScreen(listOf(draft), {}, {}, {}, {}, Modifier.width(320.dp),
                        actions = HomeActions(onShare = {}))
                }
            }
        }
        val layout = mutableListOf<TextLayoutResult>()
        compose.onNodeWithText(title, useUnmergedTree = true)
            .performSemanticsAction(SemanticsActions.GetTextLayoutResult) { it(layout) }
        assertTrue(layout.single().lineCount > 1)
        assertFalse(layout.single().hasVisualOverflow)
        assertEquals(title.length, layout.single().getLineEnd(layout.single().lineCount - 1))
        compose.onNodeWithText("打开").assertIsDisplayed().assertHeightIsAtLeast(48.dp)
        compose.onNodeWithText("新建").assertIsDisplayed().assertHeightIsAtLeast(48.dp)
    }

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

    @Test fun smallSlidersKeepFullTouchTargetsAndCanBeAdjustedWithAccessibilityActions() {
        var settings by mutableStateOf(UiSettings(language = UiLanguage.SIMPLIFIED))
        compose.setContent {
            MarkTextTheme(settings) {
                SettingsScreen(settings, { settings = it }, {})
            }
        }
        val list = compose.onNode(hasScrollToIndexAction())
        fun adjust(label: String, target: Float) {
            list.performScrollToNode(hasContentDescription(label))
            compose.onNodeWithContentDescription(label)
                .assertHeightIsAtLeast(48.dp)
                .performSemanticsAction(SemanticsActions.SetProgress) { it(target) }
        }
        adjust("正文字号", 23f)
        adjust("行高", 1.8f)
        compose.runOnIdle {
            assertEquals(23, settings.fontSize)
            assertEquals(1.8f, settings.lineHeight, .001f)
        }
        list.performScrollToNode(hasText("恢复默认排版"))
        compose.onNodeWithText("恢复默认排版").performClick()
        compose.runOnIdle { assertEquals(UiSettings(language = UiLanguage.SIMPLIFIED), settings) }
    }

    @Test fun copyImagesDefaultsToPrivateCopiesAndAllowsLinks() {
        var settings by mutableStateOf(UiSettings(language = UiLanguage.SIMPLIFIED))
        compose.setContent {
            MarkTextTheme(settings) {
                SettingsScreen(settings, { settings = it }, {})
            }
        }
        val list = compose.onNode(hasScrollToIndexAction())
        list.performScrollToNode(hasText("插入图片时保存副本"))
        val warning = compose.onNode(hasText("权限失效", substring = true))
        warning.assertDoesNotExist()
        compose.onNodeWithText("插入图片时保存副本").assertIsOn().performClick().assertIsOff()
        warning.assertExists()
        compose.runOnIdle { assertFalse(settings.copyImages) }
    }

    @Test fun iconLicensesOpenOnDemandAndReturnToAbout() {
        val settings = UiSettings(language = UiLanguage.SIMPLIFIED)
        compose.setContent {
            MarkTextTheme(settings) { SettingsScreen(settings, {}, {}) }
        }
        compose.onNode(hasScrollToIndexAction()).performScrollToNode(hasText("关于 MarkText"))
        compose.onNodeWithText("关于 MarkText").performClick()
        val license = compose.onNode(hasText("ISC License", substring = true))
        license.assertDoesNotExist()
        compose.onNodeWithText("图标许可").performClick()
        license.assertIsDisplayed()
        compose.onNodeWithContentDescription("返回").performClick()
        compose.onNodeWithText("Lucide · Feather").assertIsDisplayed()
        license.assertDoesNotExist()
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
