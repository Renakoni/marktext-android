package io.github.renakoni.marktextandroid;

import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Bundle;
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
        try (InputStream input = getContentResolver().openInputStream(uri)) {
            ByteArrayOutputStream bytes = new ByteArrayOutputStream();
            int value;
            while ((value = input.read()) != -1) {
                bytes.write(value);
            }
            result.putString("type", getContentResolver().getType(uri));
            result.putByteArray("bytes", bytes.toByteArray());
        } catch (IOException | SecurityException ex) {
            result.putString("error", ex.getClass().getSimpleName());
        }
        // The test may immediately launch another SEND with the same MIME type.
        // Finish first so Android 7 cannot bring this task back for that request.
        finish();
        reply.send(RESULT_OK, result);
    }
}
