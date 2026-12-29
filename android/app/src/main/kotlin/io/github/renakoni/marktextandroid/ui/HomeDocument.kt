package io.github.renakoni.marktextandroid.ui

import java.text.Collator
import java.util.Locale

enum class HomeKind { DRAFT, FILE, RECOVERY }

data class HomeDocument(
    val id: String,
    val title: String,
    val kind: HomeKind,
    val updatedAt: Long,
    val openedAt: Long = updatedAt,
    val pinnedAt: Long? = null,
    /** Displayable folder or provider label. Never a storage URI or account token. */
    val location: String? = null,
    val readOnly: Boolean = false,
    val name: String = title,
    val canRename: Boolean = !readOnly && kind != HomeKind.RECOVERY,
)

data class HomeActions(
    val onPin: ((Set<String>, Boolean) -> Unit)? = null,
    val onRename: ((String, String) -> Unit)? = null,
    val onShare: ((Set<String>) -> Unit)? = null,
    /** Only remove external files from Recents. Drafts and recovery copies live in the app. */
    val onRemove: ((Set<String>) -> Unit)? = null,
) {
    internal val canSelect get() = onPin != null || onRemove != null || onShare != null
}

internal data class Library(
    val resume: HomeDocument?,
    val pinned: List<HomeDocument>,
    val recent: List<HomeDocument>,
)

internal fun List<HomeDocument>.library(
    query: String?, sort: DocumentSort, locale: Locale = Locale.getDefault(),
): Library {
    val term = query.orEmpty().trim()
    val matching = if (term.isEmpty()) this else filter {
        it.title.contains(term, ignoreCase = true) || it.name.contains(term, ignoreCase = true) ||
            it.location?.contains(term, ignoreCase = true) == true
    }
    val resume = if (query == null) matching.maxByOrNull { it.openedAt } else null
    val (pinned, recent) = matching.filterNot { it.id == resume?.id }.partition { it.pinnedAt != null }
    return Library(
        resume,
        pinned.sortedByDescending { it.pinnedAt },
        when (sort) {
            DocumentSort.RECENT -> recent.sortedByDescending { it.openedAt }
            DocumentSort.MODIFIED -> recent.sortedByDescending { it.updatedAt }
            DocumentSort.NAME -> recent.sortedWith(compareBy(Collator.getInstance(locale)) { it.title })
        },
    )
}

internal fun validName(value: String): Boolean =
    value.isNotBlank() && value.trim() !in listOf(".", "..") &&
        value.none { it == '/' || it == '\\' || it.isISOControl() }
