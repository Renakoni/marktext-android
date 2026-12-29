package io.github.renakoni.marktextandroid.ui

import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.hasScrollToIndexAction
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isDisplayed
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onLast
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performImeAction
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import io.github.renakoni.marktextandroid.R
import io.github.renakoni.marktextandroid.ui.theme.MarkTextTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class LibraryFlowTest {
    @get:Rule val compose = createComposeRule()

    private val context = InstrumentationRegistry.getInstrumentation().targetContext
    private val draft = HomeDocument("a", "沿河步道（1.8 km）", HomeKind.DRAFT, 6)
    private val file = HomeDocument("b", "Field notes", HomeKind.FILE, 2, pinnedAt = 1)
    private val account = CloudAccount("onedrive", "OneDrive", true, "Riverside", "first")
    private val note = FileEntry("file", "Riverside.md", false)
    private val folder = CloudFolder(account.provider, "first", "bank", listOf("West bank"), listOf(note))
    private val root = FilesState(listOf(account))

    private fun label(id: Int) = context.getString(id)

    @Test fun homeOpensLocationsAndDispatchesTheSelectedCloudFile() {
        val files = mutableStateOf<FilesState?>(null)
        val actions = mutableListOf<FileAction>()
        compose.setContent {
            MarkTextTheme {
                val state = files.value
                if (state == null) {
                    HomeScreen(emptyList(), {}, { files.value = root }, {}, {})
                } else {
                    FilesScreen(state, { files.value = null }, { action ->
                        actions += action
                        if (action is FileAction.Cloud) files.value = root.copy(folder = folder)
                    })
                }
            }
        }
        compose.onNodeWithContentDescription(label(R.string.ui_search)).assertDoesNotExist()
        compose.onNodeWithText(label(R.string.ui_new)).assertIsDisplayed()
        compose.onNodeWithText(label(R.string.ui_open)).performClick()
        compose.onNodeWithText(account.displayName).performClick()
        compose.onNodeWithText(note.name).performClick()
        compose.runOnIdle {
            assertEquals(listOf(FileAction.Cloud(account), FileAction.Open(folder, note)), actions)
        }
    }

    @Test fun searchAndSelectionUseTheDocumentIdentity() {
        val opened = mutableListOf<String>()
        val removed = mutableListOf<Set<String>>()
        val rest = List(24) { HomeDocument("note$it", "Note $it", HomeKind.DRAFT, 1) }
        compose.setContent {
            MarkTextTheme {
                HomeScreen(listOf(draft, file) + rest, {}, {}, { opened += it }, {},
                    actions = HomeActions(onRemove = { removed += it }))
            }
        }
        compose.onAllNodes(hasScrollToIndexAction()).onLast().performScrollToNode(hasText(rest.last().title))
        val last = compose.onNodeWithText(rest.last().title)
        last.assertIsDisplayed()
        val search = compose.onNodeWithContentDescription(label(R.string.ui_search))
        search.performClick()
        compose.onNodeWithText(label(R.string.ui_continue)).assertDoesNotExist()
        search.performTextInput("Field")
        compose.onNodeWithText(draft.title).assertDoesNotExist()
        compose.onNodeWithContentDescription(label(R.string.ui_clear)).performClick()
        compose.onNodeWithText(draft.title).assertExists()
        compose.onNode(hasSetTextAction()).performTextInput("Field")
        compose.onNodeWithText(file.title).performClick()
        compose.onNodeWithContentDescription(context.getString(R.string.ui_more, file.title)).performClick()
        compose.onNodeWithText(label(R.string.ui_remove)).performClick()
        compose.onNodeWithText(context.resources.getQuantityString(R.plurals.ui_remove_files, 1, 1)).assertIsDisplayed()
        compose.onNodeWithText(label(R.string.ui_cancel)).performClick()
        compose.onNodeWithContentDescription(label(R.string.ui_back)).performClick()
        compose.waitUntil(5_000) { last.isDisplayed() }
        compose.runOnIdle {
            assertEquals(listOf(file.id), opened)
            assertTrue(removed.isEmpty())
        }
    }

    @Test fun mixedSelectionAnnouncesBothKindsOfRemovalBeforeDispatch() {
        val removed = mutableListOf<Set<String>>()
        compose.setContent {
            MarkTextTheme {
                HomeScreen(listOf(draft, file), {}, {}, {}, {}, actions = HomeActions(
                    onPin = { _, _ -> }, onShare = {}, onRemove = { removed += it },
                ))
            }
        }
        compose.onNodeWithContentDescription(context.getString(R.string.ui_more, draft.title)).performClick()
        compose.onNodeWithText(label(R.string.ui_select)).performClick()
        compose.onNodeWithText(draft.title).assertIsOn()
        compose.onNodeWithContentDescription(label(R.string.ui_delete)).assertIsDisplayed()
        compose.onNodeWithText(file.title).assertIsOff().performClick().assertIsOn()
        compose.onNodeWithText(draft.title).performClick().assertIsOff()
        compose.onNodeWithContentDescription(label(R.string.ui_remove)).assertIsDisplayed()
        compose.onNodeWithText(draft.title).performClick().assertIsOn()
        compose.onNodeWithContentDescription(context.getString(R.string.ui_selected, 2)).assertIsDisplayed()
        compose.onNodeWithContentDescription(label(R.string.ui_delete_mixed)).performClick()
        compose.onNodeWithText(context.resources.getQuantityString(R.plurals.ui_delete_drafts, 1, 1))
            .performScrollTo().assertIsDisplayed()
        compose.onNodeWithText(context.resources.getQuantityString(R.plurals.ui_remove_files, 1, 1))
            .performScrollTo().assertIsDisplayed()
        compose.runOnIdle { assertTrue(removed.isEmpty()) }
        compose.onNodeWithText(label(R.string.ui_delete_mixed)).performScrollTo().performClick()
        compose.runOnIdle { assertEquals(listOf(setOf(draft.id, file.id)), removed) }
    }

    @Test fun renameAloneDoesNotOfferAnEmptySelectionModeOrReopenAfterLoading() {
        val busy = mutableStateOf(false)
        compose.setContent {
            MarkTextTheme {
                HomeScreen(listOf(draft), {}, {}, {}, {}, busy = busy.value,
                    actions = HomeActions(onRename = { _, _ -> }))
            }
        }
        compose.onNodeWithText(draft.title).assert(SemanticsMatcher.keyNotDefined(SemanticsActions.OnLongClick))
        compose.onNodeWithContentDescription(context.getString(R.string.ui_more, draft.title)).performClick()
        compose.onNodeWithText(label(R.string.ui_rename)).performClick()
        compose.onNode(hasSetTextAction()).assertExists()
        compose.runOnIdle { busy.value = true }
        compose.onNode(hasSetTextAction()).assertDoesNotExist()
        compose.runOnIdle { busy.value = false }
        compose.onNode(hasSetTextAction()).assertDoesNotExist()
    }

    @Test fun saveAsChecksNamesAndReturnsTheOriginalAccountAndFolder() {
        val actions = mutableListOf<FileAction>()
        val state = root.copy(folder = folder, saveAsName = note.name)
        compose.setContent {
            MarkTextTheme { FilesScreen(state, {}, { actions += it }) }
        }
        compose.onNodeWithText(label(R.string.ui_save_here)).performClick()
        val input = compose.onNode(hasSetTextAction())
        input.performTextInput("River")
        input.assertTextContains("River.md")
        input.performTextReplacement("../Bank.md")
        compose.onNodeWithText(label(R.string.ui_save)).assertIsNotEnabled()
        input.performTextReplacement("  北岸.md  ")
        input.performImeAction()
        compose.runOnIdle { assertEquals(listOf(FileAction.Save(folder, "北岸.md")), actions) }
    }

    @Test fun busyAndStaleCloudResultsCannotSelectAFileOrSaveInThePreviousAccount() {
        val state = mutableStateOf(root.copy(folder = folder, saveAsName = note.name))
        val actions = mutableListOf<FileAction>()
        compose.setContent {
            MarkTextTheme { FilesScreen(state.value, {}, { actions += it }) }
        }
        compose.onNodeWithText(note.name).assertIsNotEnabled()
        compose.onNodeWithText(label(R.string.ui_save_here)).assertIsEnabled().performClick()
        compose.runOnIdle { state.value = state.value.copy(accounts = listOf(account.copy(accountSession = "new"))) }
        compose.onNodeWithText(note.name).assertDoesNotExist()
        compose.onNodeWithText(label(R.string.ui_save)).assertDoesNotExist()
        compose.onNodeWithText(label(R.string.ui_account_changed)).assertIsDisplayed()
        compose.runOnIdle { state.value = root.copy(busy = true) }
        compose.onNode(hasScrollToIndexAction()).performScrollToNode(hasText(label(R.string.ui_device)))
        compose.onNodeWithText(label(R.string.ui_device)).assertIsNotEnabled()
        compose.runOnIdle { assertTrue(actions.isEmpty()) }
    }
}
