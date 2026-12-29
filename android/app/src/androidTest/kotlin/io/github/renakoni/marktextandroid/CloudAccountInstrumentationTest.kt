package io.github.renakoni.marktextandroid

import android.content.Context
import android.content.ContextWrapper
import android.content.Intent
import android.content.SharedPreferences
import android.net.Uri
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import io.github.renakoni.marktextandroid.storage.CloudPick
import io.github.renakoni.marktextandroid.storage.StorageException
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class CloudAccountInstrumentationTest {
    private val app = object : ContextWrapper(InstrumentationRegistry.getInstrumentation().targetContext) {
        override fun getApplicationContext(): Context = this
        override fun getSharedPreferences(name: String, mode: Int): SharedPreferences =
            super.getSharedPreferences("n6-test-$name", mode)
    }
    private val prefs = app.getSharedPreferences("cloud_documents", Context.MODE_PRIVATE)
    private val provider = "onedrive"

    @After
    fun clean() {
        prefs.edit().clear().commit()
    }

    @Test
    fun upgradeProtectsExistingTokensAndKeepsTheSameSessionAcrossRestart() = runBlocking {
        val legacy = """{"accessToken":"test-access","refreshToken":"test-refresh","expiresAtMillis":0}"""
        prefs.edit().putString("onedrive_tokens", legacy).commit()
        val session = NativeStorage(app).cloud.state(provider).accountSession!!
        val stored = prefs.getString("onedrive_tokens", "")!!
        assertFalse(stored.contains("test-access"))
        assertFalse(stored.contains("test-refresh"))
        assertTrue(stored.isNotEmpty())
        val reopened = NativeStorage(app).cloud
        assertEquals(session, reopened.state(provider).accountSession)
        prefs.edit().putString("googledrive_tokens", stored).commit()
        assertNull(reopened.state("googledrive").accountSession)
        reopened.disconnect(provider, session)
        assertFalse(prefs.contains("onedrive_tokens"))
    }

    @Test
    fun onlyAnExactRedirectCanConsumeThePendingRequest() = runBlocking {
        val cloud = NativeStorage(app).cloud
        lateinit var state: String
        cloud.begin(provider, CloudPick.SIGN_IN) { url ->
            state = Uri.parse(url).getQueryParameter("state")!!
        }
        val pending = prefs.getString("onedrive_pending_auth", "")!!
        assertFalse(pending.contains(state))
        assertFalse(pending.contains("verifier"))
        val reopened = NativeStorage(app).cloud
        val base = app.packageName + "://oauth/onedrive"
        val response = "?state=$state&error=access_denied"
        fun callback(url: String) = Intent(Intent.ACTION_VIEW, Uri.parse(url))
        assertFalse(reopened.isRedirect(callback(base + "/other" + response)))
        assertFalse(reopened.isRedirect(callback(base.replace("oauth", "other@oauth") + response)))
        assertNull(reopened.complete(callback(base + response + "&state=second")))
        assertNull(reopened.complete(callback(base + "?state=wrong&error=access_denied")))
        assertTrue(reopened.isRedirect(callback(base + response)))
        try {
            reopened.complete(callback(base + response))
            throw AssertionError("Expected a canceled sign-in")
        } catch (error: StorageException) {
            assertEquals("CLOUD_AUTH_CANCELED", error.code)
        }
        assertNull(cloud.complete(callback(base + response)))
        assertFalse(prefs.contains("onedrive_pending_auth"))
    }
}
