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
import android.content.ContextWrapper;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.util.Log;
import androidx.activity.result.ActivityResult;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;
import java.io.BufferedReader;
import java.io.File;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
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
            return new ContextWrapper(InstrumentationRegistry.getInstrumentation().getTargetContext()) {
                @Override
                public SharedPreferences getSharedPreferences(String name, int mode) {
                    return super.getSharedPreferences("saf-test-" + name, mode);
                }
            };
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
        Exception loggedException;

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
            loggedException = ex;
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
    public void documentReadKeepsPrivateDataOutOfLogcatAndPreservesFailureCode() throws Exception {
        String secret = "synthetic-private-" + System.nanoTime();
        Uri uri = seedDocument(secret + ".md", "# " + secret);
        SaveAsPlugin plugin = new SaveAsPlugin();
        SaveAsCall read = new SaveAsCall(new JSObject().put("sourceUri", uri.toString()));
        try {
            plugin.readMarkdownDocument(read);
            assertEquals(secret + ".md", read.result.getString("displayName"));
            assertEquals("# " + secret, read.result.getString("markdown"));
        } finally {
            resolver.delete(uri, null, null);
        }
        SaveAsCall missing = new SaveAsCall(new JSObject().put("sourceUri", uri.toString()));
        plugin.readMarkdownDocument(missing);
        assertEquals("DOCUMENT_NOT_FOUND", missing.error);
        // Capacitor logs any exception passed to reject(), including provider paths.
        assertNull(missing.loggedException);

        // Restrict the capture to this process and tag. Never attach the raw stream.
        String marker = "diagnostic check " + System.nanoTime();
        Log.i("MarkTextAndroid", marker);
        Process capture = new ProcessBuilder("logcat", "-d", "-v", "raw",
            "--pid=" + android.os.Process.myPid(), "-s", "MarkTextAndroid:V").start();
        boolean observed = false;
        try (BufferedReader lines = new BufferedReader(
            new InputStreamReader(capture.getInputStream(), StandardCharsets.UTF_8))) {
            String line;
            while ((line = lines.readLine()) != null) {
                assertFalse(line.contains(secret));
                if (line.contains(marker)) observed = true;
            }
        } finally {
            capture.destroy();
        }
        assertTrue("Expected a nonempty log capture from the test process", observed);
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
    public void readOnlySaveAsResultCannotTruncateAnExistingName() throws Exception {
        Uri uri = seedDocument("readonly.md", "Original");
        SaveAsPlugin plugin = new SaveAsPlugin();
        SaveAsCall call = new SaveAsCall(new JSObject().put("markdown", "New"));
        plugin.createMarkdownDocument(call);
        plugin.createMarkdownDocumentResult(call, new ActivityResult(Activity.RESULT_OK, new Intent().setData(uri)));
        assertEquals("DOCUMENT_WRITE_PERMISSION_MISSING", call.error);
        assertArrayEquals("Original".getBytes(StandardCharsets.UTF_8),
            new ContentResolverDocumentIo(resolver, uri).readBytes());
    }

    @Test
    public void temporaryImageAccessCannotCreateAPermanentLink() throws Exception {
        Uri uri = seedDocument("temporary.png", "image");
        SaveAsCall call = new SaveAsCall(new JSObject().put("copyImage", false));
        Intent data = new Intent().setDataAndType(uri, "image/png").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        new SaveAsPlugin().pickImageDocumentResult(call, new ActivityResult(Activity.RESULT_OK, data));
        assertEquals("IMAGE_PERMISSION_LOST", call.error);
    }

    @Test
    public void invalidImageReferenceDoesNotBecomeAnEmptyProtectionList() throws Exception {
        SaveAsCall call = new SaveAsCall(new JSObject()
            .put("referencedFileNames", new JSArray("[null]"))
            .put("managedFileNames", new JSArray("[\"kept.png\"]")));
        new SaveAsPlugin().cleanupImportedImages(call);
        assertEquals("INVALID_IMAGE_REFERENCES", call.error);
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
        SaveAsCall call = new SaveAsCall(new JSObject().put("sourceUri", revoked.toString()).put("markdown", "New"));
        new SaveAsPlugin().writeMarkdownDocument(call);
        assertEquals("DOCUMENT_PERMISSION_LOST", call.error);
    }

    private SaveAsCall cleanupGrants(SaveAsPlugin plugin, JSArray references) {
        SaveAsCall call = new SaveAsCall(new JSObject().put("referencedUris", references));
        plugin.cleanupDocumentGrants(call);
        return call;
    }

    @Test
    public void readOnlyDocumentSurvivesStaleAndDamagedCleanupUntilRemoved() throws Exception {
        Uri uri = seedDocument(TestDocumentProvider.PICKED_READ_ONLY, "Original");
        SaveAsPlugin plugin = new SaveAsPlugin();
        SharedPreferences prefs = plugin.getContext().getSharedPreferences("document_grants", Context.MODE_PRIVATE);
        int modes = Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION;
        try {
            resolver.call(uri, "grantDocument", null, null);
            Intent data = new Intent().setData(uri).addFlags(modes | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
            SaveAsCall open = new SaveAsCall(new JSObject());
            plugin.openMarkdownDocumentResult(open, new ActivityResult(Activity.RESULT_OK, data));
            assertNull(open.error);
            assertTrue(open.result.getBoolean("persisted"));
            assertFalse(open.result.getBoolean("canWrite"));
            SaveAsCall save = new SaveAsCall(new JSObject().put("sourceUri", uri.toString()).put("markdown", "New"));
            plugin.writeMarkdownDocument(save);
            assertEquals("DOCUMENT_WRITE_PERMISSION_MISSING", save.error);

            // Simulate a grant older than the settle window and a cold-start
            // cleanup sent before the picker result reached the WebView.
            String entry = "document|1|" + uri;
            prefs.edit().putString("ledger", entry).apply();
            assertEquals(0, cleanupGrants(plugin, new JSArray()).result.getInt("releasedGrantCount"));
            JSArray current = new JSArray();
            current.put(uri.toString());
            assertEquals(0, cleanupGrants(plugin, current).result.getInt("releasedGrantCount"));
            assertEquals("INVALID_GRANT_REFERENCES", cleanupGrants(plugin, new JSArray("[null]")).error);
            prefs.edit().putString("ledger", entry + "\nbroken").apply();
            assertEquals("INVALID_GRANT_LEDGER", cleanupGrants(plugin, new JSArray()).error);
            assertEquals(entry + "\nbroken", prefs.getString("ledger", ""));
            SaveAsCall reopen = new SaveAsCall(new JSObject().put("sourceUri", uri.toString()));
            plugin.readMarkdownDocument(reopen);
            assertTrue(reopen.result.getBoolean("persisted"));
            assertEquals("Original", reopen.result.getString("markdown"));

            prefs.edit().putString("ledger", entry).apply();
            assertEquals(1, cleanupGrants(plugin, new JSArray()).result.getInt("releasedGrantCount"));
        } finally {
            prefs.edit().clear().apply();
            for (android.content.UriPermission permission : resolver.getPersistedUriPermissions()) {
                if (uri.equals(permission.getUri())) resolver.releasePersistableUriPermission(uri, modes);
            }
            resolver.delete(uri, null, null);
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
