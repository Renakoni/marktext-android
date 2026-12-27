package io.github.renakoni.marktextandroid;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import java.nio.charset.StandardCharsets;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.junit.Test;

public class OneDriveGraphClientTest {

    /** Canned transport recording requests and replaying queued responses. */
    private static final class FakeTransport implements HttpTransport {

        final List<Request> requests = new ArrayList<>();
        final Deque<Response> responses = new ArrayDeque<>();

        void enqueue(int status, String body) {
            enqueue(status, new LinkedHashMap<>(), body);
        }

        void enqueue(int status, Map<String, String> headers, String body) {
            responses.addLast(new Response(
                status,
                headers,
                body == null ? new byte[0] : body.getBytes(StandardCharsets.UTF_8)
            ));
        }

        @Override
        public Response execute(Request request) {
            requests.add(request);
            if (responses.isEmpty()) {
                throw new IllegalStateException("No canned response for " + request.url);
            }
            return responses.removeFirst();
        }
    }

    @Test
    public void authorizeUrlCarriesPkceStateAndScopes() {
        String url = OneDriveGraphClient.buildAuthorizeUrl(
            "client-123", "app.debug://oauth/onedrive", "state-x", "challenge-y");

        assertTrue(url.startsWith(OneDriveGraphClient.AUTHORITY + "/authorize?"));
        assertTrue(url.contains("client_id=client-123"));
        assertTrue(url.contains("redirect_uri=app.debug%3A%2F%2Foauth%2Fonedrive"));
        assertTrue(url.contains("state=state-x"));
        assertTrue(url.contains("code_challenge=challenge-y"));
        assertTrue(url.contains("code_challenge_method=S256"));
        assertTrue(url.contains("scope=openid+offline_access+User.Read+Files.ReadWrite"));
        assertTrue(url.contains("response_mode=query"));
    }

    @Test
    public void codeExchangeParsesTokensAndComputesExpiry() throws Exception {
        FakeTransport transport = new FakeTransport();
        transport.enqueue(200, "{\"access_token\":\"AT\",\"refresh_token\":\"RT\",\"expires_in\":3600}");

        OneDriveGraphClient.TokenResult result = new OneDriveGraphClient(transport)
            .exchangeCode("client", "app://oauth/onedrive", "code-1", "verifier-1", 1_000_000L);

        assertEquals("AT", result.tokens.accessToken);
        assertEquals("RT", result.tokens.refreshToken);
        assertEquals(1_000_000L + 3_600_000L, result.tokens.expiresAtMillis);

        String form = new String(transport.requests.get(0).body, StandardCharsets.UTF_8);
        assertTrue(form.contains("grant_type=authorization_code"));
        assertTrue(form.contains("code=code-1"));
        assertTrue(form.contains("code_verifier=verifier-1"));
    }

    @Test
    public void refreshKeepsThePreviousRefreshTokenWhenOmitted() throws Exception {
        FakeTransport transport = new FakeTransport();
        transport.enqueue(200, "{\"access_token\":\"AT2\",\"expires_in\":3600}");
        CloudTokenStore previous = new CloudTokenStore("AT1", "RT1", 0, "user@example.com");

        OneDriveGraphClient.TokenResult result =
            new OneDriveGraphClient(transport).refresh("client", previous, 5_000L);

        assertEquals("AT2", result.tokens.accessToken);
        assertEquals("RT1", result.tokens.refreshToken);
        assertEquals("user@example.com", result.tokens.accountName);
    }

    @Test
    public void invalidGrantOnRefreshMapsToAuthExpired() {
        FakeTransport transport = new FakeTransport();
        transport.enqueue(400, "{\"error\":\"invalid_grant\",\"error_description\":\"AADSTS70000: expired\"}");

        try {
            new OneDriveGraphClient(transport)
                .refresh("client", new CloudTokenStore("AT", "RT", 0, null), 0);
            fail("expected CloudProviderException");
        } catch (CloudProviderException ex) {
            assertEquals("CLOUD_AUTH_EXPIRED", ex.code);
        } catch (Exception ex) {
            fail("unexpected " + ex);
        }
    }

    @Test
    public void listingFollowsPagesAndKeepsFoldersPlusMarkdownCandidatesOnly() throws Exception {
        FakeTransport transport = new FakeTransport();
        transport.enqueue(200, "{\"value\":["
            + "{\"id\":\"f1\",\"name\":\"Notes\",\"folder\":{},\"size\":0},"
            + "{\"id\":\"d1\",\"name\":\"readme.md\",\"file\":{},\"size\":10,\"lastModifiedDateTime\":\"2026-08-07T00:00:00Z\"},"
            + "{\"id\":\"x1\",\"name\":\"photo.jpg\",\"file\":{},\"size\":999}"
            + "],\"@odata.nextLink\":\"https://graph.microsoft.com/v1.0/next-page\"}");
        transport.enqueue(200, "{\"value\":["
            + "{\"id\":\"d2\",\"name\":\"todo.txt\",\"file\":{},\"size\":5}"
            + "]}");

        List<OneDriveGraphClient.Entry> entries =
            new OneDriveGraphClient(transport).listFolder("AT", null);

        assertEquals(3, entries.size());
        assertEquals("f1", entries.get(0).id);
        assertTrue(entries.get(0).isFolder);
        assertEquals("d1", entries.get(1).id);
        assertFalse(entries.get(1).isFolder);
        assertEquals("d2", entries.get(2).id);
        assertEquals("https://graph.microsoft.com/v1.0/next-page", transport.requests.get(1).url);
        assertTrue(transport.requests.get(0).url.startsWith(
            OneDriveGraphClient.GRAPH + "/me/drive/root/children?"));
    }

    @Test
    public void listReadsTheLastPageOfLargeFolders() throws Exception {
        FakeTransport transport = new FakeTransport();
        for (int page = 1; page <= 20; page++) {
            transport.enqueue(200, "{\"value\":[],\"@odata.nextLink\":\"https://graph.microsoft.com/v1.0/next-"
                + page + "\"}");
        }
        transport.enqueue(200, "{\"value\":[{\"id\":\"last\",\"name\":\"last.md\",\"file\":{}}]}");

        List<OneDriveGraphClient.Entry> entries = new OneDriveGraphClient(transport).listFolder("AT", null);

        assertEquals(1, entries.size());
        assertEquals("last", entries.get(0).id);
        assertEquals(21, transport.requests.size());
    }

    @Test
    public void listStopsOnRepeatedOrForeignPageLinks() throws Exception {
        for (String next : new String[] {OneDriveGraphClient.GRAPH + "/next", "https://other.example/next"}) {
            FakeTransport transport = new FakeTransport();
            String page = "{\"value\":[],\"@odata.nextLink\":\"" + next + "\"}";
            transport.enqueue(200, page);
            transport.enqueue(200, page);

            try {
                new OneDriveGraphClient(transport).listFolder("AT", null);
                fail("Expected a pagination error");
            } catch (CloudProviderException ex) {
                assertEquals("CLOUD_REQUEST_FAILED", ex.code);
            }
            assertEquals(next.startsWith(OneDriveGraphClient.GRAPH) ? 2 : 1, transport.requests.size());
        }
    }

    @Test
    public void readFollowsThePreauthorizedRedirectWithoutTheBearerHeader() throws Exception {
        FakeTransport transport = new FakeTransport();
        transport.enqueue(200, "{\"id\":\"d1\",\"name\":\"readme.md\",\"eTag\":\"etag-1\",\"size\":5}");
        Map<String, String> redirectHeaders = new LinkedHashMap<>();
        redirectHeaders.put("Location", "https://download.example/readme");
        transport.enqueue(302, redirectHeaders, "");
        transport.enqueue(200, "hello");

        OneDriveGraphClient.FileContent file =
            new OneDriveGraphClient(transport).readFile("AT", "d1");

        assertEquals("readme.md", file.name);
        assertEquals("etag-1", file.eTag);
        assertEquals("hello", new String(file.bytes, StandardCharsets.UTF_8));
        HttpTransport.Request download = transport.requests.get(2);
        assertEquals("https://download.example/readme", download.url);
        assertFalse(download.headers.containsKey("Authorization"));
        assertEquals(0, download.maxResponseBytes);
    }

    @Test
    public void readKeepsTheWholeDocumentRegardlessOfReportedSize() throws Exception {
        FakeTransport transport = new FakeTransport();
        transport.enqueue(200, "{\"name\":\"large.md\",\"size\":1}");
        String markdown = "a".repeat(6 * 1024 * 1024) + "end";
        transport.enqueue(200, markdown);

        OneDriveGraphClient.FileContent file = new OneDriveGraphClient(transport).readFile("AT", "d1");

        assertEquals(markdown, new String(file.bytes, StandardCharsets.UTF_8));
        assertEquals(0, transport.requests.get(1).maxResponseBytes);
    }

    @Test
    public void writeSendsIfMatchAndParsesTheNewETag() throws Exception {
        FakeTransport transport = new FakeTransport();
        transport.enqueue(200, "{\"id\":\"d1\",\"name\":\"readme.md\",\"eTag\":\"etag-2\","
            + "\"lastModifiedDateTime\":\"2026-08-07T01:00:00Z\"}");

        OneDriveGraphClient.WriteResult result = new OneDriveGraphClient(transport)
            .writeFile("AT", "d1", "new".getBytes(StandardCharsets.UTF_8), "etag-1");

        assertEquals("etag-2", result.eTag);
        assertEquals("2026-08-07T01:00:00Z", result.lastModified);
        HttpTransport.Request request = transport.requests.get(0);
        assertEquals("PUT", request.method);
        assertEquals("etag-1", request.headers.get("If-Match"));
    }

    @Test
    public void createUploadsToThePathBasedEndpointWithConflictFail() throws Exception {
        FakeTransport transport = new FakeTransport();
        transport.enqueue(201, "{\"id\":\"new-1\",\"name\":\"my notes.md\",\"eTag\":\"etag-1\","
            + "\"lastModifiedDateTime\":\"2026-08-08T01:00:00Z\"}");

        OneDriveGraphClient.CreateResult result = new OneDriveGraphClient(transport)
            .createFile("AT", "folder-1", "my notes.md", "# hi".getBytes(StandardCharsets.UTF_8));

        assertEquals("new-1", result.id);
        assertEquals("etag-1", result.eTag);
        HttpTransport.Request request = transport.requests.get(0);
        assertEquals("PUT", request.method);
        // Path segments use percent encoding — URLEncoder's '+' is form
        // encoding and would create a file literally named "my+notes.md".
        assertEquals(
            OneDriveGraphClient.GRAPH
                + "/me/drive/items/folder-1:/my%20notes.md:/content?@microsoft.graph.conflictBehavior=fail",
            request.url
        );
        assertEquals("# hi", new String(request.body, StandardCharsets.UTF_8));
    }

    @Test
    public void createWithoutAFolderTargetsTheDriveRoot() throws Exception {
        FakeTransport transport = new FakeTransport();
        transport.enqueue(201, "{\"id\":\"new-1\",\"name\":\"a.md\",\"eTag\":\"e\"}");

        new OneDriveGraphClient(transport).createFile("AT", null, "a.md", new byte[] {65});

        assertTrue(transport.requests.get(0).url.startsWith(
            OneDriveGraphClient.GRAPH + "/me/drive/root:/a.md:/content"));
    }

    @Test
    public void createNameConflictMapsToCloudNameExists() {
        FakeTransport transport = new FakeTransport();
        transport.enqueue(409, "{\"error\":{\"code\":\"nameAlreadyExists\"}}");

        try {
            new OneDriveGraphClient(transport).createFile("AT", null, "a.md", new byte[] {65});
            fail("expected CloudProviderException");
        } catch (CloudProviderException ex) {
            assertEquals("CLOUD_NAME_EXISTS", ex.code);
        } catch (Exception ex) {
            fail("unexpected " + ex);
        }
    }

    @Test
    public void createKeepsTheFullPayloadAcrossFormerUploadLimits() throws Exception {
        int fourMiB = 4 * 1024 * 1024;
        for (int size : new int[] {fourMiB, fourMiB + 1, 6 * 1024 * 1024}) {
            FakeTransport transport = new FakeTransport();
            transport.enqueue(201, "{\"id\":\"new-1\",\"name\":\"big.md\",\"eTag\":\"e\","
                + "\"lastModifiedDateTime\":\"2026-08-08T01:00:00Z\"}");

            OneDriveGraphClient.CreateResult result = new OneDriveGraphClient(transport)
                .createFile("AT", null, "big.md", new byte[size]);

            assertEquals("new-1", result.id);
            assertEquals("big.md", result.name);
            assertEquals("e", result.eTag);
            assertEquals("2026-08-08T01:00:00Z", result.lastModified);
            assertEquals(size, transport.requests.get(0).body.length);
            assertTrue(transport.requests.get(0).url.endsWith("?@microsoft.graph.conflictBehavior=fail"));
        }
    }

    @Test
    public void renamePatchesOnlyTheNameOfTheCheckedItem() throws Exception {
        FakeTransport transport = new FakeTransport();
        transport.enqueue(200, "{\"id\":\"d1\",\"file\":{},\"name\":\"old.md\",\"eTag\":\"v1\"}");
        transport.enqueue(200, "{\"id\":\"d1\",\"name\":\"new.md\",\"eTag\":\"v2\"}");
        OneDriveGraphClient client = new OneDriveGraphClient(transport);
        CloudRenameTarget target = client.getRenameTarget("AT", "d1");
        CloudRenameTarget renamed = client.renameFile("AT", "d1", "new.md", target.version);

        assertEquals("new.md", renamed.name);
        assertEquals("v2", renamed.version);
        assertEquals(2, transport.requests.size());
        HttpTransport.Request patch = transport.requests.get(1);
        assertEquals("PATCH", patch.method);
        assertEquals(OneDriveGraphClient.GRAPH + "/me/drive/items/d1", patch.url);
        assertEquals("v1", patch.headers.get("If-Match"));
        assertEquals("{\"name\":\"new.md\"}", new String(patch.body, StandardCharsets.UTF_8));
    }

    @Test
    public void renameNeverFallsBackToReplacingOrCreatingContent() {
        FakeTransport transport = new FakeTransport();
        OneDriveGraphClient client = new OneDriveGraphClient(transport);
        assertEquals("CLOUD_VERSION_MISSING", assertThrows(CloudProviderException.class, () ->
            client.renameFile("AT", "d1", "new.md", "")).code);
        assertTrue(transport.requests.isEmpty());
        for (int status : new int[] {409, 412, 403, 404, 401}) {
            transport.enqueue(status, "{}");
            String code = assertThrows(CloudProviderException.class, () ->
                client.renameFile("AT", "d1", "new.md", "v1")).code;
            assertEquals(Map.of(409, "CLOUD_NAME_EXISTS", 412, "CLOUD_DOCUMENT_CONFLICT",
                403, "CLOUD_PERMISSION_DENIED", 404, "CLOUD_DOCUMENT_NOT_FOUND",
                401, "CLOUD_AUTH_EXPIRED").get(status), code);
        }
        assertEquals(5, transport.requests.size());
        for (HttpTransport.Request request : transport.requests) assertEquals("PATCH", request.method);
    }

    @Test
    public void anUnverifiedOneDriveItemCannotBeRenamed() {
        FakeTransport transport = new FakeTransport();
        assertEquals("CLOUD_VERSION_MISSING", assertThrows(CloudProviderException.class, () ->
            new OneDriveGraphClient(transport).renameFile("AT", "d1", "new.md", "*")).code);
        assertTrue(transport.requests.isEmpty());
        transport.enqueue(200, "{\"id\":\"d1\",\"name\":\"old.md\",\"file\":{}}");
        assertEquals("CLOUD_VERSION_MISSING", assertThrows(CloudProviderException.class, () ->
            new OneDriveGraphClient(transport).getRenameTarget("AT", "d1")).code);
        transport.enqueue(200, "{\"id\":\"d1\",\"name\":\"remote.md\",\"file\":{},\"remoteItem\":{},\"eTag\":\"v1\"}");
        assertEquals("CLOUD_PERMISSION_DENIED", assertThrows(CloudProviderException.class, () ->
            new OneDriveGraphClient(transport).getRenameTarget("AT", "d1")).code);
        transport.enqueue(200, "{\"id\":\"other\",\"name\":\"new.md\",\"eTag\":\"v2\"}");
        assertEquals("DOCUMENT_RENAME_FAILED", assertThrows(CloudProviderException.class, () ->
            new OneDriveGraphClient(transport).renameFile("AT", "d1", "new.md", "v1")).code);
    }

    @Test
    public void writeRequiresASpecificVersionBeforeSendingContent() {
        for (String version : new String[] {null, "", "  ", "*", " * "}) {
            FakeTransport transport = new FakeTransport();
            transport.enqueue(200, "{\"eTag\":\"new\"}");
            CloudProviderException error = assertThrows(CloudProviderException.class, () ->
                new OneDriveGraphClient(transport).writeFile("AT", "d1", new byte[] {65}, version));
            assertEquals("CLOUD_VERSION_MISSING", error.code);
            assertTrue(transport.requests.isEmpty());
        }
    }

    @Test
    public void writePermissionLossDoesNotInvalidateTheAccount() {
        FakeTransport transport = new FakeTransport();
        transport.enqueue(403, "{\"error\":{\"code\":\"accessDenied\"}}");
        CloudProviderException error = assertThrows(CloudProviderException.class, () ->
            new OneDriveGraphClient(transport).writeFile("AT", "d1", new byte[] {65}, "old"));
        assertEquals("CLOUD_PERMISSION_DENIED", error.code);
    }

    @Test
    public void writeConflictMapsToDocumentConflict() {
        FakeTransport transport = new FakeTransport();
        transport.enqueue(412, "{\"error\":{\"code\":\"resourceModified\"}}");

        try {
            new OneDriveGraphClient(transport).writeFile("AT", "d1", new byte[] {65}, "etag-old");
            fail("expected CloudProviderException");
        } catch (CloudProviderException ex) {
            assertEquals("CLOUD_DOCUMENT_CONFLICT", ex.code);
        } catch (Exception ex) {
            fail("unexpected " + ex);
        }
    }

    @Test
    public void unauthorizedGraphCallsMapToAuthExpired() {
        FakeTransport transport = new FakeTransport();
        transport.enqueue(401, "{\"error\":{\"code\":\"InvalidAuthenticationToken\"}}");

        try {
            new OneDriveGraphClient(transport).listFolder("AT", null);
            fail("expected CloudProviderException");
        } catch (CloudProviderException ex) {
            assertEquals("CLOUD_AUTH_EXPIRED", ex.code);
        } catch (Exception ex) {
            fail("unexpected " + ex);
        }
    }
}
