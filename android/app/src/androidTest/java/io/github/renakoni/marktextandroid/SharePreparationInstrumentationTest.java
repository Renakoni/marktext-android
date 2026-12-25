package io.github.renakoni.marktextandroid;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertTrue;

import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.Uri;
import androidx.core.content.FileProvider;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.Collections;
import java.util.Map;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public final class SharePreparationInstrumentationTest {
    private final Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();

    @Test
    public void sameNameSharesKeepTheirOwnBytesAndDisplayName() throws Exception {
        String name = "会议 #2 100%.md";
        File first = SharePreparation.createShareDirectory(context);
        File next = SharePreparation.createShareDirectory(context);
        try {
            Uri earlier = SharePreparation.writeShareCacheFile(context, first, name, new byte[] { 1 });
            Uri later = SharePreparation.writeShareCacheFile(context, next, name, new byte[] { 2 });
            assertNotEquals(earlier, later);
            assertEquals(name, earlier.getLastPathSegment());
            assertEquals(name, later.getLastPathSegment());
            try (InputStream input = context.getContentResolver().openInputStream(earlier)) {
                assertEquals(1, input.read());
            }
            try (InputStream input = context.getContentResolver().openInputStream(later)) {
                assertEquals(2, input.read());
            }
        } finally {
            new File(first, name).delete();
            new File(next, name).delete();
            first.delete();
            next.delete();
        }
    }

    @Test
    public void renderedPngHasAnImageUriAndNoDocumentOrSourcePath() throws Exception {
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        Bitmap image = Bitmap.createBitmap(5, 3, Bitmap.Config.ARGB_8888);
        assertTrue(image.compress(Bitmap.CompressFormat.PNG, 100, output));
        File file = SharePreparation.writeSharePng(context, output.toByteArray());
        try {
            Uri uri = FileProvider.getUriForFile(context, context.getPackageName() + ".fileprovider", file);
            assertEquals("Image.png", uri.getLastPathSegment());
            assertEquals("image/png", context.getContentResolver().getType(uri));
            try (InputStream input = context.getContentResolver().openInputStream(uri)) {
                Bitmap decoded = BitmapFactory.decodeStream(input);
                assertEquals(5, decoded.getWidth());
                assertEquals(3, decoded.getHeight());
            }
        } finally {
            file.delete();
            file.getParentFile().delete();
        }
    }

    @Test
    public void onlyTheRequestedImageOccurrenceIsEncodedAndAttached() throws Exception {
        File imports = SharePreparation.createShareDirectory(context);
        File staging = SharePreparation.createShareDirectory(context);
        File file = new File(imports, "a #100% (2).png");
        try {
            assertTrue(file.createNewFile());
            String src = "marktext-image://local/" + Uri.encode(file.getName());
            String prefix = "`" + src + "`\r\n\r\n![real](";
            String markdown = prefix + src + ")";
            JSONArray ranges = new JSONArray().put(new JSONObject().put("start", prefix.length()).put("end", markdown.length() - 1));
            SharePreparation share = new SharePreparation(staging, imports);
            assertEquals(prefix + "a%20%23100%25%20%282%29.png)", share.prepareMarkdown(markdown, ranges));
            assertTrue(new File(staging, file.getName()).isFile());
            assertEquals(markdown, share.prepareMarkdown(markdown, null));
        } finally {
            new File(staging, file.getName()).delete();
            staging.delete();
            file.delete();
            imports.delete();
        }
    }

    private static String withImage(SharePreparation share, String name) throws Exception {
        String src = "marktext-image://local/" + Uri.encode(name);
        JSONArray range = new JSONArray().put(new JSONObject().put("start", 4).put("end", 4 + src.length()));
        return share.prepareMarkdown("![](" + src + ")", range);
    }

    @Test
    public void batchDeduplicatesImportsAndKeepsMissingReferences() throws Exception {
        File imports = SharePreparation.createShareDirectory(context);
        File staging = SharePreparation.createShareDirectory(context);
        SharePreparation share = new SharePreparation(staging, imports);
        File first = new File(imports, "Photo.png");
        File second = new File(imports, "photo.png");
        try {
            assertTrue(first.createNewFile());
            assertTrue(second.createNewFile());
            assertEquals("![](Photo.png)", withImage(share, "Photo.png"));
            assertEquals("![](marktext-image://local/missing.png)", withImage(share, "missing.png"));
            assertEquals("![](photo%202.png)", withImage(share, "photo.png"));
            assertEquals("![](Photo.png)", withImage(share, "Photo.png"));
            assertEquals(2, share.images.size());
        } finally {
            for (File image : share.images.values()) {
                image.delete();
            }
            first.delete();
            second.delete();
            imports.delete();
            staging.delete();
        }
    }

    @Test
    public void linkedImagesRequireBothAnImageGrantAndCurrentReadAccess() throws Exception {
        ContentResolver resolver = context.getContentResolver();
        Uri source = TestDocumentProvider.uriFor("linked.png");
        String src = "marktext-image://android/" + Uri.encode(source.toString());
        String markdown = "![](" + src + ")";
        JSONArray ranges = new JSONArray().put(new JSONObject().put("start", 4).put("end", 4 + src.length()));
        Map<String, DocumentGrantPolicy.Entry> images = Collections.singletonMap(
            source.toString(), new DocumentGrantPolicy.Entry(DocumentGrantPolicy.Kind.IMAGE, 1L));
        File directory = SharePreparation.createShareDirectory(context);
        File staged = new File(directory, "Image.png");
        boolean taken = false;
        try {
            try (OutputStream output = resolver.openOutputStream(source, "wt")) {
                output.write(42);
            }
            resolver.call(source, "grantLinkedImage", null, null);
            resolver.takePersistableUriPermission(source, Intent.FLAG_GRANT_READ_URI_PERMISSION);
            taken = true;

            SharePreparation disabled = new SharePreparation(directory, directory);
            assertEquals(markdown, disabled.prepareMarkdown(markdown, ranges));
            disabled.includeLinkedImages(resolver, Collections.singletonMap(
                source.toString(), new DocumentGrantPolicy.Entry(DocumentGrantPolicy.Kind.DOCUMENT, 1L)));
            assertEquals(markdown, disabled.prepareMarkdown(markdown, ranges));

            SharePreparation batch = new SharePreparation(directory, directory);
            batch.includeLinkedImages(resolver, images);
            assertEquals("![](Image.png)", batch.prepareMarkdown(markdown, ranges));
            assertEquals("![](Image.png) again", batch.prepareMarkdown(markdown + " again", ranges));
            assertEquals(1, batch.images.size());
            assertEquals(staged, batch.images.get(source.toString()));

            resolver.releasePersistableUriPermission(source, Intent.FLAG_GRANT_READ_URI_PERMISSION);
            taken = false;
            SharePreparation afterRelease = new SharePreparation(directory, directory);
            afterRelease.includeLinkedImages(resolver, images);
            assertEquals(markdown, afterRelease.prepareMarkdown(markdown, ranges));
            Uri copy = FileProvider.getUriForFile(context, context.getPackageName() + ".fileprovider", staged);
            try (InputStream input = resolver.openInputStream(copy)) {
                assertEquals(42, input.read());
            }
        } finally {
            if (taken) {
                resolver.releasePersistableUriPermission(source, Intent.FLAG_GRANT_READ_URI_PERMISSION);
            }
            resolver.delete(source, null, null);
            staged.delete();
            directory.delete();
        }
    }

    @Test
    public void concurrentPdfExportsHaveDifferentTargets() throws Exception {
        File first = SharePreparation.createPdfExportDirectory(context);
        File next = SharePreparation.createPdfExportDirectory(context);
        try {
            assertTrue(first.isDirectory() && next.isDirectory());
            assertNotEquals(new File(first, "notes.pdf"), new File(next, "notes.pdf"));
        } finally {
            first.delete();
            next.delete();
        }
    }
}
