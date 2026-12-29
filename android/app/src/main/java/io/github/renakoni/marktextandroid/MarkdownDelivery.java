package io.github.renakoni.marktextandroid;

import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import androidx.core.content.FileProvider;
import java.io.BufferedOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import java.util.function.BiFunction;
import java.util.function.Supplier;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** A single delivery owns its names, copies and read grants, even for delayed receivers. */
final class MarkdownDelivery {
    private static final String ASSETS = "assets/";

    final Intent intent;
    final long bytes;
    final int imageCount;
    final int sharedFileCount;
    final boolean hasMissingImages;

    private MarkdownDelivery(Intent intent, long bytes, SharePreparation share) {
        this.intent = intent;
        this.bytes = bytes;
        imageCount = share.images.size();
        sharedFileCount = intent.getClipData().getItemCount();
        hasMissingImages = share.hasMissingImages;
    }

    static MarkdownDelivery prepare(
        Context context, JSONArray documents, MarkdownWriteOptions options, boolean attachImages,
        Supplier<Map<String, Uri>> linkedImages, boolean archive
    ) throws IOException, JSONException, DocumentReadException {
        return prepare(context, documents, options, attachImages, linkedImages, archive, null);
    }

    static MarkdownDelivery prepare(
        Context context, JSONArray documents, MarkdownWriteOptions options, boolean attachImages,
        Supplier<Map<String, Uri>> linkedImages, boolean archive, BiFunction<Integer, String, Uri> relativeImage
    ) throws IOException, JSONException, DocumentReadException {
        JSONObject first = documents.getJSONObject(0);
        String firstName = SharePreparation.normalizeSuggestedMarkdownName(first.optString("suggestedName"));
        File directory = SharePreparation.createShareDirectory(context);
        File imports = new File(context.getFilesDir(), ImageFiles.IMPORTED_IMAGE_DIRECTORY);
        SharePreparation share = new SharePreparation(directory, imports);
        if (attachImages && linkedImages != null) {
            share.includeLinkedImages(context.getContentResolver(), linkedImages);
        }

        File bundle = null;
        if (archive) {
            String base = firstName.substring(0, firstName.lastIndexOf('.'));
            bundle = new File(directory, (documents.length() == 1 && !base.isEmpty() ? base : "Documents") + ".zip");
        }
        ArrayList<Uri> streams = new ArrayList<>();
        Set<String> usedNames = new HashSet<>();
        long totalBytes = 0;
        try (ZipOutputStream zip = archive
            ? new ZipOutputStream(new BufferedOutputStream(new FileOutputStream(bundle))) : null) {
            for (int index = 0; index < documents.length(); index++) {
                JSONObject document = index == 0 ? first : documents.getJSONObject(index);
                String markdown = document.optString("markdown", null);
                if (markdown == null) throw new JSONException("Markdown content is required");
                if (attachImages) {
                    share.hasMissingImages |= document.optBoolean("hasExternalImages");
                    int position = index;
                    markdown = share.prepareMarkdown(markdown, document.optJSONArray("imageRanges"), archive ? ASSETS : "",
                        relativeImage == null ? null : source -> relativeImage.apply(position, source));
                }
                byte[] bytes = MarkdownCodec.encode(markdown, options);
                String name = SharePreparation.uniqueShareFileName(
                    index == 0 ? firstName : SharePreparation.normalizeSuggestedMarkdownName(document.optString("suggestedName")),
                    usedNames);
                if (archive) {
                    zip.putNextEntry(new ZipEntry(name));
                    zip.write(bytes);
                    zip.closeEntry();
                } else {
                    streams.add(SharePreparation.writeShareCacheFile(context, directory, name, bytes));
                    totalBytes += bytes.length;
                }
            }
            for (File image : share.images.values()) {
                if (archive) {
                    zip.putNextEntry(new ZipEntry(ASSETS + image.getName()));
                    try (FileInputStream input = new FileInputStream(image)) {
                        byte[] buffer = new byte[8192];
                        int read;
                        while ((read = input.read(buffer)) != -1) zip.write(buffer, 0, read);
                    }
                    zip.closeEntry();
                } else {
                    streams.add(FileProvider.getUriForFile(context, context.getPackageName() + ".fileprovider", image));
                }
            }
        } catch (IOException | JSONException | DocumentReadException | RuntimeException ex) {
            discardStaging(directory, null);
            throw ex;
        }

        if (archive) {
            discardStaging(directory, bundle);
            return new MarkdownDelivery(SharePreparation.buildExportIntent(context, bundle, "application/zip"),
                bundle.length(), share);
        }

        boolean multiple = streams.size() > 1;
        Intent intent = new Intent(multiple ? Intent.ACTION_SEND_MULTIPLE : Intent.ACTION_SEND);
        intent.setType(share.images.isEmpty() ? "text/markdown" : "*/*");
        if (multiple) {
            intent.putParcelableArrayListExtra(Intent.EXTRA_STREAM, streams);
        } else {
            intent.putExtra(Intent.EXTRA_STREAM, streams.get(0));
        }
        intent.putExtra(Intent.EXTRA_TITLE, firstName);
        intent.putExtra(Intent.EXTRA_SUBJECT, firstName);
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        intent.setClipData(SharePreparation.buildShareClipData(context, firstName, streams));
        return new MarkdownDelivery(intent, totalBytes, share);
    }

    private static void discardStaging(File directory, File keep) {
        // This request's UUID directory never contains an original or an earlier share.
        File[] copies = directory.listFiles();
        if (copies != null) {
            for (File copy : copies) {
                if (!copy.equals(keep)) copy.delete();
            }
        }
        if (keep == null) directory.delete();
    }
}
