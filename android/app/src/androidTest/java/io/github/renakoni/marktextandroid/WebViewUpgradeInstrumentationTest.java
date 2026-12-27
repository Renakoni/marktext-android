package io.github.renakoni.marktextandroid;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assume.assumeNotNull;

import android.content.Intent;
import android.os.Bundle;
import android.os.SystemClock;
import android.util.Base64;
import android.webkit.WebView;
import android.widget.TextView;
import androidx.lifecycle.Lifecycle;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import org.json.JSONObject;
import org.junit.Test;
import org.junit.runner.RunWith;

/** Each phase runs in its own debug process, selected by check-android-upgrade.mjs. */
@RunWith(AndroidJUnit4.class)
public final class WebViewUpgradeInstrumentationTest {
    private static String evaluate(ActivityScenario<MainActivity> scenario, String expression) throws Exception {
        CompletableFuture<String> result = new CompletableFuture<>();
        scenario.onActivity(activity -> activity.getBridge().eval(expression, result::complete));
        return result.get(10, TimeUnit.SECONDS);
    }

    @Test
    public void checkUpgradePhase() throws Exception {
        Bundle args = InstrumentationRegistry.getArguments();
        String phase = args.getString("upgradePhase");
        assumeNotNull(phase);
        var instrumentation = InstrumentationRegistry.getInstrumentation();
        assertTrue(instrumentation.getTargetContext().getPackageName().endsWith(".debug"));
        switch (phase) {
            case "takeGrant", "readGrant" -> checkGrant(phase.equals("takeGrant"));
            case "noWebView" -> checkFallback();
            case "seed", "reopen", "verify" -> checkStorage(args.getString("upgradeFixture"), phase.equals("seed"));
            default -> throw new IllegalArgumentException("Unknown upgrade phase");
        }
    }

    private void checkGrant(boolean take) throws Exception {
        var resolver = InstrumentationRegistry.getInstrumentation().getTargetContext().getContentResolver();
        var uri = TestDocumentProvider.uriFor("linked.png");
        if (take) {
            try (var output = resolver.openOutputStream(uri, "wt")) {
                output.write(42);
            }
            resolver.call(uri, "grantLinkedImage", null, null);
            resolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
        }
        assertTrue(resolver.getPersistedUriPermissions().stream()
            .anyMatch(grant -> grant.isReadPermission() && uri.equals(grant.getUri())));
        try (var input = resolver.openInputStream(uri)) {
            assertEquals(42, input.read());
        }
        if (!take) {
            resolver.releasePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
            resolver.delete(uri, null, null);
        }
    }

    private void checkFallback() throws Exception {
        // Only this process loses WebView. The emulator's provider stays installed.
        WebView.disableWebView();
        CountDownLatch drawn = new CountDownLatch(1);
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            scenario.onActivity(activity -> {
                assertNull(activity.getBridge());
                TextView message = activity.findViewById(com.getcapacitor.android.R.id.textView);
                assertTrue(message.isShown() && message.length() > 0);
                message.getViewTreeObserver().addOnDrawListener(drawn::countDown);
                message.invalidate();
            });
            assertTrue("Fallback did not draw past the splash", drawn.await(12, TimeUnit.SECONDS));
        }
    }

    private void checkStorage(String fixture, boolean seed) throws Exception {
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            int chrome = Integer.parseInt(evaluate(scenario, "parseInt(navigator.userAgent.split('Chrome/')[1], 10)"));
            Bundle version = new Bundle();
            version.putString("stream", "WebView Chromium " + chrome + "\n");
            InstrumentationRegistry.getInstrumentation().sendStatus(0, version);
            if (chrome >= 111) return; // The driver runs the full editor test on updated images.

            long deadline = SystemClock.elapsedRealtime() + 30000;
            while (!"true".equals(evaluate(scenario, """
                Boolean(location.href === 'https://localhost/webview-error.html' && document.body &&
                  document.body.offsetHeight > 0 && document.body.innerText.indexOf('Chrome 111') >= 0)
                """))) {
                assertTrue("Missing WebView update page", SystemClock.elapsedRealtime() < deadline);
                SystemClock.sleep(100);
            }
            JSONObject expected = new JSONObject(new String(Base64.decode(fixture, Base64.DEFAULT), StandardCharsets.UTF_8));
            String matches = evaluate(scenario, """
                (function (values, seed) {
                  return Object.keys(values).every(function (key) {
                    var name = 'marktext-for-android:' + key;
                    if (seed) localStorage.setItem(name, values[key]);
                    return localStorage.getItem(name) === values[key];
                  });
                })
                """ + "(" + expected + "," + seed + ")");
            assertEquals("Unexpected draft or metadata", "true", matches);
            if (seed) {
                // Ending instrumentation kills the process. Give the old WebView time
                // to flush the fixture, then require a separate cold read before upgrade.
                scenario.moveToState(Lifecycle.State.CREATED);
                SystemClock.sleep(6000);
            }
        }
    }
}
