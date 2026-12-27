package io.github.renakoni.marktextandroid;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;
import static org.junit.Assume.assumeNotNull;

import android.os.Bundle;
import android.os.SystemClock;
import android.util.Base64;
import androidx.lifecycle.Lifecycle;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import org.json.JSONObject;
import org.junit.Test;
import org.junit.runner.RunWith;

/** Runs against both debug APKs on old WebViews that Playwright cannot attach to. */
@RunWith(AndroidJUnit4.class)
public final class WebViewUpgradeInstrumentationTest {
    private static String evaluate(ActivityScenario<MainActivity> scenario, String expression) throws Exception {
        CompletableFuture<String> result = new CompletableFuture<>();
        scenario.onActivity(activity -> activity.getBridge().eval(expression, result::complete));
        return result.get(10, TimeUnit.SECONDS);
    }

    @Test
    public void verifyFactoryWebViewStorage() throws Exception {
        Bundle args = InstrumentationRegistry.getArguments();
        String fixture = args.getString("upgradeFixture");
        assumeNotNull(fixture);
        var instrumentation = InstrumentationRegistry.getInstrumentation();
        assertTrue(instrumentation.getTargetContext().getPackageName().endsWith(".debug"));
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            int chrome = Integer.parseInt(evaluate(scenario, "parseInt(navigator.userAgent.split('Chrome/')[1], 10)"));
            Bundle version = new Bundle();
            version.putString("stream", "WebView Chromium " + chrome + "\n");
            instrumentation.sendStatus(0, version);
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
            boolean seed = "seed".equals(args.getString("phase"));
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
