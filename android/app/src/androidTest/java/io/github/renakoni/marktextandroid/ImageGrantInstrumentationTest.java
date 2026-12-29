package io.github.renakoni.marktextandroid;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.Uri;
import androidx.core.content.FileProvider;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public final class ImageGrantInstrumentationTest {
    private final Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();

    @Test
    public void onlyTheStagedCopyIsInTheFileProvider() throws Exception {
        File dir = new File(context.getFilesDir(), ImageFiles.IMPORTED_IMAGE_DIRECTORY);
        assertTrue(dir.isDirectory() || dir.mkdirs());
        File file = File.createTempFile("clip test", ".png", dir);
        try {
            try (FileOutputStream out = new FileOutputStream(file)) {
                Bitmap bitmap = Bitmap.createBitmap(2, 1, Bitmap.Config.ARGB_8888);
                bitmap.setPixel(1, 0, 0xffff0000);
                assertTrue(bitmap.compress(Bitmap.CompressFormat.PNG, 100, out));
            }
            String source = "marktext-image://local/" + Uri.encode(file.getName());
            assertThrows(IllegalArgumentException.class, () ->
                FileProvider.getUriForFile(context, context.getPackageName() + ".fileprovider", file));
            ImageShare shared = ImageShare.prepare(context,
                SharePreparation.originalImageUri(context, source, java.util.Collections::emptyMap));
            try {
                Intent send = SharePreparation.buildExportIntent(context, shared.file, shared.mimeType);
                Uri copy = send.getParcelableExtra(Intent.EXTRA_STREAM);
                assertEquals("content", copy.getScheme());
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
        } finally {
            file.delete();
        }
    }

    @Test
    public void missingLinksAndEscapedPathsCannotSupplyOriginals() {
        for (String source : new String[] {
            "marktext-image://local/..%2Fprivate.png",
            "marktext-image://local/..%5Cprivate.png",
            "marktext-image://local/does-not-exist.png",
            "marktext-image://android/content%3A%2F%2Fprovider%2Fimage",
            "https://example.com/photo.png",
            "content://provider/image"
        }) {
            assertNull(SharePreparation.originalImageUri(context, source, java.util.Collections::emptyMap));
        }
    }
}
