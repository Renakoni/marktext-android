package io.github.renakoni.marktextandroid;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import android.os.Bundle;
import android.os.CancellationSignal;
import android.os.ParcelFileDescriptor;
import android.print.PageRange;
import android.print.PdfPrintAdapterDriver;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintDocumentInfo;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public final class PdfPrintAdapterInstrumentationTest {
    private static final class Adapter extends PrintDocumentAdapter implements PdfPrintAdapterDriver.Listener {
        final List<String> results = new ArrayList<>();
        final PdfPrintAdapterDriver driver = new PdfPrintAdapterDriver(this, this);
        LayoutResultCallback layout;
        WriteResultCallback write;
        CancellationSignal signal;
        int writes;
        int finishes;

        @Override
        public void onLayout(PrintAttributes old, PrintAttributes next, CancellationSignal signal,
                             LayoutResultCallback callback, Bundle extras) {
            this.signal = signal;
            layout = callback;
        }

        void layoutReady() {
            layout.onLayoutFinished(new PrintDocumentInfo.Builder("test.pdf").setPageCount(1).build(), true);
        }

        @Override
        public void onWrite(PageRange[] pages, ParcelFileDescriptor destination, CancellationSignal signal,
                            WriteResultCallback callback) {
            writes++;
            write = callback;
        }

        @Override public void onFinish() { finishes++; }
        @Override public void onSuccess() { results.add("success"); }
        @Override public void onCancelled() { results.add("cancelled"); }
        @Override public void onFailure(String message) { results.add(message); }
    }

    @Test
    public void cancellationDuringLayoutCannotStartWritingEvenFromASynchronousCallback() {
        Adapter adapter = new Adapter();
        adapter.driver.print(new PrintAttributes.Builder().build(), null);
        adapter.signal.setOnCancelListener(adapter::layoutReady);
        adapter.driver.cancel();
        adapter.layoutReady();
        adapter.driver.cancel();
        assertTrue(adapter.signal.isCanceled());
        assertEquals(0, adapter.writes);
        assertEquals(1, adapter.finishes);
        assertEquals(Collections.singletonList("cancelled"), adapter.results);
    }

    @Test
    public void terminalWriteResultIsDeliveredOnceWithoutCancellingASuccessfulPrint() {
        for (String outcome : new String[] { "success", "cancelled", "write failed" }) {
            Adapter adapter = new Adapter();
            adapter.driver.print(new PrintAttributes.Builder().build(), null);
            adapter.layoutReady();
            adapter.layoutReady();
            assertEquals(1, adapter.writes);
            if ("success".equals(outcome)) {
                adapter.write.onWriteFinished(new PageRange[] { PageRange.ALL_PAGES });
            } else if ("cancelled".equals(outcome)) {
                adapter.driver.cancel();
            } else {
                adapter.write.onWriteFailed(outcome);
            }
            adapter.write.onWriteCancelled();
            adapter.write.onWriteFinished(new PageRange[] { PageRange.ALL_PAGES });
            adapter.driver.cancel();
            assertEquals(1, adapter.finishes);
            assertEquals(Collections.singletonList(outcome), adapter.results);
            if ("success".equals(outcome)) assertFalse(adapter.signal.isCanceled());
        }
    }
}
