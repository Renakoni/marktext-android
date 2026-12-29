package io.github.renakoni.marktextandroid;

import android.annotation.SuppressLint;
import android.content.ContentResolver;
import android.content.Context;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelFileDescriptor;
import android.os.SystemClock;
import android.print.PdfPrintAdapterDriver;
import android.print.PrintAttributes;
import android.util.Log;
import android.webkit.MimeTypeMap;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.util.Locale;
import java.util.function.Function;

/** One main-thread export owns the detached WebView, adapter and destination until a single terminal callback. */
final class PdfExporter {
    private static final String TAG = "MarkTextAndroid";
    private static final String ORIGIN = "https://print.marktext.invalid/";
    private static final String IMAGE_PREFIX = ORIGIN + "image/";
    private static final long EXPORT_TIMEOUT_MS = 30_000;
    private static final long READY_POLL_INTERVAL_MS = 250;
    private static final long READY_POLL_BUDGET_MS = 10_000;
    // complete is also true for a broken image. Wait for decoding and font layout,
    // then report any image without pixels separately from a failed print.
    private static final String DOCUMENT_READY_PROBE =
        "(function(){" +
        "if(document.readyState!=='complete'||(document.fonts&&document.fonts.status!=='loaded'))return -1;" +
        "var imgs=document.images,missing=0;" +
        "for(var i=0;i<imgs.length;i++){if(!imgs[i].complete)return -1;if(!imgs[i].naturalWidth)missing=1;}" +
        // WebView can print emoji with zero opacity when synthesizing bold.
        "document.documentElement.style.fontSynthesisWeight='none';" +
        "return missing;" +
        "})()";

    interface Callback {
        void onSuccess(boolean hasMissingImages);
        void onFailure(String code, String message);
    }

    private final Context context;
    private final File outputFile;
    private final Function<String, Uri> resolveImage;
    private final Callback callback;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable timeout = () -> fail("PDF_EXPORT_FAILED", "PDF export timed out");
    private final Runnable poll = this::pollDocumentReady;

    private WebView webView;
    private PdfPrintAdapterDriver driver;
    private ParcelFileDescriptor destination;
    private long readinessDeadline;
    private boolean finished;

    PdfExporter(Context context, File outputFile, Function<String, Uri> resolveImage, Callback callback) {
        this.context = context;
        this.outputFile = outputFile;
        this.resolveImage = resolveImage;
        this.callback = callback;
    }

    // Only the readiness probe runs in this detached WebView. Muyu supplies sanitized
    // HTML and the document resolver prevents direct file, provider and network access.
    @SuppressLint("SetJavaScriptEnabled")
    void start(String html) {
        handler.postDelayed(timeout, EXPORT_TIMEOUT_MS);
        try {
            webView = new WebView(context);
            WebSettings settings = webView.getSettings();
            settings.setJavaScriptEnabled(true);
            settings.setAllowFileAccess(false);
            settings.setAllowContentAccess(false);
            settings.setBlockNetworkLoads(true);
            settings.setLoadsImagesAutomatically(true);

            webView.setWebViewClient(new WebViewClient() {
                @Override
                public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                    return true;
                }

                @Override
                public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                    Uri uri = request.getUrl();
                    if ("data".equals(uri.getScheme())) return null; // embedded fonts and graphics
                    if (!request.isForMainFrame() && uri.toString().startsWith(IMAGE_PREFIX)) {
                        WebResourceResponse response = openImage(Uri.decode(uri.toString().substring(IMAGE_PREFIX.length())));
                        if (response != null) return response;
                    }
                    return new WebResourceResponse("text/plain", "UTF-8", null);
                }

                @Override
                public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                    // A terminated renderer must not leave a pending print, or bring down the editor.
                    webView = null;
                    view.destroy();
                    fail("PDF_EXPORT_FAILED", "Print renderer stopped");
                    return true;
                }

                @Override
                public void onPageFinished(WebView view, String url) {
                    if (finished || readinessDeadline != 0) return;
                    readinessDeadline = SystemClock.uptimeMillis() + READY_POLL_BUDGET_MS;
                    pollDocumentReady();
                }

                @Override
                public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                    if (request.isForMainFrame()) fail("PDF_EXPORT_FAILED", "Could not render the document for PDF export");
                }
            });
            webView.loadDataWithBaseURL(ORIGIN, html, "text/html", "utf-8", null);
        } catch (RuntimeException ex) {
            fail("PDF_EXPORT_FAILED", "Could not render the document for PDF export");
        }
    }

    // WebView calls this on its resource thread. A Markdown destination is
    // never itself a grant, even when some unrelated document is readable.
    private WebResourceResponse openImage(String source) {
        try {
            Uri uri = resolveImage.apply(source);
            if (uri == null) return null;
            ContentResolver resolver = context.getContentResolver();
            String type;
            if (ContentResolver.SCHEME_FILE.equals(uri.getScheme())) {
                String name = uri.getLastPathSegment();
                String extension = name.substring(name.lastIndexOf('.') + 1).toLowerCase(Locale.US);
                type = MimeTypeMap.getSingleton().getMimeTypeFromExtension(extension);
            } else {
                type = IncomingIntentParser.normalizeMimeType(resolver.getType(uri));
            }
            if (ImageFiles.extensionForImageMimeType(type).isEmpty()) return null;
            InputStream input = resolver.openInputStream(uri);
            return input == null ? null : new WebResourceResponse(type, null, input);
        } catch (IOException | RuntimeException ex) {
            return null;
        }
    }

    private void pollDocumentReady() {
        if (finished || driver != null) return;
        webView.evaluateJavascript(DOCUMENT_READY_PROBE, value -> {
            if (finished || driver != null) return;
            if ("0".equals(value) || "1".equals(value)) {
                print("1".equals(value));
            } else if (SystemClock.uptimeMillis() >= readinessDeadline) {
                fail("PDF_EXPORT_FAILED", "PDF content did not finish loading");
            } else {
                handler.postDelayed(poll, READY_POLL_INTERVAL_MS);
            }
        });
    }

    private void print(boolean hasMissingImages) {
        PrintAttributes attributes = new PrintAttributes.Builder()
            .setMediaSize(PrintAttributes.MediaSize.ISO_A4)
            .setResolution(new PrintAttributes.Resolution("pdf", "pdf", 600, 600))
            .setColorMode(PrintAttributes.COLOR_MODE_COLOR)
            .setMinMargins(PrintAttributes.Margins.NO_MARGINS)
            .build();

        try {
            destination = ParcelFileDescriptor.open(outputFile, ParcelFileDescriptor.MODE_CREATE |
                ParcelFileDescriptor.MODE_TRUNCATE | ParcelFileDescriptor.MODE_READ_WRITE);
            driver = new PdfPrintAdapterDriver(webView.createPrintDocumentAdapter(outputFile.getName()),
                new PdfPrintAdapterDriver.Listener() {
                    @Override
                    public void onSuccess() {
                        if (finished) return;
                        if (outputFile.length() == 0) {
                            fail("PDF_WRITE_FAILED", "The PDF file is empty");
                        } else {
                            complete(false);
                            callback.onSuccess(hasMissingImages);
                        }
                    }

                    @Override
                    public void onCancelled() {
                        cancel();
                    }

                    @Override
                    public void onFailure(String message) {
                        fail("PDF_EXPORT_FAILED", "Could not export this document as a PDF");
                    }
                });
            driver.print(attributes, destination);
        } catch (IOException ex) {
            fail("PDF_WRITE_FAILED", "Could not prepare the PDF file for sharing");
        } catch (RuntimeException ex) {
            fail("PDF_EXPORT_FAILED", "Could not export this document as a PDF");
        }
    }

    void cancel() {
        fail("PDF_EXPORT_CANCELLED", "PDF export cancelled");
    }

    private void fail(String code, String message) {
        if (finished) return;
        complete(true);
        if (outputFile.exists() && !outputFile.delete()) {
            Log.w(TAG, "Could not delete partial PDF export output");
        }
        callback.onFailure(code, message);
    }

    private void complete(boolean abort) {
        finished = true;
        handler.removeCallbacks(timeout);
        handler.removeCallbacks(poll);
        if (abort && driver != null) driver.cancel();
        if (destination != null) {
            try {
                destination.close();
            } catch (IOException ex) {
                Log.w(TAG, "Could not close PDF export descriptor");
            }
        }
        if (webView != null) {
            webView.stopLoading();
            webView.destroy();
        }
    }
}
