package io.github.renakoni.marktextandroid;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assume.assumeNotNull;

import android.app.Activity;
import android.app.Instrumentation;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.net.Uri;
import android.os.SystemClock;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.WebView;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.ByteArrayOutputStream;
import java.io.DataInputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;
import org.junit.runner.RunWith;

/** Runs in a new process for each phase, including against the installed v0.2.1 APK. */
@RunWith(AndroidJUnit4.class)
public final class WebViewUpgradeInstrumentationTest {
    private final Instrumentation instrumentation = InstrumentationRegistry.getInstrumentation();

    @Test
    public void checkUpgradePhase() throws Exception {
        String phase = InstrumentationRegistry.getArguments().getString("upgradePhase");
        assumeNotNull(phase);
        var context = instrumentation.getTargetContext();
        assertEquals("io.github.renakoni.marktextandroid.debug", context.getPackageName());
        switch (phase) {
            case "seed", "reopen" -> checkLegacyApp(phase.equals("seed"));
            case "takeGrant", "readGrant" -> checkGrant(phase.equals("takeGrant"));
            case "verify" -> checkOriginals();
            case "noWebView" -> {
                // Only disable the provider inside this instrumentation process.
                WebView.disableWebView();
                CountDownLatch drawn = new CountDownLatch(1);
                try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
                    scenario.onActivity(activity -> {
                        View content = activity.findViewById(android.R.id.content);
                        content.getViewTreeObserver().addOnDrawListener(drawn::countDown);
                        content.invalidate();
                    });
                    assertTrue("Native home was not drawn", drawn.await(15, TimeUnit.SECONDS));
                }
            }
            default -> throw new IllegalArgumentException("Unknown upgrade phase");
        }
    }

    private static byte[] png(int color) {
        var bytes = new ByteArrayOutputStream();
        var bitmap = Bitmap.createBitmap(2, 2, Bitmap.Config.ARGB_8888);
        bitmap.eraseColor(color);
        assertTrue(bitmap.compress(Bitmap.CompressFormat.PNG, 100, bytes));
        bitmap.recycle();
        return bytes.toByteArray();
    }

    private void checkImage(String src, byte[] expected) throws Exception {
        var storage = new NativeStorage(instrumentation.getTargetContext());
        try (var image = storage.images("![hidden](" + src + ")", null).open(src)) {
            assertNotNull(image);
            assertEquals("image/png", image.getMimeType());
            checkBytes(image.getStream(), expected);
        }
    }

    private static void checkBytes(InputStream input, byte[] expected) throws Exception {
        byte[] actual = new byte[expected.length];
        new DataInputStream(input).readFully(actual);
        assertArrayEquals(expected, actual);
        assertEquals(-1, input.read());
    }

    private void checkGrant(boolean take) throws Exception {
        var context = instrumentation.getTargetContext();
        var resolver = context.getContentResolver();
        var uri = TestDocumentProvider.uriFor("linked.png");
        byte[] linked = png(0xff6f2244);
        if (take) {
            try (var output = resolver.openOutputStream(uri, "wt")) {
                output.write(linked);
            }
            resolver.call(uri, "grantLinkedImage", null, null);
            resolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
            // Seed v0.2.1's typed image entry alongside the actual OS grant.
            assertTrue(context.getSharedPreferences("document_grants", Context.MODE_PRIVATE).edit()
                .putString("ledger", "image|" + System.currentTimeMillis() + "|" + uri).commit());
        }
        assertTrue(resolver.getPersistedUriPermissions().stream()
            .anyMatch(grant -> grant.isReadPermission() && uri.equals(grant.getUri())));
        try (var input = resolver.openInputStream(uri)) {
            checkBytes(input, linked);
        }
        if (!take) {
            resolver.releasePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
            resolver.delete(uri, null, null);
        }
    }

    private static WebView webView(View view) {
        if (view instanceof WebView web) return web;
        if (view instanceof ViewGroup parent) {
            for (int i = 0; i < parent.getChildCount(); i++) {
                WebView child = webView(parent.getChildAt(i));
                if (child != null) return child;
            }
        }
        return null;
    }

    private static String probe(boolean seed) throws Exception {
        String time = "2026-06-20T12:00:00.000Z";
        JSONArray drafts = new JSONArray();
        for (String id : new String[]{"edit", "android-recovery:content://test/hidden"}) {
            drafts.put(new JSONObject().put("id", id).put("displayName", id.equals("edit") ? "山路" : "Recovery")
                .put("markdown", id.equals("edit") ? "\uFEFF路口  \r\n\r\n末尾 🚲\t\r\n"
                    : "# Recovery\r\n\r\n![hidden](marktext-image://local/hidden.png)\r\n")
                .put("createdAt", time).put("updatedAt", time)
                .put("lastSavedAt", id.equals("edit") ? time : JSONObject.NULL));
        }
        String value = JSONObject.quote(drafts.toString());
        return "(function(){if(location.origin!=='https://localhost'||document.readyState!=='complete')return false;"
            + "var key='marktext-for-android:drafts',value=" + value + ";"
            + (seed ? "localStorage.setItem(key,value);" : "")
            + "return localStorage.getItem(key)===value;})()";
    }

    // Find the old view at runtime. The native APK has no dependency on its bridge classes.
    private void checkLegacyApp(boolean seed) throws Exception {
        var context = instrumentation.getTargetContext();
        Intent launch = context.getPackageManager().getLaunchIntentForPackage(context.getPackageName());
        try (ActivityScenario<Activity> scenario = ActivityScenario.launch(launch)) {
            awaitStorage(scenario, probe(seed));
            if (seed) {
                File images = new File(context.getFilesDir(), "images");
                assertTrue(images.isDirectory() || images.mkdirs());
                try (var output = new FileOutputStream(new File(images, "hidden.png"))) {
                    output.write(png(0xff226f44));
                }
                // A separate cold launch below proves Chromium flushed to disk.
                SystemClock.sleep(6000);
            }
        }
    }

    private static void awaitStorage(ActivityScenario<? extends Activity> scenario, String script) throws Exception {
        long deadline = SystemClock.elapsedRealtime() + 30000;
        while (true) {
            CompletableFuture<String> value = new CompletableFuture<>();
            scenario.onActivity(activity -> {
                WebView web = webView(activity.getWindow().getDecorView());
                if (web == null) value.complete("false");
                else web.evaluateJavascript(script, value::complete);
            });
            if ("true".equals(value.get(10, TimeUnit.SECONDS))) break;
            assertTrue("Legacy storage check failed", SystemClock.elapsedRealtime() < deadline);
            SystemClock.sleep(150);
        }
    }

    private void checkOriginals() throws Exception {
        var context = instrumentation.getTargetContext();
        checkImage("marktext-image://local/hidden.png", png(0xff226f44));
        var linked = TestDocumentProvider.uriFor("linked.png");
        checkImage("marktext-image://android/" + Uri.encode(linked.toString()), png(0xff6f2244));
        // On API 24 a detached WebView may never deliver onPageFinished. Exercise the
        // upgraded launcher and check the same storage predicate used before the upgrade.
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            scenario.onActivity(activity -> {
                WebView reader = new WebView(activity);
                reader.getSettings().setJavaScriptEnabled(true);
                reader.getSettings().setDomStorageEnabled(true);
                reader.getSettings().setAllowFileAccess(false);
                reader.getSettings().setAllowContentAccess(false);
                reader.getSettings().setBlockNetworkLoads(true);
                activity.addContentView(reader, new ViewGroup.LayoutParams(1, 1));
                reader.loadDataWithBaseURL("https://localhost/", "<html></html>", "text/html", "UTF-8", null);
            });
            try {
                awaitStorage(scenario, probe(false));
            } finally {
                scenario.onActivity(activity -> {
                    WebView reader = webView(activity.getWindow().getDecorView());
                    ((ViewGroup) reader.getParent()).removeView(reader);
                    reader.destroy();
                });
            }
        }
        io.github.renakoni.marktextandroid.document.LegacyUpgradeCheck.verify(context);
    }
}
