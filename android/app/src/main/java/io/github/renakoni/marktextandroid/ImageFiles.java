package io.github.renakoni.marktextandroid;

import android.content.ContentResolver;
import android.net.Uri;
import android.util.Log;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;

final class ImageFiles {
    static final String IMPORTED_IMAGE_DIRECTORY = "images";

    private ImageFiles() {}

    static long copyImage(ContentResolver resolver, Uri uri, File outputFile) throws IOException {
        boolean copied = false;
        try {
            try (
                InputStream input = resolver.openInputStream(uri);
                OutputStream output = new FileOutputStream(outputFile)
            ) {
                if (input == null) {
                    throw new IOException("Content resolver returned no image stream");
                }

                byte[] buffer = new byte[8192];
                long totalBytes = 0;
                int read;
                while ((read = input.read(buffer)) != -1) {
                    totalBytes += read;
                    output.write(buffer, 0, read);
                }
                output.flush();
                copied = true;
                return totalBytes;
            }
        } finally {
            if (!copied && outputFile.exists() && !outputFile.delete()) {
                Log.w("MarkTextAndroid", "Could not delete incomplete imported image");
            }
        }
    }

    static String extensionForImageMimeType(String mimeType) {
        if ("image/png".equals(mimeType)) {
            return ".png";
        }
        if ("image/jpeg".equals(mimeType)) {
            return ".jpg";
        }
        if ("image/gif".equals(mimeType)) {
            return ".gif";
        }
        if ("image/webp".equals(mimeType)) {
            return ".webp";
        }
        if ("image/svg+xml".equals(mimeType)) {
            return ".svg";
        }
        return "";
    }
}
