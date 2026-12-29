package io.github.renakoni.marktextandroid;

import java.io.IOException;
import java.util.function.Consumer;
import java.util.function.Supplier;

/** Serializes local credential changes, including across Activity recreation. */
final class CloudAccount {
    interface Refresh {
        CloudTokenStore run(CloudTokenStore tokens, long now) throws CloudProviderException, IOException;
    }

    private final Supplier<String> read;
    private final Consumer<String> write;

    CloudAccount(Supplier<String> read, Consumer<String> write) {
        this.read = read;
        this.write = write;
    }

    CloudTokenStore current() {
        synchronized (CloudAccount.class) {
            return CloudTokenStore.parse(read.get());
        }
    }

    void set(CloudTokenStore tokens) {
        synchronized (CloudAccount.class) {
            write.accept(tokens == null ? null : tokens.serialize());
        }
    }

    CloudTokenStore require(String session) throws CloudProviderException {
        CloudTokenStore tokens = current();
        if (tokens == null) {
            throw new CloudProviderException("CLOUD_NOT_CONNECTED", "No cloud account is connected");
        }
        if (!tokens.accountSession.equals(session)) {
            throw new CloudProviderException("CLOUD_ACCOUNT_CHANGED", "The cloud account changed");
        }
        return tokens;
    }

    CloudTokenStore disconnect(String session) throws CloudProviderException {
        synchronized (CloudAccount.class) {
            CloudTokenStore tokens = require(session);
            set(null);
            return tokens;
        }
    }

    CloudTokenStore fresh(String session, Refresh refresh) throws IOException, CloudProviderException {
        CloudTokenStore tokens = require(session);
        long now = System.currentTimeMillis();
        if (tokens.isAccessTokenFresh(now)) return tokens;

        // Keep the network call outside the lock. Signing out or replacing a
        // login must win over a late refresh, including an invalid-grant error.
        CloudTokenStore refreshed;
        try {
            refreshed = refresh.run(tokens, now).withSessionOf(tokens);
        } catch (CloudProviderException ex) {
            if ("CLOUD_AUTH_EXPIRED".equals(ex.code)) {
                synchronized (CloudAccount.class) {
                    requireCurrentGrant(tokens);
                    set(null);
                }
            }
            throw ex;
        }
        synchronized (CloudAccount.class) {
            requireCurrentGrant(tokens);
            set(refreshed);
            return refreshed;
        }
    }

    // A new picker grant for the same Drive user keeps the document session but replaces tokens.
    private void requireCurrentGrant(CloudTokenStore started) throws CloudProviderException {
        CloudTokenStore current = require(started.accountSession);
        if (!current.refreshToken.equals(started.refreshToken) || !current.accessToken.equals(started.accessToken)) {
            throw new CloudProviderException("CLOUD_ACCOUNT_CHANGED", "The cloud authorization changed");
        }
    }
}
