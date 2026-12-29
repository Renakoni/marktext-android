package io.github.renakoni.marktextandroid.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.size
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp

@Composable
internal fun Mark() {
    val colors = MaterialTheme.colorScheme
    Canvas(Modifier.size(30.dp)) {
        scale(size.width / 30f, pivot = Offset.Zero) {
            drawPath(Path().apply {
                moveTo(1f, 3f)
                lineTo(15f, 11f)
                lineTo(29f, 3f)
                lineTo(29f, 21f)
                lineTo(24f, 24f)
                lineTo(24f, 12f)
                lineTo(15f, 17f)
                lineTo(6f, 12f)
                lineTo(6f, 24f)
                lineTo(1f, 21f)
                close()
            }, colors.primary)
            drawPath(Path().apply {
                moveTo(9f, 18f)
                lineTo(15f, 21.5f)
                lineTo(21f, 18f)
                lineTo(21f, 24f)
                lineTo(15f, 27.5f)
                lineTo(9f, 24f)
                close()
            }, colors.onSurface)
        }
    }
}

internal fun Modifier.foldedCorner(page: Color, fold: Color) = drawWithCache {
    val edge = 26.dp.toPx()
    val corner = Path().apply {
        moveTo(size.width - edge, 0f)
        lineTo(size.width, 0f)
        lineTo(size.width, edge)
        close()
    }
    val flap = Path().apply {
        moveTo(size.width - edge, 0f)
        lineTo(size.width, edge)
        lineTo(size.width - edge * .65f, edge)
        quadraticTo(size.width - edge, edge, size.width - edge, edge * .65f)
        close()
    }
    val direction = if (layoutDirection == LayoutDirection.Rtl) -1f else 1f
    onDrawWithContent {
        drawContent()
        scale(direction, 1f) {
            drawPath(corner, page)
            drawPath(flap, fold)
        }
    }
}

@Composable
internal fun BlankPages() {
    val colors = MaterialTheme.colorScheme
    Canvas(Modifier.size(160.dp, 114.dp)) {
        scale(size.width / 160f, pivot = Offset.Zero) {
            val shape = Size(66f, 84f)
            val radius = CornerRadius(9f)
            val edge = lerp(colors.primary, colors.surface, .6f)
            rotate(-14f, pivot = Offset(80f, 57f)) {
                drawRoundRect(colors.primaryContainer, Offset(36f, 12f), shape, radius)
                drawRoundRect(edge, Offset(36f, 12f), shape, radius, Stroke(1.4f))
            }
            rotate(7f, pivot = Offset(80f, 57f)) {
                drawRoundRect(colors.surface, Offset(51f, 13f), shape, radius)
                drawRoundRect(colors.primary, Offset(51f, 13f), shape, radius, Stroke(1.8f))
                listOf(25, 39, 34, 18).forEachIndexed { i, length ->
                    val y = 34f + i * 10f
                    drawLine(
                        if (i == 0) colors.primary else edge,
                        Offset(64f, y), Offset(64f + length, y), if (i == 0) 4f else 2f, StrokeCap.Round,
                    )
                }
            }
            drawPath(Path().apply {
                moveTo(81f, 85f)
                cubicTo(112f, 81f, 129f, 57f, 122f, 59f)
                cubicTo(111f, 62f, 89f, 101f, 129f, 80f)
                quadraticTo(132f, 85f, 145f, 81f)
            }, colors.primary, style = Stroke(2.5f, cap = StrokeCap.Round))
        }
    }
}
