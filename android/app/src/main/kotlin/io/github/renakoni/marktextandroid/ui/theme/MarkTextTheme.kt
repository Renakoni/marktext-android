package io.github.renakoni.marktextandroid.ui.theme

import android.content.res.Configuration
import androidx.activity.compose.LocalActivity
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ColorScheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.LineBreak
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.DialogWindowProvider
import androidx.core.view.WindowCompat
import io.github.renakoni.marktextandroid.ui.UiSettings
import java.util.Locale

// Preserve the writing themes' paper, ink and accent. Adapt the UI roles to each paper.
enum class Paper(val label: String, val dark: Boolean, val page: Color, val ink: Color, val accent: Color) {
    GRAPHITE("Graphite Light", false, Color(0xFFF9FBFA), Color(0xFF1C2829), Color(0xFF086B65)),
    CADMIUM("Cadmium Dark", true, Color(0xFF171D1F), Color(0xFFEBF1EF), Color(0xFF87D9CD)),
    AYU_LIGHT("Ayu Light", false, Color(0xFFFAFAFA), Color(0xFF454C54), Color(0xFF399EE6)),
    CATPPUCCIN_LATTE("Catppuccin Latte", false, Color(0xFFEFF1F5), Color(0xFF4C4F69), Color(0xFF1E66F5)),
    CLASSIC_LIGHT("Classic Light", false, Color(0xFFFCFDFC), Color(0xFF4D4D4D), Color(0xFF21B56F)),
    EVERFOREST_LIGHT("Everforest Light", false, Color(0xFFFDF6E3), Color(0xFF5C6A72), Color(0xFF8DA101)),
    GRUVBOX_LIGHT("Gruvbox Light", false, Color(0xFFFBF1C7), Color(0xFF3C3836), Color(0xFF458588)),
    ROSE_PINE_DAWN("Rosé Pine Dawn", false, Color(0xFFFAF4ED), Color(0xFF575279), Color(0xFF907AA9)),
    SEA_GLASS("Sea Glass", false, Color(0xFFF8FCFC), Color(0xFF21383F), Color(0xFF007470)),
    SOLARIZED_LIGHT("Solarized Light", false, Color(0xFFFDF6E3), Color(0xFF586E75), Color(0xFF268BD2)),
    TOKYO_NIGHT_LIGHT("Tokyo Night Light", false, Color(0xFFD5D6DB), Color(0xFF343B58), Color(0xFF34548A)),
    ULYSSES("Ulysses", false, Color(0xFFF3F3F3), Color(0xFF656565), Color(0xFF0C8BBA)),
    AYU_DARK("Ayu Dark", true, Color(0xFF0A0E14), Color(0xFFB3B1AD), Color(0xFF39BAE6)),
    AYU_MIRAGE("Ayu Mirage", true, Color(0xFF1F2430), Color(0xFFCBCCC6), Color(0xFFFFCC66)),
    CATPPUCCIN_MOCHA("Catppuccin Mocha", true, Color(0xFF1E1E2E), Color(0xFFCDD6F4), Color(0xFF89B4FA)),
    CYBERDREAM("Cyberdream", true, Color(0xFF16181A), Color(0xFFF8F9FB), Color(0xFF5EA1FF)),
    DRACULA("Dracula", true, Color(0xFF282A36), Color(0xFFF8F8F2), Color(0xFFBD93F9)),
    EVERFOREST_DARK("Everforest Dark", true, Color(0xFF2D353B), Color(0xFFD3C6AA), Color(0xFFA7C080)),
    GRUVBOX_DARK("Gruvbox Dark", true, Color(0xFF282828), Color(0xFFEBDBB2), Color(0xFF83A598)),
    HORIZON_DARK("Horizon Dark", true, Color(0xFF1C1E26), Color(0xFFD5D8DA), Color(0xFFE95678)),
    KANAGAWA("Kanagawa", true, Color(0xFF1F1F28), Color(0xFFDCD7BA), Color(0xFF7E9CD8)),
    MATERIAL_DARK("Material Dark", true, Color(0xFF34393F), Color(0xFFABB2BF), Color(0xFFF48237)),
    MONOKAI_PRO("Monokai Pro", true, Color(0xFF2D2A2E), Color(0xFFFCFCFA), Color(0xFFFFD866)),
    NIGHTFOX("Nightfox", true, Color(0xFF192330), Color(0xFFCDCECF), Color(0xFF719CD6)),
    NORD("Nord", true, Color(0xFF2E3440), Color(0xFFD8DEE9), Color(0xFF81A1C1)),
    ONE_DARK("One Dark", true, Color(0xFF282C34), Color(0xFFB9C1CC), Color(0xFF4D78CC)),
    OXOCARBON_DARK("Oxocarbon Dark", true, Color(0xFF161616), Color(0xFFF2F4F8), Color(0xFF78A9FF)),
    PALENIGHT("Palenight", true, Color(0xFF292D3E), Color(0xFFA6ACCD), Color(0xFF82AAFF)),
    ROSE_PINE("Rosé Pine", true, Color(0xFF191724), Color(0xFFE0DEF4), Color(0xFFC4A7E7)),
    ROSE_PINE_MOON("Rosé Pine Moon", true, Color(0xFF232136), Color(0xFFE0DEF4), Color(0xFFC4A7E7)),
    SOLARIZED_DARK("Solarized Dark", true, Color(0xFF002B36), Color(0xFF839496), Color(0xFF268BD2)),
    SYNTHWAVE_84("Synthwave '84", true, Color(0xFF262335), Color(0xFFF8F9FB), Color(0xFFFF7EDB)),
    TOKYO_NIGHT("Tokyo Night", true, Color(0xFF1A1B26), Color(0xFFC0CAF5), Color(0xFF7AA2F7)),
    TOKYO_NIGHT_STORM("Tokyo Night Storm", true, Color(0xFF24283B), Color(0xFFC0CAF5), Color(0xFF7AA2F7)),
}

private fun Color.readableOn(background: Color, dark: Boolean, target: Float = 4.5f): Color {
    val base = background.luminance() + .05f
    val end = if (dark) Color(0xFFFCFDFC) else Color(0xFF121719)
    for (step in 0..20) {
        val adjusted = lerp(this, end, step / 20f)
        val ratio = (adjusted.luminance() + .05f) / base
        if (ratio >= target || ratio <= 1 / target) return adjusted
    }
    return end
}

internal fun Paper.colors(): ColorScheme {
    val surface = lerp(page, ink, .06f)
    val wash = lerp(page, accent, if (dark) .19f else .12f)
    val text = ink.readableOn(surface, dark, 7f)
    val secondary = lerp(text, page, .22f).readableOn(wash, dark)
    val error = (if (dark) Color(0xFFFFADA4) else Color(0xFFAB3431)).readableOn(surface, dark)
    val alert = lerp(page, error, .12f)
    val primary = accent.readableOn(surface, dark, 5f).readableOn(alert, dark)
    val scheme = if (dark) darkColorScheme() else lightColorScheme()
    return scheme.copy(
        primary = primary, onPrimary = page, primaryContainer = wash, onPrimaryContainer = text,
        secondary = secondary, onSecondary = page, secondaryContainer = wash, onSecondaryContainer = text,
        tertiary = primary, onTertiary = page, tertiaryContainer = wash, onTertiaryContainer = text,
        background = page, onBackground = text, surface = page, onSurface = text,
        surfaceVariant = surface, onSurfaceVariant = secondary, surfaceTint = primary,
        surfaceContainerLowest = page, surfaceContainerLow = lerp(page, ink, .035f),
        surfaceContainer = surface, surfaceContainerHigh = lerp(page, ink, .08f),
        surfaceContainerHighest = lerp(page, ink, .12f), surfaceDim = surface, surfaceBright = page,
        outline = lerp(text, page, .36f), outlineVariant = lerp(page, ink, .16f),
        error = error, onError = page, errorContainer = alert, onErrorContainer = text,
        inverseSurface = text, inverseOnSurface = page, inversePrimary = wash,
    )
}

private fun type(size: Int, height: Int, weight: FontWeight = FontWeight.Normal) =
    TextStyle(fontSize = size.sp, lineHeight = height.sp, fontWeight = weight, letterSpacing = 0.sp)

private val WritingType = Typography(
    headlineLarge = type(30, 38, FontWeight.Bold),
    headlineMedium = type(26, 34, FontWeight.Bold),
    titleLarge = type(21, 29, FontWeight.SemiBold).copy(lineBreak = LineBreak.Heading),
    titleMedium = type(16, 22, FontWeight.SemiBold).copy(lineBreak = LineBreak.Heading),
    titleSmall = type(14, 20, FontWeight.SemiBold),
    bodyLarge = type(16, 25),
    bodyMedium = type(15, 22),
    bodySmall = type(13, 18),
    labelLarge = type(15, 21, FontWeight.SemiBold),
    labelMedium = type(13, 18, FontWeight.Medium),
)

private val PaperShapes = Shapes(
    small = RoundedCornerShape(10.dp),
    medium = RoundedCornerShape(14.dp),
    large = RoundedCornerShape(20.dp),
    extraLarge = RoundedCornerShape(24.dp),
)

@Composable
internal fun PaperDialogBars() {
    if (LocalView.current.parent is DialogWindowProvider) {
        PaperSystemBars(MaterialTheme.colorScheme.surface.luminance() > .5f)
    }
}

@Composable
private fun PaperSystemBars(lightPaper: Boolean) {
    val view = LocalView.current
    val window = (view.parent as? DialogWindowProvider)?.window ?: LocalActivity.current?.window ?: return
    DisposableEffect(window, lightPaper) {
        val bars = WindowCompat.getInsetsController(window, view)
        val previousStatus = bars.isAppearanceLightStatusBars
        val previousNavigation = bars.isAppearanceLightNavigationBars
        bars.isAppearanceLightStatusBars = lightPaper
        bars.isAppearanceLightNavigationBars = lightPaper
        onDispose {
            bars.isAppearanceLightStatusBars = previousStatus
            bars.isAppearanceLightNavigationBars = previousNavigation
        }
    }
}

@Composable
fun MarkTextTheme(settings: UiSettings = UiSettings(), content: @Composable () -> Unit) {
    val paper = settings.paper ?: if (isSystemInDarkTheme()) Paper.CADMIUM else Paper.GRAPHITE
    PaperSystemBars(!paper.dark)
    val context = LocalContext.current
    val configuration = LocalConfiguration.current
    val resources = remember(context, settings.language, configuration) {
        settings.language?.let { language ->
            val localized = Configuration(configuration).apply { setLocale(Locale.forLanguageTag(language.tag)) }
            context.createConfigurationContext(localized).resources
        }
    }
    // Leave the Activity and the running editor intact when the UI language changes.
    CompositionLocalProvider(LocalResources provides (resources ?: LocalResources.current)) {
        MaterialTheme(
            colorScheme = remember(paper) { paper.colors() },
            typography = WritingType,
            shapes = PaperShapes,
            content = content,
        )
    }
}
