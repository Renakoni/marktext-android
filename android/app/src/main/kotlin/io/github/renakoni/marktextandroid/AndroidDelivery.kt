package io.github.renakoni.marktextandroid

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.net.Uri
import android.os.Handler
import android.os.Looper
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException
import java.util.function.Function
import java.util.function.Supplier
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext

/** Image ranges are offsets in this exact Markdown snapshot, never a scan of arbitrary text. */
internal class DeliveryDocument(
    val title: String,
    val markdown: String,
    images: List<IntRange> = emptyList(),
    val resolve: Function<String, Uri?>? = null,
) {
    val images: List<IntRange>

    init {
        var end = 0
        this.images = images.filter { range ->
            require(!range.isEmpty() && range.first >= end && range.last < markdown.length)
            end = range.last + 1
            !markdown.startsWith("data:", range.first, ignoreCase = true)
        }
    }
}

internal data class PreparedShare(val intent: Intent, val missingImages: Boolean = false) {
    fun chooser(context: Context): Intent = Intent.createChooser(intent, null).apply {
        putExtra(Intent.EXTRA_EXCLUDE_COMPONENTS, arrayOf(ComponentName(context, MainActivity::class.java)))
    }
}

/** Only read-only, per-request copies cross the application boundary. */
internal class AndroidDelivery(
    private val context: Context,
    private val linkedImages: () -> Map<String, Uri>,
) {
    suspend fun markdown(
        documents: List<DeliveryDocument>,
        attach: Boolean,
        zip: Boolean,
        includeLinked: Boolean,
    ): PreparedShare = withContext(Dispatchers.IO) {
        require(documents.isNotEmpty())
        val links by lazy(linkedImages)
        MarkdownDelivery.prepare(context, documents, attach, if (includeLinked) Supplier { links } else null, zip)
    }

    suspend fun image(uri: Uri): PreparedShare = withContext(Dispatchers.IO) {
        val copy = ImageShare.prepare(context, uri)
        PreparedShare(SharePreparation.buildExportIntent(context, copy.file, copy.mimeType))
    }

    suspend fun png(bitmap: Bitmap): PreparedShare = withContext(Dispatchers.IO) {
        val bytes = ByteArrayOutputStream()
        check(bitmap.compress(Bitmap.CompressFormat.PNG, 100, bytes))
        val file = SharePreparation.writeSharePng(context, bytes.toByteArray())
        PreparedShare(SharePreparation.buildExportIntent(context, file, "image/png"))
    }

    suspend fun pdf(title: String, html: String, resolve: (String) -> Uri?): PreparedShare {
        require(html.isNotBlank())
        val output = withContext(Dispatchers.IO) {
            val name = SharePreparation.normalizeSuggestedMarkdownName(title).substringBeforeLast('.')
            File(SharePreparation.createPdfExportDirectory(context), SharePreparation.normalizeSuggestedPdfName(name))
        }
        val missing = withContext(Dispatchers.Main.immediate) {
            suspendCancellableCoroutine<Boolean> { result ->
                val exporter = PdfExporter(context, output, resolve, object : PdfExporter.Callback {
                    override fun onSuccess(hasMissingImages: Boolean) = result.resume(hasMissingImages)
                    override fun onFailure(code: String, message: String) = result.resumeWithException(IOException(code))
                })
                result.invokeOnCancellation { Handler(Looper.getMainLooper()).post { exporter.cancel() } }
                exporter.start(html)
            }
        }
        return PreparedShare(SharePreparation.buildExportIntent(context, output, "application/pdf"), missing)
    }
}
