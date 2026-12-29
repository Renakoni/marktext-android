package io.github.renakoni.marktextandroid;

import android.content.ClipData;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.UriPermission;
import android.net.Uri;
import android.util.Log;
import androidx.core.content.FileProvider;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import java.util.function.Function;
import java.util.function.Supplier;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import kotlin.ranges.IntRange;

/**
 * Prepares Markdown shares: the share-cache directory, temporary Markdown
 * files, unique in-batch file names, image attachment collection and copying,
 * and the ClipData over the prepared stream URIs.
 */
final class SharePreparation {

    private static final String TAG = "MarkTextAndroid";
    private static final long RETENTION = TimeUnit.DAYS.toMillis(7);
    private static final Pattern MARKTEXT_IMAGE_SOURCE_PATTERN = Pattern.compile(
        "marktext-image://(local|android)/([^\\r\\n/?#\"<>]+)",
        Pattern.CASE_INSENSITIVE
    );

    private final File directory;
    private final File importedImageDirectory;
    private Supplier<Map<String, Uri>> readableLinks = Collections::emptyMap;
    private ContentResolver linkedResolver;
    private final Set<String> usedImageNames = new HashSet<>();
    final Map<String, File> images = new LinkedHashMap<>();
    boolean hasMissingImages;

    SharePreparation(File directory, File importedImageDirectory) {
        this.directory = directory;
        this.importedImageDirectory = importedImageDirectory;
    }

    private static String cleanedName(String suggestion) {
        String name = suggestion == null ? "" : suggestion.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]+", " ");
        name = name.replaceAll("\\s+", " ").trim();
        return name.isEmpty() ? "Untitled" : name;
    }

    static String normalizeSuggestedMarkdownName(String suggestedName) {
        String name = cleanedName(suggestedName);
        return IncomingIntentParser.hasMarkdownExtension(name) ? name : name + ".md";
    }

    static String normalizeSuggestedPdfName(String suggestedName) {
        String name = cleanedName(suggestedName);
        if (name.toLowerCase(Locale.US).endsWith(".pdf")) {
            int end = name.length() - 4;
            return cacheName(name.substring(0, end), name.substring(end));
        }
        return cacheName(name, ".pdf");
    }

    // Android's cache filenames have a 255-byte component limit. Reserve the
    // extension and collision suffix, then cut only on a UTF-8 boundary.
    static String cacheName(String base, String suffix) {
        int limit = 255 - suffix.getBytes(StandardCharsets.UTF_8).length;
        byte[] bytes = base.getBytes(StandardCharsets.UTF_8);
        if (bytes.length <= limit) return base + suffix;
        while ((bytes[limit] & 0xc0) == 0x80) limit--;
        return new String(bytes, 0, limit, StandardCharsets.UTF_8) + suffix;
    }

    static String uniqueShareFileName(String fileName, Set<String> usedNames) {
        int dot = fileName.lastIndexOf('.');
        String base = dot > 0 ? fileName.substring(0, dot) : fileName;
        String extension = dot > 0 ? fileName.substring(dot) : "";
        for (int counter = 1; ; counter++) {
            String suffix = counter == 1 ? extension : " " + counter + extension;
            String candidate = cacheName(base, suffix);
            if (usedNames.add(candidate.toLowerCase(Locale.US))) return candidate;
        }
    }

    // A URI in Markdown is not permission to read the referenced document.
    void includeLinkedImages(ContentResolver resolver, Supplier<Map<String, Uri>> links) {
        linkedResolver = resolver;
        readableLinks = links;
    }

    static Map<String, Uri> readableImageLinks(ContentResolver resolver, Set<String> selectedImages) {
        if (selectedImages.isEmpty()) return Collections.emptyMap();
        Map<String, Uri> readableLinks = new LinkedHashMap<>();
        for (UriPermission permission : resolver.getPersistedUriPermissions()) {
            Uri uri = permission.getUri();
            if (selectedImages.contains(uri.toString()) &&
                permission.isReadPermission() && ContentResolver.SCHEME_CONTENT.equals(uri.getScheme())) {
                readableLinks.put(uri.toString(), uri);
            }
        }
        return readableLinks;
    }

    static Uri originalImageUri(Context context, String source, Supplier<Map<String, Uri>> links) {
        Matcher matcher = MARKTEXT_IMAGE_SOURCE_PATTERN.matcher(source);
        if (!matcher.matches()) {
            return null;
        }
        if ("local".equalsIgnoreCase(matcher.group(1))) {
            File imports = new File(context.getFilesDir(), ImageFiles.IMPORTED_IMAGE_DIRECTORY);
            File file = importedImageFile(imports, matcher.group(2));
            return file == null ? null : Uri.fromFile(file);
        }
        return links.get().get(Uri.decode(matcher.group(2)));
    }

    String prepareMarkdown(String markdown, List<IntRange> ranges) {
        return prepareMarkdown(markdown, ranges, "", null);
    }

    String prepareMarkdown(String markdown, List<IntRange> ranges, String imagePrefix, Function<String, Uri> relativeImage) {
        if (ranges.isEmpty()) return markdown;
        StringBuilder rewritten = new StringBuilder();
        int cursor = 0;
        for (IntRange range : ranges) {
            int start = range.getFirst();
            int end = range.getLast() + 1;
            Matcher matcher = MARKTEXT_IMAGE_SOURCE_PATTERN.matcher(markdown).region(start, end);
            File image;
            try {
                if (matcher.matches()) {
                    image = "local".equalsIgnoreCase(matcher.group(1))
                        ? stageImport(matcher.group(2))
                        : stageLinkedImage(readableLinks.get().get(Uri.decode(matcher.group(2))));
                } else {
                    // An identical relative path can mean a different file in every document.
                    String source = markdown.substring(start, end);
                    image = relativeImage != null && source.indexOf(':') < 0
                        ? stageLinkedImage(relativeImage.apply(source)) : null;
                }
            } catch (IOException | RuntimeException ex) {
                // A missing attachment must not block sharing the remaining files.
                image = null;
            }
            if (image == null) {
                hasMissingImages = true;
                continue;
            }
            rewritten.append(markdown, cursor, start).append(imagePrefix).append(relativeImageUrl(image.getName()));
            cursor = end;
        }
        return cursor == 0 ? markdown : rewritten.append(markdown, cursor, markdown.length()).toString();
    }

    private File stageImport(String encodedName) throws IOException {
        File source = importedImageFile(importedImageDirectory, encodedName);
        if (source == null) {
            return null;
        }
        String key = source.getName();
        File staged = images.get(key);
        if (staged == null) {
            staged = copyShareImageFile(directory, uniqueShareFileName(key, usedImageNames), source);
            images.put(key, staged);
        }
        return staged;
    }

    private File stageLinkedImage(Uri uri) throws IOException {
        if (uri == null || linkedResolver == null || !ContentResolver.SCHEME_CONTENT.equals(uri.getScheme())) {
            return null;
        }
        String key = uri.toString();
        File staged = images.get(key);
        if (staged == null) {
            String mime = IncomingIntentParser.normalizeMimeType(linkedResolver.getType(uri));
            String extension = ImageFiles.extensionForImageMimeType(mime);
            if (extension.isEmpty()) {
                return null;
            }
            staged = new File(directory, uniqueShareFileName("Image" + extension, usedImageNames));
            ImageFiles.copyImage(linkedResolver, uri, staged);
            images.put(key, staged);
        }
        return staged;
    }

    static String relativeImageUrl(String fileName) {
        return Uri.encode(fileName).replace("(", "%28").replace(")", "%29").replace("'", "%27");
    }

    static Intent buildExportIntent(Context context, File file, String mimeType) {
        Uri uri = FileProvider.getUriForFile(context, context.getPackageName() + ".fileprovider", file);
        Intent intent = new Intent(Intent.ACTION_SEND);
        intent.setType(mimeType);
        intent.putExtra(Intent.EXTRA_STREAM, uri);
        intent.putExtra(Intent.EXTRA_TITLE, file.getName());
        intent.putExtra(Intent.EXTRA_SUBJECT, file.getName());
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        intent.setClipData(ClipData.newUri(context.getContentResolver(), file.getName(), uri));
        return intent;
    }

    static ClipData buildShareClipData(Context context, String suggestedName, ArrayList<Uri> streamUris) {
        ClipData clipData = ClipData.newUri(context.getContentResolver(), suggestedName, streamUris.get(0));
        for (int index = 1; index < streamUris.size(); index++) {
            clipData.addItem(new ClipData.Item(streamUris.get(index)));
        }
        return clipData;
    }

    // A receiver may open an earlier URI after another share with the same display name.
    static File createShareDirectory(Context context) throws IOException {
        File root = new File(context.getCacheDir(), "shared");
        expireCopies(root, System.currentTimeMillis() - RETENTION);
        File directory = new File(root, UUID.randomUUID().toString());
        if (!directory.mkdirs()) {
            throw new IOException("Could not create share cache directory");
        }
        return directory;
    }

    // Only per-request copies live in this cache. Never descend into nested folders.
    private static void expireCopies(File root, long cutoff) {
        File[] previous = root.listFiles();
        if (previous == null) return;
        for (File directory : previous) {
            if (!directory.isDirectory() || directory.lastModified() >= cutoff ||
                !isFileInDirectory(directory, root)) {
                continue;
            }
            File[] copies = directory.listFiles();
            if (copies == null) continue;
            for (File copy : copies) {
                if (copy.isFile() && copy.lastModified() < cutoff) copy.delete();
            }
            directory.delete();
        }
    }

    static File writeSharePng(Context context, byte[] png) throws IOException {
        // Only share the rendered image. No caller-supplied path or provider URI.
        if (png.length == 0) {
            throw new IOException("Image export was empty");
        }
        File image = new File(createShareDirectory(context), "Image.png");
        try (FileOutputStream output = new FileOutputStream(image)) {
            output.write(png);
        }
        return image;
    }

    static Uri writeShareCacheFile(
        Context context,
        File directory,
        String displayName,
        byte[] bytes
    ) throws IOException {
        File outputFile = new File(directory, displayName);
        if (!isFileInDirectory(outputFile, directory)) {
            throw new SecurityException("Share cache path escaped the expected directory");
        }

        try (OutputStream output = new FileOutputStream(outputFile, false)) {
            output.write(bytes);
            output.flush();
        }

        return FileProvider.getUriForFile(
            context,
            context.getPackageName() + ".fileprovider",
            outputFile
        );
    }

    static File copyShareImageFile(File directory, String displayName, File sourceFile) throws IOException {
        String normalizedName = normalizeImportedImageFileName(displayName);
        if (normalizedName.length() == 0) {
            throw new SecurityException("Invalid shared image file name");
        }

        File outputFile = new File(directory, normalizedName);
        if (!isFileInDirectory(outputFile, directory)) {
            throw new SecurityException("Shared image path escaped the expected directory");
        }

        try (
            InputStream input = new FileInputStream(sourceFile);
            OutputStream output = new FileOutputStream(outputFile, false)
        ) {
            byte[] buffer = new byte[8192];
            int read;
            while ((read = input.read(buffer)) != -1) {
                output.write(buffer, 0, read);
            }
            output.flush();
        }

        return outputFile;
    }

    static boolean hasSupportedImageExtension(String value) {
        String lowerName = value == null ? "" : value.toLowerCase(Locale.US);
        return (
            lowerName.endsWith(".jpg") ||
            lowerName.endsWith(".jpeg") ||
            lowerName.endsWith(".png") ||
            lowerName.endsWith(".gif") ||
            lowerName.endsWith(".webp") ||
            lowerName.endsWith(".svg")
        );
    }

    static String normalizeImportedImageFileName(String fileName) {
        String normalized = fileName == null ? "" : fileName.trim();
        if (
            normalized.length() == 0 ||
            normalized.contains("/") ||
            normalized.contains("\\") ||
            !hasSupportedImageExtension(normalized)
        ) {
            return "";
        }
        return normalized;
    }

    static boolean isFileInDirectory(File file, File directory) {
        try {
            String directoryPath = directory.getCanonicalPath();
            String filePath = file.getCanonicalPath();
            return filePath.startsWith(directoryPath + File.separator);
        } catch (IOException ex) {
            Log.w(TAG, "Could not validate file path");
            return false;
        }
    }

    private static File importedImageFile(File directory, String encodedName) {
        String name = normalizeImportedImageFileName(Uri.decode(encodedName));
        if (name.isEmpty()) {
            return null;
        }
        File file = new File(directory, name);
        return isFileInDirectory(file, directory) && file.isFile() ? file : null;
    }

}
