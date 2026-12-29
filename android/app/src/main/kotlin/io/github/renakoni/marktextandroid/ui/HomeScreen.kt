package io.github.renakoni.marktextandroid.ui

import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.tween
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.github.renakoni.marktextandroid.R

@Composable
fun HomeScreen(
    documents: List<HomeDocument>,
    onNew: () -> Unit,
    onOpenFile: () -> Unit,
    onOpenDocument: (String) -> Unit,
    onSettings: () -> Unit,
    modifier: Modifier = Modifier,
    actions: HomeActions = HomeActions(),
    busy: Boolean = false,
    loading: Boolean = false,
    sort: DocumentSort = DocumentSort.RECENT,
) {
    val enabled = !busy && !loading
    var search by rememberSaveable { mutableStateOf<String?>(null) }
    var selection by remember(actions.canSelect) { mutableStateOf(emptySet<String>()) }
    var remove by remember(enabled) { mutableStateOf(emptyList<HomeDocument>()) }
    var rename by remember(enabled) { mutableStateOf<HomeDocument?>(null) }
    val selected = remember(selection, documents) { documents.filter { it.id in selection } }
    val locale = LocalResources.current.configuration.locales[0]
    val library = remember(documents, search, sort, locale) { documents.library(search, sort, locale) }
    val browseList = rememberLazyListState()
    val list = if (search == null) browseList else rememberLazyListState()
    val focus = LocalFocusManager.current
    val clear = { selection = emptySet<String>() }

    BackHandler(selected.isNotEmpty() || search != null) {
        if (selected.isNotEmpty()) clear() else search = null
    }
    LaunchedEffect(search) {
        if (search != null) list.scrollToItem(0)
    }
    LaunchedEffect(documents) {
        if (selected.size != selection.size) selection = selected.mapTo(mutableSetOf()) { it.id }
        if (!documents.containsAll(remove)) remove = emptyList()
        rename = rename?.takeIf { it in documents }
    }

    val row: @Composable (HomeDocument, Boolean) -> Unit = { doc, resume ->
        val toggle = {
            focus.clearFocus()
            selection = if (doc.id in selection) selection - doc.id else selection + doc.id
        }
        val showMenu = actions.canSelect || (doc.canRename && actions.onRename != null)
        DocumentRow(
            doc, resume && selected.isEmpty(), selected.isNotEmpty(), doc.id in selection, enabled,
            onOpen = { onOpenDocument(doc.id) },
            onSelect = if (actions.canSelect) toggle else null,
            more = if (!showMenu) null else {{
                DocumentMenu(doc, actions, enabled, toggle, { rename = doc }, { remove = listOf(doc) })
            }},
        )
    }

    Surface(modifier.fillMaxSize()) {
        BoxWithConstraints(Modifier.safeDrawingPadding(), contentAlignment = Alignment.TopCenter) {
            val scale = LocalDensity.current.fontScale
            val short = maxHeight < 400.dp
            val compactHeader = maxWidth / scale < 250.dp
            val split = maxWidth >= 720.dp && maxWidth / scale >= 580.dp &&
                library.resume != null && documents.size > 1 && search == null
            val showButtons = selected.isEmpty() && search == null
            Column(Modifier.widthIn(max = if (split) 1120.dp else 700.dp).fillMaxSize()) {
                when {
                    selected.isNotEmpty() -> SelectionHeader(selected, actions, enabled, clear) { remove = selected }
                    search != null -> DocumentSearch(search.orEmpty(), { search = it }, { search = null })
                    else -> BrandHeader(compactHeader, if (documents.isEmpty()) null else {{ search = "" }}, onSettings)
                }

                Row(Modifier.weight(1f)) {
                    if (split) {
                        Column(Modifier.fillMaxHeight().weight(.42f)) {
                            LazyColumn(Modifier.weight(1f)) {
                                item { row(requireNotNull(library.resume), true) }
                            }
                            if (showButtons) HomeButtons(onNew, onOpenFile, enabled, false)
                        }
                    }
                    // A focused search result must not pull the library to that same document on return.
                    key(list) {
                        LazyColumn(
                            Modifier.weight(if (split) .58f else 1f).fillMaxHeight(), state = list,
                            contentPadding = PaddingValues(bottom = 18.dp),
                            verticalArrangement = if (documents.isEmpty()) Arrangement.Center else Arrangement.Top,
                        ) {
                            if (loading || busy) item { Loading(stringResource(R.string.ui_loading)) }
                            if (!split && library.resume != null) {
                                item(key = "doc:" + library.resume.id) { row(library.resume, true) }
                            }
                            if (library.pinned.isNotEmpty()) {
                                item { SectionTitle(stringResource(R.string.ui_pinned), R.drawable.ui_pin) }
                            }
                            items(library.pinned, key = { "doc:" + it.id }) {
                                Box(Modifier.animateItem(placementSpec = tween(180))) { row(it, false) }
                            }
                            if (library.recent.isNotEmpty()) {
                                item {
                                    val heading = if (sort == DocumentSort.RECENT) R.string.ui_recent else sort.label()
                                    val icon = if (sort == DocumentSort.NAME) R.drawable.ui_arrow_down_a_z else R.drawable.ui_clock
                                    SectionTitle(stringResource(heading), icon)
                                }
                            }
                            items(library.recent, key = { "doc:" + it.id }) {
                                Box(Modifier.animateItem(placementSpec = tween(180))) { row(it, false) }
                            }
                            if (library.resume == null && library.pinned.isEmpty() && library.recent.isEmpty() &&
                                !loading && !busy
                            ) {
                                item {
                                    if (search != null) {
                                        Text(
                                            stringResource(R.string.ui_no_matches), Modifier.padding(22.dp),
                                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                                        )
                                    } else {
                                        EmptyLibrary(Modifier.fillParentMaxWidth(), short)
                                    }
                                }
                            }
                        }
                    }
                }
                if (!split && showButtons) HomeButtons(onNew, onOpenFile, enabled, short)
            }
        }
    }

    if (remove.isNotEmpty() && enabled && documents.containsAll(remove)) {
        RemoveConfirmation(remove, { remove = emptyList() }) {
            actions.onRemove?.invoke(remove.mapTo(linkedSetOf()) { it.id })
            remove = emptyList()
            clear()
        }
    }
    rename?.takeIf { enabled && documents.contains(it) }?.let { doc ->
        val label = stringResource(R.string.ui_rename)
        NameDialog(label, doc.name, label, { rename = null }) {
            rename = null
            if (it != doc.name) actions.onRename?.invoke(doc.id, it)
        }
    }
}

@Composable
private fun BrandHeader(compact: Boolean, onSearch: (() -> Unit)?, onSettings: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().padding(start = 20.dp, end = 6.dp, top = 8.dp, bottom = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(if (compact) Modifier.semantics { contentDescription = "MarkText"; heading() } else Modifier) { Mark() }
        Spacer(Modifier.width(9.dp))
        if (!compact) {
            Text(
                "MarkText", Modifier.semantics { heading() },
                style = MaterialTheme.typography.headlineMedium, letterSpacing = (-.8).sp,
            )
        }
        Spacer(Modifier.weight(1f))
        if (onSearch != null) ActionIcon(R.drawable.ui_search, stringResource(R.string.ui_search), onSearch)
        ActionIcon(R.drawable.ui_settings, stringResource(R.string.ui_settings), onSettings)
    }
}

@Composable
private fun DocumentSearch(query: String, onQuery: (String) -> Unit, onClose: () -> Unit) {
    val requester = remember { FocusRequester() }
    val focus = LocalFocusManager.current
    val hint = stringResource(R.string.ui_search)
    val colors = MaterialTheme.colorScheme
    Row(Modifier.padding(start = 4.dp, end = 16.dp, top = 6.dp, bottom = 6.dp), verticalAlignment = Alignment.CenterVertically) {
        ActionIcon(R.drawable.ui_arrow_left, stringResource(R.string.ui_back), onClose)
        TextField(
            value = query, onValueChange = onQuery, singleLine = true, shape = MaterialTheme.shapes.extraLarge,
            modifier = Modifier.weight(1f).focusRequester(requester).semantics { contentDescription = hint },
            placeholder = { Text(stringResource(android.R.string.search_go), Modifier.clearAndSetSemantics {}) },
            colors = TextFieldDefaults.colors(
                focusedContainerColor = colors.surfaceContainer, unfocusedContainerColor = colors.surfaceContainer,
                focusedIndicatorColor = Color.Transparent, unfocusedIndicatorColor = Color.Transparent,
            ),
            trailingIcon = {
                if (query.isNotEmpty()) ActionIcon(R.drawable.ui_x, stringResource(R.string.ui_clear), {
                    onQuery("")
                    requester.requestFocus()
                })
            },
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
            keyboardActions = KeyboardActions(onSearch = { focus.clearFocus() }),
        )
    }
    LaunchedEffect(Unit) { requester.requestFocus() }
}

@Composable
private fun HomeButtons(onNew: () -> Unit, onOpen: () -> Unit, enabled: Boolean, compact: Boolean) {
    HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
    BoxWithConstraints(
        Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = if (compact) 6.dp else 12.dp),
    ) {
        val open = stringResource(R.string.ui_open)
        val new = stringResource(R.string.ui_new)
        val measurer = rememberTextMeasurer()
        val style = MaterialTheme.typography.labelLarge
        val label = with(LocalDensity.current) {
            listOf(open, new).maxOf { measurer.measure(it, style, softWrap = false).size.width }.toDp()
        }
        val available = (maxWidth - 12.dp) / 2 - 28.dp
        if (label > available) {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                PageButton(open, onOpen, Modifier.fillMaxWidth(), enabled, secondary = true)
                PageButton(new, onNew, Modifier.fillMaxWidth(), enabled)
            }
        } else {
            val showIcons = label + 31.dp <= available
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                PageButton(open, onOpen, Modifier.weight(1f), enabled,
                    R.drawable.ui_folder_open.takeIf { showIcons }, secondary = true)
                PageButton(new, onNew, Modifier.weight(1f), enabled, R.drawable.ui_square_pen.takeIf { showIcons })
            }
        }
    }
}

@Composable
private fun EmptyLibrary(modifier: Modifier, short: Boolean) {
    Column(
        modifier.padding(horizontal = 28.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        if (!short) BlankPages()
        Text(
            stringResource(R.string.ui_empty_title), Modifier.padding(top = 16.dp, bottom = 8.dp),
            textAlign = TextAlign.Center, style = MaterialTheme.typography.titleLarge,
        )
    }
}
