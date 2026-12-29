package io.github.renakoni.marktextandroid;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.os.Bundle;
import android.os.Process;
import android.os.ResultReceiver;
import android.util.Base64;
import androidx.core.content.FileProvider;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.function.Supplier;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import kotlin.ranges.IntRange;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public final class SharePreparationInstrumentationTest {
    private final Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();

    // 2x2 GIF with two frames and a loop extension.
    private static final byte[] GIF = Base64.decode(
        "R0lGODlhAgACAIAAAP8zAEJmmSH/C05FVFNDQVBFMi4wAwEAAAAh+QQACgAAACwAAAAAAgACAAACAoRRACH5BAAKAAAALAAAAAACAAIAAAICjFMAOw==", Base64.DEFAULT);

    static Bundle receive(Intent intent) throws InterruptedException {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        CountDownLatch done = new CountDownLatch(1);
        Bundle result = new Bundle();
        intent.setClassName(InstrumentationRegistry.getInstrumentation().getContext().getPackageName(),
            ImageShareReceiver.class.getName());
        intent.putExtra("reply", new ResultReceiver(null) {
            @Override
            protected void onReceiveResult(int code, Bundle data) {
                result.putAll(data);
                done.countDown();
            }
        });
        context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        assertTrue(done.await(20, TimeUnit.SECONDS));
        assertTrue(result.containsKey("uid"));
        assertNotEquals(Process.myUid(), result.getInt("uid"));
        assertFalse(result.getBoolean("write"));
        assertNull(result.getString("error"));
        return result;
    }

    private static DeliveryDocument document(String name, String markdown, String... sources) {
        List<IntRange> ranges = new ArrayList<>();
        int offset = 0;
        for (String src : sources) {
            int start = markdown.indexOf(src, offset);
            assertTrue(start >= 0);
            offset = start + src.length();
            ranges.add(new IntRange(start, offset - 1));
        }
        return new DeliveryDocument(name, markdown, ranges, null);
    }

    static Map<String, byte[]> unzip(Bundle result) throws IOException {
        assertEquals("application/zip", result.getString("type"));
        Map<String, byte[]> files = new LinkedHashMap<>();
        try (ZipInputStream input = new ZipInputStream(new ByteArrayInputStream(result.getByteArray("bytes")))) {
            ZipEntry entry;
            while ((entry = input.getNextEntry()) != null) {
                ByteArrayOutputStream bytes = new ByteArrayOutputStream();
                int value;
                while ((value = input.read()) != -1) bytes.write(value);
                assertNull(files.put(entry.getName(), bytes.toByteArray()));
            }
        }
        return files;
    }

    @Test
    public void offlineCopySharesOneReadOnlyZipWithWorkingRelativeImagesAndIsolatedNames() throws Exception {
        File imports = new File(context.getFilesDir(), ImageFiles.IMPORTED_IMAGE_DIRECTORY);
        assertTrue(imports.isDirectory() || imports.mkdirs());
        File first = File.createTempFile("Picture (1) ", ".gif", imports);
        File other = new File(imports, first.getName().toLowerCase(java.util.Locale.US));
        assertTrue(other.createNewFile());
        String a = "marktext-image://local/" + first.getName();
        String b = "marktext-image://local/" + Uri.encode(other.getName());
        String md = "![figure][p]\r\n\r\n[p]: <" + a + ">\r\n\r\n`" + a + "`";
        String html = "<img src=\"" + b + "\">\n\n![again](<" + a + ">)";
        List<DeliveryDocument> documents = Arrays.asList(document("Note.md", md, a), document("note.md", html, b, a));
        try {
            byte[] changed = GIF.clone();
            changed[13] = 0;
            try (OutputStream out = new FileOutputStream(first)) { out.write(GIF); }
            try (OutputStream out = new FileOutputStream(other)) { out.write(changed); }
            PreparedShare earlier = MarkdownDelivery.prepare(context, documents, true, () -> {
                throw new AssertionError("Imported images do not require provider grants");
            }, true);
            assertFalse(earlier.getMissingImages());
            assertEquals(1, earlier.getIntent().getClipData().getItemCount());
            assertEquals(Intent.ACTION_SEND, earlier.getIntent().getAction());
            assertEquals("Documents.zip", earlier.getIntent().getStringExtra(Intent.EXTRA_TITLE));
            assertEquals(md, documents.get(0).getMarkdown());
            assertTrue(first.delete());
            assertTrue(other.delete());
            PreparedShare later = MarkdownDelivery.prepare(context, documents, true, null, true);
            assertTrue(later.getMissingImages());
            assertNotEquals(earlier.getIntent().getClipData().getItemAt(0).getUri(), later.getIntent().getClipData().getItemAt(0).getUri());
            Map<String, byte[]> remaining = unzip(receive(later.getIntent()));
            assertEquals(2, remaining.size());
            assertEquals(md, new String(remaining.get("Note.md"), StandardCharsets.UTF_8));

            Map<String, byte[]> files = unzip(receive(earlier.getIntent()));
            assertEquals(4, files.size());
            String firstPath = "assets/" + SharePreparation.relativeImageUrl(first.getName());
            String otherPath = "assets/" + SharePreparation.relativeImageUrl(other.getName().replace(".gif", " 2.gif"));
            assertEquals("![figure][p]\r\n\r\n[p]: <" + firstPath + ">\r\n\r\n`" + a + "`",
                new String(files.get("Note.md"), StandardCharsets.UTF_8));
            assertEquals("<img src=\"" + otherPath + "\">\n\n![again](<" + firstPath + ">)",
                new String(files.get("note 2.md"), StandardCharsets.UTF_8));
            assertArrayEquals(GIF, files.get(Uri.decode(firstPath)));
            assertArrayEquals(changed, files.get(Uri.decode(otherPath)));
            assertEquals(2, BitmapFactory.decodeStream(new ByteArrayInputStream(files.get(Uri.decode(firstPath)))).getWidth());
        } finally {
            first.delete();
            other.delete();
        }
    }

    @Test
    public void unmanagedImagesWarnOnlyWhenAttachmentsWereRequested() throws Exception {
        String markdown = "![example](yyy.png)";
        List<DeliveryDocument> documents = Collections.singletonList(document("test.md", markdown, "yyy.png"));
        PreparedShare archive = MarkdownDelivery.prepare(context, documents, true, null, true);
        assertTrue(archive.getMissingImages());
        assertEquals(markdown, new String(unzip(receive(archive.getIntent())).get("test.md"), StandardCharsets.UTF_8));
        PreparedShare plain = MarkdownDelivery.prepare(context, documents, false, null, false);
        assertFalse(plain.getMissingImages());
        assertArrayEquals(markdown.getBytes(StandardCharsets.UTF_8), receive(plain.getIntent()).getByteArray("bytes"));
    }

    private static void removeCopy(ImageShare image) {
        if (image != null) {
            image.file.delete();
            image.file.getParentFile().delete();
        }
    }

    @Test
    public void delayedReceiverGetsExactAnimationAfterAnotherShareAndSourceDeletion() throws Exception {
        File imports = new File(context.getFilesDir(), ImageFiles.IMPORTED_IMAGE_DIRECTORY);
        assertTrue(imports.isDirectory() || imports.mkdirs());
        File original = File.createTempFile("photo", ".jpg", imports);
        String src = "marktext-image://local/" + Uri.encode(original.getName());
        ImageShare first = null;
        ImageShare second = null;
        try {
            try (FileOutputStream out = new FileOutputStream(original)) {
                out.write(GIF);
            }
            assertThrows(IllegalArgumentException.class, () ->
                FileProvider.getUriForFile(context, context.getPackageName() + ".fileprovider", original));
            Uri source = SharePreparation.originalImageUri(context, src, Collections::emptyMap);
            assertEquals("image/gif", ImageShare.rasterType(context.getContentResolver(), source));
            first = ImageShare.prepare(context, source);
            assertEquals("Image.gif", first.file.getName());
            Intent earlier = SharePreparation.buildExportIntent(context, first.file, first.mimeType);
            assertEquals(Intent.ACTION_SEND, earlier.getAction());
            assertEquals("image/gif", earlier.getType());
            assertEquals(Intent.FLAG_GRANT_READ_URI_PERMISSION, earlier.getFlags());
            Uri stream = earlier.getParcelableExtra(Intent.EXTRA_STREAM);
            assertEquals(stream, earlier.getClipData().getItemAt(0).getUri());
            assertNotEquals(source, stream);

            byte[] changed = GIF.clone();
            changed[13] = 0;
            try (FileOutputStream out = new FileOutputStream(original)) {
                out.write(changed);
            }
            second = ImageShare.prepare(context, source);
            assertNotEquals(first.file, second.file);
            assertEquals(first.file.getName(), second.file.getName());
            assertTrue(original.delete());
            assertNull(SharePreparation.originalImageUri(context, src, Collections::emptyMap));
            Bundle later = receive(SharePreparation.buildExportIntent(context, second.file, second.mimeType));
            assertArrayEquals(changed, later.getByteArray("bytes"));
            Bundle delayed = receive(earlier);
            assertEquals("image/gif", delayed.getString("type"));
            assertArrayEquals(GIF, delayed.getByteArray("bytes"));
        } finally {
            original.delete();
            removeCopy(first);
            removeCopy(second);
        }
    }

    @Test
    @SuppressWarnings("deprecation") // WEBP also runs on API 24.
    public void jpegAndWebpKeepTheirBytesAndActualTypeDespitePngSuffix() throws Exception {
        Bitmap bitmap = Bitmap.createBitmap(4, 3, Bitmap.Config.ARGB_8888);
        bitmap.eraseColor(0xff006699);
        File imports = new File(context.getFilesDir(), ImageFiles.IMPORTED_IMAGE_DIRECTORY);
        assertTrue(imports.isDirectory() || imports.mkdirs());
        for (Bitmap.CompressFormat format : new Bitmap.CompressFormat[] {
            Bitmap.CompressFormat.JPEG, Bitmap.CompressFormat.WEBP
        }) {
            File original = File.createTempFile("wrong", ".png", imports);
            ImageShare image = null;
            try {
                ByteArrayOutputStream encoded = new ByteArrayOutputStream();
                assertTrue(bitmap.compress(format, 85, encoded));
                try (FileOutputStream output = new FileOutputStream(original)) {
                    encoded.writeTo(output);
                }
                String src = "marktext-image://local/" + Uri.encode(original.getName());
                image = ImageShare.prepare(context, SharePreparation.originalImageUri(context, src, Collections::emptyMap));
                String expected = format == Bitmap.CompressFormat.JPEG ? "image/jpeg" : "image/webp";
                assertEquals(expected, image.mimeType);
                Bundle received = receive(SharePreparation.buildExportIntent(context, image.file, image.mimeType));
                assertEquals(expected, received.getString("type"));
                assertArrayEquals(encoded.toByteArray(), received.getByteArray("bytes"));
            } finally {
                original.delete();
                removeCopy(image);
            }
        }
    }

    @Test
    public void cleanupOnlyExpiresOldShareCopies() throws Exception {
        File old = new File(SharePreparation.createShareDirectory(context), "Document.zip");
        File recent = new File(SharePreparation.createShareDirectory(context), "Image.png");
        File imports = new File(context.getFilesDir(), java.util.UUID.randomUUID().toString());
        assertTrue(imports.mkdir());
        File unrelated = new File(imports, "Image.jpg");
        File next = null;
        try {
            assertTrue(recent.createNewFile());
            long expired = System.currentTimeMillis() - TimeUnit.DAYS.toMillis(8);
            for (File file : new File[] { old, unrelated }) {
                assertTrue(file.createNewFile());
                assertTrue(file.setLastModified(expired));
                assertTrue(file.getParentFile().setLastModified(expired));
            }
            next = SharePreparation.createShareDirectory(context);
            assertFalse(old.exists());
            assertFalse(old.getParentFile().exists());
            assertTrue(recent.exists());
            assertTrue(unrelated.exists());
        } finally {
            for (File file : new File[] { old, recent, unrelated }) {
                file.delete();
                file.getParentFile().delete();
            }
            if (next != null) next.delete();
        }
    }

    @Test
    public void originalNeverAcceptsAPreviewUrlOrNonImageBytes() throws Exception {
        for (String source : new String[] {
            "file:///private.jpg", "https://localhost/private.jpg", "content://photos/1",
            "data:image/gif;base64,AAAA", "blob:https://localhost/123", "images/cover.png",
            "marktext-image://local/..%2Fprivate.jpg", "marktext-image://local/..%5Cprivate.jpg",
            "marktext-image://android/content%3A%2F%2Fphotos%2F1"
        }) {
            assertNull(SharePreparation.originalImageUri(context, source, Collections::emptyMap));
        }
        File invalid = File.createTempFile("not-a-photo", ".png", context.getCacheDir());
        try {
            try (FileOutputStream out = new FileOutputStream(invalid)) {
                out.write("<svg xmlns='http://www.w3.org/2000/svg'/>".getBytes("UTF-8"));
            }
            Uri uri = Uri.fromFile(invalid);
            assertNull(ImageShare.rasterType(context.getContentResolver(), uri));
            assertThrows(IOException.class, () -> ImageShare.prepare(context, uri));
            assertTrue(invalid.isFile());
        } finally {
            invalid.delete();
        }
    }

    @Test
    public void linkedImagesRequireBothAnImageGrantAndCurrentReadAccess() throws Exception {
        ContentResolver resolver = context.getContentResolver();
        Uri source = TestDocumentProvider.uriFor("linked.png");
        String src = "marktext-image://android/" + Uri.encode(source.toString());
        String markdown = "![](" + src + ") ![](" + src + ")";
        String name = "会议 #2 100%.md";
        List<DeliveryDocument> documents = Collections.singletonList(document(name, markdown, src, src));
        Supplier<Map<String, Uri>> links = () ->
            SharePreparation.readableImageLinks(resolver, Collections.singleton(source.toString()));
        ImageShare original = null;
        boolean taken = false;
        try {
            try (OutputStream output = resolver.openOutputStream(source, "wt")) {
                output.write(GIF);
            }
            resolver.call(source, "grantLinkedImage", null, null);
            resolver.takePersistableUriPermission(source, Intent.FLAG_GRANT_READ_URI_PERMISSION);
            taken = true;
            assertNull(SharePreparation.originalImageUri(context, src, Collections::emptyMap));
            assertEquals(source, SharePreparation.originalImageUri(context, src, links));

            PreparedShare excluded = MarkdownDelivery.prepare(context, documents, true, null, false);
            assertTrue(excluded.getMissingImages());
            PreparedShare attached = MarkdownDelivery.prepare(context, documents, true, links, false);
            assertFalse(attached.getMissingImages());
            assertEquals(Intent.ACTION_SEND_MULTIPLE, attached.getIntent().getAction());
            assertEquals(2, attached.getIntent().getClipData().getItemCount());
            PreparedShare archive = MarkdownDelivery.prepare(context, documents, true, links, true);
            assertFalse(archive.getMissingImages());
            original = ImageShare.prepare(context, SharePreparation.originalImageUri(context, src, links));

            resolver.releasePersistableUriPermission(source, Intent.FLAG_GRANT_READ_URI_PERMISSION);
            taken = false;
            assertNull(SharePreparation.originalImageUri(context, src, links));
            assertTrue(MarkdownDelivery.prepare(context, documents, true, links, false).getMissingImages());

            // Open earlier requests only after access to the source has been revoked.
            Intent intent = SharePreparation.buildExportIntent(context, original.file, original.mimeType);
            assertNotEquals(source, intent.getParcelableExtra(Intent.EXTRA_STREAM));
            assertArrayEquals(GIF, receive(intent).getByteArray("bytes"));
            Map<String, byte[]> offline = unzip(receive(archive.getIntent()));
            assertEquals("![](assets/Image.png) ![](assets/Image.png)", new String(offline.get(name), StandardCharsets.UTF_8));
            assertArrayEquals(GIF, offline.get("assets/Image.png"));
            Bundle files = receive(attached.getIntent()).getBundle("files");
            assertEquals(2, files.size());
            assertEquals("![](Image.png) ![](Image.png)", new String(files.getByteArray(name), StandardCharsets.UTF_8));
            assertArrayEquals(GIF, files.getByteArray("Image.png"));
            assertArrayEquals(markdown.getBytes(StandardCharsets.UTF_8), receive(excluded.getIntent()).getByteArray("bytes"));
        } finally {
            if (taken) {
                resolver.releasePersistableUriPermission(source, Intent.FLAG_GRANT_READ_URI_PERMISSION);
            }
            resolver.delete(source, null, null);
            removeCopy(original);
        }
    }
}
