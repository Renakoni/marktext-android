package io.github.renakoni.marktextandroid;

import static org.junit.Assert.assertEquals;

import androidx.test.ext.junit.runners.AndroidJUnit4;
import java.net.HttpURLConnection;
import java.net.URL;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public class CloudRenameInstrumentationTest {
    @Test
    public void androidHttpsAcceptsMetadataPatchWithoutConnecting() throws Exception {
        // The desktop JVM and Android have different URL connection implementations.
        HttpURLConnection connection = (HttpURLConnection) new URL("https://example.invalid/item").openConnection();
        try {
            connection.setRequestMethod("PATCH");
            connection.setDoOutput(true);
            assertEquals("PATCH", connection.getRequestMethod());
        } finally {
            connection.disconnect();
        }
    }
}
