import type { Ref } from 'vue'
import { saveBeforeLeaving } from './documentSession'
import {
  captureDocument, isCurrentRevision, sameRevision,
  type DocumentSnapshot, type DocumentSnapshotSource,
} from './documentSnapshot'
import {
  createSaveAndroidDocumentWorkflowStart,
  saveAndroidDocumentWorkflow,
} from '../android-documents/saveAndroidDocumentWorkflow'
import { saveAndroidDocumentCopyWorkflow } from '../android-documents/saveAndroidDocumentCopyWorkflow'
import { saveLocalDraftToAndroidDocumentWorkflow } from '../android-documents/saveLocalDraftToAndroidDocumentWorkflow'
import {
  createAndroidRecoveryDraft,
  getAndroidRecoveryDraftId,
} from '../android-documents/androidRecoveryDrafts'
import { markSavedAndroidRecentDocument } from '../android-documents/androidRecentDocuments'
import { createLocalDraftAutosaveResult } from '../local-drafts/localDraftAutosave'
import type { DraftChange } from '../local-drafts/draftCommitQueue'
import type { MarkdownSaveSettings } from '../settings/advancedSettings'
import type { OpenedAndroidDocument } from '../../lib/androidDocuments'
import type { AppScreen } from '../../lib/appExitDecisions'
import { markDocumentSaveFailed } from '../../lib/documentState'
import {
  removeLocalDraft,
  upsertLocalDraft,
  type LocalDraftRecord,
} from '../../lib/localDrafts'
import type { RecentDocumentRecord } from '../../lib/recentDocuments'

interface PersistenceLogger {
  debug(message: string, context?: unknown): void
  info(message: string, context?: unknown): void
  warn(message: string, context?: unknown): void
  error(message: string, context?: unknown): void
}

type CreateAndroidMarkdownDocument = Parameters<
  typeof saveLocalDraftToAndroidDocumentWorkflow
>[0]['createAndroidMarkdownDocument']

type WriteAndroidMarkdownDocument = Parameters<
  typeof saveAndroidDocumentWorkflow
>[0]['writeAndroidMarkdownDocument']

export interface CurrentDocumentPersistenceOptions extends DocumentSnapshotSource {
  // App-owned state the persistence flows read and write.
  currentScreen: Ref<AppScreen>
  status: Ref<string>
  onSaveAsStatus: (message: string) => void
  homeNotice: Ref<string | null>
  localDrafts: Ref<LocalDraftRecord[]>
  androidRecentDocuments: Ref<RecentDocumentRecord[]>
  currentAndroidDocumentCanWrite: Ref<boolean>
  promptLocalDraftSaveOnExit: Ref<boolean>
  draftExitPromptOpen: Ref<boolean>
  androidExitPromptOpen: Ref<boolean>
  savingLocalDraftToAndroid: Ref<boolean>
  savingAndroidDocumentCopy: Ref<boolean>
  closeEditorMenu: () => void
  closeEditorToHome: () => void
  // Predicates and presentation helpers that stay with App state.
  isLocalDraftDocument: () => boolean
  canSaveAndroidDocumentCopy: () => boolean
  canPersistLocalDrafts: () => boolean
  canPersistAndroidRecoveryDrafts: () => boolean
  getTransientAndroidSaveMessage: (keptDraft: boolean) => string
  getAndroidEditorStatus: () => string
  // The optimistic list is never proof of a completed transaction.
  getCommittedDrafts: () => LocalDraftRecord[] | null
  reportIndexFailure: () => void
  persistLocalDrafts: (change: DraftChange) => void | Promise<void>
  persistAndroidRecentDocuments: (records: RecentDocumentRecord[]) => void
  rememberAndroidDocument: (document: OpenedAndroidDocument) => void
  // Autosave scheduler handles.
  clearDraftSaveTimer: () => void
  clearAndroidDocumentSaveTimer: () => void
  scheduleAndroidDocumentSave: () => void
  // Native adapters.
  writeAndroidMarkdownDocument: WriteAndroidMarkdownDocument
  createAndroidMarkdownDocument: CreateAndroidMarkdownDocument
  getAndroidDocumentUserMessage: (error: unknown) => string
  // Settings and messages.
  markdownSaveSettings: Ref<MarkdownSaveSettings>
  getAndroidSaveFailureMessage: (error: unknown, recovered: boolean) => string
  fileSaveIssue: Ref<FileSaveIssue | null>
  appLogger: PersistenceLogger
  documentLogger: PersistenceLogger
  draftLogger: PersistenceLogger
}

type SaveFailure = { kind: 'failed' | 'conflict' | 'read-only', recovered: boolean }
export type FileSaveIssue = SaveFailure & { reason: string }

export type DocumentSaveResult = { snapshot: DocumentSnapshot } & (
  | { kind: 'saved' | 'empty' | 'disabled' | 'superseded' }
  | SaveFailure
)

export function isSaved(result: DocumentSaveResult) {
  return result.kind === 'saved' || result.kind === 'empty'
}

export interface CurrentDocumentPersistence {
  captureCurrentDocument(): DocumentSnapshot | null
  isCurrent(snapshot: DocumentSnapshot): boolean
  saveSnapshot(snapshot: DocumentSnapshot): Promise<DocumentSaveResult>
  persistAndroidRecoveryDraft(sourceUri: string, markdown: string): Promise<boolean>
  removeStoredDraft(id: string): Promise<boolean>
  removeAndroidRecoveryDraft(sourceUri: string): Promise<boolean>
  saveDraft(): Promise<boolean>
  saveAndroidDocument(): Promise<boolean>
  saveLocalDraftToAndroidDocument(options?: { returnHomeAfterSave?: boolean }): Promise<boolean>
  saveAndroidDocumentCopy(options?: { returnHomeAfterSave?: boolean }): Promise<boolean>
  flushCurrentDocument(reason: string): Promise<void>
}

export function createCurrentDocumentPersistence(
  options: CurrentDocumentPersistenceOptions,
): CurrentDocumentPersistence {
  const captureCurrentDocument = () => captureDocument(options)
  const isCurrent = (snapshot: DocumentSnapshot) => isCurrentRevision(options, snapshot)
  const active = new Map<string, { snapshot: DocumentSnapshot, result: Promise<DocumentSaveResult> }>()

  function committedDraft(id: string) {
    return options.getCommittedDrafts()?.find(draft => draft.id === id)
  }

  // An optimistic record can veto a stale replacement, but cannot confirm a save.
  function currentDraft(id: string) {
    return options.localDrafts.value.find(draft => draft.id === id)
  }

  function canAdopt(snapshot: DocumentSnapshot) {
    if (snapshot.session !== options.getSessionId()) return false
    const current = captureCurrentDocument()
    return current && !current.pendingComposition && sameRevision(snapshot, current)
  }

  async function persistAndroidRecoveryDraft(sourceUri: string, markdown: string) {
    if (!options.canPersistAndroidRecoveryDrafts()) return false
    const draft = createAndroidRecoveryDraft(sourceUri, markdown, new Date().toISOString())
    if (committedDraft(draft.id)?.markdown === markdown) return true

    try {
      await options.persistLocalDrafts(records => upsertLocalDraft(records, draft))
      return true
    } catch (error) {
      options.draftLogger.error('failed to persist Android recovery draft', error)
      return false
    }
  }

  async function removeStoredDraft(id: string) {
    const records = options.getCommittedDrafts()
    if (records && !records.some(draft => draft.id === id)) return true
    const snapshot = captureCurrentDocument()
    try {
      await options.persistLocalDrafts(records => removeLocalDraft(records, id))
      return true
    } catch (error) {
      options.draftLogger.error('failed to remove local draft', error)
      if (!snapshot || !isCurrent(snapshot)) return false
      options.homeNotice.value = 'Could not remove the local draft.'
      options.status.value = options.homeNotice.value
      return false
    }
  }

  function removeAndroidRecoveryDraft(sourceUri: string) {
    return removeStoredDraft(getAndroidRecoveryDraftId(sourceUri))
  }

  async function writeDraft(snapshot: DocumentSnapshot): Promise<DocumentSaveResult> {
    const { document } = snapshot
    const committed = options.getCommittedDrafts()
    const stored = committed?.find(draft => draft.id === document.id)
    if (!document.markdown && !document.isDirty && committed && !stored) {
      return { snapshot, kind: 'empty' }
    }
    if (!options.canPersistLocalDrafts()) return { snapshot, kind: 'disabled' }
    // The first Muya serialization can pad a table before the user types.
    // Opening a chooser also triggers a lifecycle save. In both cases keep
    // the committed draft until the model advances or an edit marks it dirty.
    const justOpened = snapshot.editorGeneration !== null && snapshot.revision === 0
      && stored?.lastSavedAt === document.lastSavedAt
    if (!options.documentState.value.isDirty && stored
      && (stored.markdown === document.markdown || justOpened)
      && (!stored.displayName || stored.displayName === document.displayName)) {
      return { snapshot, kind: 'saved' }
    }

    const before = options.localDrafts.value
    let draft = createLocalDraftAutosaveResult(document, document.markdown, before)
    options.documentState.value = draft.savingDocument
    options.status.value = 'Autosaving locally'
    try {
      if (draft.hasContent || !committed) {
        await options.persistLocalDrafts(records => {
          if (records !== before) draft = createLocalDraftAutosaveResult(document, document.markdown, records)
          return draft.nextDrafts
        })
      }
    } catch (error) {
      if (!isCurrent(snapshot)) return { snapshot, kind: 'superseded' }
      options.documentState.value = markDocumentSaveFailed(draft.savingDocument, error)
      options.status.value = 'Autosave failed'
      options.draftLogger.error('local draft save failed', error)
      return { snapshot, kind: 'failed', recovered: false }
    }
    if (!isCurrent(snapshot)) return { snapshot, kind: 'superseded' }
    options.documentState.value = draft.savedDocument
    options.status.value = draft.hasContent ? 'Autosaved locally' : 'Ready'
    return { snapshot, kind: draft.hasContent ? 'saved' : 'empty' }
  }

  function updateRecentDocument(sourceUri: string, markdown: string, savedAt: string) {
    const records = markSavedAndroidRecentDocument(options.androidRecentDocuments.value, sourceUri, {
      markdown, savedAt, canWrite: options.currentAndroidDocumentCanWrite.value,
    })
    if (!records) return
    try {
      options.persistAndroidRecentDocuments(records)
    } catch (error) {
      options.documentLogger.warn('could not update recent documents', error)
      options.reportIndexFailure()
    }
  }

  async function writeAndroid(snapshot: DocumentSnapshot): Promise<DocumentSaveResult> {
    const { document } = snapshot
    const start = createSaveAndroidDocumentWorkflowStart({
      documentState: options.documentState.value,
      canWrite: options.currentAndroidDocumentCanWrite.value,
      markdownSaveSettings: options.markdownSaveSettings.value,
    })
    if (start.kind === 'not-android-document' || start.kind === 'clean') return { snapshot, kind: 'saved' }
    if (start.kind === 'missing-source') {
      options.status.value = 'Save failed'
      options.documentState.value = markDocumentSaveFailed(document, new Error('Missing source URI'))
      return { snapshot, kind: 'failed', recovered: false }
    }
    if (start.kind === 'read-only') {
      options.status.value = start.saved ? 'Read only' : 'This file is read-only.'
      if (start.saved) return { snapshot, kind: 'saved' }
      const recovered = await persistAndroidRecoveryDraft(start.sourceUri, document.markdown)
      if (!isCurrent(snapshot)) return { snapshot, kind: 'superseded' }
      options.fileSaveIssue.value = { kind: 'read-only', recovered, reason: 'This file is read-only.' }
      return { snapshot, kind: 'read-only', recovered }
    }

    const { sourceUri } = start.request
    const recoveryId = getAndroidRecoveryDraftId(sourceUri)
    const previousRecovery = currentDraft(recoveryId)
    const confirmedRecovery = committedDraft(recoveryId)
    options.documentState.value = start.request.savingDocument
    options.status.value = 'Saving'
    const result = await saveAndroidDocumentWorkflow({
      request: start.request,
      writeAndroidMarkdownDocument: options.writeAndroidMarkdownDocument,
    })

    if (!isCurrent(snapshot)) return { snapshot, kind: 'superseded' }
    if (result.kind !== 'saved') {
      options.documentLogger.warn('Android document save failed', { kind: result.kind, revision: snapshot.revision })
      options.documentState.value = result.failedDocument
      const recovered = currentDraft(recoveryId) === previousRecovery
        && await persistAndroidRecoveryDraft(sourceUri, document.markdown)
      if (!isCurrent(snapshot)) return { snapshot, kind: 'superseded' }
      options.status.value = options.getAndroidSaveFailureMessage(result.error, recovered)
      options.fileSaveIssue.value = { kind: result.kind, recovered, reason: options.getAndroidDocumentUserMessage(result.error) }
      return { snapshot, kind: result.kind, recovered }
    }

    options.documentState.value = result.savedDocument
    updateRecentDocument(sourceUri, document.markdown, result.savedAt)
    // A successful original write covers only the recovery present when it began.
    if (confirmedRecovery && committedDraft(recoveryId) === confirmedRecovery) {
      await removeStoredDraft(recoveryId)
      if (!isCurrent(snapshot)) return { snapshot, kind: 'superseded' }
    }
    options.status.value = 'Saved'
    return { snapshot, kind: 'saved' }
  }

  async function saveSnapshot(snapshot: DocumentSnapshot): Promise<DocumentSaveResult> {
    if (!isCurrent(snapshot)) return { snapshot, kind: 'superseded' }
    const { document } = snapshot
    const local = document.autosaveTarget === 'local-draft'
    const key = local ? `draft:${document.id}` : `file:${document.sourceUri}`
    let pending = active.get(key)
    while (pending) {
      if (sameRevision(snapshot, pending.snapshot)) return pending.result
      options.status.value = 'Waiting to save'
      await pending.result
      if (!isCurrent(snapshot)) return { snapshot, kind: 'superseded' }
      pending = active.get(key)
    }

    if (local) options.clearDraftSaveTimer()
    else options.clearAndroidDocumentSaveTimer()
    const result = local ? writeDraft(snapshot) : writeAndroid(snapshot)
    active.set(key, { snapshot, result })
    try {
      const outcome = await result
      if (outcome.kind === 'superseded' && !local && snapshot.session === options.getSessionId()
        && document.sourceUri === options.documentState.value.sourceUri
        && options.documentState.value.isDirty && options.currentAndroidDocumentCanWrite.value) {
        options.scheduleAndroidDocumentSave()
      }
      return outcome
    } finally {
      active.delete(key)
    }
  }

  async function saveDraft() {
    const snapshot = captureCurrentDocument()
    if (!snapshot || snapshot.document.autosaveTarget !== 'local-draft') return true
    return isSaved(await saveSnapshot(snapshot))
  }

  async function saveAndroidDocument() {
    const snapshot = captureCurrentDocument()
    if (!snapshot || snapshot.document.autosaveTarget !== 'android-document') return true
    return isSaved(await saveSnapshot(snapshot))
  }

  async function saveLocalDraftToAndroidDocument(
    saveOptions: { returnHomeAfterSave?: boolean } = {},
  ) {
    const snapshot = captureCurrentDocument()
    options.closeEditorMenu()

    if (
      !snapshot
      || !options.isLocalDraftDocument()
      || options.savingLocalDraftToAndroid.value
    ) {
      return false
    }

    options.savingLocalDraftToAndroid.value = true
    options.onSaveAsStatus('')
    try {
      const save = await saveSnapshot(snapshot)
      if (!canAdopt(snapshot)) return false
      if (save.kind === 'empty') {
        options.status.value = 'Ready'
        return false
      }
      const savedLocally = isSaved(save)
      const draftDocument = options.documentState.value
      const local = committedDraft(draftDocument.id)

      const reopenPromptOnCancel
        = options.draftExitPromptOpen.value && saveOptions.returnHomeAfterSave === true
      options.draftExitPromptOpen.value = false
      options.status.value = 'Choose a location'

      const result = await saveLocalDraftToAndroidDocumentWorkflow({
        draftDocument,
        returnHomeAfterSave: saveOptions.returnHomeAfterSave === true,
        reopenPromptOnCancel,
        transientAccessMessage: options.getTransientAndroidSaveMessage(savedLocally && Boolean(local)),
        createAndroidMarkdownDocument: options.createAndroidMarkdownDocument,
        getAndroidDocumentUserMessage: options.getAndroidDocumentUserMessage,
        markdownSaveSettings: options.markdownSaveSettings.value,
        logger: options.documentLogger,
      })

      if (!canAdopt(snapshot)) return false

      if (result.kind === 'canceled') {
        options.status.value = !options.canPersistLocalDrafts() ? 'Edited'
          : savedLocally ? result.status : 'Autosave failed'
        if (reopenPromptOnCancel) {
          options.draftExitPromptOpen.value = true
        }
        return false
      }

      if (result.kind === 'transient') {
        options.status.value = result.status
        if (!savedLocally) options.onSaveAsStatus(result.status)
        options.homeNotice.value = result.homeNotice
        options.currentAndroidDocumentCanWrite.value = false
        if (result.closeEditorToHome && savedLocally) {
          options.closeEditorToHome()
        }
        return false
      }

      if (result.kind === 'saved') {
        if (savedLocally && local && committedDraft(result.removeLocalDraftId) === local) {
          await removeStoredDraft(result.removeLocalDraftId)
        }
        if (!canAdopt(snapshot)) return false
        options.rememberAndroidDocument(result.createdDocument)
        options.currentAndroidDocumentCanWrite.value = result.canWrite
        options.promptLocalDraftSaveOnExit.value = false
        options.documentState.value = result.savedDocument
        options.status.value = options.getAndroidEditorStatus()
        if (result.closeEditorToHome) {
          options.closeEditorToHome()
        }
        return true
      }

      options.status.value = result.status
      if (!savedLocally || result.reopenPrompt) options.onSaveAsStatus(result.status)
      if (result.reopenPrompt) {
        options.draftExitPromptOpen.value = true
      }
      return false
    } finally {
      options.savingLocalDraftToAndroid.value = false
    }
  }

  async function saveAndroidDocumentCopy(saveOptions: { returnHomeAfterSave?: boolean } = {}) {
    const snapshot = captureCurrentDocument()
    options.closeEditorMenu()

    if (
      !snapshot
      || !options.canSaveAndroidDocumentCopy()
      || options.savingAndroidDocumentCopy.value
    ) {
      return false
    }

    const copySourceDocument = snapshot.document
    const originalSourceUri = copySourceDocument.sourceUri
    const previousRecovery = originalSourceUri && currentDraft(getAndroidRecoveryDraftId(originalSourceUri))
    options.savingAndroidDocumentCopy.value = true
    options.onSaveAsStatus('')
    options.status.value = 'Choose a location'

    try {
      const result = await saveAndroidDocumentCopyWorkflow({
        copySourceDocument,
        originalSourceUri,
        reservedDisplayNames: options.androidRecentDocuments.value.map(
          document => document.displayName,
        ),
        returnHomeAfterSave: saveOptions.returnHomeAfterSave === true,
        transientAccessMessage: options.getTransientAndroidSaveMessage(false),
        createAndroidMarkdownDocument: options.createAndroidMarkdownDocument,
        getAndroidDocumentUserMessage: options.getAndroidDocumentUserMessage,
        markdownSaveSettings: options.markdownSaveSettings.value,
        logger: options.documentLogger,
      })

      if (!canAdopt(snapshot)) return false
      if (result.kind === 'canceled') {
        options.status.value = options.getAndroidEditorStatus()
        return false
      }

      if (result.kind === 'saved') {
        options.rememberAndroidDocument(result.createdDocument)
        options.currentAndroidDocumentCanWrite.value = result.canWrite
        options.promptLocalDraftSaveOnExit.value = false
        options.documentState.value = result.savedDocument
        options.status.value = options.getAndroidEditorStatus()
        options.androidExitPromptOpen.value = false
        if (!result.closeEditorToHome) options.onSaveAsStatus('Editing the saved copy')
        if (result.closeEditorToHome) {
          options.closeEditorToHome()
        }
        return true
      }

      let recovered = false
      const draft = result.recoveryDraft
      if (draft && options.documentState.value.isDirty) {
        const id = getAndroidRecoveryDraftId(draft.sourceUri)
        recovered = currentDraft(id) === previousRecovery
          ? await persistAndroidRecoveryDraft(draft.sourceUri, draft.markdown)
          : committedDraft(id)?.markdown === draft.markdown
        if (!isCurrent(snapshot)) return false
        // The copy may have retried recovery after the original write failed.
        const issue = options.fileSaveIssue.value
        if (issue) options.fileSaveIssue.value = { ...issue, recovered }
        else if (!options.currentAndroidDocumentCanWrite.value) {
          options.fileSaveIssue.value = { kind: 'read-only', recovered, reason: 'This file is read-only.' }
        }
      }
      options.status.value = options.getAndroidEditorStatus()
      options.onSaveAsStatus(result.kind === 'transient'
        ? options.getTransientAndroidSaveMessage(recovered) : result.status)
      return false
    } finally {
      options.savingAndroidDocumentCopy.value = false
    }
  }

  async function flushCurrentDocument(reason: string) {
    if (options.currentScreen.value !== 'editor') return
    options.appLogger.info('flush current editor document', { reason })
    await saveBeforeLeaving(
      () => options.currentScreen.value === 'editor',
      captureCurrentDocument,
      async snapshot => isSaved(await saveSnapshot(snapshot)),
    )
  }

  return {
    captureCurrentDocument,
    isCurrent,
    saveSnapshot,
    persistAndroidRecoveryDraft,
    removeStoredDraft,
    removeAndroidRecoveryDraft,
    saveDraft,
    saveAndroidDocument,
    saveLocalDraftToAndroidDocument,
    saveAndroidDocumentCopy,
    flushCurrentDocument,
  }
}
