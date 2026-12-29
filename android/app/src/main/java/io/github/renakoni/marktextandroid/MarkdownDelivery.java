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
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Supplier;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

/** A single delivery owns its names, copies and read grants, even for delayed receivers. */
final class MarkdownDelivery {
    private static final String ASSETS = "assets/";

    static PreparedShare prepare(
        Context context, List<DeliveryDocument> documents, boolean attachImages,
        Supplier<Map<String, Uri>> linkedImages, boolean archive
    ) throws IOException, DocumentReadException {
        String firstName = SharePreparation.normalizeSuggestedMarkdownName(documents.get(0).getTitle());
        File directory = SharePreparation.createShareDirectory(context);
        File imports = new File(context.getFilesDir(), ImageFiles.IMPORTED_IMAGE_DIRECTORY);
        SharePreparation share = new SharePreparation(directory, imports);
        if (attachImages && linkedImages != null) {
            share.includeLinkedImages(context.getContentResolver(), linkedImages);
        }

        File bundle = null;
        if (archive) {
            String base = firstName.substring(0, firstName.lastIndexOf('.'));
            String title = documents.size() == 1 && !base.isEmpty() ? base : "Documents";
            bundle = new File(directory, SharePreparation.cacheName(title, ".zip"));
        }
        ArrayList<Uri> streams = new ArrayList<>();
        Set<String> usedNames = new HashSet<>();
        MarkdownWriteOptions options = new MarkdownWriteOptions("utf8", false);
        try (ZipOutputStream zip = archive
            ? new ZipOutputStream(new BufferedOutputStream(new FileOutputStream(bundle))) : null) {
            for (DeliveryDocument document : documents) {
                String markdown = document.getMarkdown();
                if (attachImages) {
                    markdown = share.prepareMarkdown(markdown, document.getImages(), archive ? ASSETS : "",
                        linkedImages == null ? null : document.getResolve());
                }
                byte[] bytes = MarkdownCodec.encode(markdown, options);
                String name = SharePreparation.uniqueShareFileName(
                    SharePreparation.normalizeSuggestedMarkdownName(document.getTitle()),
                    usedNames);
                if (archive) {
                    zip.putNextEntry(new ZipEntry(name));
                    zip.write(bytes);
                    zip.closeEntry();
                } else {
                    streams.add(SharePreparation.writeShareCacheFile(context, directory, name, bytes));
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
        } catch (IOException | DocumentReadException | RuntimeException ex) {
            discardStaging(directory, null);
            throw ex;
        }

        if (archive) {
            discardStaging(directory, bundle);
            return new PreparedShare(SharePreparation.buildExportIntent(context, bundle, "application/zip"),
                share.hasMissingImages);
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
        return new PreparedShare(intent, share.hasMissingImages);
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
