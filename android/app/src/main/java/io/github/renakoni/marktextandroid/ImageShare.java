package io.github.renakoni.marktextandroid;

import android.content.ContentResolver;
import android.content.Context;
import android.graphics.BitmapFactory;
import android.net.Uri;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.util.concurrent.TimeUnit;

/** A receiver gets only a read grant for this copy, never the source URI. */
final class ImageShare {
    private static final String ROOT = "shared-images";
    private static final long RETENTION = TimeUnit.DAYS.toMillis(7);

    final File file;
    final String mimeType;

    private ImageShare(File file, String mimeType) {
        this.file = file;
        this.mimeType = mimeType;
    }

    static String rasterType(ContentResolver resolver, Uri uri) throws IOException {
        if (uri == null) {
            return null;
        }
        BitmapFactory.Options options = new BitmapFactory.Options();
        options.inJustDecodeBounds = true;
        try (InputStream input = resolver.openInputStream(uri)) {
            if (input == null) {
                return null;
            }
            BitmapFactory.decodeStream(input, null, options);
        }
        String extension = AndroidDocumentsPlugin.extensionForImageMimeType(options.outMimeType);
        if (options.outWidth <= 0 || options.outHeight <= 0 || extension.isEmpty() || ".svg".equals(extension)) {
            return null;
        }
        return options.outMimeType;
    }

    static ImageShare prepare(Context context, Uri source) throws IOException {
        if (source == null) {
            throw new IOException("Image is no longer available");
        }
        ContentResolver resolver = context.getContentResolver();
        File directory = createDirectory(context);
        File pending = new File(directory, "Image.pending");
        try {
            AndroidDocumentsPlugin.copyImage(resolver, source, pending);
            // Inspect the exact copy being sent. A provider can change after preview.
            String mime = rasterType(resolver, Uri.fromFile(pending));
            if (mime == null) {
                throw new IOException("Unsupported original image");
            }
            File image = new File(directory, "Image" + AndroidDocumentsPlugin.extensionForImageMimeType(mime));
            if (!pending.renameTo(image)) {
                throw new IOException("Could not finish the image copy");
            }
            return new ImageShare(image, mime);
        } catch (IOException | RuntimeException ex) {
            pending.delete();
            directory.delete();
            throw ex;
        }
    }

    static File createDirectory(Context context) throws IOException {
        File root = new File(context.getCacheDir(), ROOT);
        expireCopies(root, System.currentTimeMillis() - RETENTION);
        return SharePreparation.createShareDirectory(context, ROOT);
    }

    // Only this cache owns these files. Never recurse into a document or import directory.
    private static void expireCopies(File root, long cutoff) {
        File[] previous = root.listFiles();
        if (previous == null) return;
        for (File directory : previous) {
            if (!directory.isDirectory() || directory.lastModified() >= cutoff ||
                !SharePreparation.isFileInDirectory(directory, root)) {
                continue;
            }
            File[] files = directory.listFiles();
            if (files == null) continue;
            for (File file : files) {
                if (file.getName().matches("Image\\.(jpg|png|gif|webp|pending)") &&
                    file.isFile() && file.lastModified() < cutoff) {
                    file.delete();
                }
            }
            directory.delete();
        }
    }
}
