package io.github.renakoni.marktextandroid;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.SystemClock;
import androidx.core.view.WindowCompat;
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

    private Intent redirect(String destination) {
        Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(destination))
            .addCategory(Intent.CATEGORY_BROWSABLE)
            .setPackage(context.getPackageName())
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        var component = intent.resolveActivity(context.getPackageManager());
        assertNotNull(component);
        assertEquals(MainActivity.class.getName(), component.getClassName());
        return intent;
    }

    @Test
    public void debugPackageRoutesBothCallbacksAndReceivesGoogleCancellationOnLaunch() throws Exception {
        String pkg = context.getPackageName();
        assertTrue(pkg.endsWith(".debug"));
        var provider = context.getPackageManager().resolveContentProvider(pkg + ".fileprovider", 0);
        assertNotNull(provider);
        assertFalse(provider.exported);
        assertTrue(provider.grantUriPermissions);
        redirect(pkg + "://oauth/onedrive");
        String scheme = GoogleDriveClient.redirectSchemeFor(context.getString(R.string.googledrive_client_id));
        Intent canceled = redirect(scheme + ":/oauth2redirect?state=host-test&error=access_denied");
        var prefs = context.getSharedPreferences("cloud_documents", Context.MODE_PRIVATE);
        String key = "googledrive_pending_auth";
        assertFalse(prefs.contains(key));
        var flow = new CloudAuthFlow(
            () -> prefs.getString(key, ""),
            value -> prefs.edit().putString(key, value).apply()
        );
        assertTrue(flow.start("host-request", "host-test", "test-verifier", true));
        try (ActivityScenario<MainActivity> ignored = ActivityScenario.launch(canceled)) {
            assertFalse("Cold callback did not consume the pending request", prefs.contains(key));
        } finally {
            prefs.edit().remove(key).apply();
        }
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

            String menu = "document.querySelector('[data-testid=editor-menu-button]')";
            evaluate(scenario, menu + ".click()");
            awaitPage(scenario, "Editor menu did not open", menu + "?.getAttribute('aria-expanded') === 'true'");
            scenario.onActivity(activity -> activity.getOnBackPressedDispatcher().onBackPressed());
            awaitPage(scenario, "Back did not close the menu in the same document",
                menu + "?.getAttribute('aria-expanded') === 'false' && " + editor + "?.innerText.includes('Second delivery')");

            for (String style : new String[] { "DARK", "LIGHT" }) {
                evaluate(scenario, "window.Capacitor.nativePromise('SystemBars', 'setStyle', { style: '" + style +
                    "' }).then(() => window.hostStyle = '" + style + "')");
                awaitPage(scenario, "System bar update did not complete", "window.hostStyle === '" + style + "'");
                scenario.onActivity(activity -> {
                    var window = activity.getWindow();
                    var bars = WindowCompat.getInsetsController(window, window.getDecorView());
                    assertEquals(style.equals("LIGHT"), bars.isAppearanceLightStatusBars());
                    if (Build.VERSION.SDK_INT >= 26) {
                        assertEquals(style.equals("LIGHT"), bars.isAppearanceLightNavigationBars());
                    }
                });
            }
        }
    }
}
