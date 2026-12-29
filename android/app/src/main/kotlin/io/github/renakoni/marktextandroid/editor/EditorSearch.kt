package io.github.renakoni.marktextandroid.editor

import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Checkbox
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import io.github.renakoni.marktextandroid.R
import kotlinx.coroutines.delay
import org.json.JSONObject

private data class Matches(val count: Int, val index: Int)

private fun JSONObject.matches(): Matches {
    val count = optInt("count", -1)
    val index = optInt("index", -2)
    if (count < 0 || index !in -1 until count) throw EditorFailure("INVALID_SEARCH")
    return Matches(count, index)
}

@Composable
internal fun SearchBar(
    controller: EditorController,
    compact: Boolean,
    width: Dp,
    run: RunCommand,
    close: () -> Unit,
) {
    var query by remember { mutableStateOf("") }
    var replacement by remember { mutableStateOf("") }
    var caseSensitive by remember { mutableStateOf(false) }
    var wholeWord by remember { mutableStateOf(false) }
    var options by remember { mutableStateOf(false) }
    var replacing by remember { mutableStateOf(false) }
    var confirm by remember { mutableStateOf(false) }
    var matches by remember(query, caseSensitive, wholeWord) { mutableStateOf<Matches?>(null) }
    var matchRevision by remember { mutableLongStateOf(-1L) }
    var busy by remember { mutableStateOf(false) }
    var waiting by remember { mutableStateOf(false) }
    var failed by remember { mutableStateOf(false) }
    val focus = remember { FocusRequester() }
    val scale = LocalDensity.current.fontScale
    val inlineReplace = compact && width >= 620.dp && scale <= 1.35f
    val split = !compact && width < 192.dp + 160.dp * scale
    val editable = controller.state.mode != EditorMode.Read && controller.supports("replace")
    val swapField = editable && replacing && compact && !inlineReplace
    val enabled = !busy && !controller.composing && matchRevision == controller.revision && (matches?.count ?: 0) > 0
    fun action(command: String, vararg args: Pair<String, Any>) {
        if (!enabled) return
        val original = query
        busy = true
        run {
            try {
                val result = controller.command(command, *args).matches()
                // A replace also publishes a changed event. Keep the returned match
                // position instead of restarting the search at the first occurrence.
                if (command == "replace") controller.command("state")
                if (query == original) {
                    matches = result
                    matchRevision = controller.revision
                }
            } finally {
                busy = false
            }
        }
    }
    fun next() = action("find", "direction" to "next")
    fun replace(all: Boolean) = action("replace", "replacement" to replacement, "all" to all)
    LaunchedEffect(swapField) { focus.requestFocus() }
    LaunchedEffect(query, caseSensitive, wholeWord, controller.revision, controller.composing, busy) {
        if (busy || (matches != null && matchRevision == controller.revision)) return@LaunchedEffect
        matches = null
        failed = false
        if (controller.composing) return@LaunchedEffect
        if (query.isNotEmpty()) delay(140)
        waiting = query.isNotEmpty()
        try {
            matches = controller.command("search", "query" to query, "caseSensitive" to caseSensitive,
                "wholeWord" to wholeWord).matches()
            matchRevision = controller.revision
        } catch (_: EditorFailure) {
            failed = true
        } finally {
            waiting = false
        }
    }
    val navigation: @Composable RowScope.() -> Unit = {
        val result = matches
        val label = when {
            query.isEmpty() -> ""
            failed -> stringResource(R.string.editor_failed)
            result == null -> ""
            result.count == 0 -> stringResource(R.string.editor_no_matches)
            else -> stringResource(R.string.editor_count, result.index + 1, result.count)
        }
        if (split || label.isNotEmpty()) {
            val space = if (split) Modifier.weight(1f) else Modifier.widthIn(max = 76.dp)
            Text(label, space.padding(start = if (split) 16.dp else 6.dp)
                .semantics { liveRegion = LiveRegionMode.Polite },
                maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodySmall,
                color = if (failed) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant)
        }
        if (!swapField) {
            EditorButton(Glyph.Up, R.string.editor_previous, enabled) { action("find", "direction" to "previous") }
            EditorButton(Glyph.Down, R.string.editor_next, enabled, onClick = ::next)
        }
    }
    Column(Modifier.fillMaxWidth().background(MaterialTheme.colorScheme.surface)) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            EditorButton(Glyph.Close, R.string.editor_close, onClick = close)
            if (swapField) {
                SearchField(replacement, { replacement = it }, stringResource(R.string.editor_replace_with),
                    Modifier.weight(1f).focusRequester(focus)) { replace(false) }
            } else {
                SearchField(query, { query = it }, stringResource(R.string.editor_search),
                    Modifier.weight(1f).focusRequester(focus), ::next)
            }
            if (!split) navigation()
            if (editable && replacing && compact) {
                if (inlineReplace) SearchField(replacement, { replacement = it },
                    stringResource(R.string.editor_replace_with), Modifier.weight(1f)) { replace(false) }
                ToolLabel(R.string.editor_replace, enabled) { replace(false) }
            }
            Box {
                EditorButton(Glyph.More, R.string.editor_search_options, active = caseSensitive || wholeWord) {
                    options = true
                }
                DropdownMenu(options, { options = false }) {
                    if (editable && replacing && compact) DropdownMenuItem(
                        text = { Text(stringResource(R.string.editor_replace_all)) },
                        enabled = enabled,
                        onClick = { options = false; confirm = true })
                    if (editable) DropdownMenuItem(
                        text = { Text(stringResource(if (swapField) R.string.editor_search else R.string.editor_replace)) },
                        trailingIcon = { Checkbox(replacing, null) },
                        onClick = { replacing = !replacing; options = false })
                    DropdownMenuItem(
                        text = { Text(stringResource(R.string.editor_match_case)) },
                        trailingIcon = { Checkbox(caseSensitive, null) },
                        onClick = { caseSensitive = !caseSensitive; options = false })
                    DropdownMenuItem(
                        text = { Text(stringResource(R.string.editor_whole_word)) },
                        trailingIcon = { Checkbox(wholeWord, null) },
                        onClick = { wholeWord = !wholeWord; options = false })
                }
            }
        }
        if (split) Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, content = navigation)
        if (editable && replacing && !compact) {
            Row(Modifier.fillMaxWidth().padding(start = 12.dp, end = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                SearchField(replacement, { replacement = it }, stringResource(R.string.editor_replace_with),
                    Modifier.weight(1f)) { replace(false) }
                Row(Modifier.widthIn(max = 200.dp).horizontalScroll(rememberScrollState())) {
                    ToolLabel(R.string.editor_replace, enabled) { replace(false) }
                    ToolLabel(R.string.editor_replace_all, enabled) { confirm = true }
                }
            }
        }
        // Searching the unrendered tail can take seconds. Keep the viewport stable and input live.
        Box(Modifier.fillMaxWidth().height(2.dp)) {
            HorizontalDivider()
            if (waiting) LinearProgressIndicator(Modifier.fillMaxSize())
        }
    }
    if (confirm) {
        AlertDialog(
            onDismissRequest = { confirm = false },
            title = { Text(stringResource(R.string.editor_confirm_replace, matches?.count ?: 0)) },
            dismissButton = { TextButton({ confirm = false }) { Text(stringResource(R.string.editor_cancel)) } },
            confirmButton = { TextButton({ confirm = false; replace(true) }, enabled = enabled) {
                Text(stringResource(R.string.editor_replace_all))
            } },
        )
    }
}

@Composable
private fun SearchField(value: String, change: (String) -> Unit, hint: String, modifier: Modifier, enter: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    BasicTextField(
        value = value, onValueChange = change, singleLine = true,
        modifier = modifier.heightIn(min = 48.dp).semantics { contentDescription = hint }
            .padding(vertical = 4.dp).background(colors.surfaceContainer, RoundedCornerShape(10.dp))
            .padding(horizontal = 10.dp),
        textStyle = MaterialTheme.typography.bodyLarge.copy(color = colors.onSurface),
        cursorBrush = SolidColor(colors.primary),
        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
        keyboardActions = KeyboardActions(onSearch = { enter() }),
        decorationBox = { field ->
            Box(contentAlignment = Alignment.CenterStart) {
                if (value.isEmpty()) Text(hint, maxLines = 1, overflow = TextOverflow.Ellipsis,
                    color = colors.onSurfaceVariant)
                field()
            }
        },
    )
}
