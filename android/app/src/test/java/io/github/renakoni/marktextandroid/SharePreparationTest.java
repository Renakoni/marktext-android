package io.github.renakoni.marktextandroid;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertThrows;

import java.io.File;
import java.util.HashSet;
import java.util.Set;
import org.junit.Test;

public class SharePreparationTest {

    @Test
    public void preparesSafeMarkdownAndPdfNames() {
        assertEquals("Meeting A B.md", SharePreparation.normalizeSuggestedMarkdownName("Meeting: A/B?"));
        assertEquals("Untitled.md", SharePreparation.normalizeSuggestedMarkdownName("   "));
        assertEquals("notes.markdown", SharePreparation.normalizeSuggestedMarkdownName("notes.markdown"));
        assertEquals("Trip plan.md", SharePreparation.normalizeSuggestedMarkdownName("  Trip   plan  "));
        assertEquals("Trip notes.PDF", SharePreparation.normalizeSuggestedPdfName("Trip notes.PDF"));
        assertEquals("notes.md.pdf", SharePreparation.normalizeSuggestedPdfName("notes.md"));
    }

    @Test
    public void deduplicatesBatchFileNamesCaseInsensitively() {
        Set<String> used = new HashSet<>();

        assertEquals("Trip.md", SharePreparation.uniqueShareFileName("Trip.md", used));
        assertEquals("trip 2.md", SharePreparation.uniqueShareFileName("trip.md", used));
        assertEquals("Trip 3.md", SharePreparation.uniqueShareFileName("Trip.md", used));
        // Different titles can collide once a UTF-8 filename is shortened for Android's cache.
        String prefix = "江".repeat(83);
        assertEquals(prefix + ".md", SharePreparation.uniqueShareFileName(prefix + "🌱甲.md", used));
        assertEquals(prefix + " 2.md", SharePreparation.uniqueShareFileName(prefix + "🚲乙.md", used));
    }

    @Test
    public void rejectsUnsafeNamesBeforeOpeningAnImage() {
        File staging = new File("staging");
        File source = new File("missing-source");
        for (String invalid : new String[] { "../escape.png", "dir\\escape.png", "script.js", null }) {
            assertThrows(SecurityException.class, () -> SharePreparation.copyShareImageFile(staging, invalid, source));
        }
    }
}
