package io.github.renakoni.marktextandroid.ui

import android.view.KeyEvent
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.focusable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import io.github.renakoni.marktextandroid.R
import io.github.renakoni.marktextandroid.ui.theme.PaperDialogBars
import java.text.NumberFormat

private const val MaxZoom = 8f

internal data class ImageTransform(val zoom: Float = 1f, val offset: Offset = Offset.Zero) {
    fun move(view: IntSize, image: IntSize, factor: Float, anchor: Offset, pan: Offset): ImageTransform {
        val next = (zoom * factor).coerceIn(1f, MaxZoom)
        if (next == 1f || view == IntSize.Zero) return ImageTransform()
        // Keep the point under the fingers fixed. Bound translation by the fitted bitmap, not the view.
        val position = anchor + (offset - anchor) * (next / zoom) + pan
        val fit = minOf(view.width.toFloat() / image.width, view.height.toFloat() / image.height)
        val limitX = ((image.width * fit * next - view.width) / 2f).coerceAtLeast(0f)
        val limitY = ((image.height * fit * next - view.height) / 2f).coerceAtLeast(0f)
        return ImageTransform(
            next,
            Offset(position.x.coerceIn(-limitX, limitX), position.y.coerceIn(-limitY, limitY)),
        )
    }
}

@Composable
fun ImagePreview(
    id: String,
    title: String,
    image: ImageBitmap?,
    onClose: () -> Unit,
    modifier: Modifier = Modifier,
    error: String? = null,
    onRetry: (() -> Unit)? = null,
    onSharePng: (() -> Unit)? = null,
    onShareOriginal: (() -> Unit)? = null,
    sharing: Boolean = false,
    onChooseImageFolder: (() -> Unit)? = null,
) {
    Dialog(
        onDismissRequest = onClose,
        properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false),
    ) {
        PaperDialogBars()
        key(id) {
            Surface(modifier.fillMaxSize()) {
                BoxWithConstraints(Modifier.safeDrawingPadding()) {
                    val headerHeight = (maxHeight * .26f).coerceAtLeast(48.dp)
                    val messageHeight = maxHeight * if (image == null) .72f else .32f
                    Column(Modifier.fillMaxSize()) {
                        Row(
                            Modifier.fillMaxWidth().heightIn(max = headerHeight)
                                .padding(horizontal = 4.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            ActionIcon(R.drawable.ui_x, stringResource(R.string.ui_close), onClose)
                            Text(
                                title, Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(8.dp),
                                style = MaterialTheme.typography.titleMedium,
                            )
                            if (image != null && (onSharePng != null || onShareOriginal != null)) {
                                ShareImage(onSharePng, onShareOriginal, sharing)
                            }
                        }
                        if (error != null || image == null || sharing) {
                            Column(Modifier.heightIn(max = messageHeight).verticalScroll(rememberScrollState())) {
                                if (error != null) Notice(error, onRetry)
                                else Loading(stringResource(if (sharing) R.string.ui_sharing else R.string.ui_loading))
                                if (image == null && error != null && onChooseImageFolder != null) {
                                    PageButton(
                                        stringResource(R.string.ui_choose_image_folder), onChooseImageFolder,
                                        Modifier.padding(16.dp).fillMaxWidth(), icon = R.drawable.ui_folder_open,
                                    )
                                }
                            }
                        }
                        if (image != null) ZoomableImage(title, image)
                    }
                }
            }
        }
    }
}

@Composable
private fun ShareImage(onPng: (() -> Unit)?, onOriginal: (() -> Unit)?, sharing: Boolean) {
    var expanded by remember(sharing) { mutableStateOf(false) }
    Box {
        ActionIcon(R.drawable.ui_share_2, stringResource(R.string.ui_share), { expanded = true }, enabled = !sharing)
        DropdownMenu(expanded, onDismissRequest = { expanded = false }) {
            if (onPng != null) DropdownMenuItem(
                text = { Text(stringResource(R.string.ui_share_png)) },
                onClick = { expanded = false; onPng() },
            )
            if (onOriginal != null) DropdownMenuItem(
                text = {
                    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        Text(stringResource(R.string.ui_share_original))
                        Text(
                            stringResource(R.string.ui_metadata),
                            style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                },
                onClick = { expanded = false; onOriginal() },
            )
        }
    }
}

@Composable
private fun ColumnScope.ZoomableImage(title: String, image: ImageBitmap) {
    var view by remember { mutableStateOf(IntSize.Zero) }
    val dimensions = IntSize(image.width, image.height)
    var transform by remember(image, view) { mutableStateOf(ImageTransform()) }
    val locale = LocalResources.current.configuration.locales[0]
    val percent = remember(locale) { NumberFormat.getPercentInstance(locale) }.format(transform.zoom.toDouble())
    fun zoom(factor: Float, anchor: Offset = Offset.Zero, pan: Offset = Offset.Zero) {
        transform = transform.move(view, dimensions, factor, anchor, pan)
    }
    Box(
        Modifier.fillMaxWidth().weight(1f).clipToBounds().background(MaterialTheme.colorScheme.surfaceContainerLow)
            .onSizeChanged { view = it }
            .pointerInput(image, view) {
                detectTransformGestures { center, pan, scale, _ ->
                    zoom(scale, center - Offset(size.width / 2f, size.height / 2f), pan)
                }
            }
            .pointerInput(image, view) {
                detectTapGestures(onDoubleTap = { point ->
                    if (transform.zoom > 1f) transform = ImageTransform()
                    else zoom(2.5f, point - Offset(size.width / 2f, size.height / 2f))
                })
            }
            .onPreviewKeyEvent {
                if (it.nativeKeyEvent.action != KeyEvent.ACTION_DOWN) return@onPreviewKeyEvent false
                when (it.nativeKeyEvent.keyCode) {
                    KeyEvent.KEYCODE_PLUS, KeyEvent.KEYCODE_EQUALS -> zoom(1.5f)
                    KeyEvent.KEYCODE_MINUS -> zoom(1 / 1.5f)
                    KeyEvent.KEYCODE_0 -> transform = ImageTransform()
                    else -> return@onPreviewKeyEvent false
                }
                true
            }
            .focusable(),
    ) {
        Image(
            bitmap = image, contentDescription = title, contentScale = ContentScale.Fit,
            modifier = Modifier.fillMaxSize().graphicsLayer {
                scaleX = transform.zoom
                scaleY = transform.zoom
                translationX = transform.offset.x
                translationY = transform.offset.y
            },
        )
    }
    Row(
        Modifier.fillMaxWidth().padding(6.dp),
        horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically,
    ) {
        ActionIcon(
            R.drawable.ui_minus, stringResource(R.string.ui_zoom_out), { zoom(1 / 1.5f) },
            enabled = transform.zoom > 1f,
        )
        val fit = stringResource(R.string.ui_fit)
        TextButton(
            onClick = { transform = ImageTransform() },
            modifier = Modifier.widthIn(min = 84.dp).heightIn(min = 48.dp).semantics {
                contentDescription = fit
                stateDescription = percent
            },
        ) { Text(percent) }
        ActionIcon(
            R.drawable.ui_plus, stringResource(R.string.ui_zoom_in), { zoom(1.5f) },
            enabled = transform.zoom < MaxZoom,
        )
    }
}
