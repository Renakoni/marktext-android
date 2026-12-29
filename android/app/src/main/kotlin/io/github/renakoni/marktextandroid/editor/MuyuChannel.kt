package io.github.renakoni.marktextandroid.editor

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONObject

internal class EditorFailure(val code: String) : Exception(code)

internal fun JSONObject.integer(key: String): Long? = when (val value = opt(key)) {
    is Int -> value.toLong()
    is Long -> value
    else -> null
}?.takeIf { it in 0..9_007_199_254_740_991L }

/** One main-frame mount. Requests and callbacks run in order on the main thread. */
internal class MuyuChannel(private val event: (JSONObject) -> Unit) {
    val identity = Any()
    private val ready = CompletableDeferred<Unit>()
    private var instance: String? = null
    private var send: ((String) -> Unit)? = null
    private val requests = mutableMapOf<Long, CompletableDeferred<JSONObject>>()
    private var sequence = 0L
    private var disposed = false
    var commands: Set<String> = emptySet()
        private set

    fun receive(message: JSONObject, reply: (String) -> Unit) {
        if (disposed) return
        val id = message.opt("instanceId") as? String ?: return
        if (id.isBlank()) return
        val type = message.opt("type")
        if (type == "ready" && !ready.isCompleted) {
            if (message.integer("protocol") != 1L) {
                ready.completeExceptionally(EditorFailure("UNSUPPORTED_PROTOCOL"))
                return
            }
            val list = message.optJSONArray("commands") ?: return
            commands = (0 until list.length()).mapNotNull { list.opt(it) as? String }.toSet()
            instance = id
            send = reply
            ready.complete(Unit)
            return
        }
        if (id != instance || message.integer("protocol") != 1L) return
        when (type) {
            "result", "error" -> requests.remove(message.integer("requestId"))?.complete(message)
            "changed", "state", "image", "link" -> event(message)
        }
    }

    suspend fun open(markdown: String, imageBase: String, locale: String) {
        withTimeoutOrNull(15_000) { ready.await() } ?: throw EditorFailure("TIMEOUT")
        request("open", "markdown" to markdown, "imageBase" to imageBase, "locale" to locale)
    }

    suspend fun command(name: String, vararg fields: Pair<String, Any>): JSONObject {
        if (name !in commands) throw EditorFailure("UNSUPPORTED_COMMAND")
        return request("command", "command" to name, *fields)
    }

    suspend fun request(type: String, vararg fields: Pair<String, Any>): JSONObject {
        val id = ++sequence
        val message = JSONObject().put("protocol", 1).put("instanceId", instance)
            .put("requestId", id).put("type", type)
        for ((name, value) in fields) message.put(name, value)
        // Only the initial open carries a whole document outbound. No other request
        // is allowed before it finishes, so serialization cannot reorder messages.
        val raw = if (type == "open") withContext(Dispatchers.Default) { message.toString() }
            else message.toString()
        val post = send ?: throw EditorFailure("CHANNEL_CLOSED")
        val response = CompletableDeferred<JSONObject>()
        requests[id] = response
        try {
            try {
                post(raw)
            } catch (_: IllegalStateException) {
                throw EditorFailure("CHANNEL_CLOSED")
            }
            val result = withTimeoutOrNull(30_000) { response.await() }
                ?: throw EditorFailure("TIMEOUT")
            if (result.opt("type") == "error") throw EditorFailure(result.optString("code"))
            return result
        } finally {
            requests.remove(id)
        }
    }

    fun dispose() {
        if (disposed) return
        disposed = true
        send = null
        val failure = EditorFailure("CHANNEL_CLOSED")
        ready.completeExceptionally(failure)
        val pending = requests.values.toList()
        requests.clear()
        pending.forEach { it.completeExceptionally(failure) }
    }
}
