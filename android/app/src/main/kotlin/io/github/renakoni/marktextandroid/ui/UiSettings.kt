package io.github.renakoni.marktextandroid.ui

import android.content.Context
import androidx.compose.runtime.Composable
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalContext
import androidx.core.content.edit
import io.github.renakoni.marktextandroid.ui.theme.Paper

enum class DocumentSort { RECENT, MODIFIED, NAME }

enum class UiLanguage(val tag: String, val label: String) {
    ENGLISH("en", "English"),
    SIMPLIFIED("zh-Hans", "简体中文"),
    TRADITIONAL("zh-Hant", "繁體中文"),
    GERMAN("de", "Deutsch"),
    SPANISH("es", "Español"),
    FRENCH("fr", "Français"),
    JAPANESE("ja", "日本語"),
    KOREAN("ko", "한국어"),
    PORTUGUESE("pt", "Português"),
    TURKISH("tr", "Türkçe"),
}

data class UiSettings(
    /** Null follows the system. */
    val paper: Paper? = null,
    val fontSize: Int = 16,
    val lineHeight: Float = 1.6f,
    val sort: DocumentSort = DocumentSort.RECENT,
    val language: UiLanguage? = null,
    val copyImages: Boolean = true,
)

@Composable
fun rememberUiSettings(): MutableState<UiSettings> {
    val context = LocalContext.current.applicationContext
    val prefs = remember(context) { context.getSharedPreferences("writing_ui", Context.MODE_PRIVATE) }
    val settings = remember(prefs) {
        mutableStateOf(
            UiSettings(
                paper = Paper.entries.find { it.name == prefs.getString("paper", null) },
                fontSize = prefs.getInt("size", 16).coerceIn(12, 32),
                lineHeight = prefs.getFloat("lineHeight", 1.6f).coerceIn(1.2f, 2f),
                sort = DocumentSort.entries.find { it.name == prefs.getString("sort", null) } ?: DocumentSort.RECENT,
                language = UiLanguage.entries.find { it.tag == prefs.getString("language", null) },
                copyImages = prefs.getBoolean("copyImages", true),
            )
        )
    }
    val current = settings.value
    LaunchedEffect(current) {
        prefs.edit {
            putString("paper", current.paper?.name)
            putInt("size", current.fontSize)
            putFloat("lineHeight", current.lineHeight)
            putString("sort", current.sort.name)
            putString("language", current.language?.tag)
            putBoolean("copyImages", current.copyImages)
        }
    }
    return settings
}
