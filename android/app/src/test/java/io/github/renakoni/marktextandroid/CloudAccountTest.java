package io.github.renakoni.marktextandroid;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertThrows;

import org.junit.Test;

public class CloudAccountTest {
    private String saved;
    private final CloudAccount account = new CloudAccount(() -> saved, value -> saved = value);
    private final CloudTokenStore first = new CloudTokenStore("AT", "RT", 0, "same name");
    private final CloudTokenStore second = new CloudTokenStore("AT2", "RT2", Long.MAX_VALUE, "same name");

    @Test
    public void refreshAndReopenRetainTheOriginalLoginSession() throws Exception {
        account.set(first.withAccount("same name", "drive-id"));
        String session = first.accountSession;
        CloudTokenStore refreshed = account.fresh(session, (tokens, now) -> second);
        assertEquals(session, refreshed.accountSession);
        assertEquals("AT2", refreshed.accessToken);
        CloudTokenStore reopened = new CloudAccount(() -> saved, value -> saved = value).current();
        assertEquals(session, reopened.accountSession);
        assertEquals("drive-id", reopened.driveUserId);
        assertEquals("RT2", reopened.refreshToken);
        assertEquals(second.expiresAtMillis, reopened.expiresAtMillis);
        assertEquals(second.accountName, reopened.accountName);
    }

    @Test
    public void queuedWorkCannotUseAReplacementAccountOrAnUnboundSession() {
        account.set(first);
        account.set(second);
        assertNotEquals(first.accountSession, second.accountSession);
        for (String session : new String[] {first.accountSession, null, ""}) {
            CloudProviderException error = assertThrows(CloudProviderException.class,
                () -> account.fresh(session, (tokens, now) -> { throw new AssertionError(); }));
            assertEquals("CLOUD_ACCOUNT_CHANGED", error.code);
        }
    }

    @Test
    public void lateDisconnectCannotRemoveAnotherLogin() throws Exception {
        account.set(second);
        assertThrows(CloudProviderException.class, () -> account.disconnect(first.accountSession));
        assertEquals("RT2", account.disconnect(second.accountSession).refreshToken);
        assertNull(account.current());
    }

    @Test
    public void disconnectDuringRefreshCannotRestoreTokens() {
        account.set(first);
        CloudProviderException error = assertThrows(CloudProviderException.class,
            () -> account.fresh(first.accountSession, (tokens, now) -> {
                account.disconnect(first.accountSession);
                return second;
            }));
        assertEquals("CLOUD_NOT_CONNECTED", error.code);
        assertNull(saved);
    }

    @Test
    public void lateSuccessAndExpiredTokenResponsesCannotModifyANewerLogin() {
        for (CloudTokenStore newer : new CloudTokenStore[] {second, second.withSessionOf(first)}) {
            for (boolean expired : new boolean[] {false, true}) {
                account.set(first);
                CloudProviderException error = assertThrows(CloudProviderException.class,
                    () -> account.fresh(first.accountSession, (tokens, now) -> {
                        account.set(newer);
                        if (expired) throw new CloudProviderException("CLOUD_AUTH_EXPIRED", "expired");
                        return new CloudTokenStore("late", "RT", Long.MAX_VALUE, null);
                    }));
                assertEquals("CLOUD_ACCOUNT_CHANGED", error.code);
                assertEquals(newer.accountSession, account.current().accountSession);
                assertEquals(newer.accessToken, account.current().accessToken);
            }
        }
    }

    @Test
    public void onlyDefinitiveExpiryDropsTheCurrentGrant() {
        account.set(first);
        for (String code : new String[] {"CLOUD_UNAVAILABLE", "CLOUD_AUTH_EXPIRED"}) {
            CloudProviderException error = assertThrows(CloudProviderException.class,
                () -> account.fresh(first.accountSession, (tokens, now) -> {
                    throw new CloudProviderException(code, "refresh failed");
                }));
            assertEquals(code, error.code);
            if (code.equals("CLOUD_UNAVAILABLE")) assertEquals("RT", account.current().refreshToken);
        }
        assertNull(saved);
    }
}
