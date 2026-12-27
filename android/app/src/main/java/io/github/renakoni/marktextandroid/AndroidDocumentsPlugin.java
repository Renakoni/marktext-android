package io.github.renakoni.marktextandroid;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ComponentName;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.UriPermission;
import android.content.pm.PackageManager;
import android.content.pm.ProviderInfo;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.provider.DocumentsContract;
import android.provider.OpenableColumns;
import android.util.Base64;
import android.util.Log;
import androidx.activity.result.ActivityResult;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.DataInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

@CapacitorPlugin(name = "AndroidDocuments")
public class AndroidDocumentsPlugin extends Plugin {

    private static final String TAG = "MarkTextAndroid";
    private static final String CALLBACK_OPEN_MARKDOWN_DOCUMENT = "openMarkdownDocumentResult";
    private static final String CALLBACK_CREATE_MARKDOWN_DOCUMENT = "createMarkdownDocumentResult";
    private static final String PENDING_MARKDOWN_FILE = "pendingMarkdownFile";
    private static final String PENDING_MARKDOWN_BYTES = "pendingMarkdownBytes";
    private static final String CALLBACK_PICK_IMAGE_DOCUMENT = "pickImageDocumentResult";
    private static final String EVENT_OPEN_WITH_DOCUMENT = "openWithDocument";
    private static final String EVENT_SHARE_DOCUMENT = "shareDocument";
    static final String IMPORTED_IMAGE_DIRECTORY = "images";
    // Native mirror of the web-layer encoding settings. Cold-start intents
    // (ACTION_VIEW / ACTION_SEND) are read in load(), before the WebView has
    // booted and pushed settings through configureMarkdownSettings — without
    // the mirror those first reads would silently use the built-in defaults.
    private static final String MARKDOWN_SETTINGS_PREFS = "markdown_settings";
    private static final String PREF_DEFAULT_ENCODING = "defaultEncoding";
    private static final String PREF_AUTO_DETECT_ENCODING = "autoDetectEncoding";
    // Ledger of persisted SAF grants this plugin took, by kind — the proof
    // cleanupDocumentGrants needs before it may release one (#153).
    private static final String DOCUMENT_GRANTS_PREFS = "document_grants";
    private static final String PREF_GRANT_LEDGER = "ledger";
    // A cold-start intent can arrive before the WebView reads recents. Keep
    // new grants until a snapshot acknowledges them, even under quota pressure.
    private final Set<String> pendingDocumentUris = new HashSet<>();
    private String lastHandledIncomingIntentId = "";
    private String defaultMarkdownEncoding = "utf8";
    private boolean autoDetectMarkdownEncoding = true;
    private final CharsetSniffer markdownCharsetSniffer = new IcuCharsetSniffer();

    @Override
    public void load() {
        super.load();
        restorePersistedMarkdownSettings();
        Activity activity = getActivity();
        if (activity != null) {
            handleIncomingIntent(activity.getIntent());
        }
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        handleIncomingIntent(intent);
    }

    @PluginMethod
    public void configureMarkdownSettings(PluginCall call) {
        applyMarkdownSettingsFromCall(call);
        JSObject result = new JSObject();
        result.put("defaultEncoding", defaultMarkdownEncoding);
        result.put("autoDetectEncoding", autoDetectMarkdownEncoding);
        call.resolve(result);
    }

    @PluginMethod
    public void openMarkdownDocument(PluginCall call) {
        applyMarkdownSettingsFromCall(call);
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("*/*");
        intent.putExtra(
            Intent.EXTRA_MIME_TYPES,
            new String[] {
                "text/markdown",
                "text/x-markdown",
                "text/plain",
                "application/octet-stream"
            }
        );
        intent.addFlags(
            Intent.FLAG_GRANT_READ_URI_PERMISSION |
            Intent.FLAG_GRANT_WRITE_URI_PERMISSION |
            Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
        );

        try {
            startActivityForResult(call, intent, CALLBACK_OPEN_MARKDOWN_DOCUMENT);
        } catch (ActivityNotFoundException ex) {
            Log.e(TAG, "No Android document picker is available", ex);
            call.reject("No Android document picker is available", "DOCUMENT_PICKER_UNAVAILABLE", ex);
        }
    }

    @PluginMethod
    public void createMarkdownDocument(PluginCall call) {
        String markdown = call.getString("markdown", null);
        if (markdown == null) {
            call.reject("Markdown content is required", "INVALID_MARKDOWN");
            return;
        }

        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("text/markdown");
        intent.putExtra(
            Intent.EXTRA_MIME_TYPES,
            new String[] {
                "text/markdown",
                "text/x-markdown",
                "text/plain"
            }
        );
        intent.putExtra(Intent.EXTRA_TITLE, SharePreparation.normalizeSuggestedMarkdownName(call.getString("suggestedName", "")));
        intent.addFlags(
            Intent.FLAG_GRANT_READ_URI_PERMISSION |
            Intent.FLAG_GRANT_WRITE_URI_PERMISSION |
            Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
        );

        File pending = null;
        try {
            // Capacitor puts call options into the Activity state while the picker
            // is open. Keep only a reference to the exact bytes being saved.
            MarkdownWriteOptions options = getMarkdownWriteOptions(call);
            byte[] bytes = MarkdownCodec.encode(markdown, options);
            pending = File.createTempFile("create-markdown-", ".pending", getContext().getCacheDir());
            try (FileOutputStream output = new FileOutputStream(pending)) {
                output.write(bytes);
            }
            call.getData().remove("markdown");
            call.getData().put("encoding", options.encoding);
            call.getData().put(PENDING_MARKDOWN_FILE, pending.getName());
            call.getData().put(PENDING_MARKDOWN_BYTES, bytes.length);
            startActivityForResult(call, intent, CALLBACK_CREATE_MARKDOWN_DOCUMENT);
            pending = null; // The result callback owns the file now.
        } catch (DocumentReadException ex) {
            call.reject(ex.getMessage(), ex.code, ex);
        } catch (IOException ex) {
            call.reject("Failed to prepare Android document", "DOCUMENT_WRITE_FAILED", ex);
        } catch (ActivityNotFoundException ex) {
            Log.e(TAG, "No Android document creator is available", ex);
            call.reject("No Android document creator is available", "DOCUMENT_CREATOR_UNAVAILABLE", ex);
        } finally {
            if (pending != null) pending.delete();
        }
    }

    @PluginMethod
    public void shareMarkdownDocument(PluginCall call) {
        shareMarkdown(call, new org.json.JSONArray().put(call.getData()));
    }

    @PluginMethod
    public void shareMarkdownDocuments(PluginCall call) {
        shareMarkdown(call, call.getArray("documents"));
    }

    private void shareMarkdown(PluginCall call, org.json.JSONArray documents) {
        Activity activity = getActivity();
        if (activity == null) {
            call.reject("No Android activity is available for sharing", "SHARE_TARGET_UNAVAILABLE");
            return;
        }

        if (documents == null || documents.length() == 0) {
            call.reject("Markdown content is required", "INVALID_MARKDOWN");
            return;
        }

        MarkdownWriteOptions writeOptions = getMarkdownWriteOptions(call);
        try {
            File shareDirectory = SharePreparation.createShareDirectory(getContext());
            boolean attachImages = call.getBoolean("attachImages", true);
            SharePreparation share = new SharePreparation(shareDirectory, getImportedImageDirectoryFile());
            if (attachImages && call.getBoolean("attachLinkedImages", false)) {
                SharedPreferences prefs = getContext().getSharedPreferences(DOCUMENT_GRANTS_PREFS, Context.MODE_PRIVATE);
                share.includeLinkedImages(
                    getContext().getContentResolver(),
                    DocumentGrantPolicy.parseLedger(prefs.getString(PREF_GRANT_LEDGER, ""))
                );
            }
            ArrayList<Uri> streamUris = new ArrayList<>();
            Set<String> usedNames = new java.util.HashSet<>();
            long totalBytes = 0;
            String firstName = null;

            for (int index = 0; index < documents.length(); index++) {
                org.json.JSONObject document = documents.getJSONObject(index);
                String markdown = document.optString("markdown", null);
                if (markdown == null) {
                    call.reject("Markdown content is required", "INVALID_MARKDOWN");
                    return;
                }

                if (attachImages) {
                    markdown = share.prepareMarkdown(markdown, document.optJSONArray("imageRanges"));
                }
                byte[] bytes = MarkdownCodec.encode(markdown, writeOptions);
                String fileName = SharePreparation.uniqueShareFileName(
                    SharePreparation.normalizeSuggestedMarkdownName(document.optString("suggestedName", "")),
                    usedNames
                );
                if (firstName == null) {
                    firstName = fileName;
                }

                streamUris.add(SharePreparation.writeShareCacheFile(getContext(), shareDirectory, fileName, bytes));
                totalBytes += bytes.length;
            }

            // Keep all documents first and advertise each successfully staged image once.
            for (File image : share.images.values()) {
                streamUris.add(FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", image));
            }
            boolean sharesMultiple = streamUris.size() > 1;
            Intent shareIntent = new Intent(sharesMultiple ? Intent.ACTION_SEND_MULTIPLE : Intent.ACTION_SEND);
            shareIntent.setType(share.images.isEmpty() ? "text/markdown" : "*/*");
            if (sharesMultiple) {
                shareIntent.putParcelableArrayListExtra(Intent.EXTRA_STREAM, streamUris);
            } else {
                shareIntent.putExtra(Intent.EXTRA_STREAM, streamUris.get(0));
            }
            shareIntent.putExtra(Intent.EXTRA_TITLE, firstName);
            shareIntent.putExtra(Intent.EXTRA_SUBJECT, firstName);
            shareIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            shareIntent.setClipData(SharePreparation.buildShareClipData(getContext(), firstName, streamUris));

            Intent chooser = Intent.createChooser(shareIntent, "Share Markdown");
            chooser.putExtra(
                Intent.EXTRA_EXCLUDE_COMPONENTS,
                new ComponentName[] { new ComponentName(getContext(), MainActivity.class) }
            );
            chooser.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            activity.startActivity(chooser);

            JSObject result = new JSObject();
            result.put("displayName", firstName);
            result.put("mimeType", "text/markdown");
            result.put("bytes", totalBytes);
            result.put("imageCount", share.images.size());
            result.put("sharedFileCount", streamUris.size());
            Log.i(TAG, "Opened Android share sheet for " + documents.length() + " Markdown documents");
            call.resolve(result);
        } catch (org.json.JSONException ex) {
            Log.w(TAG, "Android share received malformed documents", ex);
            call.reject("Markdown content is required", "INVALID_MARKDOWN", ex);
        } catch (DocumentReadException ex) {
            Log.w(TAG, "Android share rejected: " + ex.getMessage());
            call.reject(ex.getMessage(), ex.code, ex);
        } catch (ActivityNotFoundException ex) {
            Log.w(TAG, "No Android share target is available", ex);
            call.reject("No Android share target is available", "SHARE_TARGET_UNAVAILABLE", ex);
        } catch (IOException | SecurityException ex) {
            Log.e(TAG, "Failed to prepare Markdown documents for sharing", ex);
            call.reject("Could not prepare Markdown documents for sharing", "SHARE_WRITE_FAILED", ex);
        }
    }

    @PluginMethod
    public void exportMarkdownPdf(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null) {
            call.reject("No Android activity is available for sharing", "SHARE_TARGET_UNAVAILABLE");
            return;
        }

        String html = call.getString("html", null);
        if (html == null || html.trim().length() == 0) {
            call.reject("Rendered document content is required", "PDF_EXPORT_FAILED");
            return;
        }

        String suggestedName = SharePreparation.normalizeSuggestedPdfName(call.getString("suggestedName", ""));
        File outputFile;
        try {
            File exportDirectory = SharePreparation.createPdfExportDirectory(getContext());
            outputFile = new File(exportDirectory, suggestedName);
            if (!SharePreparation.isFileInDirectory(outputFile, exportDirectory)) {
                throw new SecurityException("PDF export path escaped the expected directory");
            }
        } catch (IOException | SecurityException ex) {
            Log.e(TAG, "Failed to prepare PDF export directory", ex);
            call.reject("Could not prepare the PDF file for sharing", "PDF_WRITE_FAILED", ex);
            return;
        }

        final File pdfFile = outputFile;
        activity.runOnUiThread(() ->
            PdfExporter.export(activity, html, suggestedName, pdfFile, new PdfExporter.Callback() {
                @Override
                public void onSuccess() {
                    shareExport(call, activity, pdfFile, "application/pdf", "Share PDF", "PDF_WRITE_FAILED");
                }

                @Override
                public void onFailure(String code, String message) {
                    call.reject(message, code);
                }
            })
        );
    }

    @PluginMethod
    public void sharePng(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null) {
            call.reject("No Android activity is available for sharing", "SHARE_TARGET_UNAVAILABLE");
            return;
        }

        try {
            byte[] png = Base64.decode(call.getString("base64", ""), Base64.DEFAULT);
            File image = SharePreparation.writeSharePng(getContext(), png);
            shareExport(call, activity, image, "image/png", "Share image", "SHARE_WRITE_FAILED");
        } catch (IOException | IllegalArgumentException | SecurityException ex) {
            call.reject("Could not prepare the image for sharing", "SHARE_WRITE_FAILED", ex);
        }
    }

    private void shareExport(
        PluginCall call,
        Activity activity,
        File file,
        String mimeType,
        String title,
        String failureCode
    ) {
        String displayName = file.getName();
        try {
            Uri uri = FileProvider.getUriForFile(
                getContext(),
                getContext().getPackageName() + ".fileprovider",
                file
            );
            Intent shareIntent = new Intent(Intent.ACTION_SEND);
            shareIntent.setType(mimeType);
            shareIntent.putExtra(Intent.EXTRA_STREAM, uri);
            shareIntent.putExtra(Intent.EXTRA_TITLE, displayName);
            shareIntent.putExtra(Intent.EXTRA_SUBJECT, displayName);
            shareIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            ArrayList<Uri> streamUris = new ArrayList<>();
            streamUris.add(uri);
            shareIntent.setClipData(SharePreparation.buildShareClipData(getContext(), displayName, streamUris));

            Intent chooser = Intent.createChooser(shareIntent, title);
            chooser.putExtra(
                Intent.EXTRA_EXCLUDE_COMPONENTS,
                new ComponentName[] { new ComponentName(getContext(), MainActivity.class) }
            );
            chooser.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            activity.startActivity(chooser);

            JSObject result = new JSObject();
            result.put("displayName", displayName);
            result.put("mimeType", mimeType);
            result.put("bytes", file.length());
            Log.i(
                TAG,
                "Opened Android share sheet for export: " +
                safeForLog(displayName) +
                ", bytes=" +
                file.length()
            );
            call.resolve(result);
        } catch (ActivityNotFoundException ex) {
            Log.w(TAG, "No Android share target is available", ex);
            call.reject("No Android share target is available", "SHARE_TARGET_UNAVAILABLE", ex);
        } catch (RuntimeException ex) {
            Log.e(TAG, "Failed to share export", ex);
            call.reject("Could not prepare the file for sharing", failureCode, ex);
        }
    }

    @PluginMethod
    public void renameMarkdownDocument(PluginCall call) {
        String sourceUri = call.getString("sourceUri", "");
        Uri uri = parseContentUri(sourceUri);
        if (uri == null) {
            call.reject("A valid content URI is required", "INVALID_SOURCE_URI");
            return;
        }

        String rawName = call.getString("newName", "");
        if (rawName == null || rawName.trim().length() == 0) {
            call.reject("A document name is required", "INVALID_DOCUMENT_NAME");
            return;
        }
        String newName = SharePreparation.normalizeSuggestedMarkdownName(rawName);

        try {
            if (!DocumentsContract.isDocumentUri(getContext(), uri)) {
                call.reject(
                    "This Android document cannot be renamed",
                    "DOCUMENT_RENAME_UNSUPPORTED"
                );
                return;
            }

            Integer flags = getDocumentFlags(uri);
            if (flags == null || (flags & DocumentsContract.Document.FLAG_SUPPORTS_RENAME) == 0) {
                call.reject(
                    "This Android storage provider does not support renaming",
                    "DOCUMENT_RENAME_UNSUPPORTED"
                );
                return;
            }

            Uri renamedUri = DocumentsContract.renameDocument(
                getContext().getContentResolver(),
                uri,
                newName
            );
            if (renamedUri == null) {
                call.reject("Could not rename this Android document", "DOCUMENT_RENAME_FAILED");
                return;
            }

            // A rename may migrate only a read grant to the new URI.
            int modes = hasUriPermission(renamedUri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
                ? Intent.FLAG_GRANT_READ_URI_PERMISSION : 0;
            if (hasUriPermission(renamedUri, Intent.FLAG_GRANT_WRITE_URI_PERMISSION)) {
                modes |= Intent.FLAG_GRANT_WRITE_URI_PERMISSION;
            }
            persistDocumentPermissions(renamedUri, modes);
            JSObject result = documentMetadata(renamedUri, getDisplayName(renamedUri));
            putDocumentAccess(result, renamedUri, true);
            Log.i(TAG, "Renamed Android document to: " + safeForLog(result.getString("displayName")));
            call.resolve(result);
        } catch (FileNotFoundException ex) {
            Log.w(TAG, "Android document no longer exists", ex);
            call.reject("This Android document was moved or deleted", "DOCUMENT_NOT_FOUND", ex);
        } catch (SecurityException ex) {
            Log.w(TAG, "Android document rename permission is no longer available", ex);
            call.reject("Android document permission is no longer available", "DOCUMENT_PERMISSION_LOST", ex);
        } catch (UnsupportedOperationException ex) {
            Log.w(TAG, "Android storage provider does not support renaming", ex);
            call.reject(
                "This Android storage provider does not support renaming",
                "DOCUMENT_RENAME_UNSUPPORTED",
                ex
            );
        } catch (RuntimeException ex) {
            // Storage providers surface arbitrary runtime failures through
            // ContentResolver.call; keep them as a rename failure instead of
            // crashing the WebView bridge.
            Log.e(TAG, "Failed to rename Android document", ex);
            call.reject("Could not rename this Android document", "DOCUMENT_RENAME_FAILED", ex);
        }
    }

    @PluginMethod
    public void getImportedImageDirectory(PluginCall call) {
        JSObject result = new JSObject();
        result.put("fileUri", getFileUri(getImportedImageDirectoryFile()));
        call.resolve(result);
    }

    @PluginMethod
    public void getImportedImageStorageStats(PluginCall call) {
        ImportedImageStorage.Stats stats = ImportedImageStorage.inspect(getImportedImageDirectoryFile());
        JSObject result = new JSObject();
        result.put("fileCount", stats.fileCount);
        result.put("bytes", stats.bytes);
        call.resolve(result);
    }

    @PluginMethod
    public void cleanupImportedImages(PluginCall call) {
        Set<String> referencedFileNames = cleanupReferences(call.getArray("referencedFileNames"), false);
        Set<String> managedFileNames = cleanupReferences(call.getArray("managedFileNames"), false);
        if (referencedFileNames == null || managedFileNames == null) {
            call.reject("Invalid imported image cleanup metadata", "INVALID_IMAGE_REFERENCES");
            return;
        }
        ImportedImageStorage.CleanupResult cleanup = ImportedImageStorage.cleanup(
            getImportedImageDirectoryFile(),
            referencedFileNames,
            managedFileNames
        );
        JSObject result = new JSObject();
        result.put("fileCount", cleanup.stats.fileCount);
        result.put("bytes", cleanup.stats.bytes);
        result.put("removedFileCount", cleanup.removedFileCount);
        result.put("removedBytes", cleanup.removedBytes);
        result.put("failedFileCount", cleanup.failedFileCount);
        call.resolve(result);
    }

    // Never coerce or drop a damaged item in a destructive request. An
    // explicitly empty array, in contrast, is a valid reference set.
    private Set<String> cleanupReferences(JSArray values, boolean documentUris) {
        if (values == null) return null;
        Set<String> references = new HashSet<>();
        for (int index = 0; index < values.length(); index++) {
            Object item = values.opt(index);
            if (!(item instanceof String)) return null;
            String value = (String) item;
            if (value.isEmpty() || !value.equals(value.trim())) return null;
            if (documentUris ? parseContentUri(value) == null
                : value.contains("/") || value.contains("\\") || value.equals(".") || value.equals("..")) {
                return null;
            }
            references.add(value);
        }
        return references;
    }

    @PluginMethod
    public void cleanupDocumentGrants(PluginCall call) {
        Set<String> referencedUris = cleanupReferences(call.getArray("referencedUris"), true);
        if (referencedUris == null) {
            call.reject("Invalid document grant references", "INVALID_GRANT_REFERENCES");
            return;
        }
        int releasedGrantCount = 0;
        int failedReleaseCount = 0;
        int remainingGrantCount;
        synchronized (this) {
            ContentResolver resolver = getContext().getContentResolver();
            Map<String, UriPermission> persistedGrants = new LinkedHashMap<>();
            for (UriPermission permission : resolver.getPersistedUriPermissions()) {
                persistedGrants.put(permission.getUri().toString(), permission);
            }

            SharedPreferences prefs = getContext()
                .getSharedPreferences(DOCUMENT_GRANTS_PREFS, Context.MODE_PRIVATE);
            Map<String, DocumentGrantPolicy.Entry> ledger =
                DocumentGrantPolicy.parseCompleteLedger(prefs.getString(PREF_GRANT_LEDGER, ""));
            if (ledger == null) {
                call.reject("Document grant ledger is incomplete", "INVALID_GRANT_LEDGER");
                return;
            }
            pendingDocumentUris.removeAll(referencedUris);
            referencedUris.addAll(pendingDocumentUris);
            DocumentGrantPolicy.Decision decision = DocumentGrantPolicy.decide(
                persistedGrants.keySet(),
                ledger,
                referencedUris,
                System.currentTimeMillis()
            );

            for (String uri : decision.releaseUris) {
                UriPermission permission = persistedGrants.get(uri);
                int grantFlags =
                    (permission.isReadPermission() ? Intent.FLAG_GRANT_READ_URI_PERMISSION : 0)
                    | (permission.isWritePermission() ? Intent.FLAG_GRANT_WRITE_URI_PERMISSION : 0);
                try {
                    resolver.releasePersistableUriPermission(permission.getUri(), grantFlags);
                    releasedGrantCount += 1;
                } catch (RuntimeException ex) {
                    // The grant survived; restore its ledger entry so a later
                    // cleanup retries instead of orphaning it as unmanaged.
                    decision.nextLedger.put(uri, ledger.get(uri));
                    failedReleaseCount += 1;
                    Log.w(TAG, "Could not release Android document URI permission", ex);
                }
            }

            prefs
                .edit()
                .putString(PREF_GRANT_LEDGER, DocumentGrantPolicy.serializeLedger(decision.nextLedger))
                .apply();
            remainingGrantCount = persistedGrants.size() - releasedGrantCount;
        }

        if (releasedGrantCount > 0 || failedReleaseCount > 0) {
            Log.i(
                TAG,
                "Document grant cleanup released " + releasedGrantCount
                    + " grant(s), failed " + failedReleaseCount
                    + ", remaining " + remainingGrantCount
            );
        }
        JSObject result = new JSObject();
        result.put("grantCount", remainingGrantCount);
        result.put("releasedGrantCount", releasedGrantCount);
        result.put("failedReleaseCount", failedReleaseCount);
        call.resolve(result);
    }

    @PluginMethod
    public void pickImageDocument(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("image/*");
        intent.putExtra(
            Intent.EXTRA_MIME_TYPES,
            new String[] {
                "image/jpeg",
                "image/png",
                "image/gif",
                "image/webp",
                "image/svg+xml"
            }
        );
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);

        try {
            startActivityForResult(call, intent, CALLBACK_PICK_IMAGE_DOCUMENT);
        } catch (ActivityNotFoundException ex) {
            Log.e(TAG, "No Android image picker is available", ex);
            call.reject("No Android image picker is available", "IMAGE_PICKER_UNAVAILABLE", ex);
        }
    }

    @PluginMethod
    public void readMarkdownDocument(PluginCall call) {
        applyMarkdownSettingsFromCall(call);
        String sourceUri = call.getString("sourceUri", "");
        Uri uri = parseContentUri(sourceUri);
        if (uri == null) {
            call.reject("A valid content URI is required", "INVALID_SOURCE_URI");
            return;
        }

        try {
            JSObject result = buildDocumentResult(uri);
            putDocumentAccess(result, uri, false);
            Log.i(TAG, "Read Android document: " + safeForLog(result.getString("displayName")));
            call.resolve(result);
        } catch (DocumentReadException ex) {
            Log.w(TAG, "Android document read rejected: " + ex.getMessage());
            call.reject(ex.getMessage(), ex.code, ex);
        } catch (FileNotFoundException ex) {
            Log.w(TAG, "Android document no longer exists", ex);
            call.reject("This Android document was moved or deleted", "DOCUMENT_NOT_FOUND", ex);
        } catch (SecurityException ex) {
            Log.w(TAG, "Android document read permission is no longer available", ex);
            call.reject("Android document permission is no longer available", "DOCUMENT_PERMISSION_LOST", ex);
        } catch (IOException | RuntimeException ex) {
            Log.e(TAG, "Failed to read Android document", ex);
            call.reject("Failed to read Android document", "DOCUMENT_READ_FAILED", ex);
        }
    }

    @PluginMethod
    public void writeMarkdownDocument(PluginCall call) {
        String sourceUri = call.getString("sourceUri", "");
        String markdown = call.getString("markdown", null);
        Uri uri = parseContentUri(sourceUri);
        if (uri == null) {
            call.reject("A valid content URI is required", "INVALID_SOURCE_URI");
            return;
        }
        if (markdown == null) {
            call.reject("Markdown content is required", "INVALID_MARKDOWN");
            return;
        }

        try {
            JSObject result = writeDocumentResult(uri, markdown, getMarkdownWriteOptions(call));
            Log.i(TAG, "Wrote Android document: " + safeForLog(result.getString("displayName")));
            call.resolve(result);
        } catch (DocumentReadException ex) {
            Log.w(TAG, "Android document write rejected: " + ex.getMessage());
            call.reject(ex.getMessage(), ex.code, ex);
        } catch (FileNotFoundException ex) {
            Log.w(TAG, "Android document no longer exists", ex);
            call.reject("This Android document was moved or deleted", "DOCUMENT_NOT_FOUND", ex);
        } catch (SecurityException ex) {
            Log.w(TAG, "Android document write permission is no longer available", ex);
            call.reject("Android document permission is no longer available", "DOCUMENT_PERMISSION_LOST", ex);
        } catch (IOException | RuntimeException ex) {
            Log.e(TAG, "Failed to write Android document", ex);
            call.reject("Failed to write Android document", "DOCUMENT_WRITE_FAILED", ex);
        }
    }

    private void handleIncomingIntent(Intent intent) {
        if (intent == null || !IncomingIntentParser.isIncomingAction(intent.getAction())) {
            return;
        }

        if (!markIncomingIntentForHandling(intent)) {
            return;
        }

        IncomingIntentParser.Result result = IncomingIntentParser.parse(intent);
        switch (result.kind) {
            case OPEN_WITH_DOCUMENT:
                emitOpenWithDocument(result.uri, intent);
                return;
            case SHARE_STREAM:
                emitSharedStream(result.uri, intent);
                return;
            case SHARE_TEXT:
                emitSharedText(result.text, result.mimeType, result.rawTitle);
                return;
            case REJECTED_OPEN_WITH:
                notifyOpenWithRejected(result.code, result.message);
                return;
            case REJECTED_SHARE:
                notifyShareRejected(result.code, result.message);
                return;
            default:
        }
    }

    private boolean markIncomingIntentForHandling(Intent intent) {
        String intentId = intent.getAction() + ":" + System.identityHashCode(intent);
        if (intentId.equals(lastHandledIncomingIntentId)) {
            Log.d(TAG, "Ignored duplicate Android incoming intent: " + safeForLog(intent.getAction()));
            return false;
        }

        lastHandledIncomingIntentId = intentId;
        return true;
    }

    private void emitOpenWithDocument(Uri uri, Intent intent) {
        try {
            JSObject document = buildOpenWithDocumentResult(uri, intent);
            acceptDocumentGrant(document, uri, intent);
            JSObject event = new JSObject();
            event.put("document", document);
            event.put("source", "open-with");
            Log.i(TAG, "Received Android open-with Markdown document: " + safeForLog(document.getString("displayName")));
            notifyListeners(EVENT_OPEN_WITH_DOCUMENT, event, true);
        } catch (DocumentReadException ex) {
            Log.w(TAG, "Android open-with document rejected: " + ex.getMessage());
            notifyOpenWithRejected(ex.code, ex.getMessage());
        } catch (FileNotFoundException ex) {
            Log.w(TAG, "Android open-with document no longer exists", ex);
            notifyOpenWithRejected("DOCUMENT_NOT_FOUND", "This Android document was moved or deleted");
        } catch (SecurityException ex) {
            Log.w(TAG, "Android open-with document permission is not available", ex);
            notifyOpenWithRejected("DOCUMENT_PERMISSION_LOST", "Android document permission is no longer available");
        } catch (IOException | RuntimeException ex) {
            Log.e(TAG, "Failed to open Android open-with document", ex);
            notifyOpenWithRejected("DOCUMENT_READ_FAILED", "Failed to read Android document");
        }
    }
    private void emitSharedStream(Uri uri, Intent intent) {
        try {
            JSObject document = buildSharedStreamDocumentResult(uri, intent);
            acceptDocumentGrant(document, uri, intent);
            JSObject event = new JSObject();
            event.put("document", document);
            event.put("source", "share");
            Log.i(TAG, "Received Android shared Markdown file: " + safeForLog(document.getString("displayName")));
            notifyListeners(EVENT_SHARE_DOCUMENT, event, true);
        } catch (DocumentReadException ex) {
            Log.w(TAG, "Android shared document rejected: " + ex.getMessage());
            notifyShareRejected(ex.code, ex.getMessage());
        } catch (FileNotFoundException ex) {
            Log.w(TAG, "Android shared document no longer exists", ex);
            notifyShareRejected("DOCUMENT_NOT_FOUND", "This Android document was moved or deleted");
        } catch (SecurityException ex) {
            Log.w(TAG, "Android shared document permission is not available", ex);
            notifyShareRejected("DOCUMENT_PERMISSION_LOST", "Android document permission is no longer available");
        } catch (IOException | RuntimeException ex) {
            Log.e(TAG, "Failed to open Android shared document", ex);
            notifyShareRejected("DOCUMENT_READ_FAILED", "Failed to read Android document");
        }
    }

    private void emitSharedText(String markdown, String mimeType, String rawTitle) {
        // The parser already gated the MIME type and validated the byte size.
        String displayName = SharePreparation.normalizeSuggestedMarkdownName(rawTitle);
        JSObject document = new JSObject();
        document.put("canceled", false);
        document.put("sourceUri", JSObject.NULL);
        document.put("displayName", displayName);
        document.put("providerName", "Android share");
        document.put("pathHint", displayName);
        document.put("mimeType", mimeType.length() > 0 ? mimeType : "text/plain");
        document.put("markdown", markdown);
        putMarkdownEncodingMetadata(document, defaultMarkdownEncoding, false);
        document.put("canWrite", false);
        document.put("persisted", false);
        document.put("shareKind", "text");

        JSObject event = new JSObject();
        event.put("document", document);
        event.put("source", "share");
        Log.i(TAG, "Received Android shared Markdown text: " + safeForLog(displayName));
        notifyListeners(EVENT_SHARE_DOCUMENT, event, true);
    }

    @ActivityCallback
    void createMarkdownDocumentResult(PluginCall call, ActivityResult result) {
        if (call == null) {
            Log.w(TAG, "Missing plugin call for Android document create result");
            return;
        }

        String name = call.getString(PENDING_MARKDOWN_FILE, "");
        if (!name.startsWith("create-markdown-") || !name.equals(new File(name).getName())) {
            call.reject("Missing pending Android document", "DOCUMENT_WRITE_FAILED");
            return;
        }
        File pending = new File(getContext().getCacheDir(), name);
        try {
            Intent data = result.getData();
            if (result.getResultCode() != Activity.RESULT_OK || data == null) {
                call.resolve(new JSObject().put("canceled", true));
                return;
            }
            Uri uri = pickerUri(call, data, "DOCUMENT_URI_MISSING");
            if (uri == null) return;
            byte[] bytes = new byte[call.getInt(PENDING_MARKDOWN_BYTES)];
            try (DataInputStream input = new DataInputStream(new FileInputStream(pending))) {
                input.readFully(bytes);
            }
            JSObject document = createDocumentResult(uri, bytes, getMarkdownWriteOptions(call));
            acceptDocumentGrant(document, uri, data);
            Log.i(TAG, "Created Android document: " + safeForLog(document.getString("displayName")));
            call.resolve(document);
        } catch (SecurityException ex) {
            Log.e(TAG, "Missing write permission for created Android document", ex);
            call.reject("Missing write permission for Android document", "DOCUMENT_WRITE_PERMISSION_MISSING", ex);
        } catch (IOException | RuntimeException ex) {
            Log.e(TAG, "Failed to create Android document", ex);
            call.reject("Failed to create Android document", "DOCUMENT_WRITE_FAILED", ex);
        } finally {
            pending.delete();
        }
    }

    @ActivityCallback
    void openMarkdownDocumentResult(PluginCall call, ActivityResult result) {
        if (call == null) {
            Log.w(TAG, "Missing plugin call for Android document picker result");
            return;
        }

        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            JSObject canceled = new JSObject();
            canceled.put("canceled", true);
            call.resolve(canceled);
            return;
        }

        Intent data = result.getData();
        Uri uri = pickerUri(call, data, "DOCUMENT_URI_MISSING");
        if (uri == null) return;

        try {
            JSObject document = buildDocumentResult(uri);
            acceptDocumentGrant(document, uri, data);
            Log.i(TAG, "Opened Android document: " + safeForLog(document.getString("displayName")));
            call.resolve(document);
        } catch (DocumentReadException ex) {
            Log.w(TAG, "Android document open rejected: " + ex.getMessage());
            call.reject(ex.getMessage(), ex.code, ex);
        } catch (FileNotFoundException ex) {
            Log.w(TAG, "Android document no longer exists", ex);
            call.reject("This Android document was moved or deleted", "DOCUMENT_NOT_FOUND", ex);
        } catch (SecurityException ex) {
            Log.w(TAG, "Android document read permission is no longer available", ex);
            call.reject("Android document permission is no longer available", "DOCUMENT_PERMISSION_LOST", ex);
        } catch (IOException | RuntimeException ex) {
            Log.e(TAG, "Failed to open Android document", ex);
            call.reject("Failed to open Android document", "DOCUMENT_READ_FAILED", ex);
        }
    }

    @ActivityCallback
    void pickImageDocumentResult(PluginCall call, ActivityResult result) {
        if (call == null) {
            Log.w(TAG, "Missing plugin call for Android image picker result");
            return;
        }

        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            JSObject canceled = new JSObject();
            canceled.put("canceled", true);
            call.resolve(canceled);
            return;
        }

        Intent data = result.getData();
        Uri uri = pickerUri(call, data, "IMAGE_URI_MISSING");
        if (uri == null) return;

        try {
            boolean copyImage = call.getBoolean("copyImage", true);
            JSObject image = copyImage ? importImageResult(uri, data) : linkedImageResult(uri, data);
            Log.i(TAG, "Imported Android image: " + safeForLog(image.getString("displayName")));
            call.resolve(image);
        } catch (DocumentReadException ex) {
            Log.w(TAG, "Android image import rejected: " + ex.getMessage());
            call.reject(ex.getMessage(), ex.code, ex);
        } catch (FileNotFoundException ex) {
            Log.w(TAG, "Android image no longer exists", ex);
            call.reject("This Android image was moved or deleted", "IMAGE_NOT_FOUND", ex);
        } catch (SecurityException ex) {
            Log.w(TAG, "Android image read permission is no longer available", ex);
            call.reject("Android image permission is no longer available", "IMAGE_PERMISSION_LOST", ex);
        } catch (IOException | RuntimeException ex) {
            Log.e(TAG, "Failed to import Android image", ex);
            call.reject("Failed to import Android image", "IMAGE_IMPORT_FAILED", ex);
        }
    }

    private JSObject buildDocumentResult(Uri uri) throws IOException, DocumentReadException {
        String displayName = getDisplayName(uri);
        String mimeType = getMimeType(uri);
        if (!IncomingIntentParser.isMarkdownCandidate(displayName, mimeType)) {
            throw new DocumentReadException(
                "UNSUPPORTED_DOCUMENT",
                "Choose a Markdown or plain text document"
            );
        }

        return readDocumentContent(uri, displayName, mimeType);
    }

    private JSObject documentMetadata(Uri uri, String displayName) {
        JSObject result = new JSObject();
        result.put("sourceUri", uri.toString());
        result.put("displayName", displayName);
        result.put("providerName", getProviderName(uri));
        result.put("pathHint", displayName);
        return result;
    }

    private JSObject readDocumentContent(Uri uri, String displayName, String mimeType)
        throws IOException, DocumentReadException {
        DecodedMarkdown decoded = readText(uri);
        JSObject result = documentMetadata(uri, displayName);
        result.put("canceled", false);
        result.put("mimeType", mimeType);
        result.put("markdown", decoded.markdown);
        putMarkdownEncodingMetadata(result, decoded);
        return result;
    }

    private void acceptDocumentGrant(JSObject result, Uri uri, Intent data) {
        if ((data.getFlags() & Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION) != 0) {
            persistDocumentPermissions(uri, data.getFlags());
        }
        putDocumentAccess(result, uri, true);
    }

    private void putDocumentAccess(JSObject result, Uri uri, boolean incoming) {
        // A transient write grant and durable read access are independent.
        boolean persisted = false;
        boolean writable = false;
        synchronized (this) {
            for (UriPermission permission : getContext().getContentResolver().getPersistedUriPermissions()) {
                if (uri.equals(permission.getUri())) {
                    persisted = permission.isReadPermission();
                    writable = permission.isWritePermission();
                    break;
                }
            }
            if (incoming && persisted) pendingDocumentUris.add(uri.toString());
        }
        result.put("persisted", persisted);
        result.put("canWrite", (writable || hasUriPermission(uri, Intent.FLAG_GRANT_WRITE_URI_PERMISSION))
            && supportsWrite(uri));
    }

    private boolean hasUriPermission(Uri uri, int mode) {
        return getContext().checkUriPermission(uri, android.os.Process.myPid(), android.os.Process.myUid(), mode)
            == PackageManager.PERMISSION_GRANTED;
    }

    private JSObject importImageResult(Uri uri, Intent grantIntent) throws IOException, DocumentReadException {
        String mimeType = getMimeType(uri, grantIntent);
        String displayName = normalizeImageDisplayName(getDisplayName(uri), mimeType);
        if (!isSupportedImage(displayName, mimeType)) {
            throw new DocumentReadException(
                "UNSUPPORTED_IMAGE",
                "Choose a JPEG, PNG, GIF, WebP, or SVG image"
            );
        }

        File outputDirectory = getImportedImageDirectoryFile();
        if (!outputDirectory.exists() && !outputDirectory.mkdirs()) {
            throw new IOException("Could not create image import directory");
        }

        File outputFile = new File(outputDirectory, createStoredImageName(displayName, mimeType));
        long bytes = copyImage(getContext().getContentResolver(), uri, outputFile);
        JSObject result = new JSObject();
        result.put("canceled", false);
        result.put("sourceUri", uri.toString());
        result.put("displayName", displayName);
        result.put("mimeType", mimeType);
        result.put("markdownSrc", "marktext-image://local/" + Uri.encode(outputFile.getName()));
        result.put("fileUri", getFileUri(outputFile));
        result.put("bytes", bytes);
        return result;
    }

    private JSObject linkedImageResult(Uri uri, Intent grantIntent) throws IOException, DocumentReadException {
        String mimeType = getMimeType(uri, grantIntent);
        String displayName = normalizeImageDisplayName(getDisplayName(uri), mimeType);
        if (!isSupportedImage(displayName, mimeType)) {
            throw new DocumentReadException(
                "UNSUPPORTED_IMAGE",
                "Choose a JPEG, PNG, GIF, WebP, or SVG image"
            );
        }

        // A linked image has no private copy. Do not insert a link that
        // will stop working as soon as the picker's temporary grant expires.
        synchronized (this) {
            getContext().getContentResolver().takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
            recordGrantTaken(uri, DocumentGrantPolicy.Kind.IMAGE);
        }

        JSObject result = new JSObject();
        result.put("canceled", false);
        result.put("sourceUri", uri.toString());
        result.put("displayName", displayName);
        result.put("mimeType", mimeType);
        result.put("markdownSrc", "marktext-image://android/" + Uri.encode(uri.toString()));
        result.put("fileUri", uri.toString());
        result.put("bytes", 0);
        return result;
    }

    private JSObject buildOpenWithDocumentResult(Uri uri, Intent grantIntent) throws IOException, DocumentReadException {
        String displayName = getDisplayName(uri);
        String mimeType = getMimeType(uri, grantIntent);
        if (!IncomingIntentParser.isOpenWithMarkdownCandidate(uri, displayName, mimeType)) {
            throw new DocumentReadException(
                "UNSUPPORTED_OPEN_WITH_DOCUMENT",
                "Open a Markdown document"
            );
        }

        return readDocumentContent(uri, displayName, mimeType);
    }

    private JSObject buildSharedStreamDocumentResult(Uri uri, Intent grantIntent) throws IOException, DocumentReadException {
        String displayName = getDisplayName(uri);
        String mimeType = getMimeType(uri, grantIntent);
        if (!IncomingIntentParser.isSharedStreamMarkdownCandidate(uri, displayName, mimeType)) {
            throw new DocumentReadException(
                "UNSUPPORTED_SHARE_DOCUMENT",
                "Share a Markdown file"
            );
        }

        JSObject result = readDocumentContent(uri, displayName, mimeType);
        result.put("shareKind", "stream");
        return result;
    }

    private JSObject createDocumentResult(
        Uri uri,
        byte[] bytes,
        MarkdownWriteOptions writeOptions
    ) throws IOException {
        if (!supportsWrite(uri)) throw new SecurityException("This document is read only");
        JSObject result = documentMetadata(uri, getDisplayName(uri));
        result.put("canceled", false);
        result.put("mimeType", getMimeType(uri));
        putMarkdownEncodingMetadata(result, writeOptions.encoding, writeOptions.writeBom);
        writeText(uri, bytes, false);
        return result;
    }

    private JSObject writeDocumentResult(
        Uri uri,
        String markdown,
        MarkdownWriteOptions writeOptions
    ) throws IOException, DocumentReadException {
        String displayName = getDisplayName(uri);
        String mimeType = getMimeType(uri);
        if (!IncomingIntentParser.isMarkdownCandidate(displayName, mimeType)) {
            throw new DocumentReadException(
                "UNSUPPORTED_DOCUMENT",
                "Choose a Markdown or plain text document"
            );
        }

        if (!supportsWrite(uri)) {
            throw new DocumentReadException("DOCUMENT_WRITE_PERMISSION_MISSING", "This document is read only");
        }
        byte[] bytes = MarkdownCodec.encode(markdown, writeOptions);
        JSObject result = documentMetadata(uri, displayName);
        result.put("mimeType", mimeType);
        putMarkdownEncodingMetadata(result, writeOptions.encoding, writeOptions.writeBom);
        writeText(uri, bytes, true);
        putDocumentAccess(result, uri, false);
        return result;
    }

    private Uri pickerUri(PluginCall call, Intent data, String missingCode) {
        Uri uri = data.getData();
        if (uri == null) {
            call.reject("Android picker returned no URI", missingCode);
        } else if (parseContentUri(uri.toString()) == null) {
            call.reject("A valid content URI is required", "INVALID_SOURCE_URI");
            return null;
        }
        return uri;
    }
    private Uri parseContentUri(String value) {
        if (value == null || value.length() == 0) {
            return null;
        }

        Uri uri = Uri.parse(value);
        if (!"content".equals(uri.getScheme()) || uri.getAuthority() == null || uri.getAuthority().isEmpty()
            || value.indexOf('\r') >= 0 || value.indexOf('\n') >= 0) {
            return null;
        }
        return uri;
    }

    private boolean supportsWrite(Uri uri) {
        Integer flags = getDocumentFlags(uri);
        // Plain content providers do not have a DocumentsContract flags column.
        return flags != null
            ? (flags & DocumentsContract.Document.FLAG_SUPPORTS_WRITE) != 0
            : !DocumentsContract.isDocumentUri(getContext(), uri);
    }

    private Integer getDocumentFlags(Uri uri) {
        String column = DocumentsContract.Document.COLUMN_FLAGS;
        try (Cursor cursor = getContext().getContentResolver().query(uri, new String[] { column }, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) {
                int index = cursor.getColumnIndex(column);
                if (index >= 0 && !cursor.isNull(index)) return cursor.getInt(index);
            }
        } catch (RuntimeException ignored) {
            // Some non-document providers reject unknown columns.
        }
        return null;
    }
    private File getImportedImageDirectoryFile() {
        return new File(getContext().getFilesDir(), IMPORTED_IMAGE_DIRECTORY);
    }

    private String getFileUri(File file) {
        return "file://" + file.getAbsolutePath();
    }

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
                Log.w(TAG, "Could not delete incomplete imported image: " + safeForLog(outputFile.getName()));
            }
        }
    }

    private synchronized void persistDocumentPermissions(Uri uri, int intentFlags) {
        // Rebuild the mask from the two allowed constants instead of masking the
        // raw Intent flags; lint's WrongConstant check cannot narrow a bitwise-and
        // of the broader @Intent.Flags value down to the persistable grant set.
        int grantFlags = 0;
        if ((intentFlags & Intent.FLAG_GRANT_READ_URI_PERMISSION) != 0) {
            grantFlags |= Intent.FLAG_GRANT_READ_URI_PERMISSION;
        }
        if ((intentFlags & Intent.FLAG_GRANT_WRITE_URI_PERMISSION) != 0) {
            grantFlags |= Intent.FLAG_GRANT_WRITE_URI_PERMISSION;
        }
        if (grantFlags == 0) {
            return;
        }

        try {
            getContext().getContentResolver().takePersistableUriPermission(uri, grantFlags);
            recordGrantTaken(uri, DocumentGrantPolicy.Kind.DOCUMENT);
        } catch (SecurityException ex) {
            if (grantFlags == (Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION)) {
                persistDocumentPermissions(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
            } else {
                Log.w(TAG, "Could not persist Android document URI permission", ex);
            }
        }
    }

    private void recordGrantTaken(Uri uri, DocumentGrantPolicy.Kind grantKind) {
        SharedPreferences prefs = getContext()
            .getSharedPreferences(DOCUMENT_GRANTS_PREFS, Context.MODE_PRIVATE);
        Map<String, DocumentGrantPolicy.Entry> ledger =
            DocumentGrantPolicy.parseCompleteLedger(prefs.getString(PREF_GRANT_LEDGER, ""));
        if (ledger == null) return;
        DocumentGrantPolicy.recordTaken(ledger, uri.toString(), grantKind, System.currentTimeMillis());
        if (grantKind == DocumentGrantPolicy.Kind.DOCUMENT) {
            pendingDocumentUris.add(uri.toString());
        }
        prefs
            .edit()
            .putString(PREF_GRANT_LEDGER, DocumentGrantPolicy.serializeLedger(ledger))
            .apply();
    }

    private void writeText(Uri uri, byte[] bytes, boolean protectExisting) throws IOException {
        SafeDocumentWriter.write(
            new ContentResolverDocumentIo(getContext().getContentResolver(), uri),
            bytes,
            protectExisting);
    }

    private DecodedMarkdown readText(Uri uri) throws IOException, DocumentReadException {
        return MarkdownCodec.decode(
            new ContentResolverDocumentIo(getContext().getContentResolver(), uri).readBytes(),
            defaultMarkdownEncoding,
            autoDetectMarkdownEncoding,
            markdownCharsetSniffer
        );
    }

    private void applyMarkdownSettingsFromCall(PluginCall call) {
        String nextEncoding = MarkdownCodec.normalizeEncoding(call.getString("defaultEncoding", defaultMarkdownEncoding));
        boolean nextAutoDetect = call.getBoolean("autoDetectEncoding", autoDetectMarkdownEncoding);
        boolean changed = !nextEncoding.equals(defaultMarkdownEncoding)
            || nextAutoDetect != autoDetectMarkdownEncoding;
        defaultMarkdownEncoding = nextEncoding;
        autoDetectMarkdownEncoding = nextAutoDetect;
        if (changed) {
            persistMarkdownSettings();
        }
    }

    private void restorePersistedMarkdownSettings() {
        SharedPreferences prefs = getContext()
            .getSharedPreferences(MARKDOWN_SETTINGS_PREFS, Context.MODE_PRIVATE);
        defaultMarkdownEncoding = MarkdownCodec.normalizeEncoding(
            prefs.getString(PREF_DEFAULT_ENCODING, defaultMarkdownEncoding));
        autoDetectMarkdownEncoding = prefs.getBoolean(PREF_AUTO_DETECT_ENCODING, autoDetectMarkdownEncoding);
    }

    private void persistMarkdownSettings() {
        getContext()
            .getSharedPreferences(MARKDOWN_SETTINGS_PREFS, Context.MODE_PRIVATE)
            .edit()
            .putString(PREF_DEFAULT_ENCODING, defaultMarkdownEncoding)
            .putBoolean(PREF_AUTO_DETECT_ENCODING, autoDetectMarkdownEncoding)
            .apply();
    }

    private MarkdownWriteOptions getMarkdownWriteOptions(PluginCall call) {
        String encoding = MarkdownCodec.normalizeEncoding(call.getString("encoding", defaultMarkdownEncoding));
        boolean writeBom = call.getBoolean("writeBom", false);
        return new MarkdownWriteOptions(encoding, writeBom);
    }

    private void putMarkdownEncodingMetadata(JSObject result, DecodedMarkdown decoded) {
        putMarkdownEncodingMetadata(result, decoded.encoding, decoded.hasBom);
    }

    private void putMarkdownEncodingMetadata(JSObject result, String encoding, boolean hasBom) {
        result.put("encoding", MarkdownCodec.normalizeEncoding(encoding));
        result.put("hasEncodingBom", hasBom);
    }

    private String getDisplayName(Uri uri) {
        ContentResolver resolver = getContext().getContentResolver();
        try (
            Cursor cursor = resolver.query(
                uri,
                new String[] { OpenableColumns.DISPLAY_NAME },
                null,
                null,
                null
            )
        ) {
            if (cursor != null && cursor.moveToFirst()) {
                int index = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (index >= 0) {
                    String value = cursor.getString(index);
                    if (value != null && value.trim().length() > 0) {
                        return value.trim();
                    }
                }
            }
        } catch (SecurityException ex) {
            Log.w(TAG, "Could not query Android document display name", ex);
        }

        String path = uri.getLastPathSegment();
        if (path != null && path.trim().length() > 0) {
            return path.trim();
        }
        return "Android document";
    }

    private String getMimeType(Uri uri) {
        String type = getContext().getContentResolver().getType(uri);
        return type == null ? "" : type.toLowerCase(Locale.US);
    }

    private String getMimeType(Uri uri, Intent grantIntent) {
        String resolverType = getMimeType(uri);
        String intentType = grantIntent == null ? null : grantIntent.getType();
        String normalizedIntentType = IncomingIntentParser.normalizeMimeType(intentType);
        if (IncomingIntentParser.isMarkdownMimeType(normalizedIntentType)) {
            return normalizedIntentType;
        }

        if (resolverType.length() > 0) {
            return resolverType;
        }

        return normalizedIntentType;
    }

    private String getProviderName(Uri uri) {
        String authority = uri.getAuthority();
        if (authority == null || authority.length() == 0) {
            return "Android document";
        }

        PackageManager packageManager = getContext().getPackageManager();
        ProviderInfo providerInfo = packageManager.resolveContentProvider(authority, 0);
        if (providerInfo != null) {
            CharSequence label = providerInfo.loadLabel(packageManager);
            if (label != null && label.length() > 0) {
                return label.toString();
            }
        }
        return authority;
    }

    private boolean isSupportedImage(String displayName, String mimeType) {
        if (isSupportedImageMimeType(mimeType)) {
            return true;
        }

        return (
            mimeType.length() == 0 ||
            "application/octet-stream".equals(mimeType)
        ) && SharePreparation.hasSupportedImageExtension(displayName);
    }

    private boolean isSupportedImageMimeType(String mimeType) {
        return "image/*".equals(mimeType) || !extensionForImageMimeType(mimeType).isEmpty();
    }

    private String normalizeImageDisplayName(String displayName, String mimeType) {
        String cleaned = displayName == null ? "" : displayName.trim();
        cleaned = cleaned.replaceAll("[\\\\/:*?\"<>|\\r\\n]+", " ");
        cleaned = cleaned.replaceAll("\\s+", " ").trim();
        if (cleaned.length() == 0) {
            cleaned = "Image";
        }

        if (SharePreparation.hasSupportedImageExtension(cleaned)) {
            return cleaned;
        }
        String extension = extensionForImageMimeType(mimeType);
        return cleaned + (extension.isEmpty() ? ".png" : extension);
    }

    private String createStoredImageName(String displayName, String mimeType) {
        String normalized = normalizeImageDisplayName(displayName, mimeType);
        String extension = extensionFromImageName(normalized);
        String baseName = extension.length() == 0
            ? normalized
            : normalized.substring(0, normalized.length() - extension.length());
        baseName = baseName.replaceAll("[^A-Za-z0-9._-]+", "-");
        baseName = baseName.replaceAll("-+", "-").replaceAll("^-|-$", "");
        if (baseName.length() == 0) {
            baseName = "image";
        }
        if (baseName.length() > 48) {
            baseName = baseName.substring(0, 48);
        }

        String unique = UUID.randomUUID().toString().substring(0, 8);
        return System.currentTimeMillis() + "-" + unique + "-" + baseName + extension;
    }

    private String extensionFromImageName(String displayName) {
        String lowerName = displayName == null ? "" : displayName.toLowerCase(Locale.US);
        if (lowerName.endsWith(".jpeg")) {
            return ".jpeg";
        }
        if (lowerName.endsWith(".jpg")) {
            return ".jpg";
        }
        if (lowerName.endsWith(".png")) {
            return ".png";
        }
        if (lowerName.endsWith(".gif")) {
            return ".gif";
        }
        if (lowerName.endsWith(".webp")) {
            return ".webp";
        }
        if (lowerName.endsWith(".svg")) {
            return ".svg";
        }
        return "";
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

    private void notifyOpenWithRejected(String code, String message) {
        JSObject event = new JSObject();
        event.put("source", "open-with");
        event.put("errorCode", code);
        event.put("message", message);
        notifyListeners(EVENT_OPEN_WITH_DOCUMENT, event, true);
    }

    private void notifyShareRejected(String code, String message) {
        JSObject event = new JSObject();
        event.put("source", "share");
        event.put("errorCode", code);
        event.put("message", message);
        notifyListeners(EVENT_SHARE_DOCUMENT, event, true);
    }
    private static String safeForLog(String value) {
        if (value == null) {
            return "";
        }
        return value.replace('\r', ' ').replace('\n', ' ').trim();
    }

}
