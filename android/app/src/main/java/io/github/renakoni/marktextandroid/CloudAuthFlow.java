package io.github.renakoni.marktextandroid;

import java.util.function.Consumer;
import java.util.function.Supplier;
import org.json.JSONException;
import org.json.JSONObject;

/** A browser trip owns its selection mode, including after a cold-start callback. */
final class CloudAuthFlow {
    private final Supplier<String> read;
    private final Consumer<String> write;
    private String exchanging;

    CloudAuthFlow(Supplier<String> read, Consumer<String> write) {
        this.read = read;
        this.write = write;
    }

    private JSONObject pending() {
        String value = read.get();
        if (value == null || !value.startsWith("{")) return null;
        try {
            return new JSONObject(value);
        } catch (JSONException ex) {
            return null;
        }
    }

    boolean start(String requestId, String state, String verifier, String pick) throws JSONException {
        synchronized (CloudAuthFlow.class) {
            if (exchanging != null) return false;
            JSONObject pending = new JSONObject();
            pending.put("requestId", requestId);
            pending.put("state", state);
            pending.put("verifier", verifier);
            pending.put("pick", pick);
            write.accept(pending.toString());
            return true;
        }
    }

    JSONObject consume(String state) {
        synchronized (CloudAuthFlow.class) {
            JSONObject pending = pending();
            // Validate even on an error redirect. An unrelated intent must
            // never consume the pending verifier or unlock a newer request.
            if (pending == null || state == null || state.isEmpty()
                || !state.equals(pending.optString("state"))
                || pending.optString("requestId").isEmpty()
                || pending.optString("verifier").isEmpty()) return null;
            String requestId = pending.optString("requestId");
            try {
                // Replace the verifier before claiming the exchange across Activity recreation.
                write.accept(requestId);
            } catch (Exception failure) {
                // Removal needs no encryption. A failed claim must not leave a replayable verifier.
                write.accept(null);
                throw failure;
            }
            exchanging = requestId;
            return pending;
        }
    }

    boolean cancel(String requestId, boolean onlyWaiting) {
        synchronized (CloudAuthFlow.class) {
            if (requestId.equals(read.get())) {
                if (onlyWaiting) return false;
                exchanging = null;
            } else {
                JSONObject pending = pending();
                if (pending == null || !requestId.equals(pending.optString("requestId"))) return false;
            }
            write.accept(null);
            return true;
        }
    }

    boolean finish(String requestId, Runnable commit) {
        synchronized (CloudAuthFlow.class) {
            if (!requestId.equals(exchanging)) return false;
            exchanging = null;
            if (!requestId.equals(read.get())) return false;
            write.accept(null);
            commit.run();
            return true;
        }
    }

    void clear() {
        synchronized (CloudAuthFlow.class) {
            exchanging = null;
            write.accept(null);
        }
    }
}
