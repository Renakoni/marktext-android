package io.github.renakoni.marktextandroid;

import java.util.UUID;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * OAuth token set for one cloud account, with dependency-free JSON
 * serialization (org.json ships in the platform). AndroidCloudCredentials
 * protects the serialized value at rest.
 */
final class CloudTokenStore {

    /** Refresh this long before the reported expiry to absorb clock skew. */
    static final long EXPIRY_MARGIN_MILLIS = 60_000;

    final String accessToken;
    final String refreshToken;
    final long expiresAtMillis;
    final String accountName;
    // Only a verified Drive ID can link two picker grants. Kept in the encrypted record.
    final String driveUserId;
    // Opaque login identity. Neither a provider credential nor an account label.
    final String accountSession;

    CloudTokenStore(String accessToken, String refreshToken, long expiresAtMillis, String accountName) {
        this(accessToken, refreshToken, expiresAtMillis, accountName, null, UUID.randomUUID().toString());
    }

    private CloudTokenStore(String accessToken, String refreshToken, long expiresAtMillis,
                            String accountName, String driveUserId, String accountSession) {
        this.accessToken = accessToken;
        this.refreshToken = refreshToken;
        this.expiresAtMillis = expiresAtMillis;
        this.accountName = accountName;
        this.driveUserId = driveUserId;
        this.accountSession = accountSession;
    }

    boolean isAccessTokenFresh(long nowMillis) {
        return accessToken != null
            && accessToken.length() > 0
            && nowMillis < expiresAtMillis - EXPIRY_MARGIN_MILLIS;
    }

    CloudTokenStore withAccount(String name, String userId) {
        return new CloudTokenStore(accessToken, refreshToken, expiresAtMillis, name, userId, accountSession);
    }

    CloudTokenStore withSessionOf(CloudTokenStore previous) {
        return new CloudTokenStore(accessToken, refreshToken, expiresAtMillis, accountName,
            previous.driveUserId, previous.accountSession);
    }

    String serialize() {
        try {
            JSONObject json = new JSONObject();
            json.put("accessToken", accessToken);
            json.put("refreshToken", refreshToken);
            json.put("expiresAtMillis", expiresAtMillis);
            json.put("accountName", accountName == null ? JSONObject.NULL : accountName);
            json.put("driveUserId", driveUserId);
            json.put("accountSession", accountSession);
            return json.toString();
        } catch (JSONException ex) {
            throw new IllegalStateException("Token serialization failed", ex);
        }
    }

    static CloudTokenStore parse(String serialized) {
        if (serialized == null || serialized.length() == 0) {
            return null;
        }
        try {
            JSONObject json = new JSONObject(serialized);
            String accessToken = json.optString("accessToken", "");
            if (!(json.opt("refreshToken") instanceof String refreshToken) || refreshToken.trim().isEmpty()
                || !(json.opt("accountSession") instanceof String session) || session.trim().isEmpty()) {
                return null;
            }
            return new CloudTokenStore(
                accessToken,
                refreshToken,
                json.optLong("expiresAtMillis", 0),
                json.isNull("accountName") ? null : json.optString("accountName", null),
                json.opt("driveUserId") instanceof String id ? id : null,
                session
            );
        } catch (JSONException ex) {
            return null;
        }
    }
}
