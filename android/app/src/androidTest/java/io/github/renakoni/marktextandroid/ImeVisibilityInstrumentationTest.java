package io.github.renakoni.marktextandroid;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import android.view.WindowInsets;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.filters.SdkSuppress;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
@SdkSuppress(minSdkVersion = 30)
public final class ImeVisibilityInstrumentationTest {
    @Test
    public void reportsImeChangesEvenWhenWebViewConsumesInsets() {
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            scenario.onActivity(activity -> {
                MarkTextWebView webView = activity.findViewById(R.id.webview);
                webView.setOnApplyWindowInsetsListener((view, insets) -> WindowInsets.CONSUMED);
                for (boolean visible : new boolean[] { true, false }) {
                    WindowInsets insets = new WindowInsets.Builder()
                        .setVisible(WindowInsets.Type.ime(), visible)
                        .build();
                    assertTrue(webView.dispatchApplyWindowInsets(insets).isConsumed());
                    assertEquals(Boolean.valueOf(visible), activity.getImeVisibility());
                }
            });
        }
    }
}
