package io.github.renakoni.marktextandroid;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import androidx.activity.result.ActivityResult;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;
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

    private static final class SaveAsPlugin extends AndroidDocumentsPlugin {
        boolean launched;

        @Override
        public Context getContext() {
            return InstrumentationRegistry.getInstrumentation().getTargetContext();
        }

        @Override
        public void startActivityForResult(PluginCall call, Intent intent, String callbackName) {
            assertEquals(Intent.ACTION_CREATE_DOCUMENT, intent.getAction());
            launched = true;
        }
    }

    private static final class SaveAsCall extends PluginCall {
        JSObject result;
        String error;

        SaveAsCall(JSObject data) {
            super(null, "AndroidDocuments", "1", "createMarkdownDocument", data);
        }

        @Override
        public void resolve(JSObject data) {
            result = data;
        }

        @Override
        public void reject(String message, String code, Exception ex, JSObject data) {
            error = code;
        }
    }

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
    public void saveAsRestoresLargeSnapshotWithoutBundlingOrEchoingTheDocument() throws Exception {
        SaveAsPlugin plugin = new SaveAsPlugin();
        char[] payload = new char[6 * 1024 * 1024];
        java.util.Arrays.fill(payload, 'a');
        String markdown = "![大图](data:image/png;base64," + new String(payload) + ")";
        JSObject data = new JSObject();
        data.put("markdown", markdown);
        data.put("writeBom", true);
        SaveAsCall call = new SaveAsCall(data);
        plugin.createMarkdownDocument(call);
        assertTrue(plugin.launched);
        assertFalse(call.getData().has("markdown"));

        // Capacitor restores the plugin call from serialized options after recreation.
        SaveAsCall restored = new SaveAsCall(new JSObject(call.getData().toString()));
        Uri uri = TestDocumentProvider.uriFor("save-as.md");
        try {
            new SaveAsPlugin().createMarkdownDocumentResult(restored,
                new ActivityResult(Activity.RESULT_OK, new Intent().setData(uri)));
            assertNull(restored.error);
            assertFalse(restored.result.has("markdown"));
            assertTrue(restored.result.getBoolean("hasEncodingBom"));
            assertArrayEquals(("\uFEFF" + markdown).getBytes(StandardCharsets.UTF_8),
                new ContentResolverDocumentIo(resolver, uri).readBytes());
            assertFalse(new File(plugin.getContext().getCacheDir(), data.getString("pendingMarkdownFile")).exists());
        } finally {
            resolver.delete(uri, null, null);
        }
    }

    @Test
    public void saveAsDiscardsCanceledSnapshotAndRejectsEncodingBeforeOpeningPicker() {
        SaveAsPlugin plugin = new SaveAsPlugin();
        SaveAsCall invalid = new SaveAsCall(new JSObject().put("markdown", "图").put("encoding", "ascii"));
        plugin.createMarkdownDocument(invalid);
        assertEquals("DOCUMENT_ENCODING_FAILED", invalid.error);
        assertFalse(plugin.launched);

        SaveAsCall call = new SaveAsCall(new JSObject().put("markdown", ""));
        plugin.createMarkdownDocument(call);
        File pending = new File(plugin.getContext().getCacheDir(), call.getString("pendingMarkdownFile"));
        assertTrue(pending.isFile());
        plugin.createMarkdownDocumentResult(call, new ActivityResult(Activity.RESULT_CANCELED, null));
        assertTrue(call.result.optBoolean("canceled"));
        assertFalse(pending.exists());
    }

    @Test
    public void missingPendingSnapshotDoesNotTruncateDestination() throws Exception {
        SaveAsPlugin plugin = new SaveAsPlugin();
        SaveAsCall call = new SaveAsCall(new JSObject().put("markdown", "# New"));
        plugin.createMarkdownDocument(call);
        File pending = new File(plugin.getContext().getCacheDir(), call.getString("pendingMarkdownFile"));
        assertTrue(pending.delete());
        Uri uri = seedDocument("missing-snapshot.md", "# Original");
        plugin.createMarkdownDocumentResult(call, new ActivityResult(Activity.RESULT_OK, new Intent().setData(uri)));
        assertEquals("DOCUMENT_WRITE_FAILED", call.error);
        assertArrayEquals("# Original".getBytes(StandardCharsets.UTF_8),
            new ContentResolverDocumentIo(resolver, uri).readBytes());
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
            assertEquals(16L * 1024 * 1024, AndroidDocumentsPlugin.copyImage(resolver, uri, file));
            assertEquals(16L * 1024 * 1024, file.length());
        } finally {
            file.delete();
            resolver.delete(uri, null, null);
        }
    }

    @Test
    public void overwritesExistingDocumentAtomicallyAndReadsItBack() throws Exception {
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
