package io.github.renakoni.marktextandroid;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.SystemClock;
import androidx.lifecycle.Lifecycle;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import org.junit.Test;
import org.junit.runner.RunWith;

/** Boots the packaged web app, including the static fallback on old system images. */
@RunWith(AndroidJUnit4.class)
public class AndroidHostInstrumentationTest {
    private final Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();

    private Intent share(String body) {
        return new Intent(context, MainActivity.class)
            .setAction(Intent.ACTION_SEND)
            .setType("text/plain")
            .putExtra(Intent.EXTRA_TEXT, body)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
    }

    private static String evaluate(ActivityScenario<MainActivity> scenario, String expression) throws Exception {
        CompletableFuture<String> result = new CompletableFuture<>();
        scenario.onActivity(activity -> activity.getBridge().eval(expression, result::complete));
        return result.get(10, TimeUnit.SECONDS);
    }

    // Return only booleans across the test boundary. Never dump the DOM or plugin payloads.
    private static void awaitPage(ActivityScenario<MainActivity> scenario, String description, String condition)
        throws Exception {
        long deadline = SystemClock.elapsedRealtime() + 30000;
        do {
            if ("true".equals(evaluate(scenario, "Boolean(" + condition + ")"))) return;
            SystemClock.sleep(100);
        } while (SystemClock.elapsedRealtime() < deadline);
        fail(description);
    }

    @Test
    public void launchShowsUpdateGuidanceOrOpensColdAndWarmShares() throws Exception {
        assertTrue(context.getPackageName().endsWith(".debug"));
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(share("# First delivery"))) {
            scenario.onActivity(activity -> {
                var bridge = activity.getBridge();
                assertNotNull(bridge);
                assertTrue(bridge.getWebView() instanceof MarkTextWebView);
                for (String name : new String[] {
                    "AndroidDocuments", "AndroidAppInfo", "AndroidSelection", "NativeLogger", "CloudDocuments"
                }) {
                    assertNotNull(name, bridge.getPlugin(name));
                }
            });
            int chrome = Integer.parseInt(evaluate(scenario, "parseInt(navigator.userAgent.split('Chrome/')[1], 10)"));
            if (chrome < 111) {
                assertTrue("A modern image must exercise the editor", Build.VERSION.SDK_INT < 35);
                awaitPage(scenario, "Old engine did not show the update instructions", """
                    location.pathname === '/webview-error.html' && document.body &&
                    document.body.offsetHeight > 0 && document.body.innerText.indexOf('Update') >= 0 &&
                    document.body.innerText.indexOf('Chrome 111') >= 0
                    """);
                return;
            }

            String editor = "document.querySelector('[data-testid=editor-host]')";
            awaitPage(scenario, "Cold share did not reach the editor on the original storage origin",
                "location.origin === 'https://localhost' && " + editor + "?.innerText.includes('First delivery')");
            evaluate(scenario, """
                (async () => {
                  const call = window.Capacitor.nativePromise
                  const info = await call('AndroidAppInfo', 'getDiagnostics', {})
                  const stats = await call('AndroidDocuments', 'getImportedImageStorageStats', {})
                  const selection = await call('AndroidSelection', 'getEditorSelectionActionModeState', {})
                  const logger = await call('NativeLogger', 'getInfo', {})
                  const cloud = await call('CloudDocuments', 'getCloudAccountState', { provider: 'webdav' })
                  let code
                  try {
                    await call('AndroidDocuments', 'readMarkdownDocument', {})
                  } catch (failure) {
                    code = failure.code
                  }
                  window.hostVerified = !!info.webViewInfo && Number.isFinite(stats.fileCount) &&
                    typeof selection.suppressed === 'boolean' && !!logger.tag &&
                    cloud.connected === false && cloud.available === false && code === 'INVALID_SOURCE_URI'
                })()
                """);
            awaitPage(scenario, "Plugin result or error contract changed", "window.hostVerified");
            scenario.moveToState(Lifecycle.State.CREATED);
            context.startActivity(share("# Second delivery"));
            awaitPage(scenario, "Warm share did not replace the cold share after resume",
                editor + "?.innerText.includes('Second delivery') && !" + editor + ".innerText.includes('First delivery')");
            assertEquals(Lifecycle.State.RESUMED, scenario.getState());
        }
    }
}
