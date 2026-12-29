package io.github.renakoni.marktextandroid;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.assertThrows;

import java.io.IOException;
import org.junit.Test;

public class SafeDocumentWriterTest {

    /** A programmable single write attempt. */
    private static final class FakeHandle implements SafeDocumentWriter.WriteHandle {
        IOException writeError;
        IOException syncError;
        RuntimeException commitError;
        Long lengthOverride; // null = report exactly what was written

        byte[] written;
        boolean synced;
        boolean committed;
        boolean aborted;

        @Override
        public void write(byte[] bytes) throws IOException {
            if (writeError != null) {
                throw writeError;
            }
            written = bytes;
        }

        @Override
        public void sync() throws IOException {
            synced = true;
            if (syncError != null) {
                throw syncError;
            }
        }

        @Override
        public long length() {
            if (lengthOverride != null) {
                return lengthOverride;
            }
            return written == null ? 0 : written.length;
        }

        @Override
        public void commit() {
            if (commitError != null) throw commitError;
            committed = true;
        }

        @Override
        public void abort(String reason) {
            aborted = true;
        }
    }

    private static final byte[] ORIGINAL = { 4, 5, 6 };
    private static final byte[] EDITED = { 7, 8 };
    private final FakeHandle first = new FakeHandle();
    private final FakeHandle restore = new FakeHandle();
    private final SafeDocumentWriter.DocumentIo io = new SafeDocumentWriter.DocumentIo() {
        @Override
        public byte[] readBytes() {
            throw new AssertionError("The caller already checked the backup");
        }

        @Override
        public SafeDocumentWriter.WriteHandle openWrite() throws IOException {
            if (++opens == 1) {
                if (openError != null) throw openError;
                return first;
            }
            if (opens != 2) throw new AssertionError("Unexpected extra write");
            if (restoreError != null) throw restoreError;
            return restore;
        }
    };
    private int opens;
    private IOException openError;
    private SecurityException restoreError;

    private void assertRestored() {
        assertArrayEquals(ORIGINAL, restore.written);
        assertTrue(restore.synced);
        assertTrue(restore.committed);
        assertFalse(restore.aborted);
    }

    @Test
    public void commitsWhenAStreamCannotReportLength() throws IOException {
        first.lengthOverride = -1L;
        SafeDocumentWriter.write(io, EDITED, ORIGINAL);
        assertArrayEquals(EDITED, first.written);
        assertTrue(first.synced);
        assertTrue(first.committed);
        assertEquals(1, opens);
    }

    @Test
    public void freshFileFailureAbortsWithoutAttemptingRestore() {
        first.writeError = new IOException("provider gone");
        assertSame(first.writeError, assertThrows(IOException.class, () -> SafeDocumentWriter.write(io, EDITED, null)));
        assertTrue(first.aborted);
        assertEquals(1, opens);
    }

    @Test
    public void failedOpenMayAlreadyHaveTruncatedTheDocument() {
        openError = new IOException("descriptor lost after truncation");
        assertSame(openError, assertThrows(IOException.class, () -> SafeDocumentWriter.write(io, EDITED, ORIGINAL)));
        assertRestored();
    }

    @Test
    public void restoresAfterFailedSync() {
        first.syncError = new IOException("disk full");
        assertSame(first.syncError, assertThrows(IOException.class, () -> SafeDocumentWriter.write(io, EDITED, ORIGINAL)));
        assertTrue(first.aborted);
        assertRestored();
    }

    @Test
    public void restoresAfterPermissionLossDuringCommit() {
        first.commitError = new SecurityException("permission revoked");
        SecurityException error = assertThrows(SecurityException.class, () -> SafeDocumentWriter.write(io, EDITED, ORIGINAL));
        assertSame(first.commitError, error);
        assertTrue(first.aborted);
        assertRestored();
    }

    @Test
    public void shortWriteRemainsPrimaryWhenProviderRefusesRestore() {
        first.lengthOverride = 1L;
        restoreError = new SecurityException("permission revoked");
        IOException error = assertThrows(IOException.class, () -> SafeDocumentWriter.write(io, EDITED, ORIGINAL));
        assertTrue(error.getMessage().contains("verification failed"));
        assertTrue(first.aborted);
        assertSame(restoreError, error.getSuppressed()[0]);
    }

    @Test
    public void detectsAndAbortsAShortRollbackWithoutHidingTheWriteFailure() {
        first.writeError = new IOException("primary failure");
        restore.lengthOverride = 1L;
        IOException error = assertThrows(IOException.class, () -> SafeDocumentWriter.write(io, EDITED, ORIGINAL));
        assertSame(first.writeError, error);
        assertTrue(first.aborted);
        assertTrue(error.getSuppressed()[0].getMessage().contains("verification failed"));
        assertTrue(restore.aborted);
        assertFalse(restore.committed);
    }
}
