package io.github.renakoni.marktextandroid

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import androidx.browser.customtabs.CustomTabsIntent
import androidx.core.net.toUri
import io.github.renakoni.marktextandroid.storage.CloudEntry
import io.github.renakoni.marktextandroid.storage.CloudLogin
import io.github.renakoni.marktextandroid.storage.CloudPick
import io.github.renakoni.marktextandroid.storage.CloudState
import io.github.renakoni.marktextandroid.storage.FileTarget
import io.github.renakoni.marktextandroid.storage.OpenedFile
import io.github.renakoni.marktextandroid.storage.StorageException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import java.io.IOException
import java.util.UUID

private class Provider(
    val id: String,
    val clientId: String,
    val redirect: String,
    store: CloudCredentials,
) {
    val account = CloudAccount(
        { store.read(id + "_tokens") },
        { store.write(id + "_tokens", it) },
    )
    val flow = CloudAuthFlow(
        { store.read(id + "_pending_auth") },
        { store.write(id + "_pending_auth", it) },
    )

    fun state(tokens: CloudTokenStore?) =
        CloudState(id, clientId.isNotBlank(), tokens?.accountName, tokens?.accountSession)
}

// A second Activity must not refresh the same token or upload the same revision in parallel.
private val cloudLock = Mutex()

class NativeCloud internal constructor(
    store: CloudCredentials,
    appId: String,
    googleClientId: String,
    transport: HttpTransport,
    private val decode: (ByteArray, FileTarget) -> OpenedFile,
) {
    internal constructor(context: Context, decode: (ByteArray, FileTarget) -> OpenedFile) : this(
        AndroidCloudCredentials(context), context.packageName, context.getString(R.string.googledrive_client_id).trim(),
        UrlConnectionTransport(), decode,
    )

    private val one = Provider("onedrive", CloudAuthConfig.ONEDRIVE_CLIENT_ID, "$appId://oauth/onedrive", store)
    private val google = Provider("googledrive", googleClientId,
        GoogleDriveClient.redirectSchemeFor(googleClientId) + ":/oauth2redirect", store)
    private val graph = OneDriveGraphClient(transport)
    private val drive = GoogleDriveClient(transport)

    private fun provider(id: String): Provider = when (id) {
        one.id -> one
        google.id -> google
        "webdav" -> throw StorageException("CLOUD_PROVIDER_UNAVAILABLE")
        else -> throw StorageException("CLOUD_PROVIDER_UNKNOWN")
    }

    fun state(provider: String): CloudState {
        if (provider == "webdav") return CloudState(provider, false, null, null)
        val auth = provider(provider)
        val tokens = try {
            auth.account.current()
        } catch (_: StorageException) {
            // A failed Keystore migration must leave the local picker usable and the old login intact.
            null
        }
        return auth.state(tokens)
    }

    fun start(activity: Activity, provider: String, pick: CloudPick = CloudPick.SIGN_IN): String =
        begin(provider, pick) { url ->
            CustomTabsIntent.Builder().setShowTitle(true).build().launchUrl(activity, url.toUri())
        }

    internal fun begin(provider: String, pick: CloudPick, launch: (String) -> Unit): String {
        val auth = provider(provider)
        if (auth.clientId.isBlank()) throw StorageException("CLOUD_CLIENT_ID_MISSING")
        if (auth == one && pick != CloudPick.SIGN_IN) throw StorageException("CLOUD_OPERATION_UNSUPPORTED")
        val request = UUID.randomUUID().toString()
        val verifier = PkceUtil.generateVerifier()
        val state = PkceUtil.generateVerifier()
        val challenge = PkceUtil.challengeFor(verifier)
        val url = when {
            auth == one -> OneDriveGraphClient.buildAuthorizeUrl(auth.clientId, auth.redirect, state, challenge)
            pick == CloudPick.DOCUMENT -> GoogleDriveClient.buildPickerAuthorizeUrl(auth.clientId, auth.redirect, state, challenge)
            pick == CloudPick.FOLDER -> GoogleDriveClient.buildFolderPickerAuthorizeUrl(auth.clientId, auth.redirect, state, challenge)
            else -> GoogleDriveClient.buildSignInUrl(auth.clientId, auth.redirect, state, challenge)
        }
        if (!auth.flow.start(request, state, verifier, pick.name)) throw StorageException("CLOUD_AUTH_IN_PROGRESS")
        try {
            launch(url)
        } catch (e: RuntimeException) {
            auth.flow.cancel(request, false)
            if (e is ActivityNotFoundException || e is SecurityException) throw StorageException("CLOUD_BROWSER_UNAVAILABLE")
            throw e
        }
        return request
    }

    fun cancel(provider: String, requestId: String, onlyWaiting: Boolean = false): Boolean =
        provider(provider).flow.cancel(requestId, onlyWaiting)

    private fun redirect(intent: Intent): Provider? {
        if (intent.action != Intent.ACTION_VIEW) return null
        val data = intent.data ?: return null
        if (!data.isHierarchical || data.fragment != null) return null
        val base = data.toString().substringBefore('?')
        return listOf(one, google).firstOrNull { it.clientId.isNotBlank() && it.redirect == base }
    }

    fun isRedirect(intent: Intent): Boolean = redirect(intent) != null

    suspend fun complete(intent: Intent): CloudLogin? {
        val auth = redirect(intent) ?: return null
        val data = intent.data ?: return null
        return finish(auth.id, data.getQueryParameters("state").singleOrNull(),
            data.getQueryParameters("code").singleOrNull(), data.getQueryParameter("error"),
            data.getQueryParameter("picked_file_ids"))
    }

    internal suspend fun finish(
        provider: String, state: String?, code: String?, error: String?, picked: String?,
    ): CloudLogin? {
        val auth = provider(provider)
        val pending = auth.flow.consume(state) ?: return null
        val request = pending.getString("requestId")
        val result = try {
            if (error == "access_denied") throw StorageException("CLOUD_AUTH_CANCELED")
            if (!error.isNullOrBlank() || code.isNullOrBlank()) throw StorageException("CLOUD_AUTH_FAILED")
            val legacy = if (pending.optBoolean("requiresPick")) "DOCUMENT" else "SIGN_IN"
            val pick = CloudPick.entries.find { it.name == pending.optString("pick", legacy) }
                ?: throw StorageException("CLOUD_AUTH_FAILED")
            val id = if (pick == CloudPick.SIGN_IN) null else {
                picked?.substringBefore(',')?.trim()?.takeIf { it.isNotEmpty() }
                    ?: throw StorageException("CLOUD_AUTH_CANCELED")
            }
            val tokens = withContext(Dispatchers.IO) {
                storageOperation("CLOUD_NETWORK_FAILED") {
                    val verifier = pending.getString("verifier")
                    val now = System.currentTimeMillis()
                    val grant = if (auth == one) graph.exchangeCode(auth.clientId, auth.redirect, code, verifier, now).tokens
                        else drive.exchangeCode(auth.clientId, auth.redirect, code, verifier, now).tokens
                    grant.withAccountName(label(auth, grant.accessToken))
                }
            }
            tokens to CloudLogin(request, auth.state(tokens), id, pick)
        } catch (failure: Exception) {
            // Neither success nor a late network error should reach a replacement login.
            val active = auth.flow.finish(request) {}
            if (!active && failure !is CancellationException) return null
            throw failure
        }
        return if (auth.flow.finish(request) { auth.account.set(result.first) }) result.second else null
    }

    private fun label(auth: Provider, token: String): String? = try {
        if (auth == one) graph.getAccount(token).let { it.userPrincipalName.ifBlank { it.displayName } }
        else drive.getAccountName(token)
    } catch (_: IOException) {
        null
    } catch (_: CloudProviderException) {
        null
    }

    suspend fun disconnect(provider: String, accountSession: String) = withContext(Dispatchers.IO) {
        val auth = provider(provider)
        val revoked = storageOperation("CLOUD_AUTH_FAILED") {
            synchronized(CloudAuthFlow::class.java) {
                auth.account.disconnect(accountSession).also { auth.flow.clear() }
            }
        }
        if (auth == google) {
            try {
                drive.revoke(revoked.refreshToken)
            } catch (_: IOException) {
                // The local login is already gone, including when the device is offline.
            }
        }
    }

    private suspend fun <T> authorized(auth: Provider, session: String?, operation: (String) -> T): T =
        withContext(Dispatchers.IO) {
            if (auth.clientId.isBlank()) throw StorageException("CLOUD_CLIENT_ID_MISSING")
            if (session.isNullOrBlank()) throw StorageException("CLOUD_ACCOUNT_CHANGED")
            cloudLock.withLock {
                storageOperation("CLOUD_NETWORK_FAILED") {
                    val grant = auth.account.fresh(session) { previous, now ->
                        if (auth == one) graph.refresh(auth.clientId, previous, now).tokens
                        else drive.refresh(auth.clientId, previous, now).tokens
                    }
                    ensureActive()
                    val result = operation(grant.accessToken)
                    auth.account.require(session)
                    result
                }
            }
        }

    suspend fun list(provider: String, accountSession: String, folderId: String? = null): List<CloudEntry> {
        val auth = provider(provider)
        if (auth != one) throw StorageException("CLOUD_OPERATION_UNSUPPORTED")
        return authorized(auth, accountSession) { token ->
            graph.listFolder(token, folderId)
                .filter { it.id.isNotBlank() && it.name.isNotBlank() }
                .map { CloudEntry(it.id, it.name, it.isFolder, if (it.isFolder) null else it.size,
                    it.lastModified.ifBlank { null }) }
                .sortedWith(compareBy<CloudEntry> { !it.folder }.thenBy(String.CASE_INSENSITIVE_ORDER) { it.name })
        }
    }

    internal suspend fun read(uri: String, session: String?): OpenedFile {
        val (auth, fileId) = parse(uri)
        return authorized(auth, session) { token ->
            val target = FileTarget(uri, "", "utf8", false, null, true, true, session)
            if (auth == one) {
                val file = graph.readFile(token, fileId)
                decode(file.bytes, target.copy(displayName = file.name, version = file.eTag.ifBlank { null }))
            } else {
                val file = drive.readFile(token, fileId)
                decode(file.bytes, target.copy(displayName = file.name, version = file.headRevisionId.ifBlank { null },
                    canWrite = file.canWrite))
            }
        }
    }

    internal suspend fun write(target: FileTarget, markdown: String): FileTarget {
        val (auth, fileId) = parse(target.uri)
        if (!target.canWrite) throw StorageException("CLOUD_PERMISSION_DENIED")
        return authorized(auth, target.accountSession) { token ->
            CloudDocumentVersion.require(target.version)
            val bytes = encodeDocument(target, markdown)
            val (name, version) = if (auth == one) {
                graph.writeFile(token, fileId, bytes, target.version).let { it.name to it.eTag }
            } else {
                drive.writeFile(token, fileId, bytes, target.version).let { it.name to it.headRevisionId }
            }
            target.copy(displayName = name.ifBlank { target.displayName }, version = version.ifBlank { null })
        }
    }

    suspend fun create(
        provider: String,
        accountSession: String,
        folderId: String?,
        name: String,
        markdown: String,
        encoding: String = "utf8",
        hasBom: Boolean = false,
        lineEnding: String = "lf",
    ): FileTarget {
        val auth = provider(provider)
        val target = FileTarget("", markdownName(name), encoding, hasBom, null, true, true, accountSession, lineEnding)
        return authorized(auth, accountSession) { token ->
            val bytes = encodeDocument(target, markdown)
            val (id, created, version) = if (auth == one) {
                graph.createFile(token, folderId, target.displayName, bytes).let { Triple(it.id, it.name, it.eTag) }
            } else {
                drive.createFile(token, folderId, target.displayName, bytes).let { Triple(it.id, it.name, it.headRevisionId) }
            }
            if (id.isBlank()) throw StorageException("CLOUD_WRITE_FAILED")
            target.copy(uri = "cloud:$provider:$id", displayName = created.ifBlank { target.displayName },
                version = version.ifBlank { null })
        }
    }

    internal suspend fun rename(target: FileTarget, name: String): FileTarget {
        if (name.isBlank()) throw StorageException("INVALID_DOCUMENT_NAME")
        if (!target.canWrite) throw StorageException("CLOUD_PERMISSION_DENIED")
        val (auth, fileId) = parse(target.uri)
        return authorized(auth, target.accountSession) { token ->
            val item = if (auth == one) {
                CloudDocumentVersion.require(target.version)
                val current = graph.getRenameTarget(token, fileId)
                if (current.version != target.version) throw StorageException("CLOUD_DOCUMENT_CONFLICT")
                graph.renameFile(token, fileId, markdownName(name), target.version)
            } else {
                drive.renameFile(token, fileId, markdownName(name), target.version)
            }
            target.copy(displayName = item.name, version = item.version.ifBlank { null })
        }
    }

    private fun parse(uri: String): Pair<Provider, String> {
        val parts = uri.split(':', limit = 3)
        if (parts.size != 3 || parts[0] != "cloud" || parts[2].isBlank() || parts[2].any { it.isISOControl() }) {
            throw StorageException("INVALID_CLOUD_FILE_ID")
        }
        return provider(parts[1]) to parts[2]
    }
}
