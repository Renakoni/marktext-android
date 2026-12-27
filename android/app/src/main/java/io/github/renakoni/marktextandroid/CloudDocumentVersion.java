package io.github.renakoni.marktextandroid;

import org.json.JSONObject;

/** A missing version still permits opening or creating a copy, never replacing content. */
final class CloudDocumentVersion {

    private CloudDocumentVersion() {}

    static String read(JSONObject metadata, String key) {
        Object value = metadata.opt(key);
        return value instanceof String ? (String) value : "";
    }

    static void require(String version) throws CloudProviderException {
        if (version == null || version.trim().isEmpty() || "*".equals(version.trim())) {
            throw new CloudProviderException(
                "CLOUD_VERSION_MISSING",
                "The cloud version could not be verified. Save a copy or reopen the document."
            );
        }
    }
}
