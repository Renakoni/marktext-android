package io.github.renakoni.marktextandroid;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class CloudTokenStoreTest {

    @Test
    public void parsingRejectsGarbageAndTokenlessRecords() {
        assertNull(CloudTokenStore.parse(null));
        assertNull(CloudTokenStore.parse(""));
        assertNull(CloudTokenStore.parse("not json"));
        assertNull(CloudTokenStore.parse("{\"accessToken\":\"AT\"}"));
        assertNull(CloudTokenStore.parse("{\"refreshToken\":\"RT\",\"accountSession\":null}"));
        assertNull(CloudTokenStore.parse("{\"refreshToken\":\"RT\",\"accountSession\":\" \"}"));
    }

    @Test
    public void freshnessRespectsTheExpiryMargin() {
        CloudTokenStore tokens = new CloudTokenStore("AT", "RT", 100_000L, null);

        assertTrue(tokens.isAccessTokenFresh(100_000L - CloudTokenStore.EXPIRY_MARGIN_MILLIS - 1));
        assertFalse(tokens.isAccessTokenFresh(100_000L - CloudTokenStore.EXPIRY_MARGIN_MILLIS));
        assertFalse(new CloudTokenStore("", "RT", 100_000L, null).isAccessTokenFresh(0));
    }
}
