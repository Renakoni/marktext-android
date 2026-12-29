package io.github.renakoni.marktextandroid

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import androidx.core.content.edit
import io.github.renakoni.marktextandroid.storage.StorageException
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

internal interface CloudCredentials {
    fun read(name: String): String?
    fun write(name: String, value: String?)
}

/** Preserve existing sign-ins on upgrade. Only ciphertext goes back into cloud_documents. */
internal class AndroidCloudCredentials(context: Context) : CloudCredentials {
    private val prefs = context.getSharedPreferences("cloud_documents", Context.MODE_PRIVATE)
    private val key by lazy {
        synchronized(AndroidCloudCredentials::class.java) {
            val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
            store.getKey(ALIAS, null) as? SecretKey ?: KeyGenerator.getInstance("AES", "AndroidKeyStore").run {
                init(KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                    .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                    .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                    .build())
                generateKey()
            }
        }
    }

    override fun read(name: String): String? {
        val value = prefs.all[name] as? String ?: return null
        if (!value.startsWith(PREFIX)) {
            // The legacy token and pending-browser records were JSON. A failed migration leaves them intact.
            if (!value.startsWith("{")) return null
            write(name, value)
            return value
        }
        return try {
            val (iv, data) = value.removePrefix(PREFIX).split('.', limit = 2)
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, Base64.decode(iv, Base64.NO_WRAP)))
            cipher.updateAAD(name.toByteArray())
            cipher.doFinal(Base64.decode(data, Base64.NO_WRAP)).decodeToString()
        } catch (_: Exception) {
            // A restored or damaged record cannot authorize a request. Reconnect explicitly.
            null
        }
    }

    override fun write(name: String, value: String?) {
        if (value == null) {
            prefs.edit { remove(name) }
            return
        }
        val sealed = try {
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.ENCRYPT_MODE, key)
            cipher.updateAAD(name.toByteArray())
            val data = cipher.doFinal(value.toByteArray())
            PREFIX + Base64.encodeToString(cipher.iv, Base64.NO_WRAP) + "." + Base64.encodeToString(data, Base64.NO_WRAP)
        } catch (_: Exception) {
            throw StorageException("CLOUD_AUTH_FAILED")
        }
        prefs.edit { putString(name, sealed) }
    }

    private companion object {
        const val PREFIX = "v1:"
        const val ALIAS = "marktext.cloud"
    }
}
