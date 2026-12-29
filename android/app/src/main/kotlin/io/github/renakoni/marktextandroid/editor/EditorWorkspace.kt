package io.github.renakoni.marktextandroid.editor

import android.content.res.Configuration
import android.view.ContextThemeWrapper
import android.view.KeyEvent
import android.widget.Toast
import androidx.activity.compose.BackHandler
import androidx.activity.compose.LocalActivity
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.view.SoftwareKeyboardControllerCompat
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.LifecycleStartEffect
import io.github.renakoni.marktextandroid.R
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

internal typealias RunCommand = (suspend () -> Unit) -> Unit

internal sealed interface Panel {
    data object Document : Panel
    data object Outline : Panel
    data class Insert(val selection: EditorSelection, val table: Boolean) : Panel
    data class Link(val href: String, val failed: Boolean = false) : Panel
}

@Composable
fun EditorWorkspace(
    controller: EditorController,
    title: String,
    status: String,
    onBack: () -> Unit,
    onSave: () -> Unit,
    modifier: Modifier = Modifier,
    warning: Boolean = false,
    fontSize: Int = 16,
    lineHeight: Float = 1.6f,
    onSaveAs: (() -> Unit)? = null,
    onSettings: (() -> Unit)? = null,
    onShare: (() -> Unit)? = null,
    onExportPdf: (() -> Unit)? = null,
    onOpenImage: ((String) -> EditorImage?)? = null,
    onPreviewImage: ((String) -> Unit)? = null,
    onPickImage: ((EditorSelection) -> Unit)? = null,
    onChooseImageFolder: (() -> Unit)? = null,
) = key(controller) {
    val context = LocalContext.current
    val activity = LocalActivity.current
    val resources = LocalResources.current
    val locale = resources.configuration.locales[0].toLanguageTag()
    val scope = rememberCoroutineScope()
    val colors = MaterialTheme.colorScheme
    var host by remember { mutableStateOf<EditorView?>(null) }
    var painted by remember(host) { mutableStateOf(false) }
    var panel by remember { mutableStateOf<Panel?>(null) }
    var searching by remember { mutableStateOf(false) }
    var expanded by remember { mutableStateOf(false) }
    val mode = controller.state.mode
    val problem = controller.problem
    val enabled = controller.ready && !controller.composing && !controller.closing
    val save by rememberUpdatedState(onSave)
    val preview by rememberUpdatedState(onPreviewImage)
    val run: RunCommand = { action ->
        val owner = controller.channel
        scope.launch {
            if (owner !== controller.channel) return@launch
            try {
                action()
            } catch (error: EditorFailure) {
                if (owner === controller.channel) {
                    val message = when (error.code) {
                        "COMPOSITION_PENDING" -> R.string.editor_composing
                        "STALE_REVISION", "STALE_SELECTION" -> R.string.editor_stale
                        else -> R.string.editor_failed
                    }
                    Toast.makeText(context, resources.getText(message), Toast.LENGTH_SHORT).show()
                }
            }
        }
    }
    val imeVisible = WindowInsets.ime.getBottom(LocalDensity.current) > 0
    fun hideKeyboard() {
        host?.let { SoftwareKeyboardControllerCompat(it).hide() }
    }
    fun changeMode(target: EditorMode) {
        expanded = false
        run {
            controller.command("mode", "mode" to target.wire)
            if (target == EditorMode.Read) hideKeyboard()
        }
    }
    suspend fun clearSearch() {
        if (!searching) return
        searching = false
        hideKeyboard()
        controller.command("search", "query" to "")
    }
    fun endSearch() = run { clearSearch() }

    // Hiding the keyboard or moving focus to a sheet can commit unfinished pinyin.
    fun whenNotComposing(action: () -> Unit) {
        if (controller.composing) {
            Toast.makeText(context, resources.getText(R.string.editor_composing), Toast.LENGTH_SHORT).show()
        } else action()
    }
    fun documentActions() = whenNotComposing { panel = Panel.Document }
    fun back() = whenNotComposing {
        when {
            panel != null -> panel = null
            imeVisible -> hideKeyboard()
            searching -> endSearch()
            expanded -> expanded = false
            controller.ready && mode != EditorMode.Edit -> changeMode(EditorMode.Edit)
            else -> onBack()
        }
    }
    BackHandler(enabled = !controller.closed) { back() }

    val handleTarget by rememberUpdatedState<(String, String) -> Unit> { kind, target ->
        if (panel == null && controller.ready && mode != EditorMode.Source) {
            if (kind == "image") {
                if (isDocumentImage(target)) preview?.invoke(target)
            } else if (isExternalLink(target) && !openExternalLink(context, target)) {
                panel = Panel.Link(target, true)
            }
        }
    }
    val shortcut by rememberUpdatedState<(Int) -> Boolean> { code ->
        when {
            code == KeyEvent.KEYCODE_S -> { save(); true }
            code == KeyEvent.KEYCODE_F && enabled && controller.supports("search") -> { searching = true; true }
            code == KeyEvent.KEYCODE_TAB && enabled -> { run { controller.command("focus") }; true }
            else -> false
        }
    }

    // Preserve one AndroidView across typing, panel changes, search and mode switches.
    BoxWithConstraints(modifier.fillMaxSize().background(colors.surface).safeDrawingPadding().imePadding()) {
        val available = maxHeight
        val width = maxWidth
        val compact = available < 220.dp
        val scale = LocalDensity.current.fontScale
        // Reserve the two edge buttons, padding and enough space to distinguish document names.
        val actionSpace = width - 104.dp - 112.dp * scale
        Column(Modifier.fillMaxSize()) {
            if (searching && controller.ready) {
                SearchBar(controller, compact, width, run, ::endSearch)
            } else if (!compact || !imeVisible || problem != null) {
                Row(
                    Modifier.fillMaxWidth().padding(horizontal = 4.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    EditorButton(Glyph.Back, R.string.editor_back, onClick = ::back)
                    Column(
                        Modifier.weight(1f).heightIn(min = 48.dp)
                            .clickable(role = Role.Button, onClick = ::documentActions)
                            .padding(vertical = 6.dp, horizontal = 4.dp),
                        verticalArrangement = androidx.compose.foundation.layout.Arrangement.Center,
                    ) {
                        Text(title, maxLines = 1, overflow = TextOverflow.Ellipsis,
                            style = MaterialTheme.typography.titleMedium, color = colors.onSurface)
                        val line = when {
                            warning -> ""
                            !controller.ready -> status
                            mode == EditorMode.Read -> stringResource(R.string.editor_read)
                            mode == EditorMode.Source -> stringResource(R.string.editor_source)
                            controller.composing -> stringResource(R.string.editor_typing)
                            else -> status
                        }
                        if (line.isNotBlank()) Text(line, style = MaterialTheme.typography.bodySmall,
                            color = colors.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                    if (!warning && actionSpace >= 144.dp && controller.supports("outline") && mode != EditorMode.Source) {
                        EditorButton(Glyph.Outline, R.string.editor_outline, enabled) { panel = Panel.Outline }
                    }
                    if (actionSpace >= 96.dp && controller.supports("search")) {
                        EditorButton(Glyph.Search, R.string.editor_search, enabled) { searching = true }
                    }
                    if (controller.supports("mode")) {
                        if (mode == EditorMode.Edit) {
                            EditorButton(Glyph.Read, R.string.editor_read, enabled) { changeMode(EditorMode.Read) }
                        } else {
                            EditorButton(Glyph.Edit, R.string.editor_edit, enabled) { changeMode(EditorMode.Edit) }
                        }
                    }
                    EditorButton(Glyph.More, R.string.editor_actions, onClick = ::documentActions)
                }
                if (warning) {
                    Text(status, Modifier.fillMaxWidth().clickable(role = Role.Button, onClick = ::documentActions)
                        .padding(start = 16.dp, end = 16.dp, bottom = 8.dp)
                        .semantics { liveRegion = LiveRegionMode.Polite },
                        style = MaterialTheme.typography.bodySmall, color = colors.error,
                        maxLines = if (available >= 320.dp) 2 else 1, overflow = TextOverflow.Ellipsis)
                }
                HorizontalDivider(color = colors.outlineVariant)
            }
            Box(Modifier.fillMaxWidth().weight(1f)) {
                if (problem != null) {
                    Recovery(controller, problem, onSaveAs)
                } else if (!controller.closed) {
                    // The previous Activity may still be collecting its final snapshot.
                    if (host != null || controller.channel == null) {
                        AndroidView(
                            modifier = Modifier.fillMaxSize(),
                            factory = { ctx ->
                                EditorView(ctx, controller, onOpenImage,
                                    { kind, target -> handleTarget(kind, target) }, { shortcut(it) })
                                    .also { host = it; it.start(locale) }
                            },
                            onRelease = {
                                it.unmount(activity?.isChangingConfigurations == true)
                                if (host === it) host = null
                            },
                        )
                    }
                    if (!painted) {
                        val loading = stringResource(R.string.editor_loading)
                        Box(Modifier.fillMaxSize().background(colors.surface)) {
                            LinearProgressIndicator(Modifier.fillMaxWidth().semantics { contentDescription = loading })
                        }
                    }
                }
            }
            if (controller.ready && mode != EditorMode.Read && available >= 124.dp &&
                (!searching || available >= 360.dp)) {
                EditorToolbar(
                    controller, expanded, { expanded = !expanded }, imeVisible, available,
                    { if (imeVisible) whenNotComposing(::hideKeyboard) else run { host?.showKeyboard() } },
                    run, onPickImage, ::clearSearch, { panel = it },
                )
            }
        }
    }

    val current = panel
    if (current != null) PanelHost {
        EditorPanel(current, controller, title, status, warning, onSave, onSaveAs, onShare, onExportPdf,
            onSettings, onChooseImageFolder, run, ::changeMode, { searching = true }, { panel = it })
    }
    LaunchedEffect(problem) {
        if (problem != null) {
            panel = null
            searching = false
            expanded = false
            hideKeyboard()
        }
    }
    val cssSize = with(LocalDensity.current) { fontSize.sp.toDp().value }
    LaunchedEffect(host, controller.ready, cssSize, lineHeight, colors, locale) {
        val view = host ?: return@LaunchedEffect
        if (controller.ready) run {
            try {
                if (controller.supports("style")) {
                    controller.command("style", "locale" to locale, "fontSize" to cssSize, "lineHeight" to lineHeight,
                        "dark" to (colors.surface.luminance() < 0.5f), "background" to colors.surface.hex(),
                        "foreground" to colors.onSurface.hex(), "accent" to colors.primary.hex())
                }
            } finally {
                // The JS acknowledgement precedes the first frame with the chosen paper color.
                if (!painted) view.afterPaint { painted = true }
            }
        }
    }
    // Keep only an in-memory recovery copy. DocumentSession owns all durable writes.
    LaunchedEffect(controller.ready, controller.revision, controller.composing) {
        if (controller.ready && !controller.composing) {
            delay(500)
            controller.checkpoint()
        }
    }
    LifecycleResumeEffect(controller) {
        onPauseOrDispose { scope.launch { controller.checkpoint() } }
    }
    LifecycleStartEffect(host) {
        val currentHost = host
        currentHost?.resume()
        onStopOrDispose { currentHost?.pause() }
    }
}

@Composable
private fun PanelHost(content: @Composable () -> Unit) {
    val locales = LocalResources.current.configuration.locales
    if (locales[0] == LocalConfiguration.current.locales[0]) {
        content()
        return
    }
    // Material 3 gets the sheet's dismiss and drag descriptions from its host View.
    // Localize only that window, leaving the editor and its input connection intact.
    val latest by rememberUpdatedState(content)
    key(locales) {
        AndroidView(modifier = Modifier.size(0.dp), factory = { base ->
            val context = ContextThemeWrapper(base, 0).apply {
                applyOverrideConfiguration(Configuration().apply { setLocales(locales) })
            }
            ComposeView(context).apply { setContent { latest() } }
        })
    }
}

private fun Color.hex() = "#" + (toArgb() and 0xffffff).toString(16).padStart(6, '0')

private suspend fun EditorController.checkpoint() {
    if (ready && !composing && unconfirmed && !closing) {
        try {
            snapshot()
        } catch (_: EditorFailure) {
            // Retain the last acknowledged copy. A failed sample can never mark a document saved.
        }
    }
}

@Composable
private fun Recovery(controller: EditorController, problem: EditorProblem, onSaveAs: (() -> Unit)?) {
    val copy = rememberCopyText()
    val text = controller.copy.markdown
    val colors = MaterialTheme.colorScheme
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp)) {
        val message = when (problem) {
            EditorProblem.Unsupported -> R.string.editor_unsupported
            EditorProblem.Renderer -> R.string.editor_renderer
            EditorProblem.Load -> R.string.editor_load_error
            EditorProblem.Connection -> R.string.editor_connection
        }
        Text(stringResource(message), Modifier.semantics { liveRegion = LiveRegionMode.Polite }, color = colors.error)
        if (controller.unconfirmed) Text(stringResource(R.string.editor_incomplete), color = colors.onSurface)
        TextButton(onClick = controller::retry) {
            Text(stringResource(if (controller.unconfirmed) R.string.editor_continue_copy else R.string.editor_retry))
        }
        Row {
            TextButton({ copy(text) }, enabled = text.isNotEmpty()) {
                Text(stringResource(R.string.editor_copy_all))
            }
            if (onSaveAs != null && !controller.unconfirmed) {
                TextButton(onSaveAs) { Text(stringResource(R.string.editor_save_as)) }
            }
        }
        HorizontalDivider()
        SelectionContainer {
            Text(text.ifEmpty { stringResource(R.string.editor_empty) },
                Modifier.padding(top = 16.dp), color = colors.onSurface, style = MaterialTheme.typography.bodyLarge)
        }
    }
}
