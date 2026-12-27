package android.print;

import android.os.Bundle;
import android.os.CancellationSignal;
import android.os.ParcelFileDescriptor;

/**
 * Drives a PrintDocumentAdapter straight to a PDF file, without the system
 * print dialog. Lives in the android.print package because the
 * LayoutResultCallback / WriteResultCallback constructors are package-private:
 * both classes are public SDK types on the greylist, and same-package
 * compilation is the established way apps subclass them (the technique behind
 * the common WebView-to-PDF converters). Runs on whichever thread the adapter
 * expects — for WebView adapters that is the main thread.
 *
 * Every terminal path finishes the adapter once, even if a cancelled
 * layout reports success later or a write never calls back.
 */
public final class PdfPrintAdapterDriver {

    public interface Listener {
        void onSuccess();
        void onCancelled();
        void onFailure(String message);
    }

    private final PrintDocumentAdapter adapter;
    private final Listener listener;
    private final CancellationSignal signal = new CancellationSignal();
    private boolean writing;
    private boolean finished;

    public PdfPrintAdapterDriver(PrintDocumentAdapter adapter, Listener listener) {
        this.adapter = adapter;
        this.listener = listener;
    }

    public void print(PrintAttributes attributes, ParcelFileDescriptor destination) {
        try {
            adapter.onStart();
            adapter.onLayout(null, attributes, signal, new PrintDocumentAdapter.LayoutResultCallback() {
                @Override
                public void onLayoutFinished(PrintDocumentInfo info, boolean changed) {
                    if (finished || writing) return;
                    writing = true;
                    write(destination);
                }

                @Override
                public void onLayoutFailed(CharSequence error) {
                    if (!writing) fail(error == null ? "PDF layout failed" : error.toString());
                }

                @Override
                public void onLayoutCancelled() {
                    if (!writing && finish()) listener.onCancelled();
                }
            }, new Bundle());
        } catch (RuntimeException ex) {
            fail("PDF print could not start: " + ex);
        }
    }

    private void write(ParcelFileDescriptor destination) {
        try {
            adapter.onWrite(new PageRange[] { PageRange.ALL_PAGES }, destination, signal,
                new PrintDocumentAdapter.WriteResultCallback() {
                    @Override
                    public void onWriteFinished(PageRange[] pages) {
                        if (finish()) listener.onSuccess();
                    }

                    @Override
                    public void onWriteFailed(CharSequence error) {
                        fail(error == null ? "PDF write failed" : error.toString());
                    }

                    @Override
                    public void onWriteCancelled() {
                        if (finish()) listener.onCancelled();
                    }
                });
        } catch (RuntimeException ex) {
            fail("PDF write could not start: " + ex);
        }
    }

    public void cancel() {
        if (finish(true)) listener.onCancelled();
    }

    private void fail(String message) {
        if (finish()) listener.onFailure(message);
    }

    private boolean finish() {
        return finish(false);
    }

    private boolean finish(boolean cancel) {
        if (finished) return false;
        finished = true;
        // Some adapters synchronously deliver a late result from cancel().
        if (cancel) {
            try {
                signal.cancel();
            } catch (RuntimeException ignored) {
                // Still close the adapter and release the caller's resources.
            }
        }
        try {
            adapter.onFinish();
        } catch (RuntimeException ignored) {
            // The adapter may already be torn down with its WebView.
        }
        return true;
    }
}
