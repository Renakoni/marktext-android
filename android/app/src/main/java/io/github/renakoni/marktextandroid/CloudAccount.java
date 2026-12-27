package io.github.renakoni.marktextandroid;

import java.io.IOException;
import java.util.UUID;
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
            CloudTokenStore tokens = CloudTokenStore.parse(read.get());
            if (tokens != null && tokens.accountSession.isEmpty()) {
                // Upgrade existing grants once without requiring another browser trip.
                tokens = tokens.withSession(UUID.randomUUID().toString());
                set(tokens);
            }
            return tokens;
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
            refreshed = refresh.run(tokens, now).withSession(session);
        } catch (CloudProviderException ex) {
            if ("CLOUD_AUTH_EXPIRED".equals(ex.code)) {
                synchronized (CloudAccount.class) {
                    require(session);
                    set(null);
                }
            }
            throw ex;
        }
        synchronized (CloudAccount.class) {
            require(session);
            set(refreshed);
            return refreshed;
        }
    }
}
