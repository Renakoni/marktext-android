package io.github.renakoni.marktextandroid.ui

import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.dp
import io.github.renakoni.marktextandroid.R

@Composable
internal fun DocumentMenu(
    item: HomeDocument,
    actions: HomeActions,
    enabled: Boolean,
    onSelect: () -> Unit,
    onRename: () -> Unit,
    onRemove: () -> Unit,
) {
    var expanded by remember(item.id, enabled) { mutableStateOf(false) }
    val title = item.title.ifBlank { stringResource(R.string.ui_untitled) }
    ActionIcon(
        R.drawable.ui_ellipsis, stringResource(R.string.ui_more, title),
        { expanded = true }, enabled = enabled, tint = MaterialTheme.colorScheme.onSurfaceVariant,
    )
    DropdownMenu(expanded && enabled, onDismissRequest = { expanded = false }) {
        actions.onPin?.let { pin ->
            val pinned = item.pinnedAt != null
            DropdownMenuItem(
                text = { Text(stringResource(if (pinned) R.string.ui_unpin else R.string.ui_pin)) },
                leadingIcon = { Glyph(if (pinned) R.drawable.ui_pin_off else R.drawable.ui_pin) },
                onClick = { expanded = false; pin(setOf(item.id), !pinned) },
            )
        }
        if (item.canRename && actions.onRename != null) {
            DropdownMenuItem(
                text = { Text(stringResource(R.string.ui_rename)) },
                leadingIcon = { Glyph(R.drawable.ui_pen_line) },
                onClick = { expanded = false; onRename() },
            )
        }
        actions.onShare?.let { share ->
            DropdownMenuItem(
                text = { Text(stringResource(R.string.ui_share)) },
                leadingIcon = { Glyph(R.drawable.ui_share_2) },
                onClick = { expanded = false; share(setOf(item.id)) },
            )
        }
        if (actions.canSelect) {
            DropdownMenuItem(
                text = { Text(stringResource(R.string.ui_select)) },
                leadingIcon = { Glyph(R.drawable.ui_list_checks) },
                onClick = { expanded = false; onSelect() },
            )
        }
        if (actions.onRemove != null) {
            val removal = Removal(listOf(item))
            DropdownMenuItem(
                text = { Text(stringResource(removal.label), color = removal.tint()) },
                leadingIcon = { Glyph(removal.icon, removal.tint()) },
                onClick = { expanded = false; onRemove() },
            )
        }
    }
}

@Composable
internal fun SelectionHeader(
    selected: List<HomeDocument>,
    actions: HomeActions,
    enabled: Boolean,
    onClear: () -> Unit,
    onRemove: () -> Unit,
) {
    val ids = selected.mapTo(linkedSetOf()) { it.id }
    Row(
        Modifier.fillMaxWidth().padding(6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        ActionIcon(R.drawable.ui_x, stringResource(R.string.ui_end_selection), onClear)
        val label = stringResource(R.string.ui_selected, ids.size)
        BoxWithConstraints(Modifier.weight(1f).clearAndSetSemantics {
            liveRegion = LiveRegionMode.Polite
            contentDescription = label
        }) {
            val style = MaterialTheme.typography.titleMedium
            val width = rememberTextMeasurer().measure(label, style, softWrap = false).size.width
            Text(if (width <= constraints.maxWidth) label else ids.size.toString(), style = style)
        }
        actions.onPin?.let { pin ->
            val pinned = selected.all { it.pinnedAt != null }
            ActionIcon(
                if (pinned) R.drawable.ui_pin_off else R.drawable.ui_pin,
                stringResource(if (pinned) R.string.ui_unpin else R.string.ui_pin),
                { pin(ids, !pinned); onClear() }, enabled = enabled,
            )
        }
        actions.onShare?.let {
            ActionIcon(R.drawable.ui_share_2, stringResource(R.string.ui_share), { it(ids) }, enabled = enabled)
        }
        if (actions.onRemove != null) {
            val removal = Removal(selected)
            ActionIcon(removal.icon, stringResource(removal.label), onRemove, enabled = enabled, tint = removal.tint())
        }
    }
}

private class Removal(items: List<HomeDocument>) {
    val files = items.count { it.kind == HomeKind.FILE }
    val drafts = items.size - files
    val destructive = drafts > 0
    val icon = if (destructive) R.drawable.ui_trash else R.drawable.ui_list_minus
    val label = when {
        files == 0 -> R.string.ui_delete
        drafts == 0 -> R.string.ui_remove
        else -> R.string.ui_delete_mixed
    }

    @Composable
    fun tint() = if (destructive) MaterialTheme.colorScheme.error else LocalContentColor.current
}

@Composable
internal fun RemoveConfirmation(items: List<HomeDocument>, onDismiss: () -> Unit, onConfirm: () -> Unit) {
    val removal = Removal(items)
    val title = items.singleOrNull()?.title?.ifBlank { stringResource(R.string.ui_untitled) }
        ?: stringResource(R.string.ui_selected, items.size)
    Confirmation(title, stringResource(removal.label), onConfirm, onDismiss, destructive = removal.destructive) {
        if (removal.destructive) {
            Text(pluralStringResource(R.plurals.ui_delete_drafts, removal.drafts, removal.drafts))
        }
        if (removal.files > 0) {
            Text(pluralStringResource(R.plurals.ui_remove_files, removal.files, removal.files))
        }
    }
}
