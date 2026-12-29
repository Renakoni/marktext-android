package io.github.renakoni.marktextandroid.document

import android.content.Context
import android.util.JsonWriter
import io.github.renakoni.marktextandroid.storage.FileTarget
import java.io.OutputStream
import java.security.MessageDigest
import java.text.SimpleDateFormat
import java.util.Locale
import java.util.TimeZone
import java.util.UUID
import java.util.concurrent.Callable
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext

class DocumentStore internal constructor(private val db: DocumentDatabase) : SessionStore {
    private val dao = db.documents()
    private val importing = Mutex()

    val documents: Flow<List<DocumentSummary>> = dao.summaries()

    private suspend fun <T> transaction(block: () -> T): T = withContext(Dispatchers.IO) {
        db.runInTransaction(Callable(block))
    }

    /** File rows must be read through the provider. Missing and unreadable never become empty text. */
    suspend fun read(id: String): StoredDocument? = transaction {
        val row = dao.find(id) ?: return@transaction null
        if (row.summary.kind == DocumentKind.FILE) return@transaction null
        StoredDocument(row.summary, body(row), checkNotNull(row.token))
    }

    private fun body(row: DocumentRow): String {
        val digest = MessageDigest.getInstance("SHA-256")
        val text = StringBuilder()
        dao.parts(row.summary.id).use { cursor ->
            var next = 0
            while (cursor.moveToNext()) {
                check(cursor.getInt(0) == next++) { "Missing document part" }
                val bytes = cursor.getBlob(1)
                digest.update(bytes)
                text.append(bytes.decodeToString(throwOnInvalidSequence = true))
            }
        }
        check(digest.digest().contentEquals(row.checksum)) { "Incomplete document" }
        return text.toString()
    }

    private fun write(summary: DocumentSummary, markdown: String): StoredDocument {
        val digest = MessageDigest.getInstance("SHA-256")
        var count = 0
        markdown.utf8Chunks { bytes ->
            dao.putPart(summary.id, count++, bytes)
            digest.update(bytes)
        }
        dao.truncate(summary.id, count)
        val token = UUID.randomUUID().toString()
        dao.put(DocumentRow(summary, token, digest.digest()))
        return StoredDocument(summary, markdown, token)
    }

    override suspend fun commit(document: StoredDocument): StoredDocument = transaction {
        val next = document.summary
        require(next.kind != DocumentKind.FILE)
        val old = dao.find(next.id)
        check(old?.token == document.token && (old == null || old.summary.kind == next.kind)) {
            "The local document was changed or removed"
        }
        val summary = if (old == null) next else next.copy(
            pinnedAt = old.summary.pinnedAt,
            createdAt = old.summary.createdAt,
            sourceUri = old.summary.sourceUri,
            accountSession = old.summary.accountSession,
            displayName = old.summary.displayName,
            title = draftTitle(document.markdown, old.summary.displayName),
        )
        write(summary, document.markdown)
    }

    override suspend fun remember(summary: DocumentSummary) = transaction {
        val old = dao.find(summary.id)
        if (summary.kind == DocumentKind.FILE) {
            check(old == null || old.summary.kind == DocumentKind.FILE)
            val entry = if (old == null) summary else summary.copy(
                createdAt = old.summary.createdAt,
                pinnedAt = old.summary.pinnedAt,
                lastSavedAt = summary.lastSavedAt ?: old.summary.lastSavedAt,
            )
            dao.put(DocumentRow(entry, null, null))
        } else if (old != null) {
            dao.put(DocumentRow(old.summary.copy(openedAt = summary.openedAt), old.token, old.checksum))
        }
    }

    override suspend fun removeRecovery(id: String, token: String) = transaction {
        dao.removeRecovery(id, token)
    }

    suspend fun setPinned(id: String, pinned: Boolean): Boolean = transaction {
        dao.pin(id, if (pinned) System.currentTimeMillis() else null) == 1
    }

    suspend fun renameDraft(id: String, name: String): Boolean = transaction {
        val trimmed = name.trim()
        trimmed.isNotEmpty() && trimmed.indexable() && dao.rename(id, trimmed) == 1
    }

    /** Apply a successful provider rename. A moved URI must not orphan pins or coalesce drafts. */
    suspend fun renamedFile(previous: DocumentSummary, target: FileTarget): Boolean = transaction {
        val uri = previous.sourceUri ?: return@transaction false
        val current = dao.find(previous.id)?.summary ?: return@transaction false
        if (current.kind != DocumentKind.FILE || current.accountSession != target.accountSession ||
            (uri.startsWith("cloud:") && target.accountSession.isNullOrBlank()) ||
            current != previous.copy(pinnedAt = current.pinnedAt)
        ) return@transaction false
        val id = fileId(target.uri, target.accountSession)
        val destination = dao.find(id)?.summary
        if (destination != null && (destination.kind != DocumentKind.FILE ||
                destination.sourceUri != target.uri || destination.accountSession != target.accountSession)
        ) return@transaction false
        if (uri != target.uri) dao.relocateRecoveries(uri, target.uri, current.accountSession)
        if (id != previous.id || !target.persisted) dao.remove(previous.id)
        if (target.persisted) {
            val renamed = current.copy(
                id = id, title = target.displayName, sourceUri = target.uri, displayName = target.displayName,
                pinnedAt = listOfNotNull(current.pinnedAt, destination?.pinnedAt).maxOrNull(),
                createdAt = minOf(current.createdAt, destination?.createdAt ?: current.createdAt),
                updatedAt = maxOf(current.updatedAt, destination?.updatedAt ?: current.updatedAt),
                openedAt = maxOf(current.openedAt, destination?.openedAt ?: current.openedAt),
                lastSavedAt = listOfNotNull(current.lastSavedAt, destination?.lastSavedAt).maxOrNull(),
            )
            dao.put(DocumentRow(renamed, null, null))
        }
        true
    }

    /** Deletes a local draft or forgets a file. Never deletes the provider file or its attachments. */
    suspend fun remove(id: String): Boolean = transaction { dao.remove(id) == 1 }

    /** Export a recoverable draft array without the editor, including work done after upgrading.
     * The caller owns the stream. Never hold a Room transaction across provider I/O. */
    suspend fun exportDrafts(output: OutputStream): Int = withContext(Dispatchers.IO) {
        val iso = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.ROOT).apply {
            timeZone = TimeZone.getTimeZone("UTC")
        }
        val writer = JsonWriter(output.bufferedWriter(Charsets.UTF_8))
        writer.beginArray()
        var count = 0
        for (entry in documents.first()) {
            if (entry.kind == DocumentKind.FILE) continue
            val copy = checkNotNull(read(entry.id))
            val summary = copy.summary
            writer.beginObject()
            writer.name("id").value(summary.id)
            summary.displayName?.let { writer.name("displayName").value(it) }
            summary.sourceUri?.let { writer.name("sourceUri").value(it) }
            writer.name("createdAt").value(iso.format(summary.createdAt))
            writer.name("updatedAt").value(iso.format(summary.updatedAt))
            writer.name("lastSavedAt").value(summary.lastSavedAt?.let { iso.format(it) })
            writer.name("markdown").value(copy.markdown)
            writer.endObject()
            count++
        }
        writer.endArray()
        writer.flush()
        count
    }

    suspend fun importLegacy(context: Context): ImportReport = try {
        importOnce { LegacyWebView.read(context.applicationContext) }
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (_: Exception) {
        ImportReport(0, setOf(ImportIssue.DATABASE))
    }

    internal suspend fun importOnce(source: suspend () -> LegacySource): ImportReport =
        importing.withLock {
            if (transaction { dao.imported(COMPLETE) }) return@withLock ImportReport(0, emptySet())
            val snapshot = source()
            val parsed = withContext(Dispatchers.Default) { snapshot.parse() }
            transaction {
                if (dao.imported(COMPLETE)) return@transaction ImportReport(0, emptySet())
                var count = 0
                for ((summary, markdown, contentHash) in parsed.documents) {
                    // A receipt outlives edits and user deletions during a partial import.
                    val key = summary.id + ":" + (contentHash ?: "file")
                    if (dao.imported(key)) continue
                    val existing = dao.find(summary.id)
                    if (markdown != null) {
                        val target = if (existing == null) summary else summary.copy(
                            id = "legacy:" + UUID.randomUUID(), kind = DocumentKind.RECOVERY,
                        )
                        write(target, markdown)
                        val stored = checkNotNull(dao.find(target.id))
                        check(stored.summary == target) { "Imported metadata differs from the source" }
                        check(body(stored) == markdown) { "Imported body differs from the source" }
                        count++
                    } else if (existing == null) {
                        dao.put(DocumentRow(summary, null, null))
                        count++
                    }
                    dao.record(ImportReceipt(key))
                }
                if (parsed.issues.isEmpty()) dao.record(ImportReceipt(COMPLETE))
                ImportReport(count, parsed.issues)
            }
        }

    companion object {
        private const val COMPLETE = "legacy-complete-v1"
        private var instance: DocumentStore? = null

        @Synchronized
        fun open(context: Context): DocumentStore = instance ?: DocumentStore(
            DocumentDatabase.build(context, "documents.db"),
        ).also { instance = it }
    }
}
