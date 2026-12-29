package io.github.renakoni.marktextandroid.editor

import androidx.annotation.StringRes
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.IconButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.addPathNodes
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp

// Keep the original toolbar's 24-unit stroke grid, with 48 dp touch targets.
internal enum class Glyph(path: String, mirror: Boolean = false) {
    Back("M20 12H4M11 5l-7 7 7 7", true),
    More("M5 12h.1M12 12h.1M19 12h.1"),
    Search("M17 10.5a6.5 6.5 0 1 1-13 0a6.5 6.5 0 1 1 13 0M15.4 15.4L21 21"),
    Outline("M4 5h16M4 10h3m3 0h10M4 15h3m3 0h7M4 20h16"),
    Read("M12 6Q7 3 2 5v14q5-2 10 1q5-3 10-1V5q-5-2-10 1v14"),
    Edit("M15 5l4 4M4 16L17 3q1-1 2 0l2 2q1 1 0 2L8 20l-5 1z"),
    Source("M6 7l-4 5 4 5M18 7l4 5-4 5M14 4l-4 16"),
    Save("M5 3h11l5 5v11q0 2-2 2H5q-2 0-2-2V5q0-2 2-2M8 3v6h7V3M7 21v-7h10v7"),
    SaveAs("M12 3H5q-2 0-2 2v14q0 2 2 2h6M8 3v6h5M13 18l6-6 3 3-6 6h-3zM17 4l3 3"),
    Share("M9 11l7-4M9 13l7 4M9 12a3 3 0 1 1-6 0a3 3 0 0 1 6 0M22 5a3 3 0 1 1-6 0a3 3 0 0 1 6 0M22 19a3 3 0 1 1-6 0a3 3 0 0 1 6 0"),
    Print("M6 8V3h12v5M6 17H3V8h18v9h-3M6 14h12v7H6zM17 11h1"),
    Folder("M4 5h6l2 2h8q2 0 2 2v9q0 2-2 2H4q-2 0-2-2V7q0-2 2-2M2 11h20"),
    Settings("M3 7h4M12 7h9M3 17h9M17 17h4M12 7a2.5 2.5 0 1 1-5 0a2.5 2.5 0 0 1 5 0M17 17a2.5 2.5 0 1 1-5 0a2.5 2.5 0 0 1 5 0"),
    Copy("M8 8h13v13H8zM4 16H3V3h13v1"),
    External("M10 5H4v15h15v-6M10 14L21 3M14 3h7v7"),
    Close("M6 6l12 12M6 18L18 6"),
    Undo("M8.5 5L4 9.5 8.5 14M4 9.5h9a5.75 5.75 0 0 1 0 11.5H9", true),
    Redo("M15.5 5L20 9.5 15.5 14M20 9.5h-9a5.75 5.75 0 0 0 0 11.5H15", true),
    Keyboard("M4 5h16q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V7q0-2 2-2M6 9h.1M10 9h.1M14 9h.1M18 9h.1M6 12h.1M10 12h.1M14 12h.1M18 12h.1M8 15.5h8"),
    Hide("M3 4h18v11H3ZM7 8h.1M12 8h.1M17 8h.1M8 11.5h8M9 18l3 3 3-3"),
    Up("M6 15l6-6 6 6"),
    Down("M6 9l6 6 6-6"),
    Bold("M6.5 4.5h7a3.75 3.75 0 0 1 0 7.5h-7zm0 7.5H15a3.75 3.75 0 0 1 0 7.5H6.5z"),
    Italic("M10.5 5.5H16M8 18.5h5.5M13.8 5.5L10.2 18.5"),
    Bullet("M5 6.5h.1M10 6.5h10M5 12h.1M10 12h10M5 17.5h.1M10 17.5h10"),
    Numbered("M4.4 5.7l1.6-1v4.5M10.5 7h9M4.3 13.6c.1-.9.9-1.5 1.8-1.4.9.1 1.5.9 1.2 1.7-.3.9-1.4 1.5-3 3.1h3.2M10.5 15h9"),
    Task("M4 7l2 2 3-4M12 7h8M4 14h5v5H4zM12 16.5h8"),
    Link("M10.2 13.8a4.1 4.1 0 0 0 5.8 0l2.8-2.8a4.1 4.1 0 1 0-5.8-5.8L11.6 6.6M13.8 10.2a4.1 4.1 0 0 0-5.8 0l-2.8 2.8a4.1 4.1 0 1 0 5.8 5.8l1.4-1.4"),
    Break("M20 5v6q0 3-3 3H4M9 9l-5 5 5 5", true);

    val vector = ImageVector.Builder(name, 24.dp, 24.dp, 24f, 24f, autoMirror = mirror)
        .addPath(addPathNodes(path), stroke = SolidColor(Color.Black),
            strokeLineWidth = if (name == "Bold") 2.5f else 1.8f,
            strokeLineCap = StrokeCap.Round, strokeLineJoin = StrokeJoin.Round)
        .build()
}

@Composable
internal fun EditorButton(
    glyph: Glyph,
    @StringRes label: Int,
    enabled: Boolean = true,
    active: Boolean = false,
    onClick: () -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    IconButton(
        onClick = onClick,
        modifier = Modifier.size(48.dp).semantics { if (active) selected = true },
        enabled = enabled,
        colors = IconButtonDefaults.iconButtonColors(
            contentColor = if (active) colors.primary else colors.onSurface,
            containerColor = if (active) colors.primaryContainer else Color.Transparent,
        ),
    ) {
        Icon(glyph.vector, stringResource(label), Modifier.size(22.dp))
    }
}
