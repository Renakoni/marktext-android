package io.github.renakoni.marktextandroid;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import org.json.JSONObject;
import org.junit.Test;

public class CloudAuthFlowTest {
    private String saved;
    private final CloudAuthFlow flow = newFlow();

    private CloudAuthFlow newFlow() {
        return new CloudAuthFlow(() -> saved, value -> saved = value);
    }

    @Test
    public void coldStartConsumesOnceAndVisibilityCannotCancelAnExchange() throws Exception {
        flow.start("A", "first", "pkce", "FOLDER");
        CloudAuthFlow restarted = newFlow();
        assertNull(restarted.consume("wrong"));
        JSONObject trip = restarted.consume("first");
        assertEquals("A", trip.getString("requestId"));
        assertEquals("pkce", trip.getString("verifier"));
        assertEquals("FOLDER", trip.getString("pick"));
        assertFalse(saved.contains("pkce"));
        assertNull(restarted.consume("first"));
        assertFalse(restarted.cancel("A", true));
        assertFalse(restarted.start("B", "next", "other", "SIGN_IN"));
        assertTrue(restarted.finish("A", () -> {}));
        assertFalse(restarted.finish("A", () -> fail("duplicate")));
        assertNull(saved);
    }

    @Test
    public void leavingTheBrowserWithoutARedirectAbandonsOnlyThatRequest() throws Exception {
        flow.start("A", "first", "pkce", "DOCUMENT");
        assertTrue(flow.cancel("A", true));
        flow.start("B", "next", "other", "SIGN_IN");
        assertFalse(flow.cancel("A", false));
        assertNull(flow.consume("first"));
        assertEquals("B", flow.consume("next").getString("requestId"));
    }

    @Test
    public void failedExchangeMarkerRetiresTheCallbackAndAllowsAnotherLogin() throws Exception {
        CloudAuthFlow browser = new CloudAuthFlow(() -> saved, value -> {
            if ("A".equals(value)) throw new IllegalStateException("credential write failed");
            saved = value;
        });
        browser.start("A", "first", "pkce", "DOCUMENT");
        assertThrows(IllegalStateException.class, () -> browser.consume("first"));
        assertNull(browser.consume("first"));
        assertTrue(browser.start("B", "next", "other", "SIGN_IN"));
        assertEquals("B", browser.consume("next").getString("requestId"));
        assertTrue(browser.finish("B", () -> {}));
    }

    @Test
    public void cancelOrDisconnectDuringExchangeCannotCommitTokensLater() throws Exception {
        flow.start("A", "first", "pkce", "DOCUMENT");
        flow.consume("first");
        assertTrue(flow.cancel("A", false));
        flow.start("B", "next", "other", "SIGN_IN");
        flow.consume("next");
        assertFalse(flow.finish("A", () -> fail("abandoned login")));
        flow.clear();
        assertFalse(flow.finish("B", () -> fail("disconnected")));
    }

    @Test
    public void anOldActivityCannotReplaceANewerLogin() throws Exception {
        flow.start("A", "first", "pkce", "DOCUMENT");
        flow.consume("first");
        CloudAuthFlow replacement = newFlow();
        replacement.start("B", "next", "other", "SIGN_IN");
        assertFalse(flow.finish("A", () -> fail("replaced")));
        assertEquals("B", replacement.consume("next").getString("requestId"));
        assertTrue(replacement.finish("B", () -> {}));
    }
}
