import { isCloudSourceUri } from '../../lib/cloudDocumentUris'
import { getCustomDisplayName, type MarkdownDocumentState } from '../../lib/documentState'
import { translateKnownText, useI18n } from '../../lib/i18n'
import { isAndroidRecoveryDraftId } from '../android-documents/androidRecoveryDrafts'
import type { FileSaveIssue } from '../document-session/currentDocumentPersistence'
import type { EditorContentSnapshot } from './editorMarkdownSnapshot'

const routineStatuses = new Set([
  'Ready', 'Editing', 'Edited', 'Waiting to save', 'Saving', 'Saved',
  'Autosaving locally', 'Autosaved locally', 'Read only',
])

interface WorkspaceInput {
  mode: EditorContentSnapshot['surface']
  document: MarkdownDocumentState
  pendingComposition: boolean
  status: string
  fileIssue: FileSaveIssue | null
  canWriteOriginal: boolean
  canKeepDraft: boolean
  canKeepRecovery: boolean
  canDeliver: boolean
}

// Read-only describes the file destination. Both editing surfaces can still
// change the in-memory document and send it to a new destination.
export function getEditorWorkspace(input: WorkspaceInput) {
  const { t } = useI18n()
  const { document, mode, canDeliver } = input
  const local = document.autosaveTarget === 'local-draft'
  const canKeep = local ? input.canKeepDraft : input.canKeepRecovery
  const saveAction = local ? 'save-to-device' : 'save-copy'
  let location = t('editor.workspace.original')
  if (local) {
    location = canKeep ? t('home.source.localDraft') : t('editor.workspace.temporary')
    if (isAndroidRecoveryDraftId(document.id)) location = t('editor.workspace.recovery')
  } else if (isCloudSourceUri(document.sourceUri)) {
    location = t('editor.workspace.cloud')
  }
  const readOnly = !local && !input.canWriteOriginal
  const fileIssue = !local && document.isDirty ? input.fileIssue : null
  const failed = document.autosaveState === 'save-failed'
  const unprotected = document.isDirty && (readOnly || (local && !canKeep))
  const protection = fileIssue?.recovered ? t('editor.workspace.protected')
    : fileIssue || failed || unprotected ? t('editor.workspace.unsaved') : ''
  // Android may save a committed prefix while the IME still owns the next word.
  const saved = input.status === 'Saved' || input.status === 'Autosaved locally'
  const routine = routineStatuses.has(input.status)
  let status = translateKnownText(input.status)
  if (fileIssue?.kind === 'conflict') status = t('editor.workspace.conflict')
  else if (failed) status = t(local ? 'app.status.autosaveFailed' : 'app.status.saveFailed')
  else if (readOnly && document.isDirty) status = t('app.status.readOnly')
  else if (saved && input.pendingComposition) status = t('app.status.editing')
  return {
    mode, location, status, protection, canKeep, canDeliver,
    wrapStatus: failed || !!fileIssue || !routine,
    announcement: protection ? 'off' : saved && !input.pendingComposition ? 'idle' : routine ? 'off' : 'now',
    fileName: getCustomDisplayName(document.displayName),
    reason: fileIssue ? translateKnownText(fileIssue.reason) : '',
    saveAction: canDeliver ? saveAction : null,
  } as const
}

export type EditorWorkspace = ReturnType<typeof getEditorWorkspace>
