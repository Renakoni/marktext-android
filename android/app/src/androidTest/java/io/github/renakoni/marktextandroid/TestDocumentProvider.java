package io.github.renakoni.marktextandroid;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Intent;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.Binder;
import android.os.Bundle;
import android.os.ParcelFileDescriptor;
import android.provider.DocumentsContract;
import android.provider.OpenableColumns;
import java.io.File;
import java.io.FileNotFoundException;

/**
 * A minimal in-test {@link ContentProvider} that maps a {@code content://} URI
 * to a real file under the app cache dir. It lets the instrumentation smoke
 * tests exercise the genuine {@link android.content.ContentResolver} I/O paths
 * ({@code openInputStream} / {@code openFileDescriptor}) — the parts a JVM unit
 * test cannot reach — without driving the system DocumentsUI picker, which is a
 * separate process and varies by API level.
 *
 * <p>Registered only in the androidTest manifest, so it never ships in the app.
 */
public final class TestDocumentProvider extends ContentProvider {

    static final String AUTHORITY = "io.github.renakoni.marktextandroid.test.documents";
    static final String PICKED_READ_ONLY = "picked-readonly.md";
    static final String EDITABLE = "native-workspace.md";
    static final String TREE_ROOT = "root-42";
    static final String TREE_DOCUMENT = "opaque-doc.md";
    static final String TREE_RENAMED = "opaque-renamed.md";
    static final String TREE_IMAGE = "opaque-image.png";

    /** A content URI whose last path segment is the backing file name. */
    static Uri uriFor(String fileName) {
        return new Uri.Builder().scheme("content").authority(AUTHORITY).appendPath(fileName).build();
    }

    static Uri editableUri() {
        return DocumentsContract.buildDocumentUri(AUTHORITY, EDITABLE);
    }

    private File fileFor(Uri uri) {
        File dir = new File(getContext().getCacheDir(), "test-docs");
        dir.mkdirs();
        return new File(dir, uri.getLastPathSegment());
    }

    @Override
    public boolean onCreate() {
        return true;
    }

    @Override
    public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        String name = uri.getLastPathSegment();
        if ("revoked.md".equals(name) && "r".equals(mode)) throw new SecurityException("Access revoked");
        if ("stream.md".equals(name) && "rwt".equals(mode)) throw new UnsupportedOperationException();
        if ("no-truncate.md".equals(name) && mode.contains("t")) mode = "rw";
        // Honor the exact mode the caller asked for ("r", "rwt", "wt", ...) so
        // ContentResolverDocumentIo's real truncate/read-write handling runs.
        return ParcelFileDescriptor.open(fileFor(uri), ParcelFileDescriptor.parseMode(mode));
    }

    @Override
    public Cursor query(Uri uri, String[] projection, String selection, String[] selectionArgs, String sortOrder) {
        String name = uri.getLastPathSegment();
        if (DocumentsContract.isTreeUri(uri) && "children".equals(name)) {
            MatrixCursor children = new MatrixCursor(new String[] {
                DocumentsContract.Document.COLUMN_DOCUMENT_ID, OpenableColumns.DISPLAY_NAME,
                DocumentsContract.Document.COLUMN_MIME_TYPE
            });
            switch (DocumentsContract.getDocumentId(uri)) {
                case TREE_ROOT:
                    children.addRow(new Object[] { TREE_DOCUMENT, "Note.md", "text/markdown" });
                    children.addRow(new Object[] { EDITABLE, EDITABLE, "text/markdown" });
                    children.addRow(new Object[] { TREE_RENAMED, "Renamed.md", "text/markdown" });
                    children.addRow(new Object[] { "folder-17", "assets", DocumentsContract.Document.MIME_TYPE_DIR });
                    break;
                case "folder-17":
                    children.addRow(new Object[] { TREE_IMAGE, "花 + 1.png", "image/png" });
                    children.addRow(new Object[] { "a", "ambiguous.png", "image/png" });
                    children.addRow(new Object[] { "b", "ambiguous.png", "image/png" });
                    break;
            }
            return children;
        }
        if ("readonly.md".equals(name) || PICKED_READ_ONLY.equals(name)) {
            MatrixCursor cursor = new MatrixCursor(new String[] {
                OpenableColumns.DISPLAY_NAME, DocumentsContract.Document.COLUMN_FLAGS
            });
            cursor.addRow(new Object[] { name, DocumentsContract.Document.FLAG_SUPPORTS_DELETE });
            return cursor;
        }
        MatrixCursor cursor = new MatrixCursor(new String[] {OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE});
        cursor.addRow(new Object[] {uri.getLastPathSegment(), fileFor(uri).length()});
        return cursor;
    }

    // Simulate the persistable read grant returned by the Android file picker.
    @Override
    public Bundle call(String method, String arg, Bundle extras) {
        boolean document = "grantDocument".equals(method);
        boolean tree = "grantImageFolder".equals(method);
        boolean editable = "grantEditable".equals(method);
        if (!document && !tree && !editable && !"grantLinkedImage".equals(method)) {
            return super.call(method, arg, extras);
        }
        String caller = getCallingPackage();
        long identity = Binder.clearCallingIdentity();
        try {
            int flags = Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION;
            if (tree) {
                Uri folder = DocumentsContract.buildTreeDocumentUri(AUTHORITY, TREE_ROOT);
                getContext().grantUriPermission(caller, folder, flags | Intent.FLAG_GRANT_PREFIX_URI_PERMISSION);
                return Bundle.EMPTY;
            }
            if (document || editable) flags |= Intent.FLAG_GRANT_WRITE_URI_PERMISSION;
            Uri source = editable ? editableUri() : uriFor(document ? PICKED_READ_ONLY : "linked.png");
            getContext().grantUriPermission(caller, source, flags);
            return Bundle.EMPTY;
        } finally {
            Binder.restoreCallingIdentity(identity);
        }
    }

    @Override
    public String getType(Uri uri) {
        return uri.getLastPathSegment().endsWith(".png") ? "image/png" : "text/markdown";
    }

    @Override
    public Uri insert(Uri uri, ContentValues values) {
        return null;
    }

    @Override
    public int delete(Uri uri, String selection, String[] selectionArgs) {
        return fileFor(uri).delete() ? 1 : 0;
    }

    @Override
    public int update(Uri uri, ContentValues values, String selection, String[] selectionArgs) {
        return 0;
    }
}
