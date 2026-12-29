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
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

/** Image ranges are offsets in this exact Markdown snapshot, never a scan of arbitrary text. */
internal data class DeliveryDocument(
    val title: String,
    val markdown: String,
    val images: List<IntRange> = emptyList(),
    val resolve: ((String) -> Uri?)? = null,
) {
    fun asJson(): JSONObject {
        val targets = JSONArray()
        var end = 0
        for (range in images) {
            require(!range.isEmpty() && range.first >= end && range.last < markdown.length)
            end = range.last + 1
            if (!markdown.startsWith("data:", range.first, ignoreCase = true)) {
                targets.put(JSONObject().put("start", range.first).put("end", end))
            }
        }
        return JSONObject().put("suggestedName", title).put("markdown", markdown).put("imageRanges", targets)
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
        val input = JSONArray()
        for (document in documents) input.put(document.asJson())
        val links by lazy(linkedImages)
        val result = MarkdownDelivery.prepare(
            context, input, MarkdownWriteOptions("utf8", false), attach,
            { if (includeLinked) links else emptyMap() }, zip,
            { index, src -> if (includeLinked) documents[index].resolve?.invoke(src) else null },
        )
        PreparedShare(result.intent, result.hasMissingImages)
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
