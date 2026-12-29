package io.github.renakoni.marktextandroid.editor

import kotlinx.coroutines.async
import kotlinx.coroutines.test.runTest
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class EditorControllerTest {
    private val changes = mutableListOf<Triple<Long, Long, Boolean>>()
    private val initial = "# 一\n\n春\u2028天 \"</script>\" 🌱"
    private val controller = EditorController(7, initial) { id, rev, pending ->
        changes += Triple(id, rev, pending)
    }
    private val sent = mutableListOf<JSONObject>()
    private lateinit var port: MuyuChannel
    private var instance = 0
    private var onRequest: (JSONObject) -> Unit = { answer(it) }

    private fun message(type: String) = JSONObject().put("protocol", 1)
        .put("instanceId", "page-$instance").put("type", type)

    private fun send(json: JSONObject) {
        port.receive(json) { raw ->
            val request = JSONObject(raw)
            sent.add(request)
            onRequest(request)
        }
    }

    private fun answer(request: JSONObject, revision: Long = 0, text: String = initial, pending: Boolean = false) {
        send(message("result").put("requestId", request.getLong("requestId")).put("revision", revision)
            .put("markdown", text).put("pendingComposition", pending))
    }

    private fun change(revision: Long, pending: Boolean) {
        send(message("changed").put("revision", revision).put("pendingComposition", pending))
    }

    private suspend fun open() {
        instance++
        port = controller.connect { _, _ -> error("Unexpected navigation") }
        send(message("ready").put("commands", JSONArray(listOf("undo", "export", "state", "image"))))
        controller.open(port, "/muyu-images/test/", "zh-Hans")
    }

    private suspend fun fails(code: String, block: suspend () -> Unit) {
        try {
            block()
            error("Expected $code")
        } catch (failure: EditorFailure) {
            assertEquals(code, failure.code)
        }
    }

    @Test fun pendingInputAndLateAcknowledgementNeverCloseNewerText() = runTest {
        open()
        assertEquals(initial, sent.single().getString("markdown"))
        assertEquals("zh-Hans", sent.single().getString("locale"))
        assertEquals("page-1", sent.single().getString("instanceId"))
        change(7, false)
        onRequest = { answer(it, 7, "第七版") }
        val copy = controller.snapshot()
        change(7, true)
        fails("COMPOSITION_PENDING") { controller.snapshot() }
        fails("COMPOSITION_PENDING") { controller.command("undo") }
        assertFalse(controller.close(copy.revision))
        change(8, false)
        change(6, false)
        assertFalse(controller.close(copy.revision))
        fails("STALE_REVISION") { controller.snapshot() }
        onRequest = { answer(it, 8, "第八版") }
        assertEquals(EditorCopy(7, 8, "第八版"), controller.snapshot())
        assertTrue(controller.close(8))
        assertEquals(8L, sent.last().getLong("revision"))
        assertEquals((1..sent.size).toList(), sent.map { it.getInt("requestId") })
        assertEquals(listOf(Triple(7L, 7L, false), Triple(7L, 7L, true), Triple(7L, 8L, false)), changes)
        fails("CHANNEL_CLOSED") { controller.snapshot() }
    }

    @Test fun malformedOrComposingSnapshotIsNeverAnEmptyDocument() = runTest {
        open()
        onRequest = { send(message("result").put("requestId", it.getLong("requestId"))
            .put("revision", 1).put("pendingComposition", false)) }
        fails("INVALID_SNAPSHOT") { controller.snapshot() }
        onRequest = { answer(it, 1, "拼音", pending = true) }
        fails("COMPOSITION_PENDING") { controller.snapshot() }
        assertEquals(initial, controller.copy.markdown)
        onRequest = { answer(it, 1, "") }
        assertEquals(EditorCopy(7, 1, ""), controller.snapshot())
        assertTrue(controller.close(1))
    }

    @Test fun rendererRetryUsesOnlyAcknowledgedTextAndRemapsRevisions() = runTest {
        open()
        change(2, false)
        onRequest = { answer(it, 2, "已提交") }
        controller.snapshot()
        val old = port
        val delayed = message("changed").put("revision", 17).put("pendingComposition", true)
        change(3, true)
        controller.disconnect(old, EditorProblem.Renderer)
        fails("UNCONFIRMED") { controller.snapshot() }
        assertFalse(controller.close(2))
        assertEquals("已提交", controller.copy.markdown)
        controller.retry()
        open()
        assertEquals("已提交", sent.last().getString("markdown"))
        old.receive(delayed) { error("disposed channel used") }
        send(delayed)
        assertFalse(controller.composing)
        assertEquals(4L, controller.revision)
        change(1, false)
        onRequest = { answer(it, 1, "已提交。") }
        assertEquals(EditorCopy(7, 5, "已提交。"), controller.snapshot())
        assertTrue(controller.close(5))
        assertEquals(1L, sent.last().getLong("revision"))
    }

    @Test fun concurrentRequestsAreMatchedByIdAndDisconnectUnblocksTheCaller() = runTest {
        open()
        onRequest = {}
        val first = async { runCatching { controller.snapshot() } }
        val second = async { controller.snapshot() }
        testScheduler.runCurrent()
        answer(sent[2], 4, "现在")
        answer(sent[1], 4, "已过期", pending = true)
        fails("COMPOSITION_PENDING") { first.await().getOrThrow() }
        assertEquals("现在", second.await().markdown)
        val blocked = async { runCatching { controller.snapshot() } }
        testScheduler.runCurrent()
        controller.disconnect(port)
        assertEquals("CHANNEL_CLOSED", (blocked.await().exceptionOrNull() as EditorFailure).code)
        assertEquals("现在", controller.copy.markdown)
    }

    @Test fun snapshotIsRequiredAndCloseCanBeRejectedByALastEdit() = runTest {
        open()
        assertFalse(controller.close(0))
        onRequest = { answer(it, 0, "changed without a new revision") }
        fails("INVALID_SNAPSHOT") { controller.snapshot() }
        assertFalse(controller.close(0))
        onRequest = { answer(it) }
        assertEquals(initial, controller.snapshot().markdown)
        onRequest = {
            change(1, false)
            send(message("error").put("requestId", it.getLong("requestId")).put("code", "STALE_REVISION"))
        }
        assertFalse(controller.close(0))
        assertTrue(controller.ready)
        assertFalse(controller.closing)
        assertFalse(controller.closed)
    }

    @Test fun exportRequiresTheExactRevisionAndValidUtf16ImageRanges() = runTest {
        open()
        val text = "🌿![图](a)"
        onRequest = { answer(it, 1, text) }
        controller.snapshot()
        val range = JSONObject().put("src", "a").put("start", 7).put("end", 8)
        onRequest = {
            send(message("result").put("requestId", it.getLong("requestId")).put("revision", 1)
                .put("pendingComposition", false).put("markdown", text)
                .put("images", JSONArray().put(range)).put("html", "<p>🌿</p>"))
        }
        val export = controller.export(1, true)
        assertEquals(listOf(EditorImageRange("a", 7, 8)), export.images)
        assertEquals("<p>🌿</p>", export.html)
        range.put("end", 99)
        fails("INVALID_EXPORT") { controller.export(1) }
        change(2, false)
        fails("STALE_REVISION") { controller.export(1) }
    }

    @Test fun unsupportedProtocolAndCapabilitiesAreRejected() = runTest {
        port = controller.connect { _, _ -> error("Unexpected navigation") }
        send(message("ready").put("protocol", 2))
        fails("UNSUPPORTED_PROTOCOL") { controller.open(port, "/test/", "en") }
        controller.disconnect(port)
        open()
        fails("UNSUPPORTED_COMMAND") { controller.command("mode") }
        assertEquals(1, sent.size)
    }

    @Test fun imagePickerCannotOutliveTheSelectionOrBeReusedInANewPage() = runTest {
        open()
        onRequest = {
            if (it.opt("command") == "state") {
                send(message("result").put("requestId", it.getLong("requestId"))
                    .put("revision", 0).put("pendingComposition", false)
                    .put("mode", "edit").put("selectionToken", 14))
            } else {
                answer(it)
            }
        }
        val selection = controller.selection()
        val src = "marktext-image://local/photo.jpg"
        assertTrue(controller.insertImage(selection, src, "原图"))
        assertEquals(14, sent.last().getInt("selectionToken"))
        controller.disconnect(port)
        open()
        assertFalse(controller.insertImage(selection, src, "原图"))
        val latest = controller.selection()
        change(1, false)
        assertFalse(controller.insertImage(latest, src, "原图"))
        assertEquals(1, sent.count { it.opt("command") == "image" })
    }

    @Test fun timedOutCloseFallsBackAfterASuccessfulSnapshot() = runTest {
        open()
        val copy = controller.snapshot()
        onRequest = {}
        assertFalse(controller.close(copy.revision))
        assertEquals(EditorProblem.Connection, controller.problem)
        assertFalse(controller.ready)
        assertEquals(copy, controller.snapshot())
        controller.retry()
        onRequest = { answer(it) }
        open()
        assertTrue(controller.ready)
    }

    @Test fun aLateCloseReplyCannotConfirmInputThatWasNeverCaptured() = runTest {
        open()
        controller.snapshot()
        onRequest = {
            change(1, false)
            answer(it)
        }
        assertFalse(controller.close(0))
        assertFalse(controller.closed)
        assertEquals(EditorProblem.Connection, controller.problem)
        fails("UNCONFIRMED") { controller.snapshot() }
    }

    @Test fun linksAllowOnlyAbsoluteSupportedTargets() {
        listOf("https://a.test/wiki/A_(B)?x=a%20b#title", "http://例子.测试/春天", "mailto:hi@a.test",
            "tel:+10000000").forEach { assertTrue(it, isExternalLink(it)) }
        listOf("javascript:alert(1)", "content://example", "file:///path", "notes:chapter", "https:notes.md",
            "https://", "./notes.md", "#part", "", "tel:", "mailto:a%0Ab", "https://a.test\n/hidden")
            .forEach { assertFalse(it, isExternalLink(it)) }
    }

    @Test fun onlyLocalImageReferencesCanReachTheDocumentResolver() {
        listOf("images/花.png", "./pictures/a%20b.jpeg", "a+b.jpg",
            "marktext-image://local/sky.png", "marktext-image://android/content%3A%2F%2Fexample")
            .forEach { assertTrue(it, isDocumentImage(it)) }
        listOf("https://a.test/a", "file:///private", "content://photos", "data:image/svg+xml,", "/etc/a",
            "C:\\photos\\a.jpg", "..%2ffile", "%2e%2e/image", "a/../secret", "hello%00.jpg", "a/%")
            .forEach { assertFalse(it, isDocumentImage(it)) }
    }
}
