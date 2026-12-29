package io.github.renakoni.marktextandroid.ui

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.unit.IntSize
import io.github.renakoni.marktextandroid.ui.theme.Paper
import io.github.renakoni.marktextandroid.ui.theme.colors
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Locale

class UiModelTest {
    private val draft = HomeDocument("d", "River", HomeKind.DRAFT, 4, openedAt = 5)
    private val file = HomeDocument("f", "River", HomeKind.FILE, 6, openedAt = 2, location = "West bank")
    private val copy = HomeDocument("r", "River", HomeKind.RECOVERY, 1, pinnedAt = 3)
    private val documents = listOf(file, draft, copy)

    @Test fun mostRecentlyOpenedAppearsOnceEvenWhenPinned() {
        val pinned = draft.copy(pinnedAt = 8)
        val home = listOf(file, pinned, copy).library(null, DocumentSort.MODIFIED)
        assertEquals(pinned, home.resume)
        assertEquals(listOf(copy), home.pinned)
        assertEquals(listOf(file), home.recent)
        assertFalse(copy.canRename)
        assertFalse(HomeDocument("readonly", "Title", HomeKind.FILE, 0, readOnly = true).canRename)
    }

    @Test fun searchUsesNamesAndLocationsAndKeepsDuplicateTitlesDistinct() {
        val emptySearch = documents.library("", DocumentSort.RECENT)
        assertNull(emptySearch.resume)
        assertEquals(listOf(draft, file), emptySearch.recent)
        val found = documents.library(" river ", DocumentSort.RECENT)
        assertNull(found.resume)
        assertEquals(listOf(copy), found.pinned)
        assertEquals(listOf(draft, file), found.recent)
        assertEquals(listOf(file), documents.library("BANK", DocumentSort.NAME).recent)
        assertEquals(listOf(file, draft), documents.library("river", DocumentSort.MODIFIED).recent)
    }

    @Test fun titleOrderUsesTheChosenLanguage() {
        val a = file.copy(title = "Äpfel")
        val z = copy.copy(title = "Zug", pinnedAt = null)
        val items = listOf(draft, z, a)
        assertEquals(listOf(a, z), items.library(null, DocumentSort.NAME, Locale.GERMAN).recent)
        assertEquals(listOf(z, a), items.library(null, DocumentSort.NAME, Locale.forLanguageTag("sv")).recent)
    }

    @Test fun folderIsValidOnlyInTheOriginalAccountSession() {
        val cloud = CloudAccount("onedrive", "OneDrive", true, "A", "session")
        val folder = CloudFolder("onedrive", "session", null, emptyList(), emptyList())
        val browsing = FilesState(listOf(cloud), folder)
        assertEquals(cloud, browsing.folderAccount)
        assertNull(browsing.copy(accounts = listOf(cloud.copy(accountSession = "other"))).folderAccount)
        assertNull(browsing.copy(accounts = listOf(cloud.copy(provider = "other"))).folderAccount)
        assertNull(browsing.copy(accounts = emptyList()).folderAccount)
    }

    @Test fun namesAreSingleComponents() {
        listOf("", " ", " .. ", ".", "folder/file", "a\\b", "\nfile").forEach { assertFalse(validName(it)) }
        assertTrue(validName("沿河步道（修订）.md"))
    }

    @Test fun imageZoomKeepsTheAnchorAndClampsToTheFittedContent() {
        val view = IntSize(300, 300)
        val wide = IntSize(800, 200)
        val zoomed = ImageTransform().move(view, wide, 2f, Offset(30f, 15f), Offset.Zero)
        assertEquals(-30f, zoomed.offset.x, .001f)
        assertEquals(0f, zoomed.offset.y, .001f)
        val panned = zoomed.move(view, wide, 1f, Offset.Zero, Offset(500f, 500f))
        assertEquals(150f, panned.offset.x, .001f)
        assertEquals(0f, panned.offset.y, .001f)
        assertEquals(ImageTransform(), panned.move(view, wide, .2f, Offset.Zero, Offset.Zero))
        assertEquals(8f, zoomed.move(view, wide, 6f, Offset.Zero, Offset.Zero).zoom)
    }

    @Test fun everyWritingThemeHasLegibleTextAndControls() {
        for (paper in Paper.entries) {
            val colors = paper.colors()
            fun check(fg: Color, bg: Color, minimum: Float = 4.5f) {
                val a = fg.luminance() + .05f
                val b = bg.luminance() + .05f
                val ratio = maxOf(a, b) / minOf(a, b)
                assertTrue("${paper.label}: $fg on $bg = $ratio", ratio >= minimum)
            }
            check(colors.onSurface, colors.surface)
            check(colors.onSurfaceVariant, colors.surface)
            check(colors.primary, colors.surface)
            check(colors.onPrimary, colors.primary)
            check(colors.onPrimaryContainer, colors.primaryContainer)
            check(colors.onSurfaceVariant, colors.primaryContainer)
            check(colors.onSurface, colors.surfaceContainer)
            check(colors.onSurfaceVariant, colors.surfaceContainer)
            check(colors.onSurfaceVariant, colors.surfaceContainerHigh)
            check(colors.primary, colors.surfaceContainer)
            check(colors.primary, colors.errorContainer)
            check(colors.error, colors.surfaceContainer)
            check(colors.onErrorContainer, colors.errorContainer)
            check(colors.onError, colors.error)
            check(colors.outline, colors.surface, 3f)
            check(colors.error, colors.errorContainer, 3f)
        }
    }
}
