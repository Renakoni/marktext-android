package io.github.renakoni.marktextandroid.document

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class LegacyImportTest {
    // Synthetic rows in the formats written by documentStorage.ts and editorRecoveryHandoff.ts.
    private val old = """
        [{"id":"renamed","displayName":"山路","markdown":"保留尾部空格  \r\n",
          "createdAt":"2026-06-10T09:00:00.000Z","updatedAt":"2026-06-20T12:00:00.000Z",
          "lastSavedAt":"2026-06-20T12:00:00.000Z"},
         {"id":"numbered","displayName":"Untitled-7","markdown":" \t\r\n",
          "updatedAt":"2026-06-19T12:00:00.000Z","lastSavedAt":null},
         {"id":"empty","displayName":"Cleared","markdown":"",
          "updatedAt":"2026-06-18T12:00:00.000Z","lastSavedAt":null},
         {"id":"android-recovery:content://test/hidden",
          "markdown":"![hidden](marktext-image://local/hidden.png)\r\n",
          "updatedAt":"2026-06-17T12:00:00.000Z","lastSavedAt":null}]
    """.trimIndent()
    private val single = "\uFEFF# 旧单稿\r\n\r\n空格  \r\n\t\n"

    @Test fun directUpgradeKeepsWhitespaceTimesNamesAndPrivateImages() {
        val source = LegacySource(single = single, drafts = old,
            pins = """[{"id":"numbered","pinnedAt":"2026-06-20T12:00:00.000Z"}]""")
        val parsed = source.parse()
        assertTrue(parsed.issues.isEmpty())
        val docs = parsed.documents.associateBy { it.summary.id }
        assertEquals(5, docs.size)
        assertEquals(single, docs.getValue("legacy-draft").markdown)
        assertEquals("旧单稿", docs.getValue("legacy-draft").summary.title)
        val renamed = docs.getValue("renamed")
        assertEquals("山路", renamed.summary.title)
        assertEquals("保留尾部空格  \r\n", renamed.markdown)
        assertEquals(1781082000000L, renamed.summary.createdAt)
        assertEquals(1781956800000L, renamed.summary.lastSavedAt)
        val numbered = docs.getValue("numbered")
        assertEquals("Untitled-7", numbered.summary.title)
        assertEquals(numbered.summary.updatedAt, numbered.summary.createdAt)
        assertEquals(1781956800000L, numbered.summary.pinnedAt)
        assertEquals(" \t\r\n", numbered.markdown)
        assertEquals("", docs.getValue("empty").markdown)
        val hidden = docs.getValue("android-recovery:content://test/hidden")
        assertEquals(DocumentKind.RECOVERY, hidden.summary.kind)
        assertEquals("content://test/hidden", hidden.summary.sourceUri)
        assertEquals("![hidden](marktext-image://local/hidden.png)\r\n", hidden.markdown)
        assertNull(hidden.summary.lastSavedAt)
    }

    @Test fun missingSnapshotIsNeverAnEmptyListAndCanBeRetried() {
        val source = LegacySource(single = single, drafts = "indexeddb:v1")
        assertEquals(setOf(ImportIssue.MISSING_SNAPSHOT), source.parse().issues)
        assertEquals(single, source.parse().documents.single().markdown)
        val retried = source.copy(indexed = old).parse()
        assertTrue(retried.issues.isEmpty())
        assertEquals(5, retried.documents.size)
        assertTrue(source.copy(indexed = "[]").parse().issues.isEmpty())
    }

    @Test fun oneMalformedUtf16BodyCannotBlockOtherReadableDrafts() {
        val source = LegacySource(drafts = """[{"id":"bad","markdown":"\ud800!"},
            {"id":"good","markdown":"# 另一篇 🚲\r\n"}]""")
        val parsed = source.parse()
        assertEquals(setOf(ImportIssue.DRAFTS), parsed.issues)
        assertEquals("# 另一篇 🚲\r\n", parsed.documents.single().markdown)
        val retried = source.copy(drafts = source.drafts!!.replace("\\ud800", "修复")).parse()
        assertTrue(retried.issues.isEmpty())
        assertEquals(2, retried.documents.size)
    }

    @Test fun damagedIndexFieldsCannotHideAReadableBodyOrPoisonTheHomeQuery() {
        val source = LegacySource(drafts = JSONArray()
            .put(JSONObject().put("id", "large-name").put("displayName", "长".repeat(1_100_000))
                .put("markdown", "# \uFEFF还能取回"))
            .put(JSONObject().put("id", "\uFEFFbad").put("markdown", "另一篇"))
            .toString())
        val parsed = source.parse()
        assertEquals(setOf(ImportIssue.DRAFTS), parsed.issues)
        assertEquals(listOf("# \uFEFF还能取回", "另一篇"), parsed.documents.map { it.markdown })
        assertEquals("还能取回", parsed.documents.first().summary.title)
        assertNull(parsed.documents.first().summary.displayName)
        assertTrue(parsed.documents.last().summary.id.startsWith("legacy-recovery:"))
    }

    @Test fun afterInterruptedWebMigrationOnlyConfirmedSourceCanBeSuperseded() {
        val updated = old.replace("保留尾部空格", "新稿")
        val source = LegacySource(drafts = old, indexed = updated, migrationSource = sha256(old))
        assertEquals(4, source.parse().documents.size)
        assertEquals("新稿  \r\n", source.parse().documents.first { it.summary.id == "renamed" }.markdown)
        val conflict = source.copy(migrationSource = "different").parse()
        assertTrue(ImportIssue.AMBIGUOUS_SNAPSHOT in conflict.issues)
        assertEquals(5, conflict.documents.size)
        assertTrue(conflict.documents.any { it.markdown == "保留尾部空格  \r\n" })
        assertTrue(conflict.documents.any { it.markdown == "新稿  \r\n" })
    }

    @Test fun partialIndexesAndReloadHandoffDoNotHideReadableCopies() {
        val damaged = JSONArray(old).put(JSONObject().put("id", "broken")).toString()
        val source = LegacySource(
            drafts = damaged,
            recents = """[{"kind":"android-document","id":"android-document:content://test/visible",
                "sourceUri":"content://test/visible","displayName":"visible.md",
                "updatedAt":"2026-06-29T00:02:00.000Z","lastOpenedAt":"2026-06-29T00:03:00.000Z"},
                {"id":"android-document:content://test/hidden","sourceUri":"content://test/hidden"}]""",
            images = """{"version":1,"managedFileNames":["hidden.png"],"protectedFileNames":[null]}""",
            handoff = """{"documentState":{"id":"empty","markdown":"更晚的转交\r\n","sourceUri":"cloud:onedrive:abc"}}""",
        )
        val result = source.parse()
        assertEquals(setOf(ImportIssue.DRAFTS, ImportIssue.RECENTS, ImportIssue.IMAGES), result.issues)
        assertEquals(6, result.documents.size)
        assertTrue(result.documents.any { it.markdown == "更晚的转交\r\n" && it.summary.kind == DocumentKind.RECOVERY })
        assertTrue(result.documents.any { it.markdown == "" })
        assertEquals("visible.md", result.documents.single { it.summary.kind == DocumentKind.FILE }.summary.title)
        assertFalse(source.copy(drafts = "[", pins = "broken").parse().issues.isEmpty())
    }
}
