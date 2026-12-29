package io.github.renakoni.marktextandroid.ui

import androidx.annotation.DrawableRes
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.IconButtonDefaults
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import io.github.renakoni.marktextandroid.R

@Composable
fun ActionIcon(
    @DrawableRes icon: Int,
    label: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    tint: Color = LocalContentColor.current,
) {
    IconButton(
        onClick = onClick,
        modifier = modifier.size(48.dp),
        enabled = enabled,
        colors = IconButtonDefaults.iconButtonColors(contentColor = tint),
    ) {
        Icon(painterResource(icon), label, Modifier.size(22.dp))
    }
}

@Composable
internal fun Glyph(@DrawableRes icon: Int, tint: Color = LocalContentColor.current) {
    Icon(painterResource(icon), null, Modifier.size(22.dp), tint)
}

@Composable
internal fun PageHeader(title: String, onBack: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().padding(horizontal = 4.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        ActionIcon(R.drawable.ui_arrow_left, stringResource(R.string.ui_back), onBack)
        Text(
            title, Modifier.padding(start = 4.dp, end = 12.dp).semantics { heading() },
            style = MaterialTheme.typography.titleLarge,
        )
    }
}

@Composable
internal fun SectionTitle(title: String, icon: Int? = null) {
    Row(
        Modifier.padding(start = 20.dp, end = 20.dp, top = 20.dp, bottom = 6.dp).semantics { heading() },
        verticalAlignment = Alignment.CenterVertically,
    ) {
        val tint = MaterialTheme.colorScheme.onSurfaceVariant
        if (icon != null) {
            Icon(painterResource(icon), null, Modifier.size(16.dp), tint)
            Spacer(Modifier.width(6.dp))
        }
        Text(title, color = tint, style = MaterialTheme.typography.titleSmall)
    }
}

@Composable
internal fun Notice(message: String, onRetry: (() -> Unit)? = null) {
    Surface(
        Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp),
        shape = MaterialTheme.shapes.medium,
        color = MaterialTheme.colorScheme.errorContainer,
    ) {
        Column(Modifier.padding(14.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Glyph(R.drawable.ui_circle_exclamation_point, MaterialTheme.colorScheme.error)
                Text(
                    message, Modifier.semantics { liveRegion = LiveRegionMode.Assertive },
                    style = MaterialTheme.typography.bodyMedium,
                )
            }
            if (onRetry != null) {
                TextButton(onClick = onRetry, modifier = Modifier.align(Alignment.End).heightIn(min = 48.dp)) {
                    Text(stringResource(R.string.ui_retry))
                }
            }
        }
    }
}

@Composable
internal fun PageButton(
    label: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    icon: Int? = null,
    secondary: Boolean = false,
    destructive: Boolean = false,
) {
    val colors = MaterialTheme.colorScheme
    Button(
        onClick = onClick,
        modifier = modifier.heightIn(min = 50.dp),
        shape = MaterialTheme.shapes.medium,
        enabled = enabled,
        contentPadding = PaddingValues(horizontal = 14.dp, vertical = 10.dp),
        colors = when {
            destructive -> ButtonDefaults.buttonColors(colors.error, colors.onError)
            secondary -> ButtonDefaults.buttonColors(colors.surfaceContainer, colors.onSurface)
            else -> ButtonDefaults.buttonColors()
        },
    ) {
        if (icon != null) {
            Glyph(icon)
            Spacer(Modifier.width(9.dp))
        }
        Text(label, style = MaterialTheme.typography.labelLarge, textAlign = TextAlign.Center)
    }
}

@Composable
internal fun Confirmation(
    title: String,
    action: String,
    onConfirm: () -> Unit,
    onDismiss: () -> Unit,
    destructive: Boolean = false,
    enabled: Boolean = true,
    dismissLabel: String = stringResource(R.string.ui_cancel),
    content: @Composable () -> Unit,
) {
    Dialog(onDismiss, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Box(Modifier.imePadding().padding(20.dp)) {
            Surface(
                Modifier.widthIn(max = 420.dp).fillMaxWidth().semantics { paneTitle = title },
                shape = MaterialTheme.shapes.extraLarge,
            ) {
                Column(
                    Modifier.verticalScroll(rememberScrollState()).padding(20.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    Text(title, Modifier.semantics { heading() }, style = MaterialTheme.typography.titleLarge)
                    content()
                    PageButton(action, onConfirm, Modifier.fillMaxWidth(), enabled, destructive = destructive)
                    TextButton(onClick = onDismiss, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
                        Text(dismissLabel)
                    }
                }
            }
        }
    }
}

@Composable
internal fun NameDialog(
    title: String,
    initial: String,
    action: String,
    onDismiss: () -> Unit,
    onSubmit: (String) -> Unit,
) {
    var name by rememberSaveable(initial, stateSaver = TextFieldValue.Saver) {
        val stem = when (initial.substringAfterLast('.', "").lowercase()) {
            "md", "markdown", "mdown", "mkdn", "mkd", "txt" -> initial.substringBeforeLast('.')
            else -> initial
        }
        mutableStateOf(TextFieldValue(initial, TextRange(0, stem.ifEmpty { initial }.length)))
    }
    val valid = validName(name.text)
    val focus = remember { FocusRequester() }
    val submit = { if (valid) onSubmit(name.text.trim()) }
    Confirmation(title, action, submit, onDismiss, enabled = valid) {
        OutlinedTextField(
            value = name,
            onValueChange = { name = it },
            modifier = Modifier.fillMaxWidth().focusRequester(focus),
            label = { Text(stringResource(R.string.ui_name)) },
            singleLine = true,
            isError = !valid,
            supportingText = if (valid) null else {{ Text(stringResource(R.string.ui_invalid_name)) }},
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
            keyboardActions = KeyboardActions(onDone = { submit() }),
        )
        LaunchedEffect(Unit) { focus.requestFocus() }
    }
}
