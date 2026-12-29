package io.github.renakoni.marktextandroid.editor

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CancellationException
import org.json.JSONObject

data class EditorCopy(
    val sessionId: Long,
    val revision: Long,
    val markdown: String,
    val pendingComposition: Boolean = false,
)

data class EditorImageRange(val src: String, val start: Int, val end: Int)
data class EditorExport(val copy: EditorCopy, val images: List<EditorImageRange>, val html: String?)

class EditorSelection internal constructor(
    internal val owner: Any,
    internal val revision: Long,
    internal val token: Long,
)

internal enum class EditorMode(val wire: String) { Edit("edit"), Read("read"), Source("source") }

internal data class EditingState(
    val mode: EditorMode = EditorMode.Edit,
    val canUndo: Boolean = false,
    val canRedo: Boolean = false,
    val inTable: Boolean = false,
    val selection: String = "none",
    val formats: Set<String> = emptySet(),
    val block: String = "",
    val href: String? = null,
)

internal enum class EditorProblem { Unsupported, Load, Renderer, Connection }

/** Created once for each document session. The session owner alone decides when to save and close. */
class EditorController(
    val sessionId: Long,
    markdown: String,
    private val onChanged: (Long, Long, Boolean) -> Unit,
) {
    internal var copy by mutableStateOf(EditorCopy(sessionId, 0, markdown))
        private set
    internal var revision by mutableLongStateOf(0)
        private set
    internal var composing by mutableStateOf(false)
        private set
    internal var state by mutableStateOf(EditingState())
        private set
    internal var problem by mutableStateOf<EditorProblem?>(null)
        private set
    internal var ready by mutableStateOf(false)
        private set
    internal var closed by mutableStateOf(false)
        private set
    internal var closing by mutableStateOf(false)
        private set
    internal var channel by mutableStateOf<MuyuChannel?>(null)
        private set
    internal val unconfirmed get() = composing || copy.revision != revision
    private var base = 0L
    private var captured: Long? = null

    internal fun connect(onTarget: (String, String) -> Unit): MuyuChannel {
        check(!closed && !unconfirmed && channel == null)
        base = copy.revision
        state = EditingState()
        captured = null
        return MuyuChannel { message ->
            when (message.opt("type")) {
                "changed", "state" -> update(message)
                "link" -> (message.opt("href") as? String)?.let { onTarget("link", it) }
                "image" -> (message.opt("src") as? String)?.let { onTarget("image", it) }
            }
        }.also { channel = it }
    }

    internal suspend fun open(port: MuyuChannel, imageBase: String, locale: String) {
        port.open(copy.markdown, imageBase, locale)
        checkCurrent(port)
        ready = true
    }

    private fun update(message: JSONObject) {
        val number = message.integer("revision") ?: return
        val pending = message.opt("pendingComposition") as? Boolean ?: return
        if (base + number < revision) return
        if (message.opt("type") == "state" || message.has("mode")) {
            val formats = message.optJSONArray("activeFormats")
            state = EditingState(
                mode = EditorMode.entries.find { it.wire == message.opt("mode") } ?: state.mode,
                canUndo = message.optBoolean("canUndo"),
                canRedo = message.optBoolean("canRedo"),
                inTable = message.optBoolean("inTable"),
                selection = message.optString("selection", "none"),
                formats = if (formats == null) emptySet()
                    else (0 until formats.length()).mapNotNull { formats.opt(it) as? String }.toSet(),
                block = message.optString("block"),
                href = message.opt("href") as? String,
            )
        }
        if (base + number != revision || pending != composing) {
            revision = base + number
            composing = pending
            onChanged(sessionId, revision, pending)
        }
    }

    private fun checkCurrent(port: MuyuChannel) {
        if (port !== channel || closed) throw EditorFailure("CHANNEL_CLOSED")
    }

    internal fun supports(name: String) = ready && name in channel?.commands.orEmpty()

    internal suspend fun command(name: String, vararg args: Pair<String, Any>): JSONObject {
        val port = channel ?: throw EditorFailure("NOT_OPEN")
        if (!ready || closing) throw EditorFailure("NOT_OPEN")
        if (composing && name != "style") throw EditorFailure("COMPOSITION_PENDING")
        val result = port.command(name, *args)
        checkCurrent(port)
        if (name == "state") update(result)
        return result
    }

    internal suspend fun selection(): EditorSelection {
        val result = command("state")
        val token = result.integer("selectionToken") ?: throw EditorFailure("STALE_SELECTION")
        val current = channel ?: throw EditorFailure("CHANNEL_CLOSED")
        if (state.mode != EditorMode.Edit || result.integer("revision") != revision - base) {
            throw EditorFailure("STALE_SELECTION")
        }
        return EditorSelection(current.identity, revision, token)
    }

    internal suspend fun insert(selection: EditorSelection, name: String, vararg args: Pair<String, Any>) {
        if (selection.owner !== channel?.identity || selection.revision != revision || state.mode != EditorMode.Edit) {
            throw EditorFailure("STALE_SELECTION")
        }
        command(name, "selectionToken" to selection.token, *args)
    }

    suspend fun insertImage(selection: EditorSelection, src: String, alt: String): Boolean = try {
        insert(selection, "image", "src" to src, "alt" to alt)
        true
    } catch (_: EditorFailure) {
        false
    }

    suspend fun reloadImages(): Boolean = try {
        command("reloadImages")
        true
    } catch (_: EditorFailure) {
        false
    }

    suspend fun snapshot(): EditorCopy {
        if (closed || closing) throw EditorFailure("CHANNEL_CLOSED")
        val port = channel
        if (port == null || !ready) {
            if (unconfirmed) throw EditorFailure("UNCONFIRMED")
            captured = copy.revision
            return copy
        }
        if (composing) throw EditorFailure("COMPOSITION_PENDING")
        return capture(port)
    }

    // The next Activity must not mistake a retiring page for a fresh, editable mount.
    internal suspend fun finishForRecreation() {
        val port = channel ?: return
        if (!ready || composing || closing) return
        ready = false
        closing = true
        try {
            capture(port)
        } finally {
            closing = false
        }
    }

    private suspend fun capture(port: MuyuChannel): EditorCopy {
        val message = port.request("snapshot")
        checkCurrent(port)
        val result = readCopy(message)
        if (result.revision > revision) update(message)
        copy = result
        captured = result.revision
        return result
    }

    private fun readCopy(message: JSONObject): EditorCopy {
        val local = message.integer("revision") ?: throw EditorFailure("INVALID_SNAPSHOT")
        val text = message.opt("markdown") as? String ?: throw EditorFailure("INVALID_SNAPSHOT")
        if (composing || message.opt("pendingComposition") != false) throw EditorFailure("COMPOSITION_PENDING")
        if (base + local < revision) throw EditorFailure("STALE_REVISION")
        val result = EditorCopy(sessionId, base + local, text)
        if (result.revision == copy.revision && result.markdown != copy.markdown) {
            throw EditorFailure("INVALID_SNAPSHOT")
        }
        return result
    }

    suspend fun export(revision: Long, print: Boolean = false): EditorExport {
        if (revision != this.revision || captured != revision) throw EditorFailure("STALE_REVISION")
        val message = command("export", "revision" to revision - base, "print" to print)
        val result = readCopy(message)
        if (result != copy || result.revision != revision) throw EditorFailure("STALE_REVISION")
        val images = message.optJSONArray("images") ?: throw EditorFailure("INVALID_EXPORT")
        var previousEnd = 0
        val ranges = List(images.length()) { i ->
            val image = images.optJSONObject(i) ?: throw EditorFailure("INVALID_EXPORT")
            val src = image.opt("src") as? String ?: throw EditorFailure("INVALID_EXPORT")
            val start = image.integer("start") ?: throw EditorFailure("INVALID_EXPORT")
            val end = image.integer("end") ?: throw EditorFailure("INVALID_EXPORT")
            if (start < previousEnd || end <= start || end > result.markdown.length) {
                throw EditorFailure("INVALID_EXPORT")
            }
            previousEnd = end.toInt()
            EditorImageRange(src, start.toInt(), previousEnd)
        }
        val html = message.opt("html") as? String
        if (print && html.isNullOrBlank()) throw EditorFailure("INVALID_EXPORT")
        return EditorExport(result, ranges, html)
    }

    suspend fun close(revision: Long): Boolean {
        if (closing || closed || unconfirmed || captured != revision || this.revision != revision) return false
        val port = channel
        closing = true
        try {
            if (port != null && ready) {
                port.request("close", "revision" to revision - base)
                checkCurrent(port)
                if (unconfirmed || this.revision != revision) {
                    disconnect(port, EditorProblem.Connection)
                    return false
                }
            }
            closed = true
            if (port != null) disconnect(port)
            return true
        } catch (cancelled: CancellationException) {
            if (port != null) disconnect(port, EditorProblem.Connection)
            throw cancelled
        } catch (failure: EditorFailure) {
            // A lost acknowledgement may mean the page is already unmounted.
            if (port != null && failure.code in setOf("TIMEOUT", "CHANNEL_CLOSED")) {
                disconnect(port, EditorProblem.Connection)
            }
            return false
        } finally {
            closing = false
        }
    }

    internal fun disconnect(port: MuyuChannel, reason: EditorProblem? = null) {
        if (channel !== port) return
        channel = null
        ready = false
        problem = reason ?: if (!closed && unconfirmed) EditorProblem.Connection else null
        port.dispose()
    }

    /** Only called after the user explicitly chooses to continue from the displayed copy. */
    internal fun retry() {
        if (unconfirmed) {
            revision++
            composing = false
            copy = copy.copy(revision = revision)
            onChanged(sessionId, revision, false)
        }
        problem = null
    }
}
