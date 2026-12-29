package io.github.renakoni.marktextandroid.editor

import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.os.Build
import android.widget.Toast
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.core.net.toUri
import io.github.renakoni.marktextandroid.R
import java.net.URI
import java.net.URISyntaxException

internal fun isExternalLink(target: String): Boolean {
    if (target.any { it.isWhitespace() || it.isISOControl() }) return false
    val uri = try { URI(target) } catch (_: URISyntaxException) { return false }
    return when (uri.scheme?.lowercase()) {
        "http", "https" -> !uri.rawAuthority.isNullOrBlank() && uri.rawAuthority.substringAfterLast('@')
            .substringBefore(':').isNotEmpty()
        "tel", "mailto" -> uri.isOpaque && uri.schemeSpecificPart.isNotBlank() &&
            uri.schemeSpecificPart.none { it.isISOControl() }
        else -> false
    }
}

internal fun openExternalLink(context: Context, target: String): Boolean {
    if (!isExternalLink(target)) return false
    val intent = Intent(Intent.ACTION_VIEW, target.toUri().normalizeScheme())
        .addCategory(Intent.CATEGORY_BROWSABLE)
    return try {
        context.startActivity(intent)
        true
    } catch (_: ActivityNotFoundException) {
        false
    } catch (_: SecurityException) {
        false
    }
}

@Composable
internal fun rememberCopyText(): (String) -> Unit {
    val context = LocalContext.current
    val resources = LocalResources.current
    return remember(context, resources) {
        { text ->
            val feedback = try {
                context.getSystemService(ClipboardManager::class.java)
                    .setPrimaryClip(ClipData.newPlainText(null, text))
                if (Build.VERSION.SDK_INT < 33) R.string.editor_copied else null
            } catch (_: RuntimeException) {
                // A revoked clipboard or an oversized Binder transaction must leave the copy available.
                R.string.editor_failed
            }
            if (feedback != null) Toast.makeText(context, resources.getText(feedback), Toast.LENGTH_SHORT).show()
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun EditorPanel(
    panel: Panel,
    controller: EditorController,
    title: String,
    status: String,
    warning: Boolean,
    onSave: () -> Unit,
    onSaveAs: (() -> Unit)?,
    onShare: (() -> Unit)?,
    onExportPdf: (() -> Unit)?,
    onSettings: (() -> Unit)?,
    onChooseImageFolder: (() -> Unit)?,
    run: RunCommand,
    changeMode: (EditorMode) -> Unit,
    search: () -> Unit,
    show: (Panel?) -> Unit,
) {
    val context = LocalContext.current
    val copy = rememberCopyText()
    val editable = controller.ready && !controller.composing && !controller.closing
    val handoff = editable || (controller.problem != null && !controller.unconfirmed)
    val mode = controller.state.mode
    fun leave(action: () -> Unit) { show(null); action() }
    ModalBottomSheet(
        onDismissRequest = { show(null) },
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = MaterialTheme.colorScheme.surface,
    ) {
        if (panel == Panel.Outline) {
            Outline(controller, run) { show(null) }
        } else {
            Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState())
                .padding(start = 16.dp, end = 16.dp, bottom = 16.dp)) {
                when (panel) {
                    Panel.Document -> {
                        Text(title, Modifier.semantics { heading() }, style = MaterialTheme.typography.titleLarge)
                        Text(status, Modifier.padding(vertical = 8.dp),
                            color = if (warning) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant)
                        HorizontalDivider()
                        if (controller.supports("mode")) {
                            if (mode != EditorMode.Edit) Action(Glyph.Edit, R.string.editor_edit, editable) {
                                leave { changeMode(EditorMode.Edit) }
                            }
                            if (mode != EditorMode.Read) Action(Glyph.Read, R.string.editor_read, editable) {
                                leave { changeMode(EditorMode.Read) }
                            }
                            if (mode != EditorMode.Source) Action(Glyph.Source, R.string.editor_source, editable) {
                                leave { changeMode(EditorMode.Source) }
                            }
                        }
                        if (controller.supports("search")) Action(Glyph.Search, R.string.editor_search, editable) { leave(search) }
                        if (mode != EditorMode.Source && controller.supports("outline")) {
                            Action(Glyph.Outline, R.string.editor_outline, editable) { show(Panel.Outline) }
                        }
                        HorizontalDivider()
                        Action(Glyph.Save, R.string.editor_save, handoff) { leave(onSave) }
                        if (onSaveAs != null) Action(Glyph.SaveAs, R.string.editor_save_as, handoff) { leave(onSaveAs) }
                        if (onShare != null) Action(Glyph.Share, R.string.editor_share, handoff) { leave(onShare) }
                        if (onExportPdf != null) Action(Glyph.Print, R.string.editor_pdf, editable) { leave(onExportPdf) }
                        if (onChooseImageFolder != null && controller.supports("reloadImages")) {
                            Action(Glyph.Folder, R.string.editor_choose_image_folder, editable) { leave(onChooseImageFolder) }
                        }
                        if (onSettings != null) Action(Glyph.Settings, R.string.editor_settings) { leave(onSettings) }
                    }
                    is Panel.Insert -> InsertForm(panel, controller, run) { show(null) }
                    is Panel.Link -> {
                        if (panel.failed) Text(stringResource(R.string.editor_link_failed),
                            color = MaterialTheme.colorScheme.error)
                        SelectionContainer { Text(panel.href, Modifier.padding(vertical = 12.dp)) }
                        Action(Glyph.External, R.string.editor_open_link) {
                            if (openExternalLink(context, panel.href)) show(null)
                            else show(panel.copy(failed = true))
                        }
                        Action(Glyph.Copy, R.string.editor_copy_link) { leave { copy(panel.href) } }
                    }
                    Panel.Outline -> Unit
                }
            }
        }
    }
}

@Composable
private fun Action(icon: Glyph, label: Int, enabled: Boolean = true, onClick: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    val tint = if (enabled) colors.onSurface else colors.onSurface.copy(alpha = 0.38f)
    Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).clickable(enabled, role = Role.Button, onClick = onClick)
        .padding(vertical = 10.dp), verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(16.dp)) {
        Icon(icon.vector, null, Modifier.size(22.dp), tint = if (enabled) colors.onSurfaceVariant else tint)
        Text(stringResource(label), color = tint)
    }
}

@Composable
private fun InsertForm(panel: Panel.Insert, controller: EditorController, run: RunCommand, close: () -> Unit) {
    var href by remember { mutableStateOf("") }
    var text by remember { mutableStateOf("") }
    var rows by remember { mutableStateOf("3") }
    var columns by remember { mutableStateOf("3") }
    val valid = if (panel.table) (rows.toIntOrNull() ?: 0) >= 2 && (columns.toIntOrNull() ?: 0) >= 1
        else isExternalLink(href.trim())
    Text(stringResource(if (panel.table) R.string.editor_table else R.string.editor_link),
        Modifier.semantics { heading() }, style = MaterialTheme.typography.titleLarge)
    if (panel.table) {
        Row(Modifier.padding(vertical = 12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            val numbers = KeyboardOptions(keyboardType = KeyboardType.Number)
            OutlinedTextField(rows, { rows = it.filter(Char::isDigit) }, Modifier.weight(1f), singleLine = true,
                label = { Text(stringResource(R.string.editor_rows)) }, keyboardOptions = numbers)
            OutlinedTextField(columns, { columns = it.filter(Char::isDigit) }, Modifier.weight(1f), singleLine = true,
                label = { Text(stringResource(R.string.editor_columns)) }, keyboardOptions = numbers)
        }
    } else {
        OutlinedTextField(href, { href = it }, Modifier.fillMaxWidth().padding(top = 12.dp), singleLine = true,
            label = { Text(stringResource(R.string.editor_url)) },
            isError = href.isNotEmpty() && !valid, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri))
        if (href.isNotEmpty() && !valid) Text(stringResource(R.string.editor_invalid_link),
            style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error)
        OutlinedTextField(text, { text = it }, Modifier.fillMaxWidth().padding(vertical = 8.dp), singleLine = true,
            label = { Text(stringResource(R.string.editor_label)) })
    }
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
        TextButton(close) { Text(stringResource(R.string.editor_cancel)) }
        Button({
            close()
            run {
                if (panel.table) controller.insert(panel.selection, "table", "action" to "create",
                    "rows" to rows.toInt(), "columns" to columns.toInt())
                else if (text.isBlank()) controller.insert(panel.selection, "link", "href" to href.trim())
                else controller.insert(panel.selection, "link", "href" to href.trim(), "text" to text)
            }
        }, enabled = valid) { Text(stringResource(R.string.editor_insert)) }
    }
}

private data class Heading(val id: String, val level: Int, val text: String)

@Composable
private fun Outline(controller: EditorController, run: RunCommand, close: () -> Unit) {
    var headings by remember { mutableStateOf<List<Heading>?>(null) }
    var failed by remember { mutableStateOf(false) }
    LaunchedEffect(controller, controller.revision) {
        try {
            val list = controller.command("outline").optJSONArray("items") ?: throw EditorFailure("INVALID_OUTLINE")
            headings = List(list.length()) { i ->
                val item = list.optJSONObject(i) ?: throw EditorFailure("INVALID_OUTLINE")
                val id = item.opt("id") as? String ?: throw EditorFailure("INVALID_OUTLINE")
                Heading(id, item.optInt("level").coerceIn(1, 6), item.optString("text"))
            }
        } catch (_: EditorFailure) { failed = true }
    }
    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(stringResource(R.string.editor_outline), Modifier.weight(1f).semantics { heading() },
            style = MaterialTheme.typography.titleLarge)
        EditorButton(Glyph.Close, R.string.editor_close, onClick = close)
    }
    val entries = headings
    when {
        failed -> Text(stringResource(R.string.editor_failed), Modifier.padding(16.dp), color = MaterialTheme.colorScheme.error)
        entries == null -> LinearProgressIndicator(Modifier.fillMaxWidth())
        entries.isEmpty() -> Text(stringResource(R.string.editor_no_headings), Modifier.padding(16.dp))
        else -> LazyColumn {
            items(entries, key = { it.id }) { item ->
                Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).clickable(role = Role.Button) {
                    close()
                    run { controller.command("jump", "id" to item.id) }
                }.padding(start = (16 + 12 * (item.level - 1)).dp, end = 16.dp, top = 10.dp, bottom = 10.dp),
                    verticalAlignment = Alignment.CenterVertically) {
                    val level = stringResource(R.string.editor_heading, item.level)
                    Text("H${item.level}", Modifier.padding(end = 12.dp).semantics { contentDescription = level },
                        color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.labelMedium)
                    Text(item.text.ifBlank { stringResource(R.string.editor_untitled_heading) },
                        style = if (item.level == 1) MaterialTheme.typography.titleMedium else MaterialTheme.typography.bodyLarge)
                }
            }
        }
    }
}
