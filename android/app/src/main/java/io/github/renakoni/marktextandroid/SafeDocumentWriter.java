package io.github.renakoni.marktextandroid;

import java.io.IOException;

/**
 * Writes to an already-granted Storage Access Framework document with
 * best-effort rollback on provider failure.
 *
 * <p>SAF offers no atomic replace for a bare document URI — the app holds only
 * a single-document grant (no parent tree), and {@code renameDocument} cannot
 * overwrite an existing name — so true filesystem rename-atomicity is
 * unreachable here. This emulates it at the application layer:
 *
 * <ol>
 *   <li>back up the existing bytes BEFORE anything is truncated,</li>
 *   <li>truncate + write the new bytes, fsync, and verify the written length,</li>
 *   <li>on ANY failure, tell the provider to discard the partial write and
 *       attempt to restore the backup.</li>
 * </ol>
 *
 * <p>All provider I/O is behind {@link DocumentIo}, so this algorithm is unit
 * tested without Android.
 */
final class SafeDocumentWriter {

    /** Provider I/O for a single document. The real impl wraps a ContentResolver + Uri. */
    interface DocumentIo {
        /**
         * The document's current raw bytes, for backup/rollback. Throws
         * {@link java.io.FileNotFoundException} when the document no longer
         * exists — callers rely on this surfacing BEFORE any truncation.
         */
        byte[] readBytes() throws IOException;

        /** Open a truncating, seekable write handle onto the document. */
        WriteHandle openWrite() throws IOException;
    }

    /** A single truncating write attempt onto the document. */
    interface WriteHandle {
        void write(byte[] bytes) throws IOException;

        /**
         * Force bytes to stable storage. A seekable on-disk descriptor that
         * cannot sync signals a real durability failure (disk full, I/O error)
         * and MUST throw so the caller rolls back; a non-seekable streaming
         * descriptor legitimately cannot sync and returns quietly.
         */
        void sync() throws IOException;

        /** Bytes currently written, or {@code -1} when the provider cannot report a size. */
        long length();

        /** Clean close — commits the write. */
        void commit() throws IOException;

        /** Abort — signals the provider to discard the partial write. */
        void abort(String reason);
    }

    private SafeDocumentWriter() {}

    /**
     * @param protectExisting {@code true} when overwriting an existing document
     *     (read a backup and roll back on failure); {@code false} when writing a
     *     freshly created document (nothing to protect yet).
     */
    static void write(DocumentIo io, byte[] bytes, boolean protectExisting) throws IOException {
        // Read the backup FIRST. If the document was moved or deleted out from
        // under us, this throws here — before a single byte is truncated.
        writeWithBackup(io, bytes, protectExisting ? io.readBytes() : null);
    }

    /** Reuse the exact bytes the caller checked against the editor's version. */
    static void writeWithBackup(DocumentIo io, byte[] bytes, byte[] backup) throws IOException {
        WriteHandle handle = null;
        try {
            // openWrite() is inside the protected boundary on purpose: opening a
            // truncating descriptor is itself destructive (a provider may empty
            // the file before returning, or return null/throw after truncating),
            // so a failure here — now that the backup is captured — must still
            // trigger a restore.
            handle = io.openWrite();
            writeVerified(handle, bytes);
        } catch (IOException | RuntimeException writeError) {
            if (handle != null) {
                // Signal the provider (cloud especially) to discard the partial
                // write instead of committing a truncation.
                abort(handle, writeError);
            }
            // Even a failed open may already have truncated the target.
            if (backup != null) {
                restore(io, backup, writeError);
            }
            // An in-memory backup cannot recover an interrupted write after process death.
            throw writeError;
        }
    }

    // write -> fsync -> length verify -> commit, applied identically to the
    // primary write and the rollback so a silent short-write cannot corrupt
    // either. The verify is skipped only when the provider cannot report a
    // length (a non-seekable streaming descriptor), where sync + closeWithError
    // are the remaining guarantees.
    private static void writeVerified(WriteHandle handle, byte[] bytes) throws IOException {
        handle.write(bytes);
        handle.sync();

        long written = handle.length();
        if (written >= 0 && written != bytes.length) {
            throw new IOException(
                "Document write verification failed: wrote " + written + " of " + bytes.length + " bytes");
        }

        handle.commit();
    }

    private static void abort(WriteHandle handle, Exception cause) {
        try {
            handle.abort(cause.getMessage());
        } catch (RuntimeException error) {
            if (error != cause) cause.addSuppressed(error);
        }
    }

    private static void restore(DocumentIo io, byte[] backup, Exception cause) {
        WriteHandle handle = null;
        try {
            handle = io.openWrite();
            writeVerified(handle, backup);
        } catch (IOException | RuntimeException restoreError) {
            if (handle != null) {
                abort(handle, restoreError);
            }
            // Best-effort: the same failing storage may reject the restore too.
            // The file may be left truncated; the session still holds the new
            // content as a recovery draft. Keep the original write error primary.
            if (restoreError != cause) cause.addSuppressed(restoreError);
        }
    }
}
