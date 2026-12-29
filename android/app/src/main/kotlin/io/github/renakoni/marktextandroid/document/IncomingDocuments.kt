package io.github.renakoni.marktextandroid.document

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow

class IncomingPrompt internal constructor(
    val title: String,
    val sessionId: Long,
    val revision: Long,
    val recovered: Boolean,
)

enum class IncomingChoice { CANCEL, KEEP_RECOVERY, DISCARD }

/** External intents are serialized. While the user decides, only the newest subsequent intent waits. */
class IncomingDocuments internal constructor(private val session: DocumentSession) {
    private var running = false
    private var waiting: DocumentInput? = null
    private var queued: DocumentInput? = null
    private val prompt = MutableStateFlow<IncomingPrompt?>(null)
    val blocked = prompt.asStateFlow()

    suspend fun submit(input: DocumentInput) {
        queued = input
        resume()
    }

    internal suspend fun resume() {
        if (running || waiting != null || session.choosingDestination) return
        running = true
        try {
            while (!session.choosingDestination) {
                val input = queued ?: break
                queued = null
                if (session.open { input } == OpenResult.BLOCKED) {
                    block(input)
                    break
                }
            }
        } finally {
            running = false
        }
    }

    private fun block(input: DocumentInput) {
        val current = session.state.value ?: return
        waiting = input
        prompt.value = IncomingPrompt(input.source.summary.title, current.sessionId, current.revision, current.recovered)
    }

    suspend fun resolve(request: IncomingPrompt, choice: IncomingChoice) {
        if (running || prompt.value !== request) return
        val input = waiting ?: return
        running = true
        try {
            val current = session.state.value
            if (choice != IncomingChoice.CANCEL && current?.sessionId == request.sessionId) {
                val left = current.revision == request.revision && when (choice) {
                    IncomingChoice.DISCARD -> session.discard(request.sessionId, request.revision)
                    IncomingChoice.KEEP_RECOVERY -> session.exit(keepRecovery = true)
                    IncomingChoice.CANCEL -> false
                }
                if (!left) {
                    block(input)
                    return
                }
                session.open { input }
            }
            waiting = null
            prompt.value = null
        } finally {
            running = false
        }
        resume()
    }
}
