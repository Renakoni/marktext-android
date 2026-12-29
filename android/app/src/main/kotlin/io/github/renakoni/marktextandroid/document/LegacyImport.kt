package io.github.renakoni.marktextandroid.document

import java.nio.charset.CharacterCodingException
import java.text.SimpleDateFormat
import java.util.Locale
import java.util.TimeZone
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import org.json.JSONTokener

enum class ImportIssue {
    WEBVIEW, MISSING_SNAPSHOT, AMBIGUOUS_SNAPSHOT, DRAFTS, HANDOFF, RECENTS, PINS, IMAGES, DATABASE,
}

data class ImportReport(val imported: Int, val issues: Set<ImportIssue>) {
    val complete: Boolean get() = issues.isEmpty()
}

internal data class LegacyDocument(val summary: DocumentSummary, val markdown: String?, val contentHash: String?)
internal data class LegacyImport(val documents: List<LegacyDocument>, val issues: Set<ImportIssue>)

/** Values read from the old origin. A missing key is distinct from a failed read. */
internal data class LegacySource(
    val single: String? = null,
    val drafts: String? = null,
    val indexed: String? = null,
    val migrationSource: String? = null,
    val handoff: String? = null,
    val recents: String? = null,
    val pins: String? = null,
    val images: String? = null,
    val unavailable: Boolean = false,
) {
    fun parse(): LegacyImport {
        val issues = mutableSetOf<ImportIssue>()
        val documents = mutableListOf<LegacyDocument>()
        if (unavailable) issues += ImportIssue.WEBVIEW

        fun read(raw: String?, issue: ImportIssue, consume: (Any?) -> Unit) {
            if (raw == null) return
            try {
                val json = JSONTokener(raw)
                consume(json.nextValue())
                if (json.nextClean() != '\u0000') issues += issue
            } catch (_: JSONException) {
                issues += issue
            }
        }

        fun rows(raw: String?, issue: ImportIssue, consume: (JSONObject) -> Unit) {
            read(raw, issue) { array ->
                if (array !is JSONArray) {
                    issues += issue
                } else {
                    for (i in 0 until array.length()) {
                        val item = array.optJSONObject(i)
                        if (item == null) issues += issue else consume(item)
                    }
                }
            }
        }

        val iso = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.ROOT).apply {
            timeZone = TimeZone.getTimeZone("UTC")
            isLenient = false
        }
        fun JSONObject.time(key: String) = text(key)?.let {
            try {
                iso.parse(it)?.time
            } catch (_: java.text.ParseException) {
                null
            }
        }

        fun JSONObject.indexField(key: String, issue: ImportIssue): String? {
            val value = text(key) ?: return null
            if (value.indexable()) return value
            issues += issue
            return null
        }

        val pinned = mutableMapOf<String, Long>()
        rows(pins, ImportIssue.PINS) { row ->
            val id = row.text("id")
            val at = row.time("pinnedAt")
            if (id.isNullOrBlank() || at == null || pinned.put(id, at) != null) issues += ImportIssue.PINS
        }
        rows(recents, ImportIssue.RECENTS) { row ->
            val uri = row.indexField("sourceUri", ImportIssue.RECENTS)
            val name = row.indexField("displayName", ImportIssue.RECENTS)
            val updated = row.time("updatedAt")
            val opened = row.time("lastOpenedAt")
            if (uri == null || !validSource.matches(uri) || row.indexField("id", ImportIssue.RECENTS) != fileId(uri) ||
                row.text("kind") != "android-document" || name == null || updated == null || opened == null
            ) {
                issues += ImportIssue.RECENTS
                return@rows
            }
            val summary = DocumentSummary(
                fileId(uri), name, DocumentKind.FILE, updated, uri, row.time("createdAt") ?: opened,
                opened, row.time("lastSavedAt"), pinned[fileId(uri)], name,
            )
            documents += LegacyDocument(summary, null, null)
        }

        // JSON can represent an isolated UTF-16 surrogate. Validate and fingerprint each draft
        // before taking the database lock, so one unreadable body cannot roll back all the others.
        fun String.fingerprint() = try {
            sha256(this)
        } catch (_: CharacterCodingException) {
            null
        }

        val copies = mutableMapOf<String, MutableSet<String>>()
        fun draft(row: JSONObject, reload: Boolean = false) {
            val issue = if (reload) ImportIssue.HANDOFF else ImportIssue.DRAFTS
            val markdown = row.text("markdown")
            val contentHash = markdown?.fingerprint()
            if (contentHash == null) {
                issues += issue
                return
            }
            val id = row.indexField("id", issue)?.takeIf { it.isNotBlank() } ?: run {
                if (!reload) issues += issue
                "legacy-recovery:$contentHash"
            }
            val versions = copies.getOrPut(id) { mutableSetOf() }
            if (!versions.add(contentHash)) return
            val conflict = versions.size > 1
            if (conflict && !reload && ImportIssue.AMBIGUOUS_SNAPSHOT !in issues) issues += issue
            val from = row.indexField("sourceUri", issue) ?: id.takeIf { it.startsWith(RECOVERY) }?.removePrefix(RECOVERY)
            val kind = if (reload || conflict || from != null) DocumentKind.RECOVERY else DocumentKind.DRAFT
            val name = row.indexField("displayName", issue)
            val updated = row.time("updatedAt") ?: 0L
            val summary = DocumentSummary(
                id, draftTitle(markdown, name), kind, updated, from,
                createdAt = row.time("createdAt") ?: updated, lastSavedAt = row.time("lastSavedAt"),
                pinnedAt = pinned[id], displayName = name,
            )
            documents += LegacyDocument(summary, markdown, contentHash)
        }

        when {
            drafts == "indexeddb:v1" -> {
                if (indexed == null) issues += ImportIssue.MISSING_SNAPSHOT
                rows(indexed, ImportIssue.DRAFTS) { draft(it) }
            }
            indexed == null -> {
                if (migrationSource != null) issues += ImportIssue.MISSING_SNAPSHOT
                rows(drafts, ImportIssue.DRAFTS) { draft(it) }
            }
            else -> {
                // A WebView process may have died after the IDB commit but before writing its marker.
                val matches = if (drafts == null) migrationSource == "missing"
                else migrationSource != null && migrationSource == drafts.fingerprint()
                if (!matches) issues += ImportIssue.AMBIGUOUS_SNAPSHOT
                rows(indexed, ImportIssue.DRAFTS) { draft(it) }
                if (!matches || ImportIssue.DRAFTS in issues) rows(drafts, ImportIssue.DRAFTS) { draft(it) }
            }
        }
        if (single != null) draft(JSONObject().put("id", "legacy-draft").put("markdown", single))
        read(handoff, ImportIssue.HANDOFF) { value ->
            val row = (value as? JSONObject)?.optJSONObject("documentState")
            if (row == null) issues += ImportIssue.HANDOFF else draft(row, reload = true)
        }
        // Old private images stay in place. An invalid registry must never authorize cleanup.
        read(images, ImportIssue.IMAGES) { value ->
            if (value !is JSONObject || value.opt("version") != 1 ||
                !value.validNames("managedFileNames") || !value.validNames("protectedFileNames")
            ) issues += ImportIssue.IMAGES
        }
        return LegacyImport(documents, issues)
    }

    private fun JSONObject.text(key: String) = opt(key) as? String

    private fun JSONObject.validNames(key: String): Boolean {
        val array = optJSONArray(key) ?: return false
        return (0 until array.length()).all {
            val name = array.opt(it) as? String ?: return@all false
            name.isNotBlank() && name != "." && name != ".." && '/' !in name && '\\' !in name
        }
    }

    private companion object {
        const val RECOVERY = "android-recovery:"
        val validSource = Regex("""content://[^/?#\s]+(?:[/?#]\S*)?|cloud:(?:onedrive|googledrive|webdav):\S+""")
    }
}
