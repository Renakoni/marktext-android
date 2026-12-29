package io.github.renakoni.marktextandroid.delivery

import android.content.ActivityNotFoundException
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Checkbox
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import io.github.renakoni.marktextandroid.PreparedShare
import io.github.renakoni.marktextandroid.R
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive

internal enum class ShareFormat { Markdown, Attachments, Zip, Pdf, Image }

/** The caller keys this panel by session. Leaving it cancels an in-flight print job. */
@Composable
internal fun SharePanel(
    initial: ShareFormat?,
    prepare: suspend (ShareFormat, Boolean) -> PreparedShare,
    onDismiss: () -> Unit,
) {
    val context = LocalContext.current
    var format by remember { mutableStateOf(initial) }
    var linked by remember { mutableStateOf(false) }
    var partial by remember { mutableStateOf<PreparedShare?>(null) }
    var error by remember { mutableStateOf<Int?>(null) }

    fun send(copy: PreparedShare) {
        try {
            context.startActivity(copy.chooser(context))
            onDismiss()
        } catch (_: ActivityNotFoundException) {
            error = R.string.delivery_no_receiver
        } catch (_: SecurityException) {
            error = R.string.delivery_failed
        }
    }

    val selected = format
    when {
        selected == null -> ShareOptions(linked, { linked = it }, { format = it }, onDismiss)
        error != null -> AlertDialog(
            onDismissRequest = onDismiss,
            text = { Text(stringResource(checkNotNull(error))) },
            confirmButton = { TextButton(onDismiss) { Text(stringResource(android.R.string.ok)) } },
        )
        partial != null -> AlertDialog(
            onDismissRequest = onDismiss,
            title = { Text(stringResource(R.string.delivery_missing)) },
            text = { Text(stringResource(R.string.delivery_missing_details)) },
            confirmButton = {
                TextButton({ send(checkNotNull(partial)) }) { Text(stringResource(R.string.delivery_continue)) }
            },
            dismissButton = { Cancel(onDismiss) },
        )
        else -> {
            BackHandler(onBack = onDismiss)
            LaunchedEffect(selected) {
                try {
                    val copy = prepare(selected, linked)
                    currentCoroutineContext().ensureActive()
                    if (copy.missingImages) partial = copy else send(copy)
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: Exception) {
                    error = R.string.delivery_failed
                }
            }
            Surface(Modifier.safeDrawingPadding().fillMaxWidth(), tonalElevation = 4.dp) {
                Column {
                    LinearProgressIndicator(Modifier.fillMaxWidth())
                    Row(
                        Modifier.fillMaxWidth().padding(horizontal = 16.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                        Text(stringResource(R.string.delivery_preparing), Modifier.weight(1f))
                        Cancel(onDismiss)
                    }
                }
            }
        }
    }
}

@Composable
private fun Cancel(onDismiss: () -> Unit) {
    TextButton(onDismiss) { Text(stringResource(android.R.string.cancel)) }
}

@Composable
private fun ShareOptions(
    linked: Boolean,
    onLinked: (Boolean) -> Unit,
    onConfirm: (ShareFormat) -> Unit,
    onDismiss: () -> Unit,
) {
    var choice by remember { mutableStateOf(ShareFormat.Markdown) }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(stringResource(R.string.delivery_share)) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                Column(Modifier.selectableGroup()) {
                    for ((format, label) in listOf(
                        ShareFormat.Markdown to R.string.delivery_markdown,
                        ShareFormat.Attachments to R.string.delivery_attachments,
                        ShareFormat.Zip to R.string.delivery_zip,
                    )) {
                        Row(
                            Modifier.fillMaxWidth().selectable(choice == format, role = Role.RadioButton) {
                                choice = format
                            }.padding(vertical = 14.dp),
                            horizontalArrangement = Arrangement.spacedBy(12.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            RadioButton(selected = choice == format, onClick = null)
                            Text(stringResource(label), style = MaterialTheme.typography.bodyLarge)
                        }
                    }
                }
                if (choice != ShareFormat.Markdown) {
                    Row(
                        Modifier.fillMaxWidth().toggleable(linked, role = Role.Checkbox, onValueChange = onLinked)
                            .padding(vertical = 14.dp),
                        horizontalArrangement = Arrangement.spacedBy(12.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Checkbox(checked = linked, onCheckedChange = null)
                        Text(stringResource(R.string.delivery_linked))
                    }
                }
            }
        },
        confirmButton = { TextButton({ onConfirm(choice) }) { Text(stringResource(R.string.delivery_share)) } },
        dismissButton = { Cancel(onDismiss) },
    )
}
