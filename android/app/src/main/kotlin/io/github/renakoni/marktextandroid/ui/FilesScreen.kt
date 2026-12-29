package io.github.renakoni.marktextandroid.ui

import android.text.format.Formatter
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import io.github.renakoni.marktextandroid.R
import io.github.renakoni.marktextandroid.ui.theme.PaperDialogBars

@Composable
fun FilesScreen(
    state: FilesState,
    onBack: () -> Unit,
    onAction: (FileAction) -> Unit,
    modifier: Modifier = Modifier,
) {
    PaperDialogBars()
    BackHandler(onBack = onBack)
    val folder = state.folder
    val account = state.folderAccount
    val saveAs = state.saveAsName
    val accepting = !state.busy && state.progress == null
    val canSave = accepting && state.notice == null && account != null && saveAs != null
    val title = when {
        saveAs == null -> R.string.ui_open_file
        folder == null -> R.string.ui_save_as
        else -> R.string.ui_choose_folder
    }
    key(folder?.provider, folder?.accountSession, folder?.id, saveAs) {
        var disconnect by remember(state.accounts, accepting) { mutableStateOf<CloudAccount?>(null) }
        var naming by remember(canSave) { mutableStateOf(false) }
        Surface(modifier.fillMaxSize()) {
            Box(Modifier.safeDrawingPadding(), contentAlignment = Alignment.TopCenter) {
                Column(Modifier.widthIn(max = 720.dp).fillMaxSize()) {
                    PageHeader(stringResource(title), onBack)
                    LazyColumn(Modifier.weight(1f), contentPadding = PaddingValues(bottom = 20.dp)) {
                        if (state.notice != null) item {
                            Notice(state.notice, if (accepting) {{ onAction(FileAction.Retry) }} else null)
                        }
                        if (!accepting) item { Loading(state.progress ?: stringResource(R.string.ui_loading)) }
                        when {
                            folder == null -> {
                                item { SectionTitle(stringResource(R.string.ui_locations)) }
                                item {
                                    NavigationRow(
                                        stringResource(R.string.ui_device),
                                        stringResource(if (saveAs == null) R.string.ui_device_hint else R.string.ui_save_device),
                                        R.drawable.ui_smartphone, accepting,
                                    ) { onAction(FileAction.Device) }
                                }
                                items(state.accounts, key = { it.provider }) { cloud ->
                                    Row(verticalAlignment = Alignment.CenterVertically) {
                                        val description = when {
                                            !cloud.available -> stringResource(R.string.ui_unavailable)
                                            cloud.accountSession == null -> stringResource(R.string.ui_sign_in)
                                            else -> cloud.accountName ?: stringResource(R.string.ui_connected)
                                        }
                                        val connected = cloud.accountSession != null && saveAs == null
                                        NavigationRow(
                                            cloud.displayName, description, R.drawable.ui_cloud,
                                            accepting && cloud.available, Modifier.weight(1f), arrow = !connected,
                                        ) { onAction(FileAction.Cloud(cloud)) }
                                        if (connected) {
                                            ActionIcon(
                                                R.drawable.ui_log_out, stringResource(R.string.ui_disconnect, cloud.displayName),
                                                { disconnect = cloud }, Modifier.padding(end = 8.dp), accepting,
                                            )
                                        }
                                    }
                                }
                                item {
                                    HorizontalDivider(Modifier.padding(start = 20.dp, end = 20.dp, top = 14.dp, bottom = 14.dp))
                                    NavigationRow(
                                        stringResource(R.string.ui_browse_all), stringResource(R.string.ui_browse_hint),
                                        R.drawable.ui_folder_open, accepting,
                                    ) { onAction(FileAction.BrowseAll) }
                                }
                            }
                            account == null -> if (accepting) item {
                                Notice(stringResource(R.string.ui_account_changed))
                            }
                            else -> {
                                item {
                                    Column(Modifier.padding(horizontal = 20.dp, vertical = 10.dp)) {
                                        account.accountName?.let {
                                            Text(it, color = MaterialTheme.colorScheme.onSurfaceVariant,
                                                style = MaterialTheme.typography.bodySmall)
                                        }
                                        Text(
                                            (listOf(account.displayName) + folder.path).joinToString("  /  "),
                                            Modifier.padding(top = 6.dp),
                                            style = MaterialTheme.typography.titleMedium,
                                        )
                                    }
                                    HorizontalDivider(Modifier.padding(horizontal = 20.dp, vertical = 8.dp))
                                }
                                if (state.notice == null) {
                                    if (folder.entries.isEmpty() && accepting) item {
                                        Text(
                                            stringResource(if (saveAs == null) R.string.ui_empty_folder else R.string.ui_save_hint),
                                            Modifier.padding(20.dp), color = MaterialTheme.colorScheme.onSurfaceVariant,
                                        )
                                    }
                                    items(folder.entries, key = { it.id }) { entry ->
                                        val context = LocalContext.current
                                        val size = entry.size?.takeIf { it >= 0L && !entry.folder }?.let {
                                            Formatter.formatShortFileSize(context, it)
                                        }
                                        NavigationRow(
                                            entry.name, size,
                                            if (entry.folder) R.drawable.ui_folder else R.drawable.ui_file_text,
                                            accepting && (saveAs == null || entry.folder), arrow = entry.folder,
                                        ) { onAction(FileAction.Open(folder, entry)) }
                                    }
                                }
                            }
                        }
                    }
                    if (saveAs != null && folder != null && account != null) {
                        PageButton(
                            stringResource(R.string.ui_save_here), { naming = true },
                            Modifier.fillMaxWidth().padding(16.dp), enabled = canSave,
                        )
                    }
                }
            }
        }
        disconnect?.let { cloud ->
            Confirmation(
                stringResource(R.string.ui_disconnect, cloud.displayName),
                stringResource(R.string.ui_sign_out),
                { disconnect = null; onAction(FileAction.Disconnect(cloud)) }, { disconnect = null },
            ) {
                Text(cloud.accountName ?: cloud.displayName, style = MaterialTheme.typography.titleMedium)
                Text(stringResource(R.string.ui_disconnect_hint))
            }
        }
        if (naming && canSave && folder != null) {
            NameDialog(
                stringResource(R.string.ui_save_as), saveAs, stringResource(R.string.ui_save),
                { naming = false },
            ) { name ->
                naming = false
                onAction(FileAction.Save(folder, name))
            }
        }
    }
}

@Composable
internal fun Loading(message: String) {
    Column(Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 10.dp)) {
        LinearProgressIndicator(Modifier.fillMaxWidth())
        Text(
            message, Modifier.padding(top = 8.dp).semantics { liveRegion = LiveRegionMode.Polite },
            style = MaterialTheme.typography.bodyMedium,
        )
    }
}

@Composable
internal fun NavigationRow(
    title: String,
    detail: String?,
    icon: Int,
    enabled: Boolean,
    modifier: Modifier = Modifier,
    arrow: Boolean = true,
    onClick: () -> Unit,
) {
    Row(
        modifier.fillMaxWidth().heightIn(min = 56.dp)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .padding(horizontal = 20.dp, vertical = 14.dp),
        horizontalArrangement = Arrangement.spacedBy(16.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        val colors = MaterialTheme.colorScheme
        Glyph(icon, if (enabled) colors.primary else colors.outline)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Text(title, style = MaterialTheme.typography.titleMedium,
                color = if (enabled) colors.onSurface else colors.onSurfaceVariant)
            if (detail != null) Text(detail, color = colors.onSurfaceVariant, style = MaterialTheme.typography.bodySmall)
        }
        if (enabled && arrow) Glyph(R.drawable.ui_chevron_right, colors.outline)
    }
}
