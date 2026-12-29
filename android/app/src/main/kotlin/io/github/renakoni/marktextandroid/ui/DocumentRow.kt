package io.github.renakoni.marktextandroid.ui

import android.text.format.DateFormat
import android.text.format.DateUtils
import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.toggleableState
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.unit.dp
import io.github.renakoni.marktextandroid.R
import java.text.SimpleDateFormat
import java.util.Calendar

@Composable
private fun documentDetails(item: HomeDocument): String {
    val context = LocalContext.current
    val locale = LocalResources.current.configuration.locales[0]
    val date = remember(item.updatedAt, locale, context) {
        if (item.updatedAt <= 0) null else {
            val calendar = Calendar.getInstance(locale)
            val year = calendar.get(Calendar.YEAR)
            calendar.timeInMillis = item.updatedAt
            val skeleton = when {
                calendar.get(Calendar.YEAR) != year -> "yMMMd"
                !DateUtils.isToday(item.updatedAt) -> "MMMd"
                DateFormat.is24HourFormat(context) -> "Hm"
                else -> "hm"
            }
            SimpleDateFormat(DateFormat.getBestDateTimePattern(locale, skeleton), locale).format(item.updatedAt)
        }
    }
    val source = when (item.kind) {
        HomeKind.DRAFT -> stringResource(R.string.ui_draft)
        HomeKind.FILE -> item.location ?: stringResource(R.string.ui_file)
        HomeKind.RECOVERY -> stringResource(R.string.ui_recovery)
    }
    return listOfNotNull(
        source,
        stringResource(R.string.ui_read_only).takeIf { item.readOnly },
        date,
    ).joinToString("  ·  ")
}

@Composable
internal fun DocumentRow(
    document: HomeDocument,
    resume: Boolean,
    selecting: Boolean,
    checked: Boolean,
    enabled: Boolean,
    onOpen: () -> Unit,
    onSelect: (() -> Unit)?,
    more: (@Composable () -> Unit)?,
) {
    val colors = MaterialTheme.colorScheme
    val type = MaterialTheme.typography
    val container = when {
        checked -> Modifier.background(colors.primaryContainer)
        resume -> Modifier
            .padding(horizontal = 16.dp, vertical = 8.dp)
            .clip(MaterialTheme.shapes.large)
            .background(colors.primaryContainer)
            .foldedCorner(colors.surface, lerp(colors.primaryContainer, colors.primary, .27f))
        else -> Modifier
    }
    Row(Modifier.fillMaxWidth().then(container), verticalAlignment = Alignment.CenterVertically) {
        Row(
            Modifier.weight(1f)
                .combinedClickable(
                    enabled = enabled, role = if (selecting) Role.Checkbox else Role.Button,
                    onLongClick = if (selecting) null else onSelect,
                    onLongClickLabel = stringResource(R.string.ui_select),
                    onClick = if (selecting && onSelect != null) onSelect else onOpen,
                )
                .semantics { if (selecting) toggleableState = ToggleableState(checked) }
                .padding(start = 20.dp, end = 8.dp, top = if (resume) 18.dp else 14.dp,
                    bottom = if (resume) 20.dp else 14.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (selecting) {
                val icon = if (checked) R.drawable.ui_check else R.drawable.ui_circle
                Box(
                    Modifier.size(26.dp).background(if (checked) colors.primary else colors.surface, CircleShape),
                    contentAlignment = Alignment.Center,
                ) {
                    Glyph(icon, if (checked) colors.onPrimary else colors.outline)
                }
                Spacer(Modifier.width(14.dp))
            } else if (!resume) {
                val icon = when (document.kind) {
                    HomeKind.DRAFT -> R.drawable.ui_file_pen_line
                    HomeKind.FILE -> R.drawable.ui_file_text
                    HomeKind.RECOVERY -> R.drawable.ui_rotate_ccw
                }
                Icon(
                    painterResource(icon), null, Modifier.size(26.dp),
                    if (document.kind == HomeKind.FILE) colors.onSurfaceVariant else colors.primary,
                )
                Spacer(Modifier.width(14.dp))
            }
            Column(verticalArrangement = Arrangement.spacedBy(if (resume) 7.dp else 3.dp)) {
                if (resume) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        Icon(
                            painterResource(R.drawable.ui_pen_line), null, Modifier.size(16.dp),
                            colors.onPrimaryContainer,
                        )
                        Text(
                            stringResource(R.string.ui_continue), style = type.labelMedium,
                            color = colors.onPrimaryContainer,
                        )
                        if (document.pinnedAt != null) {
                            Icon(
                                painterResource(R.drawable.ui_pin), stringResource(R.string.ui_pinned),
                                Modifier.size(16.dp), colors.onPrimaryContainer,
                            )
                        }
                    }
                }
                Text(
                    document.title.ifBlank { stringResource(R.string.ui_untitled) },
                    style = if (resume) type.titleLarge else type.titleMedium,
                )
                if (document.name.isNotBlank() && document.name != document.title) {
                    Text(document.name, style = type.bodySmall, color = colors.onSurfaceVariant)
                }
                Text(documentDetails(document), style = type.bodySmall, color = colors.onSurfaceVariant)
            }
        }
        if (!selecting && more != null) {
            Box(Modifier.padding(end = 6.dp, top = if (resume) 12.dp else 0.dp)) { more() }
        }
    }
}
