package io.github.renakoni.marktextandroid.document

import io.github.renakoni.marktextandroid.storage.FileTarget
import io.github.renakoni.marktextandroid.storage.OpenedFile
import io.github.renakoni.marktextandroid.storage.StorageFailure
import java.util.UUID

interface SessionEditor {
    suspend fun snapshot(): EditorSnapshot
    suspend fun close(revision: Long): Boolean
}

data class EditorSnapshot(
    val sessionId: Long,
    val revision: Long,
    val markdown: String,
    val pendingComposition: Boolean = false,
)

enum class SaveStatus { CLEAN, DIRTY, SAVING, FAILED, CONFLICT, READ_ONLY }
enum class SaveResult { SAVED, COPIED, CANCELLED, COMPOSING, SUPERSEDED, FAILED, CONFLICT, READ_ONLY, NO_DOCUMENT }
enum class OpenResult { OPENED, BLOCKED, SUPERSEDED, FAILED }

data class SessionState(
    val sessionId: Long,
    val document: DocumentSummary,
    val initialMarkdown: String,
    val target: FileTarget?,
    val revision: Long = 0,
    val savedRevision: Long? = 0,
    val pendingComposition: Boolean = false,
    val status: SaveStatus = SaveStatus.CLEAN,
    val recovered: Boolean = false,
    val indexFailed: Boolean = false,
    val failure: StorageFailure? = null,
)

class DocumentInput private constructor(
    internal val source: StoredDocument,
    internal val target: FileTarget?,
    internal val needsCommit: Boolean = false,
) {
    companion object {
        fun blank() = draft(null, "", false)

        fun imported(title: String?, markdown: String) = draft(title?.takeIf { it.indexable() }, markdown, true)

        private fun draft(name: String?, text: String, imported: Boolean): DocumentInput {
            val summary = DocumentSummary(
                UUID.randomUUID().toString(), draftTitle(text, name), DocumentKind.DRAFT,
                System.currentTimeMillis(), displayName = name,
            )
            return DocumentInput(StoredDocument(summary, text), null, imported)
        }

        fun local(document: StoredDocument): DocumentInput {
            require(document.summary.kind != DocumentKind.FILE && document.token != null)
            return DocumentInput(document, null)
        }

        fun file(file: OpenedFile): DocumentInput {
            val target = file.target
            if (!target.persisted) return imported(target.displayName, file.markdown)
            val name = target.displayName.takeIf { it.indexable() } ?: draftTitle(file.markdown, null)
            val summary = DocumentSummary(
                fileId(target.uri, target.accountSession), name, DocumentKind.FILE,
                System.currentTimeMillis(), target.uri, displayName = name,
                accountSession = target.accountSession,
            )
            return DocumentInput(StoredDocument(summary, file.markdown), target)
        }
    }
}
