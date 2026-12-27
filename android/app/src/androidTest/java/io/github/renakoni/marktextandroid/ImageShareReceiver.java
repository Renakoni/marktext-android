package io.github.renakoni.marktextandroid;

import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.pdf.PdfRenderer;
import android.net.Uri;
import android.os.Bundle;
import android.os.ParcelFileDescriptor;
import android.os.Process;
import android.os.ResultReceiver;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;

/** Runs under the test APK's UID, outside the app that owns the FileProvider. */
public final class ImageShareReceiver extends Activity {
    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        Intent intent = getIntent();
        Uri uri = intent.getParcelableExtra(Intent.EXTRA_STREAM);
        ResultReceiver reply = intent.getParcelableExtra("reply");
        String provider = getPackageName().replace(".test", ".fileprovider");
        if (reply == null || uri == null || !provider.equals(uri.getAuthority())) {
            finish();
            return;
        }
        Bundle result = new Bundle();
        result.putInt("uid", Process.myUid());
        result.putBoolean("write", checkUriPermission(uri, Process.myPid(), Process.myUid(),
            Intent.FLAG_GRANT_WRITE_URI_PERMISSION) == PackageManager.PERMISSION_GRANTED);
        try {
            result.putString("type", getContentResolver().getType(uri));
            if ("application/pdf".equals(intent.getType())) {
                try (ParcelFileDescriptor fd = getContentResolver().openFileDescriptor(uri, "r");
                     PdfRenderer pdf = new PdfRenderer(fd)) {
                    result.putInt("pages", pdf.getPageCount());
                    result.putBoolean("firstBlue", hasBlueImage(pdf, 0));
                    result.putBoolean("lastBlue", hasBlueImage(pdf, pdf.getPageCount() - 1));
                }
            } else {
                try (InputStream input = getContentResolver().openInputStream(uri)) {
                    ByteArrayOutputStream bytes = new ByteArrayOutputStream();
                    int value;
                    while ((value = input.read()) != -1) bytes.write(value);
                    result.putByteArray("bytes", bytes.toByteArray());
                }
            }
        } catch (IOException | RuntimeException ex) {
            result.putString("error", ex.getClass().getSimpleName());
        }
        // The test may immediately launch another SEND with the same MIME type.
        // Finish first so Android 7 cannot bring this task back for that request.
        finish();
        reply.send(RESULT_OK, result);
    }

    private static boolean hasBlueImage(PdfRenderer pdf, int index) {
        try (PdfRenderer.Page page = pdf.openPage(index)) {
            Bitmap bitmap = Bitmap.createBitmap(page.getWidth(), page.getHeight(), Bitmap.Config.ARGB_8888);
            page.render(bitmap, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY);
            for (int y = 0; y < bitmap.getHeight(); y += 4) {
                for (int x = 0; x < bitmap.getWidth(); x += 4) {
                    if (bitmap.getPixel(x, y) == 0xff0000ff) return true;
                }
            }
            return false;
        }
    }
}
