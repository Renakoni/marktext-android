package io.github.renakoni.marktextandroid.app

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.window.DialogProperties
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.dialog
import androidx.navigation.compose.rememberNavController
import io.github.renakoni.marktextandroid.R
import io.github.renakoni.marktextandroid.delivery.SharePanel
import io.github.renakoni.marktextandroid.document.DocumentKind
import io.github.renakoni.marktextandroid.document.DocumentSummary
import io.github.renakoni.marktextandroid.document.IncomingChoice
import io.github.renakoni.marktextandroid.document.IncomingPrompt
import io.github.renakoni.marktextandroid.ui.DocumentSort
import io.github.renakoni.marktextandroid.ui.HomeActions
import io.github.renakoni.marktextandroid.ui.HomeDocument
import io.github.renakoni.marktextandroid.ui.HomeKind
import io.github.renakoni.marktextandroid.ui.HomeScreen
import io.github.renakoni.marktextandroid.ui.SettingsScreen
import io.github.renakoni.marktextandroid.ui.rememberUiSettings
import io.github.renakoni.marktextandroid.ui.theme.MarkTextTheme

private val page = DialogProperties(
    dismissOnBackPress = false, dismissOnClickOutside = false,
    usePlatformDefaultWidth = false, decorFitsSystemWindows = false,
)

@Composable
internal fun MarkTextApp(model: WorkspaceModel) {
    val nav = rememberNavController()
    var settings by rememberUiSettings()
    val workspace by model.current.collectAsStateWithLifecycle()
    val prompt by model.session.incoming.blocked.collectAsStateWithLifecycle()
    val messages = remember { SnackbarHostState() }
    val backup = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        if (result.resultCode == Activity.RESULT_OK) result.data?.let(model::exportDrafts)
    }
    fun exportDrafts() {
        nav.popBackStack()
        try {
            backup.launch(Intent(Intent.ACTION_CREATE_DOCUMENT)
                .addCategory(Intent.CATEGORY_OPENABLE).setType("application/json")
                .putExtra(Intent.EXTRA_TITLE, "MarkText-drafts.json"))
        } catch (_: ActivityNotFoundException) {
            model.notice = R.string.workspace_location_failed
        }
    }
    fun browse(saveAs: Boolean) {
        model.browse(saveAs)
        if (model.files != null) nav.navigate("files") { launchSingleTop = true }
    }
    fun showSettings() {
        model.saveInBackground()
        nav.navigate("settings") { launchSingleTop = true }
    }

    MarkTextTheme(settings) {
        Surface(Modifier.fillMaxSize()) {
            Box {
                // Full-screen dialogs keep the editor mounted. Only the session can switch documents.
                NavHost(nav, startDestination = "workspace") {
                    composable("workspace") {
                        val current = workspace
                        if (current == null) {
                            LibraryPage(model, settings.sort, { browse(false) }, ::showSettings)
                        } else key(current.state.sessionId) {
                            EditorPage(model, current, settings, { browse(true) }, ::showSettings)
                        }
                    }
                    dialog("settings", dialogProperties = page) {
                        val owner = remember { workspace?.state?.sessionId }
                        LaunchedEffect(workspace?.state?.sessionId, prompt) {
                            if (owner != workspace?.state?.sessionId || prompt != null) nav.popBackStack()
                        }
                        SettingsScreen(settings, { settings = it }, { nav.popBackStack() }, onRecover = {
                            nav.popBackStack()
                            model.recover()
                        }, onExportDrafts = if (model.exporting) null else ::exportDrafts)
                    }
                    dialog("files", dialogProperties = page) {
                        val browser = model.files
                        if (browser != null) key(browser) { FilesPage(browser) }
                        else LaunchedEffect(Unit) { nav.popBackStack() }
                    }
                }
                SnackbarHost(messages, Modifier.align(Alignment.BottomCenter).safeDrawingPadding())
            }
        }
        model.notice?.let { code ->
            val text = stringResource(code)
            LaunchedEffect(code, text) {
                messages.showSnackbar(text)
                if (model.notice == code) model.notice = null
            }
        }
        prompt?.let { IncomingDialog(model, it) }
    }
}

@Composable
private fun LibraryPage(model: WorkspaceModel, sort: DocumentSort, browse: () -> Unit, settings: () -> Unit) {
    val documents by model.documents.collectAsStateWithLifecycle()
    val rows = documents.orEmpty()
    var sharing by remember { mutableStateOf<List<DocumentSummary>?>(null) }
    BackHandler(model.opening) { model.cancelOpen() }
    HomeScreen(
        documents = remember(rows) {
            rows.map {
                HomeDocument(
                    it.id, it.title, HomeKind.valueOf(it.kind.name), it.updatedAt, it.openedAt, it.pinnedAt,
                    location = when (it.sourceUri?.substringBeforeLast(':')) {
                        "cloud:onedrive" -> "OneDrive"
                        "cloud:googledrive" -> "Google Drive"
                        else -> null
                    },
                    name = it.displayName ?: it.title,
                )
            }
        },
        onNew = { model.open() },
        onOpenFile = browse,
        onOpenDocument = { id -> rows.find { it.id == id }?.let(model::open) },
        onSettings = settings,
        actions = HomeActions(
            onPin = { ids, pinned -> model.editLibrary { ids.map { setPinned(it, pinned) }.all { it } } },
            onRename = { id, name -> rows.find { it.id == id }?.let { model.rename(it, name) } },
            onShare = { ids -> sharing = rows.filter { it.id in ids } },
            onRemove = { ids -> model.editLibrary { ids.map { remove(it) }.all { it } } },
        ),
        loading = documents == null,
        busy = model.opening || model.libraryBusy || sharing != null,
        notice = if (model.importIncomplete) stringResource(R.string.workspace_import_failed) else null,
        onRecover = if (model.importIncomplete && !model.importing) model::recover else null,
        sort = sort,
    )
    sharing?.let { selected ->
        SharePanel(null, { format, linked -> model.share(selected, format, linked) }) { sharing = null }
    }
}

@Composable
private fun IncomingDialog(model: WorkspaceModel, prompt: IncomingPrompt) {
    fun resolve(choice: IncomingChoice) = model.resolve(prompt, choice)
    AlertDialog(
        onDismissRequest = { resolve(IncomingChoice.CANCEL) },
        title = { Text(stringResource(R.string.workspace_incoming, prompt.title)) },
        text = { Text(stringResource(if (prompt.recovered) R.string.workspace_recovery else R.string.workspace_at_risk)) },
        confirmButton = {
            TextButton({ resolve(IncomingChoice.CANCEL) }) { Text(stringResource(R.string.workspace_stay)) }
        },
        dismissButton = {
            if (prompt.recovered) {
                TextButton({ resolve(IncomingChoice.KEEP_RECOVERY) }) { Text(stringResource(R.string.workspace_keep)) }
            } else {
                TextButton({ resolve(IncomingChoice.DISCARD) }) { Text(stringResource(R.string.workspace_discard)) }
            }
        },
    )
}
