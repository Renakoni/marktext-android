package io.github.renakoni.marktextandroid.ui

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.indication
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.ripple
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.LineBreak
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import io.github.renakoni.marktextandroid.R
import io.github.renakoni.marktextandroid.ui.theme.Paper
import io.github.renakoni.marktextandroid.ui.theme.PaperDialogBars
import io.github.renakoni.marktextandroid.ui.theme.colors
import kotlin.math.roundToInt

private enum class Page(val title: Int) {
    SETTINGS(R.string.ui_settings), THEME(R.string.ui_theme), LANGUAGE(R.string.ui_language),
    SORT(R.string.ui_sort), ABOUT(R.string.ui_about), ICONS(R.string.ui_icon_licenses),
}

@Composable
fun SettingsScreen(
    settings: UiSettings,
    onChange: (UiSettings) -> Unit,
    onBack: () -> Unit,
    modifier: Modifier = Modifier,
) {
    PaperDialogBars()
    var page by rememberSaveable { mutableStateOf(Page.SETTINGS) }
    val index = rememberLazyListState()
    val back = {
        when (page) {
            Page.SETTINGS -> onBack()
            Page.ICONS -> page = Page.ABOUT
            else -> page = Page.SETTINGS
        }
    }
    BackHandler(onBack = back)
    Surface(modifier.fillMaxSize()) {
        BoxWithConstraints(Modifier.safeDrawingPadding(), contentAlignment = Alignment.TopCenter) {
            val split = maxWidth >= 720.dp && maxWidth / LocalDensity.current.fontScale >= 580.dp &&
                (page == Page.SETTINGS || page == Page.THEME)
            Row(Modifier.widthIn(max = if (split) 1080.dp else 680.dp).fillMaxSize()) {
                if (split) {
                    Column(Modifier.weight(.44f).fillMaxHeight().verticalScroll(rememberScrollState())) {
                        PageHeader(stringResource(page.title), back)
                        Sample(settings)
                    }
                }
                Column(Modifier.weight(if (split) .56f else 1f)) {
                    if (!split) PageHeader(stringResource(page.title), back)
                    AnimatedContent(
                        targetState = page, label = "Settings",
                        transitionSpec = { fadeIn(tween(170)) togetherWith fadeOut(tween(90)) },
                    ) { current ->
                        when (current) {
                            Page.SETTINGS -> LazyColumn(
                                state = index, contentPadding = PaddingValues(bottom = 28.dp),
                                modifier = Modifier.fillMaxSize(),
                            ) {
                                item { SectionTitle(stringResource(R.string.ui_appearance)) }
                                item {
                                    NavigationRow(
                                        stringResource(R.string.ui_theme),
                                        settings.paper?.label ?: stringResource(R.string.ui_system),
                                        R.drawable.ui_palette, true,
                                    ) { page = Page.THEME }
                                }
                                item { TextControls(settings, onChange) }
                                if (!split) item { Sample(settings) }
                                if (settings.fontSize != 16 || settings.lineHeight != 1.6f) item {
                                    TextButton(
                                        onClick = { onChange(settings.copy(fontSize = 16, lineHeight = 1.6f)) },
                                        modifier = Modifier.padding(horizontal = 12.dp).heightIn(min = 48.dp),
                                    ) {
                                        Text(stringResource(R.string.ui_reset_text))
                                    }
                                }
                                item { HorizontalDivider(Modifier.padding(horizontal = 20.dp, vertical = 6.dp)) }
                                item { SectionTitle(stringResource(R.string.ui_documents)) }
                                item {
                                    NavigationRow(
                                        stringResource(R.string.ui_sort), stringResource(settings.sort.label()),
                                        R.drawable.ui_arrow_down_a_z, true,
                                    ) { page = Page.SORT }
                                }
                                item {
                                    CopyImages(settings.copyImages) { onChange(settings.copy(copyImages = it)) }
                                }
                                item { HorizontalDivider(Modifier.padding(horizontal = 20.dp, vertical = 6.dp)) }
                                item {
                                    NavigationRow(
                                        stringResource(R.string.ui_language),
                                        settings.language?.label ?: stringResource(R.string.ui_system),
                                        R.drawable.ui_languages, true,
                                    ) { page = Page.LANGUAGE }
                                }
                                item {
                                    NavigationRow(
                                        stringResource(R.string.ui_about), null, R.drawable.ui_info, true,
                                    ) { page = Page.ABOUT }
                                }
                            }
                            Page.THEME -> ThemeGallery(settings.paper) { onChange(settings.copy(paper = it)) }
                            Page.LANGUAGE -> LazyColumn(Modifier.fillMaxSize().selectableGroup()) {
                                item {
                                    Choice(stringResource(R.string.ui_system), settings.language == null) {
                                        onChange(settings.copy(language = null))
                                    }
                                }
                                items(UiLanguage.entries) {
                                    Choice(it.label, it == settings.language) { onChange(settings.copy(language = it)) }
                                }
                            }
                            Page.SORT -> Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).selectableGroup()) {
                                DocumentSort.entries.forEach {
                                    Choice(stringResource(it.label()), settings.sort == it) {
                                        onChange(settings.copy(sort = it))
                                    }
                                }
                            }
                            Page.ABOUT -> About { page = Page.ICONS }
                            Page.ICONS -> IconLicenses()
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun CopyImages(checked: Boolean, onChange: (Boolean) -> Unit) {
    Row(
        Modifier.fillMaxWidth().toggleable(checked, role = Role.Switch, onValueChange = onChange)
            .padding(horizontal = 20.dp, vertical = 14.dp),
        horizontalArrangement = Arrangement.spacedBy(16.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Glyph(R.drawable.ui_image, MaterialTheme.colorScheme.primary)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Text(stringResource(R.string.ui_copy_images), style = MaterialTheme.typography.titleMedium)
            if (!checked) {
                Text(
                    stringResource(R.string.ui_copy_images_off), style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
        Switch(checked, onCheckedChange = null)
    }
}

@Composable
private fun Sample(settings: UiSettings) {
    val colors = MaterialTheme.colorScheme
    val size = settings.fontSize
    Column(
        Modifier.padding(horizontal = 16.dp, vertical = 6.dp).fillMaxWidth()
            .clip(MaterialTheme.shapes.large).background(colors.surfaceContainerLow)
            .foldedCorner(colors.surface, colors.outlineVariant).padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Text(
            stringResource(R.string.ui_sample_title), fontWeight = FontWeight.Bold,
            fontSize = (size + 10).sp, lineHeight = 1.45.em, style = MaterialTheme.typography.titleLarge,
        )
        Text(
            stringResource(R.string.ui_sample_body), fontSize = size.sp, lineHeight = settings.lineHeight.em,
            style = MaterialTheme.typography.bodyLarge.copy(lineBreak = LineBreak.Heading),
        )
    }
}

@Composable
private fun TextControls(settings: UiSettings, onChange: (UiSettings) -> Unit) {
    BoxWithConstraints(Modifier.padding(horizontal = 20.dp)) {
        val size = stringResource(R.string.ui_size)
        val height = stringResource(R.string.ui_line_height)
        val locale = LocalResources.current.configuration.locales[0]
        val measurer = rememberTextMeasurer()
        val style = MaterialTheme.typography.bodyMedium
        val label = with(LocalDensity.current) {
            listOf(size, height).maxOf { measurer.measure(it, style, softWrap = false).size.width }.toDp() + 16.dp
        }
        val labelWidth = label.takeIf { maxWidth - label - with(LocalDensity.current) { 40.sp.toDp() } >= 176.dp }
        Column {
            TextScale(size, settings.fontSize.toString(), settings.fontSize.toFloat(), 12f..32f, 19, labelWidth) {
                onChange(settings.copy(fontSize = it.roundToInt()))
            }
            TextScale(
                height, String.format(locale, "%.1f", settings.lineHeight),
                settings.lineHeight, 1.2f..2f, 7, labelWidth,
            ) { onChange(settings.copy(lineHeight = (it * 10).roundToInt() / 10f)) }
        }
    }
}

@Composable
private fun TextScale(
    title: String, display: String, value: Float, range: ClosedFloatingPointRange<Float>, steps: Int,
    labelWidth: Dp?, change: (Float) -> Unit,
) {
    val description = Modifier.semantics {
        contentDescription = title
        stateDescription = display
    }
    Row(Modifier.fillMaxWidth().padding(top = 6.dp), verticalAlignment = Alignment.CenterVertically) {
        val label = if (labelWidth == null) Modifier.weight(1f) else Modifier.width(labelWidth)
        Text(title, label.clearAndSetSemantics {}, style = MaterialTheme.typography.bodyMedium)
        if (labelWidth != null) ScaleSlider(value, range, steps, change, Modifier.weight(1f).then(description))
        Text(
            display, Modifier.width(with(LocalDensity.current) { 40.sp.toDp() }).clearAndSetSemantics {},
            color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.titleSmall,
            textAlign = TextAlign.End,
        )
    }
    if (labelWidth == null) ScaleSlider(value, range, steps, change, description.fillMaxWidth())
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun ScaleSlider(
    value: Float, range: ClosedFloatingPointRange<Float>, steps: Int, change: (Float) -> Unit, modifier: Modifier,
) {
    val colors = MaterialTheme.colorScheme
    val interactions = remember { MutableInteractionSource() }
    Slider(
        value = value, onValueChange = change, valueRange = range, steps = steps,
        interactionSource = interactions,
        thumb = {
            Box(Modifier.size(18.dp, 48.dp), contentAlignment = Alignment.Center) {
                Box(
                    Modifier.size(18.dp).indication(interactions, ripple(false, 20.dp, colors.primary))
                        .shadow(2.dp, CircleShape).background(colors.surface).padding(2.dp)
                        .background(colors.primary, CircleShape),
                )
            }
        },
        track = { state ->
            SliderDefaults.Track(
                state, Modifier.height(3.dp), colors = SliderDefaults.colors(inactiveTrackColor = colors.outlineVariant),
                thumbTrackGapSize = 0.dp, drawStopIndicator = null, drawTick = { _, _ -> },
            )
        },
        modifier = modifier.heightIn(min = 48.dp),
    )
}

@Composable
private fun ThemeGallery(active: Paper?, onChoose: (Paper?) -> Unit) {
    val order = remember { Paper.entries.sortedBy { it.dark } }
    val initialIndex = if (active == null) 0 else order.indexOf(active) + if (active.dark) 3 else 2
    LazyColumn(
        Modifier.fillMaxSize().selectableGroup(),
        state = rememberLazyListState(initialFirstVisibleItemIndex = (initialIndex - 2).coerceAtLeast(0)),
        contentPadding = PaddingValues(bottom = 24.dp),
    ) {
        item { Choice(stringResource(R.string.ui_system), active == null) { onChoose(null) } }
        listOf(false, true).forEach { dark ->
            item { SectionTitle(stringResource(if (dark) R.string.ui_dark else R.string.ui_light)) }
            items(Paper.entries.filter { it.dark == dark }, key = { it.name }) { paper ->
                Choice(paper.label, paper == active, paper) { onChoose(paper) }
            }
        }
    }
}

@Composable
private fun Choice(label: String, checked: Boolean, paper: Paper? = null, onClick: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    Row(
        Modifier.fillMaxWidth().heightIn(min = 56.dp)
            .background(if (checked) colors.primaryContainer else Color.Transparent)
            .selectable(checked, role = Role.RadioButton, onClick = onClick)
            .padding(horizontal = 20.dp, vertical = 12.dp),
        horizontalArrangement = Arrangement.spacedBy(14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (paper != null) {
            val sample = remember(paper) { paper.colors() }
            val shape = MaterialTheme.shapes.small
            Box(
                Modifier.widthIn(min = 58.dp).heightIn(min = 40.dp).clearAndSetSemantics {}
                    .background(sample.surface, shape).border(1.dp, colors.outlineVariant, shape).padding(5.dp),
                contentAlignment = Alignment.Center,
            ) {
                Text("Aa", fontSize = 18.sp, fontWeight = FontWeight.Bold, color = sample.primary)
            }
        }
        Text(label, Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge)
        if (checked) Glyph(R.drawable.ui_check, colors.onPrimaryContainer)
    }
}

internal fun DocumentSort.label() = when (this) {
    DocumentSort.RECENT -> R.string.ui_sort_opened
    DocumentSort.MODIFIED -> R.string.ui_sort_modified
    DocumentSort.NAME -> R.string.ui_sort_name
}

@Composable
private fun About(onLicenses: () -> Unit) {
    val context = LocalContext.current
    val version = remember(context) { context.packageManager.getPackageInfo(context.packageName, 0).versionName }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
        Column(
            Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 32.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Mark()
            Text("MarkText for Android", textAlign = TextAlign.Center, style = MaterialTheme.typography.titleLarge)
            Text(version.orEmpty(), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        HorizontalDivider(Modifier.padding(horizontal = 20.dp))
        NavigationRow(
            stringResource(R.string.ui_icon_licenses), "Lucide · Feather", R.drawable.ui_file_text, true,
            onClick = onLicenses,
        )
    }
}

@Composable
private fun IconLicenses() {
    val resources = LocalResources.current
    val license = remember(resources) {
        resources.openRawResource(R.raw.ui_lucide_license).bufferedReader().use { it.readText() }
    }
    Text(
        license, Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(20.dp),
        style = MaterialTheme.typography.bodyMedium,
    )
}
