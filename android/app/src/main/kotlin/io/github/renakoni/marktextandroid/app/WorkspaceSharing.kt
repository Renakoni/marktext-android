package io.github.renakoni.marktextandroid.app

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.res.stringResource
import io.github.renakoni.marktextandroid.DeliveryDocument
import io.github.renakoni.marktextandroid.PreparedShare
import io.github.renakoni.marktextandroid.R
import io.github.renakoni.marktextandroid.delivery.ShareFormat
import io.github.renakoni.marktextandroid.delivery.SharePanel
import io.github.renakoni.marktextandroid.document.DocumentKind
import io.github.renakoni.marktextandroid.document.DocumentSummary
import io.github.renakoni.marktextandroid.editor.EditorImageRange
import io.github.renakoni.marktextandroid.editor.inspectImages
import io.github.renakoni.marktextandroid.storage.DocumentImages
import io.github.renakoni.marktextandroid.ui.ImagePreview
import java.io.IOException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

private fun List<EditorImageRange>.ranges() = map { it.start until it.end }

internal suspend fun WorkspaceModel.share(
    workspace: Workspace,
    title: String,
    format: ShareFormat,
    linked: Boolean,
): PreparedShare {
    val snapshot = checkNotNull(session.snapshot())
    check(snapshot.sessionId == workspace.state.sessionId)
    val export = if (format == ShareFormat.Markdown) null
        else workspace.editor.controller.export(snapshot.revision, print = format == ShareFormat.Pdf)
    check(session.isCurrent(snapshot))
    val images = storage.images(snapshot.markdown, workspace.state.target)
    if (format == ShareFormat.Pdf) return delivery.pdf(title, checkNotNull(export?.html), images::uri)
    val document = DeliveryDocument(title, snapshot.markdown, export?.images.orEmpty().ranges(), images::uri)
    return delivery.markdown(listOf(document), format != ShareFormat.Markdown, format == ShareFormat.Zip, linked)
}

/** Reading a recent file for sharing must never refresh an active editor's write version. */
internal suspend fun WorkspaceModel.share(
    selected: List<DocumentSummary>,
    untitled: String,
    format: ShareFormat,
    linked: Boolean,
): PreparedShare {
    val attach = format != ShareFormat.Markdown
    val documents = selected.map { summary ->
        val file = if (summary.kind == DocumentKind.FILE) {
            storage.read(checkNotNull(summary.sourceUri), summary.accountSession)
        } else null
        val text = file?.markdown ?: checkNotNull(store.read(summary.id)).markdown
        val ranges = if (attach) inspectImages(getApplication(), text).ranges() else emptyList()
        DeliveryDocument(summary.title.ifBlank { untitled }, text, ranges, storage.images(text, file?.target)::uri)
    }
    return delivery.markdown(documents, attach, format == ShareFormat.Zip, linked)
}

@Composable
internal fun PreviewPage(
    model: WorkspaceModel,
    workspace: Workspace,
    title: String,
    src: String,
    folderVersion: Int,
    chooseFolder: (() -> Unit)?,
    close: () -> Unit,
) {
    var bitmap by remember(src) { mutableStateOf<Bitmap?>(null) }
    var failed by remember(src) { mutableStateOf(false) }
    var retry by remember { mutableIntStateOf(0) }
    var shareOriginal by remember { mutableStateOf<Boolean?>(null) }
    val images = workspace.editor.images
    LaunchedEffect(src, folderVersion, retry) {
        failed = false
        bitmap = withContext(Dispatchers.IO) { images.preview(src) }
        failed = bitmap == null
    }
    ImagePreview(
        "${workspace.state.sessionId}:$src", title, bitmap?.asImageBitmap(), close,
        error = if (failed) stringResource(R.string.workspace_image_failed) else null,
        onRetry = { retry++ },
        onSharePng = { shareOriginal = false },
        onShareOriginal = { shareOriginal = true },
        sharing = shareOriginal != null,
        onChooseImageFolder = chooseFolder,
    )
    shareOriginal?.let { original ->
        SharePanel(ShareFormat.Image, { _, _ ->
            if (original) model.delivery.image(withContext(Dispatchers.IO) { checkNotNull(images.uri(src)) })
            else model.delivery.png(checkNotNull(bitmap))
        }) { shareOriginal = null }
    }
}

/** Decode a bounded preview. The original share always reopens the full file. */
private fun DocumentImages.preview(src: String): Bitmap? = try {
    val options = BitmapFactory.Options().apply { inJustDecodeBounds = true; inSampleSize = 1 }
    open(src)?.use { BitmapFactory.decodeStream(it.stream, null, options) }
    if (options.outWidth <= 0 || options.outHeight <= 0) null else {
        options.inJustDecodeBounds = false
        while (maxOf(options.outWidth, options.outHeight) / options.inSampleSize > 2048) {
            options.inSampleSize *= 2
        }
        open(src)?.use { BitmapFactory.decodeStream(it.stream, null, options) }
    }
} catch (_: IOException) {
    null
}
