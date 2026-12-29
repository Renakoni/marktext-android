package io.github.renakoni.marktextandroid.editor

import androidx.annotation.StringRes
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.ButtonDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import io.github.renakoni.marktextandroid.R

private enum class Group(@param:StringRes val title: Int) {
    Format(R.string.editor_format), Paragraph(R.string.editor_blocks),
    Insert(R.string.editor_insert), Table(R.string.editor_tables),
}

private val formats = listOf(
    "strong" to R.string.editor_strong, "em" to R.string.editor_em,
    "del" to R.string.editor_del, "mark" to R.string.editor_mark,
    "inline_code" to R.string.editor_code, "inline_math" to R.string.editor_inline_math,
    "clear" to R.string.editor_clear,
)

private val paragraphs = listOf(
    "paragraph" to R.string.editor_paragraph,
    "heading 1" to R.string.editor_h1, "heading 2" to R.string.editor_h2,
    "heading 3" to R.string.editor_h3, "heading 4" to R.string.editor_h4,
    "heading 5" to R.string.editor_h5, "heading 6" to R.string.editor_h6,
    "ul-bullet" to R.string.editor_bullet, "ol-order" to R.string.editor_ordered,
    "ul-task" to R.string.editor_task, "blockquote" to R.string.editor_quote,
    "pre" to R.string.editor_pre, "mathblock" to R.string.editor_math,
    "upgrade heading" to R.string.editor_promote, "degrade heading" to R.string.editor_demote,
    "loose-list-item" to R.string.editor_loose, "reset-to-paragraph" to R.string.editor_reset,
)

private val tableActions = listOf(
    "rowAbove" to R.string.editor_table_row_above, "rowBelow" to R.string.editor_table_row_below,
    "columnLeft" to R.string.editor_table_column_left, "columnRight" to R.string.editor_table_column_right,
    "alignLeft" to R.string.editor_align_left, "alignCenter" to R.string.editor_align_center,
    "alignRight" to R.string.editor_align_right, "alignNone" to R.string.editor_align_none,
    "deleteRow" to R.string.editor_delete_row, "deleteColumn" to R.string.editor_delete_column,
    "deleteTable" to R.string.editor_delete_table,
)

@Composable
internal fun EditorToolbar(
    controller: EditorController,
    expanded: Boolean,
    toggle: () -> Unit,
    imeVisible: Boolean,
    available: Dp,
    keyboard: () -> Unit,
    run: RunCommand,
    onPickImage: ((EditorSelection) -> Unit)?,
    clearSearch: suspend () -> Unit,
    show: (Panel) -> Unit,
) {
    val state = controller.state
    val enabled = !controller.composing && !controller.closing
    val tools = state.mode == EditorMode.Edit && controller.supports("format")
    val table = state.inTable && controller.supports("table")
    var group by remember(table) { mutableStateOf(if (table) Group.Table else Group.Format) }
    val twoRows = available >= 310.dp && tools && expanded
    fun send(name: String, vararg args: Pair<String, Any>) {
        run { controller.command(name, *args) }
    }
    fun insert(table: Boolean) = run {
        clearSearch()
        show(Panel.Insert(controller.selection(), table))
    }
    val actions: @Composable (Group) -> Unit = { section ->
        when (section) {
            Group.Format -> {
                for ((id, label) in formats) {
                    ToolLabel(label, enabled, id in state.formats) { send("format", "format" to id) }
                }
                if (controller.supports("selectAll")) ToolLabel(R.string.editor_select_all, enabled) { send("selectAll") }
            }
            Group.Paragraph -> for ((id, label) in paragraphs) {
                ToolLabel(label, enabled, id == state.block) { send("paragraph", "block" to id) }
            }
            Group.Insert -> {
                if (controller.supports("link")) ToolLabel(R.string.editor_link, enabled) { insert(false) }
                if (onPickImage != null && controller.supports("image")) {
                    ToolLabel(R.string.editor_image, enabled) {
                        run {
                            clearSearch()
                            onPickImage(controller.selection())
                        }
                    }
                }
                if (controller.supports("table")) ToolLabel(R.string.editor_table, enabled) { insert(true) }
                ToolLabel(R.string.editor_hr, enabled) { send("paragraph", "block" to "hr") }
                if (controller.supports("softBreak")) ToolLabel(R.string.editor_line_break, enabled) { send("softBreak") }
            }
            Group.Table -> for ((action, label) in tableActions) {
                ToolLabel(label, enabled) { send("table", "action" to action) }
            }
        }
    }

    Surface(color = MaterialTheme.colorScheme.surfaceContainer) {
        Column {
            HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
            Row(Modifier.fillMaxWidth().padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                if (tools) {
                    EditorButton(if (expanded) Glyph.Down else Glyph.Up,
                        if (expanded) R.string.editor_hide_tools else R.string.editor_show_tools,
                        active = expanded, onClick = toggle)
                }
                EditorButton(Glyph.Undo, R.string.editor_undo,
                    enabled && state.canUndo && controller.supports("undo")) { send("undo") }
                val scroll = remember(expanded, twoRows, table, state.href != null, state.mode) { ScrollState(0) }
                ToolStrip(Modifier.weight(1f), scroll) {
                    if (controller.supports("redo")) {
                        EditorButton(Glyph.Redo, R.string.editor_redo, enabled && state.canRedo) { send("redo") }
                    }
                    if (state.mode == EditorMode.Source && controller.supports("insertText")) {
                        for (symbol in "#*-`>[]()_|~") {
                            TextButton(
                                onClick = { run {
                                    clearSearch()
                                    controller.command("insertText", "text" to symbol.toString())
                                } },
                                enabled = enabled,
                                modifier = Modifier.defaultMinSize(minWidth = 48.dp, minHeight = 48.dp),
                                contentPadding = PaddingValues(horizontal = 6.dp),
                            ) {
                                Text(symbol.toString(), style = MaterialTheme.typography.titleMedium,
                                    fontFamily = FontFamily.Monospace)
                            }
                        }
                    } else if (twoRows) {
                        for (section in Group.entries) {
                            if (table || section != Group.Table) {
                                ToolLabel(section.title, active = section == group) { group = section }
                            }
                        }
                    } else if (tools && expanded) {
                        if (table) actions(Group.Table)
                        actions(Group.Format)
                        actions(Group.Insert)
                        actions(Group.Paragraph)
                    } else if (tools) {
                        if (state.href?.let(::isExternalLink) == true) {
                            EditorButton(Glyph.Link, R.string.editor_open_link, enabled, true) {
                                show(Panel.Link(state.href))
                            }
                        }
                        if (table) actions(Group.Table)
                        EditorButton(Glyph.Bold, R.string.editor_strong, enabled, "strong" in state.formats) {
                            send("format", "format" to "strong")
                        }
                        EditorButton(Glyph.Italic, R.string.editor_em, enabled, "em" in state.formats) {
                            send("format", "format" to "em")
                        }
                        if (controller.supports("paragraph")) {
                            EditorButton(Glyph.Bullet, R.string.editor_bullet, enabled, state.block == "ul-bullet") {
                                send("paragraph", "block" to "ul-bullet")
                            }
                            EditorButton(Glyph.Numbered, R.string.editor_ordered, enabled, state.block == "ol-order") {
                                send("paragraph", "block" to "ol-order")
                            }
                            EditorButton(Glyph.Task, R.string.editor_task, enabled, state.block == "ul-task") {
                                send("paragraph", "block" to "ul-task")
                            }
                        }
                        if (controller.supports("softBreak")) {
                            EditorButton(Glyph.Break, R.string.editor_line_break, enabled) { send("softBreak") }
                        }
                        if (controller.supports("link")) {
                            EditorButton(Glyph.Link, R.string.editor_link, enabled) { insert(false) }
                        }
                    }
                }
                EditorButton(if (imeVisible) Glyph.Hide else Glyph.Keyboard,
                    if (imeVisible) R.string.editor_hide_keyboard else R.string.editor_keyboard,
                    imeVisible || (enabled && controller.supports("focus")), onClick = keyboard)
            }
            if (twoRows) {
                ToolStrip(Modifier.fillMaxWidth(), remember(group) { ScrollState(0) }) { actions(group) }
            }
        }
    }
}

@Composable
private fun ToolStrip(modifier: Modifier, scroll: ScrollState, content: @Composable RowScope.() -> Unit) {
    val paper = MaterialTheme.colorScheme.surfaceContainer
    val clear = paper.copy(alpha = 0f)
    Row(modifier.drawWithContent {
        drawContent()
        val edge = 14.dp.toPx()
        if (scroll.canScrollBackward) drawRect(Brush.horizontalGradient(listOf(paper, clear), endX = edge))
        if (scroll.canScrollForward) drawRect(Brush.horizontalGradient(listOf(clear, paper), startX = size.width - edge))
    }.horizontalScroll(scroll), verticalAlignment = Alignment.CenterVertically, content = content)
}

@Composable
internal fun ToolLabel(@StringRes title: Int, enabled: Boolean = true, active: Boolean = false, onClick: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    TextButton(onClick, Modifier.defaultMinSize(minWidth = 48.dp).heightIn(min = 48.dp)
        .semantics { if (active) selected = true }, contentPadding = PaddingValues(horizontal = 8.dp, vertical = 6.dp),
        enabled = enabled, colors = ButtonDefaults.textButtonColors(
            contentColor = if (active) colors.primary else colors.onSurface,
            containerColor = if (active) colors.primaryContainer else Color.Transparent,
        )) {
        Text(stringResource(title), maxLines = 1)
    }
}
