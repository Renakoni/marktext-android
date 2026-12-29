package io.github.renakoni.marktextandroid

import io.github.renakoni.marktextandroid.storage.CloudPick
import io.github.renakoni.marktextandroid.storage.FileTarget
import io.github.renakoni.marktextandroid.storage.StorageException
import io.github.renakoni.marktextandroid.storage.StorageFailure
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.IOException

class NativeCloudTest {
    private val saved = mutableMapOf<String, String?>()
    private val requests = mutableListOf<HttpTransport.Request>()
    private val responses = ArrayDeque<() -> HttpTransport.Response>()
    private val one = "onedrive"
    private val google = "googledrive"
    private val googleId = "client.apps.googleusercontent.com"
    private val cloud = newCloud()

    private fun newCloud(clientId: String = googleId) = NativeCloud(
        object : CloudCredentials {
            override fun read(name: String) = saved[name]
            override fun write(name: String, value: String?) { saved[name] = value }
        },
        "test.app",
        clientId,
        { request ->
            requests.add(request)
            check(responses.isNotEmpty()) { "Unexpected network operation" }
            responses.removeFirst()()
        },
    )

    @Test
    fun sharingNewerOneDriveContentDoesNotAdvanceTheEditorVersion() = runBlocking {
        val session = connect(one)
        val uri = "cloud:onedrive:file:1"
        reply("""{"name":"note.md","eTag":"A"}""")
        reply("\uFEFF开头\r\n")
        val editor = cloud.read(uri, session)
        assertEquals("开头\n", editor.markdown)
        assertEquals("A", editor.target.version)
        assertEquals("crlf", editor.target.lineEnding)
        assertTrue(editor.target.hasBom)
        reply("""{"name":"note.md","eTag":"B"}""")
        reply("elsewhere")
        assertEquals("B", cloud.read(uri, session).target.version)
        reply("{}", 412)
        fails(StorageFailure.CONFLICT) { cloud.write(editor.target, "修改\n") }
        assertEquals("A", requests.last().headers["If-Match"])
        assertEquals("\uFEFF修改\r\n", requests.last().body.decodeToString())
        assertTrue(requests.last().url.contains("file%3A1"))
        assertEquals("A", editor.target.version)

        reply("""{"id":"copy","name":"copy.md","eTag":"C"}""", 201)
        val copy = cloud.create(one, session, null, "copy", "修改\n")
        assertEquals("cloud:onedrive:copy", copy.uri)
        assertEquals("C", copy.version)
        assertTrue(requests.last().url.endsWith("conflictBehavior=fail"))
        assertEquals("A", editor.target.version)
    }

    @Test
    fun writesChainOnlyTheVersionReturnedByTheAcceptedSave() = runBlocking {
        val session = connect(one)
        val first = target(one, session, "A")
        reply("""{"name":"doc.md","eTag":"B"}""")
        reply("""{"name":"doc.md","eTag":"C"}""")
        val second = cloud.write(first, "v7")
        val third = cloud.write(second, "v8")
        assertEquals(listOf("A", "B"), requests.map { it.headers["If-Match"] })
        assertEquals("C", third.version)
        assertEquals(session, third.accountSession)
        assertEquals("A", first.version)
    }

    @Test
    fun missingVersionsAndReadOnlyFilesNeverStartUploads() = runBlocking {
        for (provider in listOf(one, google)) {
            val session = connect(provider)
            for (version in listOf(null, "", " ", "*", " * ")) {
                fails(StorageFailure.CONFLICT) { cloud.write(target(provider, session, version), "changes") }
            }
            fails(StorageFailure.READ_ONLY) { cloud.write(target(provider, session, "A").copy(canWrite = false), "x") }
        }
        assertTrue(requests.isEmpty())
    }

    @Test
    fun googleDrivePreflightConflictDoesNotSendContent() = runBlocking {
        val session = connect(google)
        val metadata = """{"name":"doc.md","mimeType":"text/markdown","capabilities":{"canModifyContent":true},"headRevisionId":"A"}"""
        reply(metadata)
        reply("我")
        val editor = cloud.read("cloud:googledrive:id", session)
        assertEquals("我", editor.markdown)
        reply(metadata.replace("\"A\"", "\"B\""))
        fails(StorageFailure.CONFLICT) { cloud.write(editor.target, "edit") }
        assertEquals(listOf("GET", "GET", "GET"), requests.map { it.method })
        assertEquals("A", editor.target.version)
    }

    @Test
    fun uploadRejectionAndAnUnsafeDownloadRedirectFailClosed() = runBlocking {
        val session = connect(google)
        reply("""{"headRevisionId":"A","capabilities":{"canModifyContent":true}}""")
        reply("{}", 412)
        fails(StorageFailure.CONFLICT) { cloud.write(target(google, session, "A"), "edit") }
        val oneSession = connect(one)
        reply("""{"name":"doc.md","eTag":"A"}""")
        responses.add {
            HttpTransport.Response(302, mapOf("Location" to "http://example.invalid/document"), byteArrayOf())
        }
        fails(StorageFailure.IO) { cloud.read("cloud:onedrive:id", oneSession) }
        assertEquals(4, requests.size)
    }

    @Test
    fun replacedOneDriveDocumentIsRejectedBeforeDownloadingBinaryContent() = runBlocking {
        val session = connect(one)
        reply("""{"name":"movie.mp4","eTag":"B"}""")
        reply("unrelated content")
        fails(StorageFailure.UNSUPPORTED) { cloud.read("cloud:onedrive:id", session) }
        assertEquals(1, requests.size)
    }

    @Test
    fun oneDriveRenameRejectsShortcutsAndChangedVersionsBeforeSendingAPatch() = runBlocking {
        val session = connect(one)
        val file = target(one, session, "A")
        reply("""{"id":"id","name":"doc.md","file":{},"remoteItem":{},"eTag":"A"}""")
        fails(StorageFailure.READ_ONLY) { cloud.rename(file, "copy") }
        reply("""{"id":"id","name":"doc.md","file":{},"eTag":"B"}""")
        fails(StorageFailure.CONFLICT) { cloud.rename(file, "copy") }
        reply("""{"id":"id","name":"doc.md","file":{},"eTag":"A"}""")
        reply("""{"id":"id","name":"copy.md","eTag":"C"}""")
        val renamed = cloud.rename(file, "copy")
        assertEquals(listOf("GET", "GET", "GET", "PATCH"), requests.map { it.method })
        assertEquals("A", requests.last().headers["If-Match"])
        assertEquals(file.copy(displayName = "copy.md", version = "C"), renamed)
    }

    @Test
    fun listIsBoundToItsLoginAndOrdersFoldersFirst() = runBlocking {
        val session = connect(one)
        reply("""{"value":[{"id":"d","name":"z.md","size":4},{"id":"f","name":"Folder","folder":{}},
            {"id":"a","name":"a.md","size":10},{"id":"b","name":"movie.mp4"}]}""")
        val entries = cloud.list(one, session)
        assertEquals(listOf("f", "a", "d"), entries.map { it.id })
        assertNull(entries.first().size)
        assertEquals(10L, entries[1].size)
        responses.add {
            connect(one)
            response("""{"value":[]}""")
        }
        fails(StorageFailure.ACCOUNT) { cloud.list(one, session) }
        val current = cloud.state(one).accountSession
        assertNotEquals(current, session)
        fails(StorageFailure.ACCOUNT) { cloud.disconnect(one, session) }
        fails(StorageFailure.ACCOUNT) { cloud.write(target(one, session, "A"), "edit") }
        fails(StorageFailure.ACCOUNT) { cloud.read("cloud:onedrive:id", null) }
        assertEquals(2, requests.size)
        assertEquals(current, cloud.state(one).accountSession)
    }

    @Test
    fun offlineRefreshAndLateUploadResultsDoNotReplaceCredentials() = runBlocking {
        val session = connect(one, expiresAt = 0)
        responses.add { throw IOException("private test path") }
        fails(StorageFailure.IO) { cloud.read("cloud:onedrive:id", session) }
        assertEquals(session, cloud.state(one).accountSession)
        reply("""{"access_token":"new","refresh_token":"new-rt","expires_in":3600}""")
        responses.add {
            connect(one)
            response("""{"name":"doc.md","eTag":"B"}""")
        }
        fails(StorageFailure.ACCOUNT) { cloud.write(target(one, session, "A"), "edit") }
        assertEquals("Bearer new", requests.last().headers["Authorization"])
        assertNotEquals(session, cloud.state(one).accountSession)
    }

    @Test
    fun consecutiveGooglePicksKeepRecentFilesOnlyForTheSameDriveUser() = runBlocking {
        suspend fun pick(id: String, user: String): String {
            val browser = newCloud()
            browser.begin(google, CloudPick.DOCUMENT) {}
            reply("""{"access_token":"$id","refresh_token":"refresh-$id","expires_in":3600}""")
            reply("""{"user":{"emailAddress":"same@example.org","displayName":"User","permissionId":"$user"}}""")
            val account = browser.finish(google, pendingState(google), "code", null, id)!!.state
            assertEquals("same@example.org", account.accountName)
            return account.accountSession!!
        }

        val session = pick("first", "one")
        assertEquals(session, pick("second", "one"))
        reply("""{"name":"first.md","headRevisionId":"A","capabilities":{"canModifyContent":true}}""")
        reply("recent")
        assertEquals("recent", cloud.read("cloud:googledrive:first", session).markdown)
        assertEquals("Bearer second", requests.last().headers["Authorization"])
        val other = pick("third", "two")
        assertNotEquals(session, other)
        fails(StorageFailure.ACCOUNT) { cloud.read("cloud:googledrive:first", session) }
        reply("")
        cloud.disconnect(google, other)
        assertNotEquals(other, pick("reconnected", "two"))
    }

    @Test
    fun googleFolderPickerSurvivesRestartAndCommitsExactlyOnce() = runBlocking {
        val oldSession = connect(google)
        val request = cloud.begin(google, CloudPick.FOLDER) { assertTrue(it.contains("trigger_onepick")) }
        val state = pendingState(google)
        val reopened = newCloud()
        assertNull(reopened.finish(google, "foreign", "code", null, "folder"))
        assertEquals(oldSession, cloud.state(google).accountSession)
        reply("""{"access_token":"access","refresh_token":"refresh","expires_in":3600}""")
        reply("""{"user":{"displayName":"Person"}}""")
        val result = reopened.finish(google, state, "code", null, "folder")!!
        assertEquals(request, result.requestId)
        assertEquals("folder", result.pickedId)
        assertEquals(CloudPick.FOLDER, result.pick)
        assertEquals("Person", result.state.accountName)
        assertNotEquals(oldSession, result.state.accountSession)
        assertNull(cloud.finish(google, state, "code", null, "again"))
        assertEquals(2, requests.size)
    }

    @Test
    fun canceledOrSupersededLoginNeverAdoptsAnAccount() = runBlocking {
        val session = connect(google)
        val first = cloud.begin(google, CloudPick.DOCUMENT) {}
        val firstState = pendingState(google)
        val latest = cloud.begin(google, CloudPick.DOCUMENT) {}
        assertFalse(cloud.cancel(google, first, onlyWaiting = true))
        assertNull(cloud.finish(google, firstState, "old-code", null, "old"))
        assertTrue(cloud.cancel(google, latest, onlyWaiting = true))
        cloud.begin(google, CloudPick.FOLDER) {}
        fails(StorageFailure.ACCOUNT) { cloud.finish(google, pendingState(google), "code", null, "") }
        cloud.begin(google, CloudPick.DOCUMENT) {}
        fails(StorageFailure.ACCOUNT) { cloud.finish(google, pendingState(google), null, "access_denied", null) }
        assertEquals(session, cloud.state(google).accountSession)
        assertTrue(requests.isEmpty())
    }

    @Test
    fun cancelWhileExchangingAndMissingConfigurationFailClosed() = runBlocking {
        val previous = connect(one)
        val request = cloud.begin(one, CloudPick.SIGN_IN) {}
        responses.add {
            assertFalse(cloud.cancel(one, request, onlyWaiting = true))
            assertTrue(cloud.cancel(one, request))
            response("""{"access_token":"access","refresh_token":"refresh","expires_in":3600}""")
        }
        reply("""{"displayName":"New"}""")
        assertNull(cloud.finish(one, pendingState(one), "code", null, null))
        assertEquals(previous, cloud.state(one).accountSession)
        val unavailable = newCloud("")
        assertFalse(unavailable.state(google).available)
        fails(StorageFailure.UNSUPPORTED) { unavailable.begin(google, CloudPick.DOCUMENT) {} }
        assertTrue(unavailable.state(one).available)
    }

    @Test
    fun aLateNetworkErrorCannotRejectTheNextBrowserLogin() = runBlocking {
        val request = cloud.begin(one, CloudPick.SIGN_IN) {}
        val state = pendingState(one)
        responses.add {
            cloud.cancel(one, request)
            cloud.begin(one, CloudPick.SIGN_IN) {}
            throw IOException("late")
        }
        assertNull(cloud.finish(one, state, "code", null, null))
        assertNotEquals(state, pendingState(one))
    }

    private fun target(provider: String, session: String, version: String?) =
        FileTarget("cloud:$provider:id", "doc.md", "utf8", false, version, true, true, session)

    private fun connect(provider: String, expiresAt: Long = Long.MAX_VALUE): String {
        val tokens = CloudTokenStore("access", "refresh", expiresAt, "name")
        saved["$provider.tokens"] = tokens.serialize()
        return tokens.accountSession
    }

    private fun pendingState(provider: String) = JSONObject(saved["$provider.pending"]!!).getString("state")

    private fun response(body: String, status: Int = 200) =
        HttpTransport.Response(status, emptyMap(), body.toByteArray())

    private fun reply(body: String, status: Int = 200) { responses.add { response(body, status) } }

    private suspend fun fails(kind: StorageFailure, action: suspend () -> Unit) {
        try {
            action()
            throw AssertionError("Expected $kind")
        } catch (error: StorageException) {
            assertEquals(kind, error.kind)
            assertEquals(error.code, error.message)
            assertNull(error.cause)
        }
    }
}
