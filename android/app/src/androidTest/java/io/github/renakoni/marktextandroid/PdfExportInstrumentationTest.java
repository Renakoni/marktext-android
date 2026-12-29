package io.github.renakoni.marktextandroid;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import android.content.Context;
import android.graphics.Bitmap;
import android.net.Uri;
import android.os.Bundle;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public final class PdfExportInstrumentationTest {

    private static final String EXPORT_HTML =
        "<!DOCTYPE html><html><head><meta charset=\"utf-8\"></head>"
            + "<body><h1>PDF smoke</h1><p>Instrumentation export.</p></body></html>";

    private final Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();

    private File target() throws Exception {
        return new File(SharePreparation.createPdfExportDirectory(context), "sample.pdf");
    }

    private void export(String html, File output, boolean cancel, boolean missing) throws Exception {
        CountDownLatch done = new CountDownLatch(1);
        AtomicReference<String> failure = new AtomicReference<>();
        AtomicReference<Boolean> partial = new AtomicReference<>();
        AtomicInteger callbacks = new AtomicInteger();

        InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> {
            PdfExporter session = new PdfExporter(context, output, src -> SharePreparation.originalImageUri(context, src, Collections::emptyMap), new PdfExporter.Callback() {
                @Override
                public void onSuccess(boolean hasMissingImages) {
                    callbacks.incrementAndGet();
                    partial.set(hasMissingImages);
                    done.countDown();
                }

                @Override
                public void onFailure(String code, String message) {
                    callbacks.incrementAndGet();
                    failure.set(code);
                    done.countDown();
                }
            });
            session.start(html);
            if (cancel) {
                session.cancel();
                session.cancel();
            }
        });
        assertTrue("PDF export timed out", done.await(40, TimeUnit.SECONDS));
        assertEquals(1, callbacks.get());
        if (cancel) {
            assertEquals("PDF_EXPORT_CANCELLED", failure.get());
            assertFalse(output.exists());
            return;
        }
        assertNull(failure.get());
        assertEquals(Boolean.valueOf(missing), partial.get());
        byte[] header = new byte[5];
        try (FileInputStream input = new FileInputStream(output)) {
            assertEquals(5, input.read(header));
        }
        assertEquals("%PDF-", new String(header, StandardCharsets.US_ASCII));
    }

    @Test
    public void exportsAValidPdfFile() throws Exception {
        File output = target();
        export(EXPORT_HTML, output, false, false);
        Bundle result = receive(output);
        assertEquals("application/pdf", result.getString("type"));
        assertEquals(1, result.getInt("pages"));
    }

    private Bundle receive(File file) throws Exception {
        return SharePreparationInstrumentationTest.receive(
            SharePreparation.buildExportIntent(context, file, "application/pdf"));
    }

    @Test
    public void delayedReceiverRendersTheRightImagesAndPagesAfterCancellationAndRetry() throws Exception {
        File imports = new File(context.getFilesDir(), ImageFiles.IMPORTED_IMAGE_DIRECTORY);
        assertTrue(imports.isDirectory() || imports.mkdirs());
        File image = File.createTempFile("print (1) ", ".png", imports);
        String local = "marktext-image://local/" + Uri.encode(image.getName());
        String printUrl = "https://print.marktext.invalid/image/" + Uri.encode(local);
        File first = target();
        File cancelled = target();
        File next = target();
        assertNotEquals(first, next);
        try {
            Bitmap blue = Bitmap.createBitmap(120, 80, Bitmap.Config.ARGB_8888);
            blue.eraseColor(0xff0000ff);
            try (FileOutputStream out = new FileOutputStream(image)) {
                assertTrue(blue.compress(Bitmap.CompressFormat.PNG, 100, out));
            }
            String html = "<!doctype html><body><h1>First</h1><img src='" + printUrl
                + "'><h2 style='break-before:page'>Last</h2><img src='" + Uri.fromFile(image)
                + "'><img src='https://example.invalid/forbidden.png'></body>";
            export(html, first, false, true);
            export(html, cancelled, true, false);
            export("<!doctype html><body><img src='" + printUrl + "'></body>", next, false, false);
            assertTrue(image.delete());
            Bundle later = receive(next);
            assertEquals(1, later.getInt("pages"));
            assertTrue(later.getBoolean("firstBlue"));
            Bundle earlier = receive(first);
            assertEquals(2, earlier.getInt("pages"));
            assertTrue(earlier.getBoolean("firstBlue"));
            assertFalse(earlier.getBoolean("lastBlue"));
        } finally {
            image.delete();
        }
    }
}
