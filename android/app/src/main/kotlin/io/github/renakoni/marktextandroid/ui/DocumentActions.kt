package io.github.renakoni.marktextandroid.ui

import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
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
            val label = if (item.kind == HomeKind.FILE) R.string.ui_remove else R.string.ui_delete
            DropdownMenuItem(
                text = { Text(stringResource(label), color = MaterialTheme.colorScheme.error) },
                leadingIcon = { Glyph(R.drawable.ui_trash, MaterialTheme.colorScheme.error) },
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
            val label = if (selected.all { it.kind == HomeKind.FILE }) R.string.ui_remove else R.string.ui_delete
            ActionIcon(R.drawable.ui_trash, stringResource(label), onRemove, enabled = enabled)
        }
    }
}

@Composable
internal fun RemoveConfirmation(items: List<HomeDocument>, onDismiss: () -> Unit, onConfirm: () -> Unit) {
    val files = items.count { it.kind == HomeKind.FILE }
    val drafts = items.size - files
    val label = when {
        files == 0 -> R.string.ui_delete
        drafts == 0 -> R.string.ui_remove
        else -> R.string.ui_delete_mixed
    }
    val title = items.singleOrNull()?.title?.ifBlank { stringResource(R.string.ui_untitled) }
        ?: stringResource(R.string.ui_selected, items.size)
    Confirmation(title, stringResource(label), onConfirm, onDismiss, destructive = drafts > 0) {
        if (drafts > 0) Text(pluralStringResource(R.plurals.ui_delete_drafts, drafts, drafts))
        if (files > 0) Text(pluralStringResource(R.plurals.ui_remove_files, files, files))
    }
}
