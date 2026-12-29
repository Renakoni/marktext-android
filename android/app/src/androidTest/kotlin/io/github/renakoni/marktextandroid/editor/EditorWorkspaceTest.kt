package io.github.renakoni.marktextandroid.editor

import android.os.Handler
import android.os.Looper
import android.view.ViewGroup
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputConnection
import android.webkit.WebView
import androidx.activity.ComponentActivity
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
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
        compose.setContent {
            MaterialTheme {
                EditorWorkspace(editor, "测试.md", "本机", {}, {})
            }
        }
        await { editor.ready && browser()?.hasWindowFocus() == true }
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
        val initial = "甲乙丙\n\n丁戊己\n"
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
        await { editor.composing }
        assertFalse(onMain { editor.close(0) })
        assertTrue(onMain { runCatching { editor.snapshot() }.isFailure })
        assertEquals(initial, editor.copy.markdown)
        input.ime { commitText("好", 1) }
        val updated = "甲好戊己\n"
        awaitText(updated)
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
        launch("河岸🌿\n")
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
        awaitText("河畔🌿\n")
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
}
