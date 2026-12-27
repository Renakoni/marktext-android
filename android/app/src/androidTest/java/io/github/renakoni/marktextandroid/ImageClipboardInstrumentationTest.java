package io.github.renakoni.marktextandroid;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import android.content.ClipData;
import android.content.ClipDescription;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.Uri;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public final class ImageClipboardInstrumentationTest {
    private final Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();

    @Test
    public void selectedImportHasReadableImageAndOriginalMarkdownInOneItem() throws Exception {
        File dir = new File(context.getFilesDir(), AndroidDocumentsPlugin.IMPORTED_IMAGE_DIRECTORY);
        assertTrue(dir.isDirectory() || dir.mkdirs());
        File file = File.createTempFile("clip test", ".png", dir);
        try {
            try (FileOutputStream out = new FileOutputStream(file)) {
                Bitmap bitmap = Bitmap.createBitmap(2, 1, Bitmap.Config.ARGB_8888);
                bitmap.setPixel(1, 0, 0xffff0000);
                assertTrue(bitmap.compress(Bitmap.CompressFormat.PNG, 100, out));
            }
            String source = "marktext-image://local/" + Uri.encode(file.getName());
            String markdown = "![alt](" + source + ")";
            ClipData clip = SharePreparation.buildSelectionClip(context, "test", markdown, source);
            assertEquals(1, clip.getItemCount());
            assertTrue(clip.getDescription().hasMimeType("image/png"));
            assertTrue(clip.getDescription().hasMimeType(ClipDescription.MIMETYPE_TEXT_PLAIN));
            assertEquals(markdown, clip.getItemAt(0).coerceToText(context).toString());
            Uri uri = clip.getItemAt(0).getUri();
            assertEquals("content", uri.getScheme());
            ImageShare shared = ImageShare.prepare(context,
                SharePreparation.originalImageUri(context, source, java.util.Collections.emptyMap()));
            try {
                Intent send = SharePreparation.buildExportIntent(context, shared.file, shared.mimeType);
                Uri copy = send.getParcelableExtra(Intent.EXTRA_STREAM);
                assertNotEquals(uri, copy);
                assertEquals(file.length(), shared.file.length());
                try (InputStream in = context.getContentResolver().openInputStream(copy)) {
                    Bitmap decoded = BitmapFactory.decodeStream(in);
                    assertEquals(0, decoded.getPixel(0, 0));
                    assertEquals(0xffff0000, decoded.getPixel(1, 0));
                }
            } finally {
                shared.file.delete();
                shared.file.getParentFile().delete();
            }
            try (InputStream in = context.getContentResolver().openInputStream(uri)) {
                assertEquals(0xffff0000, BitmapFactory.decodeStream(in).getPixel(1, 0));
            }
            assertNull(SharePreparation.buildSelectionClip(context, "text", markdown, null).getItemAt(0).getUri());
            assertNull(SharePreparation.buildSelectionClip(context, "text", markdown, source + " suffix").getItemAt(0).getUri());
        } finally {
            file.delete();
        }
    }

    @Test
    public void linksMissingFilesAndEscapedPathsStayTextOnly() {
        for (String source : new String[] {
            "marktext-image://local/..%2Fprivate.png",
            "marktext-image://local/..%5Cprivate.png",
            "marktext-image://local/does-not-exist.png",
            "marktext-image://android/content%3A%2F%2Fprovider%2Fimage",
            "https://example.com/photo.png",
            "content://provider/image"
        }) {
            ClipData.Item item = SharePreparation.buildSelectionClip(context, "test", source, source).getItemAt(0);
            assertNull(item.getUri());
            assertEquals(source, item.getText());
        }
    }
}
