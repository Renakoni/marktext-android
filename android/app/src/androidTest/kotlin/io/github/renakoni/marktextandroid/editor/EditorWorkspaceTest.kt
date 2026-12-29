package io.github.renakoni.marktextandroid.editor

import android.os.Handler
import android.os.Looper
import android.view.ViewGroup
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputConnection
import android.webkit.WebView
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onLast
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.descendants
import androidx.test.filters.SdkSuppress
import io.github.renakoni.marktextandroid.R
import java.util.concurrent.FutureTask
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test

/** Runs against the bundled editor, Android's actual WebView and its InputConnection. */
@SdkSuppress(minSdkVersion = 33)
class EditorWorkspaceTest {
    @get:Rule val compose = createAndroidComposeRule<ComponentActivity>()
    private var editor by mutableStateOf(EditorController(1, "") { _, _, _ -> })

    private fun launch(text: String) {
        onMain { editor = EditorController(1, text) { _, _, _ -> } }
        compose.setContent { Workspace() }
        await { editor.ready && browser()?.hasWindowFocus() == true }
    }

    @Composable
    private fun Workspace() {
        MaterialTheme {
            EditorWorkspace(editor, "测试.md", "本机", onBack = { assertFalse(editor.composing) }, onSave = {})
        }
    }

    private fun browser(): WebView? = (compose.activity.window.decorView as ViewGroup)
        .descendants.filterIsInstance<WebView>().singleOrNull()

    private fun imeVisible() = ViewCompat.getRootWindowInsets(compose.activity.window.decorView)
        ?.isVisible(WindowInsetsCompat.Type.ime()) == true

    private fun connection(): InputConnection {
        click(R.string.editor_keyboard)
        await { imeVisible() }
        var input: InputConnection? = null
        await {
            val view = browser() ?: return@await false
            if (!view.hasFocus() || !view.onCheckIsTextEditor()) return@await false
            input = view.onCreateInputConnection(EditorInfo())
            input != null
        }
        return checkNotNull(input)
    }

    private fun compositionInput(): InputConnection {
        val input = connection()
        // The test acts as the IME. A visible Gboard can finish our composing
        // region in response to setSelection before the test confirms the word.
        click(R.string.editor_hide_keyboard)
        await { !imeVisible() }
        return input
    }

    private fun <T> onMain(action: suspend () -> T): T = runBlocking {
        withContext(Dispatchers.Main) { action() }
    }

    private fun await(condition: () -> Boolean) {
        compose.waitUntil(20_000) { onMain { condition() } }
    }

    private fun click(label: Int) {
        val description = compose.activity.getString(label)
        // WindowInsets can change a frame before Compose swaps the keyboard button.
        compose.waitUntil(5_000) {
            compose.onAllNodesWithContentDescription(description).fetchSemanticsNodes().isNotEmpty()
        }
        compose.onNodeWithContentDescription(description).performClick()
    }

    private fun InputConnection.ime(action: InputConnection.() -> Boolean) {
        val task = FutureTask { action() }
        (handler ?: Handler(Looper.getMainLooper())).post(task)
        assertTrue(task.get(5, TimeUnit.SECONDS))
    }

    private fun awaitText(expected: String) {
        await { !editor.composing && editor.copy.markdown == expected }
        assertEquals(expected, onMain { editor.snapshot().markdown })
    }

    @Test fun composingAcrossParagraphsUndoCloseAndReopen() {
        val initial = "甲乙丙\r\n\r\n丁戊己"
        launch(initial)
        val input = compositionInput()
        input.ime {
            val end = getTextAfterCursor(40, 0).toString().indexOf('丁')
            check(end > 1)
            setSelection(1, end + 1)
        }
        input.ime { getSelectedText(0).toString().replace("\n", "") == "乙丙丁" }
        input.ime { setComposingText("h", 1) }
        input.ime { setComposingText("ha", 1) }
        input.ime { setComposingText("hao", 1) }
        // composing can be reported as soon as the first "h" reaches the editor.
        input.ime { getTextBeforeCursor(3, 0).toString() == "hao" }
        await { editor.composing }
        click(R.string.editor_actions)
        compose.onNodeWithText(label(R.string.editor_source)).assertDoesNotExist()
        click(R.string.editor_back)
        input.ime { getTextBeforeCursor(3, 0).toString() == "hao" }
        assertFalse(onMain { editor.close(0) })
        assertTrue(onMain { runCatching { editor.snapshot() }.isFailure })
        assertEquals(initial, editor.copy.markdown)
        input.ime { commitText("好", 1) }
        val updated = "甲好戊己\n"
        await { editor.revision > 0 && !editor.unconfirmed }
        assertEquals(updated, editor.copy.markdown)
        assertEquals(updated, onMain { editor.snapshot().markdown })
        click(R.string.editor_undo)
        awaitText(initial)
        click(R.string.editor_redo)
        awaitText(updated)
        val old = onMain { browser() }
        val copy = onMain { editor.snapshot() }
        assertTrue(onMain { editor.close(copy.revision) })
        await { browser() == null }
        onMain { editor = EditorController(2, copy.markdown) { _, _, _ -> } }
        await { editor.ready && browser() !== old }
        assertEquals(EditorCopy(2, 0, updated), onMain { editor.snapshot() })
    }

    @Test fun keyboardButtonPreservesSelectionAndKeepsTheToolbarAboveTheIme() {
        launch("河岸🌿  \n")
        val input = connection()
        input.ime { setSelection(1, 2) }
        input.ime { getSelectedText(0).toString() == "岸" }
        await {
            val web = checkNotNull(browser())
            val decor = compose.activity.window.decorView
            val bottom = ViewCompat.getRootWindowInsets(decor)!!.getInsets(WindowInsetsCompat.Type.ime()).bottom
            val location = IntArray(2)
            web.getLocationInWindow(location)
            bottom > 0 && web.height > 0 && location[1] + web.height <= decor.height - bottom
        }
        click(R.string.editor_hide_keyboard)
        await { !imeVisible() }
        click(R.string.editor_keyboard)
        await { imeVisible() }
        input.ime { commitText("畔", 1) }
        val line = "河畔🌿"
        awaitText("$line  \n")

        // A soft break before trailing spaces must survive IME updates to the next line.
        click(R.string.editor_hide_keyboard)
        await { !imeVisible() }
        input.ime { setSelection(line.length, line.length) }
        input.ime { getTextBeforeCursor(line.length, 0).toString() == line }
        compose.onNodeWithContentDescription(label(R.string.editor_line_break)).performScrollTo().performClick()
        awaitText("$line\n  \n")
        for (text in listOf("h", "ha", "hao")) input.ime { setComposingText(text, 1) }
        input.ime { commitText("好", 1) }
        awaitText("$line\n好  \n")
        click(R.string.editor_undo)
        awaitText("$line\n  \n")
    }

    @Test fun recreationImmediatelyAfterAnEditPreservesTheLastCommit() {
        launch("春天\n")
        val old = onMain { browser() }
        onMain {
            editor.command("focus")
            editor.command("insertText", "text" to "又是")
        }
        // Recreate before the idle checkpoint. The controller survives with the document session.
        await { editor.revision > 0 }
        val scenario = compose.activityRule.scenario
        scenario.recreate()
        scenario.onActivity { it.setContent { Workspace() } }
        await { editor.ready && browser() !== old && browser()?.hasWindowFocus() == true }
        assertEquals(EditorCopy(1, editor.revision, "又是春天\n"), onMain { editor.snapshot() })
    }

    @Test fun rendererFailureOffersLastCommittedCopyAndRequiresExplicitRetry() {
        launch("春天\n")
        val input = compositionInput()
        input.ime { commitText("又是", 1) }
        awaitText("又是春天\n")
        input.ime { setComposingText("hou", 1) }
        await { editor.composing }
        onMain { assertTrue(browser()!!.webViewRenderProcess!!.terminate()) }
        await { editor.problem == EditorProblem.Renderer && browser() == null }
        assertEquals("又是春天\n", editor.copy.markdown)
        assertTrue(onMain { runCatching { editor.snapshot() }.isFailure })
        compose.onNodeWithText(compose.activity.getString(R.string.editor_continue_copy)).performClick()
        await { editor.ready }
        awaitText("又是春天\n")
    }

    private fun label(id: Int, vararg args: Any) = compose.activity.getString(id, *args)

    private fun expectText(value: String) {
        compose.waitUntil(10_000) { compose.onAllNodesWithText(value).fetchSemanticsNodes().isNotEmpty() }
    }

    private fun openPanel(id: Int) {
        click(R.string.editor_actions)
        val value = label(id)
        expectText(value)
        compose.onNodeWithText(value).performScrollTo().performClick()
    }

    private fun findOption(id: Int) {
        click(R.string.editor_search_options)
        compose.onNodeWithText(label(id)).performClick()
    }

    @Test fun readingThenSourceReplaceAllAndUndoPreserveTheOriginalLineEndings() {
        val initial = "# spring\r\n\r\n第二个 spring"
        launch(initial)
        val web = onMain { browser() }
        click(R.string.editor_read)
        await { editor.state.mode == EditorMode.Read }
        compose.onNodeWithContentDescription(label(R.string.editor_undo)).assertDoesNotExist()
        assertTrue(onMain { runCatching { editor.command("insertText", "text" to "不可写") }.isFailure })
        openPanel(R.string.editor_source)
        await { editor.state.mode == EditorMode.Source }
        assertEquals(EditorCopy(1, 0, initial), onMain { editor.snapshot() })
        click(R.string.editor_search)
        compose.onNodeWithContentDescription(label(R.string.editor_search)).performTextInput("spring")
        expectText(label(R.string.editor_count, 1, 2))
        findOption(R.string.editor_replace)
        compose.onNodeWithContentDescription(label(R.string.editor_replace_with)).performClick().performTextInput("春天")
        expectText("春天")
        compose.onNodeWithText(label(R.string.editor_replace_all)).performClick()
        expectText(label(R.string.editor_confirm_replace, 2))
        assertEquals(initial, onMain { editor.snapshot().markdown })
        compose.onAllNodesWithText(label(R.string.editor_replace_all)).onLast().performClick()
        awaitText("# 春天\n\n第二个 春天")
        click(R.string.editor_close)
        click(R.string.editor_undo)
        awaitText(initial)
        click(R.string.editor_edit)
        await { editor.state.mode == EditorMode.Edit }
        assertEquals(initial, onMain { editor.snapshot().markdown })
        assertTrue(onMain { web === browser() })
    }

    @Test fun nativeFindKeepsFocusAndReplacesOnlyTheMatchingWord() {
        val initial = "River river riverbank\n"
        launch(initial)
        click(R.string.editor_search)
        val field = compose.onNodeWithContentDescription(label(R.string.editor_search))
        field.performTextInput("river")
        expectText(label(R.string.editor_count, 1, 3))
        click(R.string.editor_next)
        expectText(label(R.string.editor_count, 2, 3))
        click(R.string.editor_previous)
        expectText(label(R.string.editor_count, 1, 3))
        field.assertIsFocused()
        findOption(R.string.editor_match_case)
        expectText(label(R.string.editor_count, 1, 2))
        findOption(R.string.editor_whole_word)
        expectText(label(R.string.editor_count, 1, 1))
        findOption(R.string.editor_replace)
        compose.onNodeWithContentDescription(label(R.string.editor_replace_with)).performClick().performTextInput("河")
        expectText("河")
        compose.onNodeWithText(label(R.string.editor_replace)).performClick()
        awaitText("River 河 riverbank\n")
        click(R.string.editor_close)
        click(R.string.editor_undo)
        awaitText(initial)
    }

    @Test fun firstEditTailSearchOutlineAndExportSeeTheSameLongDocument() {
        val original = "文首\n\n" + "这一段一直沿着河岸往前走。**微风**，芦苇。\n\n".repeat(360) +
            "## 白塔\n\n文末的标记\n"
        launch(original)
        onMain {
            editor.command("focus")
            editor.command("insertText", "text" to "新")
        }
        awaitText("新$original")
        click(R.string.editor_search)
        compose.onNodeWithContentDescription(label(R.string.editor_search)).performTextInput("文末的标记")
        expectText(label(R.string.editor_count, 1, 1))
        await { browser()!!.scrollY > 0 }
        click(R.string.editor_close)
        openPanel(R.string.editor_outline)
        expectText("白塔")
        compose.onNodeWithText("白塔").performClick()
        await { browser()!!.scrollY > 0 }
        val exported = onMain { editor.export(editor.snapshot().revision, print = true) }
        assertEquals("新$original", exported.copy.markdown)
        assertTrue(exported.html!!.contains("文末的标记"))
    }

    @Test fun imageReferencesUseTheOriginalOffsetsInMountedAndDetachedExports() {
        val src = "marktext-image://local/river.png"
        val original = "🌱![图]($src)\r\n\r\n" + "![桥](photos/bridge.jpg)\r\n"
        launch(original)
        val exported = onMain { editor.export(editor.snapshot().revision, print = true) }
        assertEquals(original, exported.copy.markdown)
        assertEquals(listOf(src, "photos/bridge.jpg"), exported.images.map { original.substring(it.start, it.end) })
        assertTrue(exported.html!!.contains("https://print.marktext.invalid/image/"))
        val detached = onMain { inspectImages(compose.activity.applicationContext, original) }
        assertEquals(exported.images, detached)
    }

    @Test fun linkFormRetainsItsOriginalSelection() {
        launch("河岸\n")
        val input = connection()
        input.ime { setSelection(0, 2) }
        await { editor.state.selection == "text" }
        compose.onNodeWithContentDescription(label(R.string.editor_link)).performScrollTo().performClick()
        expectText(label(R.string.editor_url))
        compose.onAllNodes(hasSetTextAction()).onFirst().performTextInput("https://example.org/walk")
        compose.onNodeWithText(label(R.string.editor_insert)).performScrollTo().performClick()
        awaitText("[河岸](https://example.org/walk)\n")
        click(R.string.editor_undo)
        awaitText("河岸\n")
    }
}
