package io.github.renakoni.marktextandroid

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.content.Intent
import android.content.SharedPreferences
import android.graphics.Bitmap
import android.net.Uri
import android.provider.DocumentsContract
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import io.github.renakoni.marktextandroid.storage.StorageException
import io.github.renakoni.marktextandroid.storage.StorageFailure
import io.github.renakoni.marktextandroid.storage.StorageIntents
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.ByteArrayOutputStream
import java.io.File

@RunWith(AndroidJUnit4::class)
class NativeStorageInstrumentationTest {
    private val app = object : ContextWrapper(InstrumentationRegistry.getInstrumentation().targetContext) {
        override fun getApplicationContext(): Context = this
        override fun getSharedPreferences(name: String, mode: Int): SharedPreferences =
            super.getSharedPreferences("n6-test-$name", mode)
    }
    private val resolver = app.contentResolver
    private val storage = NativeStorage(app)
    private val seeded = mutableSetOf<Uri>()
    private val imports = mutableListOf<File>()
    private val grants = app.getSharedPreferences("document_grants", Context.MODE_PRIVATE)
    private val read = Intent.FLAG_GRANT_READ_URI_PERMISSION
    private val write = Intent.FLAG_GRANT_WRITE_URI_PERMISSION
    private val persist = Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION

    @After
    fun tearDown() {
        grants.edit().clear().commit()
        resolver.persistedUriPermissions.filter { it.uri in seeded }.forEach {
            val flags = (if (it.isReadPermission) read else 0) or (if (it.isWritePermission) write else 0)
            resolver.releasePersistableUriPermission(it.uri, flags)
        }
        seeded.forEach { resolver.delete(it, null, null) }
        imports.forEach { it.delete() }
    }

    @Test
    fun realPickerReadWriteAndReopenWithAnOriginalImage() = runBlocking {
        val bytes = png()
        val image = storage.pickImage(result(seed("n6.png", bytes), read))
        imports.add(File(app.filesDir, "images/" + Uri.decode(image.src.substringAfterLast('/'))))
        val text = "# 早晨\r\n![花](" + image.src + ")\r\n"
        val original = ("\uFEFF" + text).toByteArray()
        val uri = seed("n6.md", original)
        val opened = storage.openPicked(result(uri))
        assertEquals(uri.toString(), opened.target.uri)
        assertEquals("n6.md", opened.target.displayName)
        assertTrue(opened.target.canWrite)
        assertTrue(opened.target.hasBom)
        assertEquals("crlf", opened.target.lineEnding)
        assertEquals("utf8", opened.target.encoding)
        assertEquals(localVersion(original), opened.target.version)
        val saved = storage.write(opened.target, opened.markdown.replace("早晨", "夜"))
        val reopened = NativeStorage(app).read(uri.toString())
        assertEquals(saved.version, reopened.target.version)
        assertArrayEquals(("\uFEFF" + text.replace("早晨", "夜")).toByteArray(), bytes(uri))
        val images = storage.images(reopened.markdown)
        assertEquals("file", images.uri(image.src)!!.scheme)
        images.open(image.src)!!.use {
            assertEquals("image/png", it.mimeType)
            assertArrayEquals(bytes, it.stream.readBytes())
        }
        assertNull(images.open("marktext-image://local/other.png"))
        val escape = "marktext-image://local/..%2Foutside.png"
        assertNull(storage.images("![]($escape)").open(escape))
    }

    @Test
    fun anotherEditorCannotOverwriteNewBytesEvenAfterABackgroundRead() = runBlocking {
        val uri = seed("n6-stale.md", "old".toByteArray())
        val editor = storage.openPicked(result(uri))
        seed("n6-stale.md", "new".toByteArray())
        assertEquals("new", storage.read(uri.toString()).markdown)
        fails(StorageFailure.CONFLICT) { storage.write(editor.target, "overwrite") }
        assertEquals("new", bytes(uri).decodeToString())
        resolver.delete(uri, null, null)
        fails(StorageFailure.NOT_FOUND) { storage.write(editor.target, "resurrect") }
        fails(StorageFailure.NOT_FOUND) { storage.read(uri.toString()) }
    }

    @Test
    fun revokedMissingAndReadOnlyGrantsNeverClaimASave() = runBlocking {
        val readonly = seed("readonly.md", "protected".toByteArray())
        val file = storage.openPicked(result(readonly))
        assertFalse(file.target.canWrite)
        fails(StorageFailure.READ_ONLY) { storage.write(file.target, "edit") }
        fails(StorageFailure.READ_ONLY) { storage.createPicked(result(readonly), "new") }
        assertEquals("protected", bytes(readonly).decodeToString())

        val revoked = seed("revoked.md", "protected".toByteArray())
        fails(StorageFailure.PERMISSION_LOST) { storage.read(revoked.toString()) }
        fails(StorageFailure.PERMISSION_LOST) {
            storage.write(file.target.copy(uri = revoked.toString(), canWrite = true), "edit")
        }
    }

    @Test
    fun temporaryImageAndDocumentOnlyGrantsCannotAuthorizeLinks() = runBlocking {
        val temporary = seed("n6-temporary.png", png())
        fails(StorageFailure.PERMISSION_LOST) { storage.pickImage(result(temporary, read), link = true) }
        val picked = seed(TestDocumentProvider.PICKED_READ_ONLY, "old".toByteArray())
        resolver.call(picked, "grantDocument", null, null)
        val opened = storage.openPicked(result(picked, read or write or persist))
        assertTrue(opened.target.persisted)
        assertFalse(opened.target.canWrite)
        assertEquals("old", NativeStorage(app).read(picked.toString()).markdown)
        assertTrue(storage.linkedImages().isEmpty())
    }

    @Test
    fun persistedLinkStopsWorkingWhenTheProviderGrantIsReleased() = runBlocking {
        val bytes = png()
        val uri = seed("linked.png", bytes)
        resolver.call(uri, "grantLinkedImage", null, null)
        val picked = storage.pickImage(result(uri, read or persist), link = true)
        assertTrue(picked.src.startsWith("marktext-image://android/"))
        assertEquals(setOf(uri.toString()), grants.getStringSet("image_uris", null))
        val images = NativeStorage(app).images("![](" + picked.src + ")")
        assertEquals(uri, images.uri(picked.src))
        images.open(picked.src)!!.use { assertArrayEquals(bytes, it.stream.readBytes()) }
        assertEquals(uri, storage.linkedImages()[uri.toString()])
        resolver.releasePersistableUriPermission(uri, read)
        assertNull(images.open(picked.src))
        assertTrue(storage.linkedImages().isEmpty())
    }

    @Test
    fun relativeOriginalRequiresTheSelectedDocumentParentAndALiveReadGrant() = runBlocking {
        val source = "assets/%E8%8A%B1%20+%201.png"
        val text = "![花]($source)\n![bad](assets/ambiguous.png)\n![bad](../outside.png)"
        val bytes = png()
        seed(TestDocumentProvider.TREE_IMAGE, bytes)
        seed(TestDocumentProvider.TREE_DOCUMENT, text.toByteArray())
        val authority = TestDocumentProvider.AUTHORITY
        val doc = DocumentsContract.buildDocumentUri(authority, TestDocumentProvider.TREE_DOCUMENT)
        val opened = storage.openPicked(result(doc))
        val picker = StorageIntents.imageFolder(opened.target)
        assertEquals(Intent.ACTION_OPEN_DOCUMENT_TREE, picker.action)
        assertEquals(0, picker.flags and write)
        val tree = DocumentsContract.buildTreeDocumentUri(authority, TestDocumentProvider.TREE_ROOT)
        val images = storage.images(opened.markdown, opened.target)
        assertNull(images.uri(source))
        resolver.call(doc, "grantImageFolder", null, null)
        val grant = result(tree, read or persist or Intent.FLAG_GRANT_PREFIX_URI_PERMISSION)
        val other = opened.target.copy(uri = DocumentsContract.buildDocumentUri(authority, "other.md").toString())
        fails(StorageFailure.UNSUPPORTED) { storage.bindImageFolder(other, grant) }
        storage.bindImageFolder(opened.target, grant)
        val renamed = DocumentsContract.buildDocumentUri(authority, TestDocumentProvider.TREE_RENAMED)
        val moved = storage.images(text, opened.target.copy(uri = renamed.toString()))
        try {
            val expected = DocumentsContract.buildDocumentUriUsingTree(tree, TestDocumentProvider.TREE_IMAGE)
            assertEquals(expected, images.uri(source))
            assertNull(images.uri("assets/ambiguous.png"))
            assertNull(images.uri("../outside.png"))
            assertNull(storage.images(text, other).uri(source))
            val reopened = NativeStorage(app).images(text, opened.target)
            reopened.open(source)!!.use { assertArrayEquals(bytes, it.stream.readBytes()) }
            assertEquals(text, storage.read(doc.toString()).markdown)
            assertNull(moved.uri(source))
            ImageFolders(app, SafAccess(app)).renamed(doc, renamed)
            assertNull(images.uri(source))
            assertEquals(expected, moved.uri(source))
        } finally {
            resolver.releasePersistableUriPermission(tree, read)
        }
        assertNull(moved.uri(source))
    }

    @Test
    fun aProviderCanMaterializeAnEmptyDocumentOnFirstWrite() = runBlocking {
        val uri = TestDocumentProvider.uriFor("n6-first-write.md")
        seeded.add(uri)
        resolver.delete(uri, null, null)
        fails(StorageFailure.NOT_FOUND) { storage.createPicked(result(uri, read), "stale") }
        val created = storage.createPicked(result(uri), "笔记")
        assertEquals(localVersion("笔记".toByteArray()), created.version)
        assertEquals("笔记", storage.read(uri.toString()).markdown)
    }

    @Test
    fun damagedImageSelectionLeavesDocumentsReadableWithoutTakingNewGrants() = runBlocking {
        val picked = seed(TestDocumentProvider.PICKED_READ_ONLY, "kept".toByteArray())
        resolver.call(picked, "grantDocument", null, null)
        val image = seed("linked.png", png())
        resolver.call(image, "grantLinkedImage", null, null)
        grants.edit().putInt("image_uris", 1).commit()
        val file = storage.openPicked(result(picked, read or persist))
        assertTrue(file.target.persisted)
        assertEquals("kept", file.markdown)
        assertTrue(storage.linkedImages().isEmpty())
        fails(StorageFailure.IO) { storage.pickImage(result(image, read or persist), link = true) }
        assertFalse(resolver.persistedUriPermissions.any { it.uri == image })
        assertEquals(1, grants.getInt("image_uris", -1))
    }

    @Test
    fun saveAsKeepsLargeContentOutOfIntentsAndRefusesStaleResults() = runBlocking {
        val intent = StorageIntents.createDocument("测试")
        assertEquals(Intent.ACTION_CREATE_DOCUMENT, intent.action)
        assertEquals("测试.md", intent.getStringExtra(Intent.EXTRA_TITLE))
        assertEquals(setOf(Intent.EXTRA_TITLE), intent.extras!!.keySet())
        val uri = seed("n6-large.md", byteArrayOf())
        assertNull(StorageIntents.result(Activity.RESULT_CANCELED, result(uri)))
        fails(StorageFailure.ENCODING) { storage.createPicked(result(uri), "中文", "ascii") }
        assertEquals(0, bytes(uri).size)
        val body = "a".repeat(6 * 1024 * 1024)
        val target = storage.createPicked(StorageIntents.result(Activity.RESULT_OK, result(uri))!!, body, hasBom = true)
        assertTrue(target.hasBom)
        fails(StorageFailure.CONFLICT) { storage.createPicked(result(uri), "stale") }
        assertEquals(body, storage.read(uri.toString()).markdown)
    }

    @Test
    fun externalTextAndTemporaryStreamsYieldDraftsWithoutWritableUris() = runBlocking {
        val unnamed = Intent(Intent.ACTION_SEND).setType("text/plain")
            .putExtra(Intent.EXTRA_TEXT, "第一行\r\n第二行")
        assertNull(storage.incoming(unnamed)!!.displayName)
        val shared = Intent(unnamed).putExtra(Intent.EXTRA_TITLE, " ").putExtra(Intent.EXTRA_SUBJECT, "诗")
        val imported = storage.incoming(shared)!!
        assertEquals("诗.md", imported.displayName)
        assertEquals("第一行\n第二行", imported.markdown)
        assertNull(imported.target)
        fails(StorageFailure.UNSUPPORTED) { storage.incoming(Intent(shared).setType("image/png")) }
        // An invalid stream must not silently turn its caption into a document.
        fails(StorageFailure.UNSUPPORTED) {
            storage.incoming(Intent(shared).putExtra(Intent.EXTRA_STREAM, Intent()))
        }

        val uri = seed("n6-external.md", "file".toByteArray())
        val view = Intent(Intent.ACTION_VIEW).setDataAndType(uri, "text/markdown")
        val stream = Intent(shared).setType("text/markdown").putExtra(Intent.EXTRA_STREAM, uri)
        for (intent in listOf(view, stream)) {
            val file = storage.incoming(intent)!!
            assertEquals("file", file.markdown)
            assertNull(file.target)
        }
        assertNull(storage.incoming(Intent(Intent.ACTION_MAIN)))
        fails(StorageFailure.UNSUPPORTED) { storage.incoming(Intent(Intent.ACTION_SEND_MULTIPLE)) }
        fails(StorageFailure.UNSUPPORTED) { storage.incoming(Intent(Intent.ACTION_VIEW, Uri.parse("file:///private.md"))) }
        fails(StorageFailure.UNSUPPORTED) { storage.read("content:///bad.md") }
    }

    private fun result(uri: Uri, flags: Int = read or write) = Intent().setData(uri).addFlags(flags)

    private fun seed(name: String, bytes: ByteArray): Uri = TestDocumentProvider.uriFor(name).also { uri ->
        seeded.add(uri)
        resolver.openOutputStream(uri, "wt")!!.use { it.write(bytes) }
    }

    private fun bytes(uri: Uri) = resolver.openInputStream(uri)!!.use { it.readBytes() }

    private fun png(): ByteArray = ByteArrayOutputStream().use {
        val bitmap = Bitmap.createBitmap(2, 2, Bitmap.Config.ARGB_8888)
        bitmap.compress(Bitmap.CompressFormat.PNG, 100, it)
        bitmap.recycle()
        it.toByteArray()
    }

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
