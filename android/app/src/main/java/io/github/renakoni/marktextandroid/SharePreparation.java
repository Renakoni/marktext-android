package io.github.renakoni.marktextandroid;

import android.content.ClipData;
import android.content.ClipDescription;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.UriPermission;
import android.net.Uri;
import android.provider.DocumentsContract;
import android.util.Log;
import androidx.core.content.FileProvider;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.function.Supplier;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Prepares Markdown shares: the share-cache directory, temporary Markdown
 * files, unique in-batch file names, image attachment collection and copying,
 * and the ClipData over the prepared stream URIs. The plugin keeps the final
 * Capacitor handling and the Android share-Intent dispatch.
 */
final class SharePreparation {

    private static final String TAG = "MarkTextAndroid";
    private static final String SHARE_CACHE_DIRECTORY = "shared-markdown";
    private static final String PDF_EXPORT_CACHE_DIRECTORY = "shared-pdf";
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

    static String normalizeSuggestedMarkdownName(String suggestedName) {
        String cleaned = suggestedName == null ? "" : suggestedName.trim();
        cleaned = cleaned.replaceAll("[\\\\/:*?\"<>|\\r\\n]+", " ");
        cleaned = cleaned.replaceAll("\\s+", " ").trim();
        if (cleaned.length() == 0) {
            cleaned = "Untitled";
        }

        String lowerName = cleaned.toLowerCase(Locale.US);
        if (
            lowerName.endsWith(".md") ||
            lowerName.endsWith(".markdown") ||
            lowerName.endsWith(".mdown") ||
            lowerName.endsWith(".mkdn") ||
            lowerName.endsWith(".mkd")
        ) {
            return cleaned;
        }
        return cleaned + ".md";
    }

    static String normalizeSuggestedPdfName(String suggestedName) {
        String cleaned = suggestedName == null ? "" : suggestedName.trim();
        cleaned = cleaned.replaceAll("[\\\\/:*?\"<>|\\r\\n]+", " ");
        cleaned = cleaned.replaceAll("\\s+", " ").trim();
        if (cleaned.length() == 0) {
            cleaned = "Untitled";
        }

        if (cleaned.toLowerCase(Locale.US).endsWith(".pdf")) {
            return cleaned;
        }
        return cleaned + ".pdf";
    }

    static String uniqueShareFileName(String fileName, Set<String> usedNames) {
        if (usedNames.add(fileName.toLowerCase(Locale.US))) {
            return fileName;
        }

        int extensionIndex = fileName.lastIndexOf('.');
        String baseName = extensionIndex > 0 ? fileName.substring(0, extensionIndex) : fileName;
        String extension = extensionIndex > 0 ? fileName.substring(extensionIndex) : "";
        for (int counter = 2; ; counter++) {
            String candidate = baseName + " " + counter + extension;
            if (usedNames.add(candidate.toLowerCase(Locale.US))) {
                return candidate;
            }
        }
    }

    // A URI in Markdown is not permission to read the referenced document.
    void includeLinkedImages(ContentResolver resolver, Supplier<Map<String, Uri>> links) {
        linkedResolver = resolver;
        readableLinks = links;
    }

    static Map<String, Uri> readableImageLinks(
        ContentResolver resolver, Map<String, DocumentGrantPolicy.Entry> ledger
    ) {
        if (ledger.isEmpty()) return Collections.emptyMap();
        Map<String, Uri> readableLinks = new LinkedHashMap<>();
        for (UriPermission permission : resolver.getPersistedUriPermissions()) {
            Uri uri = permission.getUri();
            DocumentGrantPolicy.Entry entry = ledger.get(uri.toString());
            if (entry != null && entry.kind == DocumentGrantPolicy.Kind.IMAGE &&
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
            File imports = new File(context.getFilesDir(), AndroidDocumentsPlugin.IMPORTED_IMAGE_DIRECTORY);
            File file = importedImageFile(imports, matcher.group(2));
            return file == null ? null : Uri.fromFile(file);
        }
        return links.get().get(Uri.decode(matcher.group(2)));
    }

    // The PDF print WebView cannot load content URIs itself, so the proxy in
    // PdfExporter serves them. A document beside the opened file is only
    // readable through a persisted tree grant; never trust an arbitrary
    // content URI embedded in the Markdown.
    static Uri printImageUri(Context context, String source, Supplier<Map<String, Uri>> links) {
        Uri original = originalImageUri(context, source, links);
        if (original != null) {
            return original;
        }
        Uri content = Uri.parse(source);
        if (!ContentResolver.SCHEME_CONTENT.equals(content.getScheme())) {
            return null;
        }
        return isDocumentInPersistedTree(context, content) ? content : null;
    }

    private static boolean isDocumentInPersistedTree(Context context, Uri documentUri) {
        if (!DocumentsContract.isDocumentUri(context, documentUri)) {
            return false;
        }
        String authority = documentUri.getAuthority();
        if (authority == null) {
            return false;
        }
        String documentId;
        try {
            documentId = DocumentsContract.getDocumentId(documentUri);
        } catch (IllegalArgumentException | UnsupportedOperationException ex) {
            return false;
        }
        for (UriPermission permission : context.getContentResolver().getPersistedUriPermissions()) {
            Uri treeUri = permission.getUri();
            if (!permission.isReadPermission()
                || treeUri == null
                || !authority.equals(treeUri.getAuthority())
                || !DocumentsContract.isTreeUri(treeUri)) {
                continue;
            }
            try {
                String treeDocumentId = DocumentsContract.getTreeDocumentId(treeUri);
                if (DocumentImagePathPolicy.treeContainsDocument(treeDocumentId, documentId)) {
                    return true;
                }
            } catch (IllegalArgumentException | UnsupportedOperationException ex) {
                // An unreadable tree id cannot cover anything.
            }
        }
        return false;
    }

    String prepareMarkdown(String markdown, JSONArray ranges) {
        return prepareMarkdown(markdown, ranges, "");
    }

    String prepareMarkdown(String markdown, JSONArray ranges, String imagePrefix) {
        if (ranges == null || ranges.length() == 0) {
            return markdown;
        }

        StringBuilder rewritten = new StringBuilder();
        int cursor = 0;
        for (int index = 0; index < ranges.length(); index++) {
            JSONObject range = ranges.optJSONObject(index);
            if (range == null) {
                continue;
            }
            int start = range.optInt("start", -1);
            int end = range.optInt("end", -1);
            if (start < cursor || end <= start || end > markdown.length()) {
                continue;
            }
            Matcher matcher = MARKTEXT_IMAGE_SOURCE_PATTERN.matcher(markdown).region(start, end);
            if (!matcher.matches()) {
                hasMissingImages = true;
                continue;
            }
            File image;
            try {
                image = "local".equalsIgnoreCase(matcher.group(1))
                    ? stageImport(matcher.group(2))
                    : stageLinkedImage(matcher.group(2));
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

    private File stageLinkedImage(String encodedUri) throws IOException {
        String key = Uri.decode(encodedUri);
        Uri uri = readableLinks.get().get(key);
        if (uri == null) {
            return null;
        }
        File staged = images.get(key);
        if (staged == null) {
            String mime = IncomingIntentParser.normalizeMimeType(linkedResolver.getType(uri));
            String extension = AndroidDocumentsPlugin.extensionForImageMimeType(mime);
            if (extension.isEmpty()) {
                return null;
            }
            staged = new File(directory, uniqueShareFileName("Image" + extension, usedImageNames));
            AndroidDocumentsPlugin.copyImage(linkedResolver, uri, staged);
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

    static File createShareDirectory(Context context) throws IOException {
        return createShareDirectory(context, SHARE_CACHE_DIRECTORY);
    }

    static File createPdfExportDirectory(Context context) throws IOException {
        return createShareDirectory(context, PDF_EXPORT_CACHE_DIRECTORY);
    }

    static File createShareDirectory(Context context, String root) throws IOException {
        // A receiver may open an earlier URI after another share with the same display name.
        File directory = new File(new File(context.getCacheDir(), root), UUID.randomUUID().toString());
        if (!directory.mkdirs()) {
            throw new IOException("Could not create share cache directory");
        }
        return directory;
    }

    static File writeSharePng(Context context, byte[] png) throws IOException {
        // Only share the rendered image. No caller-supplied path or provider URI.
        if (png.length == 0) {
            throw new IOException("Image export was empty");
        }
        File image = new File(ImageShare.createDirectory(context), "Image.png");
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

    static ClipData buildSelectionClip(Context context, String label, String text, String imageSource) {
        // Only attach an explicitly selected, app-owned import. Never scan text
        // for image references or re-grant a linked document provider URI.
        if (imageSource != null) {
            Matcher matcher = MARKTEXT_IMAGE_SOURCE_PATTERN.matcher(imageSource);
            if (matcher.matches() && "local".equalsIgnoreCase(matcher.group(1))) {
                File directory = new File(context.getFilesDir(), AndroidDocumentsPlugin.IMPORTED_IMAGE_DIRECTORY);
                File image = importedImageFile(directory, matcher.group(2));
                if (image != null) {
                    Uri uri = FileProvider.getUriForFile(context, context.getPackageName() + ".fileprovider", image);
                    String mime = context.getContentResolver().getType(uri);
                    if (mime != null && mime.startsWith("image/")) {
                        return new ClipData(
                            label,
                            new String[] { mime, ClipDescription.MIMETYPE_TEXT_PLAIN },
                            new ClipData.Item(text, null, uri)
                        );
                    }
                }
            }
        }
        return ClipData.newPlainText(label, text);
    }
}
