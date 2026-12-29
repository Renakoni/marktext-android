package io.github.renakoni.marktextandroid.document

/** Commit returns only after the complete version is durable. File rows hold metadata only. */
interface SessionStore {
    suspend fun commit(document: StoredDocument): StoredDocument
    suspend fun remember(summary: DocumentSummary)
    suspend fun removeRecovery(id: String, token: String)
}
