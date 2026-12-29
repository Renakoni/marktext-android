package io.github.renakoni.marktextandroid;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import android.content.ContentResolver;
import android.content.Context;
import android.net.Uri;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.File;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;

/**
 * Instrumentation smoke for the real SAF read/write paths — the
 * ContentResolver-coupled behavior that the JVM SafeDocumentWriterTest and
 * ContentResolverDocumentIoTest cannot cover because they run against a fake.
 * Backed by {@link TestDocumentProvider} so no system picker UI is involved;
 * every document is seeded and verified through the real ContentResolver, which
 * also keeps the test and the (different-UID) provider from touching each
 * other's files directly.
 */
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

    private void assertDoesNotExist(Uri uri) {
        try (InputStream ignored = resolver.openInputStream(uri)) {
            fail("expected " + uri + " to not exist before the fresh-create write");
        } catch (FileNotFoundException expected) {
            // good — the document is absent
        } catch (IOException other) {
            throw new AssertionError("unexpected error probing " + uri, other);
        }
    }

    @Test
    public void readsExistingDocumentThroughRealResolver() throws Exception {
        Uri uri = seedDocument("read.md", "# Existing\n\nReal resolver read.");

        byte[] bytes = new ContentResolverDocumentIo(resolver, uri)
            .readBytes();

        assertEquals("# Existing\n\nReal resolver read.", new String(bytes, StandardCharsets.UTF_8));
    }

    @Test
    public void largeDocumentCanBeOpenedOverwrittenAndReopened() throws Exception {
        char[] data = new char[7_200_000];
        java.util.Arrays.fill(data, 'A');
        String markdown = "![image](data:image/png;base64," + new String(data) + ")\n\n尾";
        Uri uri = seedDocument("large.md", markdown);
        ContentResolverDocumentIo io = new ContentResolverDocumentIo(resolver, uri);
        assertEquals(markdown, new String(io.readBytes(), StandardCharsets.UTF_8));

        byte[] next = (markdown + " edited").getBytes(StandardCharsets.UTF_8);
        SafeDocumentWriter.write(io, next, true);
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
    public void overwritesExistingDocumentAndReadsItBack() throws Exception {
        Uri uri = seedDocument("write.md", "# Old body");
        byte[] next = "# New body\n\nRewritten through the real truncating descriptor."
            .getBytes(StandardCharsets.UTF_8);

        ContentResolverDocumentIo io =
            new ContentResolverDocumentIo(resolver, uri);
        // protectExisting=true drives the full read-backup -> truncate -> write
        // -> fsync -> length-verify path against a real content descriptor.
        SafeDocumentWriter.write(io, next, true);

        assertArrayEquals(next, io.readBytes());
    }

    @Test
    public void providerRefusingTruncateDoesNotLeaveATrailingSuffix() throws Exception {
        Uri uri = seedDocument("no-truncate.md", "# Original");
        ContentResolverDocumentIo io = new ContentResolverDocumentIo(resolver, uri);
        byte[] original = io.readBytes();
        try {
            SafeDocumentWriter.write(io, new byte[] { 1 }, true);
            fail("expected length mismatch");
        } catch (IOException expected) {
            assertTrue(expected.getMessage().contains("verification failed"));
        }
        assertArrayEquals(original, io.readBytes());
    }

    @Test
    public void fallsBackToWriteOnlyTruncateAndReportsRevocation() throws Exception {
        Uri uri = seedDocument("stream.md", "# Existing");
        ContentResolverDocumentIo io = new ContentResolverDocumentIo(resolver, uri);
        SafeDocumentWriter.write(io, new byte[] { 1 }, true);
        assertArrayEquals(new byte[] { 1 }, io.readBytes());

        Uri revoked = seedDocument("revoked.md", "Old");
        try {
            SafeDocumentWriter.write(new ContentResolverDocumentIo(resolver, revoked), new byte[] { 1 }, true);
            fail("expected provider to reject revoked access");
        } catch (SecurityException expected) {
            // The provider withdrew the grant between opening and saving.
        }
    }

    @Test
    public void writesFreshlyCreatedDocument() throws Exception {
        // A unique name plus an explicit delete guarantees the document is absent
        // before the write, so this genuinely exercises the create path
        // (protectExisting=false, no backup) rather than an overwrite — even when
        // the same emulator runs the suite more than once.
        Uri uri = TestDocumentProvider.uriFor("fresh-" + System.nanoTime() + ".md");
        resolver.delete(uri, null, null);
        assertDoesNotExist(uri);

        byte[] body = "# Fresh\n\nNo backup path.".getBytes(StandardCharsets.UTF_8);
        ContentResolverDocumentIo io =
            new ContentResolverDocumentIo(resolver, uri);
        SafeDocumentWriter.write(io, body, false);

        assertArrayEquals(body, io.readBytes());
    }
}
