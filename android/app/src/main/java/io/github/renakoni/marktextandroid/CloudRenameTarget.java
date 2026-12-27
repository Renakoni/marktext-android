package io.github.renakoni.marktextandroid;

import java.nio.charset.StandardCharsets;
import org.json.JSONObject;

/** Metadata for a rename. Only the original file id is a valid result. */
final class CloudRenameTarget {
    final String name;
    final String version;

    CloudRenameTarget(JSONObject item, String fileId, String versionField) throws CloudProviderException {
        this(item, fileId, versionField, "");
    }

    CloudRenameTarget(JSONObject item, String fileId, String versionField, String fallback)
        throws CloudProviderException {
        if (item == null || !fileId.equals(item.opt("id")) || !(item.opt("name") instanceof String)
            || item.optString("name").trim().isEmpty()) {
            throw new CloudProviderException("DOCUMENT_RENAME_FAILED", "The cloud item could not be verified");
        }
        name = item.optString("name");
        String reported = CloudDocumentVersion.read(item, versionField);
        version = reported.isEmpty() ? fallback : reported;
    }

    static byte[] body(String name) {
        return ("{\"name\":" + JSONObject.quote(name) + "}").getBytes(StandardCharsets.UTF_8);
    }
}
