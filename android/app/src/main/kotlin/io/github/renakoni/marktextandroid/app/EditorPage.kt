package io.github.renakoni.marktextandroid.app

import android.content.ActivityNotFoundException
import android.content.Intent
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.res.stringResource
import io.github.renakoni.marktextandroid.R
import io.github.renakoni.marktextandroid.delivery.ShareFormat
import io.github.renakoni.marktextandroid.delivery.SharePanel
import io.github.renakoni.marktextandroid.document.SaveStatus
import io.github.renakoni.marktextandroid.document.SessionState
import io.github.renakoni.marktextandroid.editor.EditorImage
import io.github.renakoni.marktextandroid.editor.EditorSelection
import io.github.renakoni.marktextandroid.editor.EditorWorkspace
import io.github.renakoni.marktextandroid.storage.StorageException
import io.github.renakoni.marktextandroid.storage.StorageFailure
import io.github.renakoni.marktextandroid.storage.StorageIntents
import io.github.renakoni.marktextandroid.ui.UiSettings
import kotlinx.coroutines.launch

@Composable
internal fun EditorPage(
    model: WorkspaceModel,
    workspace: Workspace,
    settings: UiSettings,
    saveAs: () -> Unit,
    showSettings: () -> Unit,
) {
    val (state, editor) = workspace
    val scope = rememberCoroutineScope()
    var leaving by remember { mutableStateOf(false) }
    var blocked by remember { mutableStateOf<SessionState?>(null) }
    var share by remember { mutableStateOf(false) }
    var pdf by remember { mutableStateOf(false) }
    var preview by remember { mutableStateOf<String?>(null) }
    var folderVersion by remember { mutableStateOf(0) }
    val target = state.target?.takeIf { it.uri.startsWith("content://") }

    fun isActive() = model.current.value?.editor === editor
    fun leave(keep: Boolean = false) {
        if (leaving || !isActive()) return
        leaving = true
        scope.launch {
            if (!model.session.exit(keep) && isActive()) {
                val latest = model.session.state.value
                if (latest?.pendingComposition == true) model.notice = R.string.editor_composing
                else blocked = latest
            }
            leaving = false
        }
    }

    val picker = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        val request = editor.imageRequest ?: return@rememberLauncherForActivityResult
        editor.imageRequest = null
        val selection = request.selection
        scope.launch {
            if (!isActive()) return@launch
            try {
                val data = StorageIntents.result(result.resultCode, result.data) ?: return@launch
                if (selection == null && target != null) {
                    if (editor.needsImageSnapshot) model.session.snapshot()
                    if (!isActive()) return@launch
                    model.storage.bindImageFolder(target, data)
                    if (!isActive()) return@launch
                    folderVersion++
                    if (!editor.controller.reloadImages()) model.notice = R.string.workspace_image_failed
                } else if (selection != null) {
                    val image = model.storage.pickImage(data, link = request.link)
                    if (!isActive()) return@launch
                    editor.images.allow(image)
                    if (!editor.controller.insertImage(selection, image.src, image.displayName)) {
                        model.notice = R.string.editor_stale
                    }
                }
            } catch (_: StorageException) {
                if (isActive()) model.notice = R.string.workspace_image_failed
            }
        }
    }
    fun pick(intent: Intent, selection: EditorSelection? = null) {
        if (editor.imageRequest != null) return
        editor.imageRequest = EditorBinding.ImageRequest(selection, link = !settings.copyImages)
        try {
            picker.launch(intent)
        } catch (failure: RuntimeException) {
            if (failure !is ActivityNotFoundException && failure !is SecurityException) throw failure
            editor.imageRequest = null
            model.notice = R.string.workspace_location_failed
        }
    }
    val chooseFolder: (() -> Unit)? = target?.let {
        { pick(StorageIntents.imageFolder(it)) }
    }
    val failed = state.status in setOf(SaveStatus.CONFLICT, SaveStatus.READ_ONLY, SaveStatus.FAILED)
    EditorWorkspace(
        editor.controller, state.document.title, stringResource(state.statusMessage()),
        onBack = { leave() },
        onSave = model::save,
        warning = failed || state.indexFailed,
        fontSize = settings.fontSize,
        lineHeight = settings.lineHeight,
        onSaveAs = saveAs,
        onSettings = showSettings,
        onShare = { share = true },
        onExportPdf = { pdf = true },
        onOpenImage = { src -> editor.images.open(src)?.let { EditorImage(it.mimeType, it.stream) } },
        onPreviewImage = { src ->
            scope.launch {
                if (editor.needsImageSnapshot) model.session.snapshot()
                if (isActive()) preview = src
            }
        },
        onPickImage = { pick(StorageIntents.pickImage(), it) },
        onChooseImageFolder = chooseFolder,
    )
    blocked?.let { request ->
        AlertDialog(
            onDismissRequest = { blocked = null },
            title = { Text(stringResource(request.statusMessage())) },
            text = { Text(stringResource(if (request.recovered) R.string.workspace_recovery else R.string.workspace_at_risk)) },
            confirmButton = {
                TextButton({ blocked = null; saveAs() }) { Text(stringResource(R.string.ui_save_as)) }
            },
            dismissButton = {
                TextButton({
                    blocked = null
                    if (request.recovered) leave(keep = true)
                    else scope.launch {
                        if (!model.session.discard(request.sessionId, request.revision)) {
                            model.notice = R.string.workspace_save_failed
                        }
                    }
                }) { Text(stringResource(if (request.recovered) R.string.workspace_keep else R.string.workspace_discard)) }
                TextButton({ blocked = null }) { Text(stringResource(R.string.workspace_stay)) }
            },
        )
    }
    if (share || pdf) {
        SharePanel(
            if (pdf) ShareFormat.Pdf else null,
            { format, linked -> model.share(workspace, format, linked) },
        ) { share = false; pdf = false }
    }
    preview?.let { src ->
        PreviewPage(model, workspace, src, folderVersion, chooseFolder) { preview = null }
    }
}

private fun SessionState.statusMessage() = when {
    pendingComposition -> R.string.editor_composing
    status == SaveStatus.CONFLICT -> R.string.workspace_conflict
    status == SaveStatus.READ_ONLY || (status == SaveStatus.CLEAN && target?.canWrite == false) -> R.string.ui_read_only
    status == SaveStatus.FAILED -> when (failure) {
        StorageFailure.ACCOUNT -> R.string.ui_account_changed
        StorageFailure.PERMISSION_LOST, StorageFailure.NOT_FOUND -> R.string.workspace_permission
        StorageFailure.ENCODING -> R.string.workspace_encoding
        else -> R.string.workspace_save_failed
    }
    status == SaveStatus.DIRTY -> R.string.workspace_dirty
    status == SaveStatus.SAVING -> R.string.workspace_saving
    indexFailed -> R.string.workspace_library_failed
    else -> R.string.workspace_saved
}
