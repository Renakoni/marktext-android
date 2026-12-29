package io.github.renakoni.marktextandroid;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.assertThrows;

import android.content.ContentResolver;
import android.content.Context;
import android.net.Uri;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.File;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;

/** Provider behavior exercised through the app's real ContentResolver. */
@RunWith(AndroidJUnit4.class)
public final class SafDocumentIoInstrumentationTest {

    private ContentResolver resolver;

    @Before
    public void setUp() {
        // The app (target) context owns the resolver the production code uses.
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        resolver = context.getContentResolver();
    }

    private Uri seedDocument(String fileName, String contents) throws Exception {
        Uri uri = TestDocumentProvider.uriFor(fileName);
        try (OutputStream output = resolver.openOutputStream(uri, "wt")) {
            output.write(contents.getBytes(StandardCharsets.UTF_8));
        }
        return uri;
    }

    @Test
    public void largeDocumentCanBeOpenedOverwrittenAndReopened() throws Exception {
        char[] data = new char[7_200_000];
        java.util.Arrays.fill(data, 'A');
        String markdown = "![image](data:image/png;base64," + new String(data) + ")\n\n尾";
        Uri uri = seedDocument("large.md", markdown);
        ContentResolverDocumentIo io = new ContentResolverDocumentIo(resolver, uri);
        byte[] original = io.readBytes();
        assertEquals(markdown, new String(original, StandardCharsets.UTF_8));

        byte[] next = (markdown + " edited").getBytes(StandardCharsets.UTF_8);
        SafeDocumentWriter.write(io, next, original);
        assertArrayEquals(next, io.readBytes());
    }

    @Test
    public void imageCopyStreamsPastTheFormerImportLimit() throws Exception {
        Uri uri = TestDocumentProvider.uriFor("large.png");
        byte[] chunk = new byte[8192];
        try (OutputStream output = resolver.openOutputStream(uri, "wt")) {
            for (int i = 0; i < 2048; i++) {
                output.write(chunk);
            }
        }
        File file = File.createTempFile("image-copy", ".png",
            InstrumentationRegistry.getInstrumentation().getTargetContext().getCacheDir());
        try {
            assertEquals(16L * 1024 * 1024, ImageFiles.copyImage(resolver, uri, file));
            assertEquals(16L * 1024 * 1024, file.length());
        } finally {
            file.delete();
            resolver.delete(uri, null, null);
        }
    }

    @Test
    public void providerRefusingTruncateDoesNotLeaveATrailingSuffix() throws Exception {
        Uri uri = seedDocument("no-truncate.md", "# Original");
        ContentResolverDocumentIo io = new ContentResolverDocumentIo(resolver, uri);
        byte[] original = io.readBytes();
        IOException expected = assertThrows(IOException.class,
            () -> SafeDocumentWriter.write(io, new byte[] { 1 }, original));
        assertTrue(expected.getMessage().contains("verification failed"));
        assertArrayEquals(original, io.readBytes());
    }

    @Test
    public void fallsBackToWriteOnlyTruncate() throws Exception {
        Uri uri = seedDocument("stream.md", "# Existing");
        ContentResolverDocumentIo io = new ContentResolverDocumentIo(resolver, uri);
        SafeDocumentWriter.write(io, new byte[] { 1 }, io.readBytes());
        assertArrayEquals(new byte[] { 1 }, io.readBytes());
    }
}
