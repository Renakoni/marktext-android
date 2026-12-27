import type { Ref } from 'vue'
import {
  createSaveAndroidDocumentWorkflowStart,
  saveAndroidDocumentWorkflow,
} from '../android-documents/saveAndroidDocumentWorkflow'
import { saveAndroidDocumentCopyWorkflow } from '../android-documents/saveAndroidDocumentCopyWorkflow'
import { saveLocalDraftToAndroidDocumentWorkflow } from '../android-documents/saveLocalDraftToAndroidDocumentWorkflow'
import { shareAndroidMarkdownDocumentWorkflow } from '../android-documents/shareAndroidMarkdownDocumentWorkflow'
import { exportAndroidPdfWorkflow, type ExportAndroidPdfWorkflowOptions } from '../android-documents/exportAndroidPdfWorkflow'
import {
  createAndroidRecoveryDraft,
  getAndroidRecoveryDraftId,
} from '../android-documents/androidRecoveryDrafts'
import { markSavedAndroidRecentDocument } from '../android-documents/androidRecentDocuments'
import type { ImageSharingSettings } from '../android-documents/imageSharingSettings'
import { createLocalDraftAutosaveResult } from '../local-drafts/localDraftAutosave'
import type { MarkdownSaveSettings } from '../settings/advancedSettings'
import type {
  AndroidPdfExportResult,
  AndroidShareOptions,
  AndroidShareResult,
  OpenedAndroidDocument,
} from '../../lib/androidDocuments'
import type { AppScreen } from '../../lib/appExitDecisions'
import {
  markDocumentSaveFailed,
  type MarkdownDocumentState,
} from '../../lib/documentState'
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

export interface CurrentDocumentPersistenceOptions {
  // App-owned state the persistence flows read and write.
  currentScreen: Ref<AppScreen>
  documentState: Ref<MarkdownDocumentState>
  status: Ref<string>
  homeNotice: Ref<string | null>
  localDrafts: Ref<LocalDraftRecord[]>
  androidRecentDocuments: Ref<RecentDocumentRecord[]>
  currentAndroidDocumentCanWrite: Ref<boolean>
  promptLocalDraftSaveOnExit: Ref<boolean>
  draftExitPromptOpen: Ref<boolean>
  androidExitPromptOpen: Ref<boolean>
  savingLocalDraftToAndroid: Ref<boolean>
  savingAndroidDocumentCopy: Ref<boolean>
  sharingCurrentDocument: Ref<boolean>
  exportingPdfDocument: Ref<boolean>
  // Editor access and chrome, owned by App.
  getSessionId: () => symbol | null
  hasEditor: () => boolean
  getEditorMarkdownSnapshot: (flushPending?: boolean) => string
  syncDocumentFromEditor: (markDirty: boolean, flushPending: boolean) => MarkdownDocumentState
  closeEditorMenu: () => void
  closeEditorToHome: () => void
  // Predicates and presentation helpers that stay with App state.
  isLocalDraftDocument: () => boolean
  canSaveAndroidDocumentCopy: () => boolean
  canShareCurrentDocument: () => boolean
  canPersistLocalDrafts: () => boolean
  canPersistAndroidRecoveryDrafts: () => boolean
  getTransientAndroidSaveMessage: () => string
  getAndroidEditorStatus: () => string
  getDraftLogStats: () => { characters: number, words: number, lines: number }
  // Store persistence and recents bookkeeping owned by App.
  persistLocalDrafts: (drafts: LocalDraftRecord[]) => void | Promise<void>
  persistAndroidRecentDocuments: (records: RecentDocumentRecord[]) => void
  rememberAndroidDocument: (document: OpenedAndroidDocument) => void
  // Autosave scheduler handles.
  clearDraftSaveTimer: () => void
  clearAndroidDocumentSaveTimer: () => void
  scheduleAndroidDocumentSave: () => void
  // Native adapters.
  writeAndroidMarkdownDocument: WriteAndroidMarkdownDocument
  createAndroidMarkdownDocument: CreateAndroidMarkdownDocument
  shareAndroidMarkdownDocument: (
    markdown: string,
    suggestedName: string,
    options: AndroidShareOptions,
  ) => Promise<AndroidShareResult>
  capturePdfRenderer: () => ExportAndroidPdfWorkflowOptions['renderPdfExportHtml']
  exportAndroidMarkdownPdf: (
    html: string,
    suggestedName: string,
  ) => Promise<AndroidPdfExportResult>
  getPdfTextDirection: () => 'ltr' | 'rtl'
  getAndroidDocumentUserMessage: (error: unknown) => string
  // Settings and messages.
  markdownSaveSettings: Ref<MarkdownSaveSettings>
  imageSharingSettings: Ref<ImageSharingSettings>
  androidSaveRecoveryMessage: string
  appLogger: PersistenceLogger
  documentLogger: PersistenceLogger
  draftLogger: PersistenceLogger
}

export interface CurrentDocumentPersistence {
  /** Returns whether the recovery draft was durably written to storage. */
  persistAndroidRecoveryDraft(sourceUri: string, markdown: string): Promise<boolean>
  removeStoredDraft(id: string): Promise<boolean>
  removeAndroidRecoveryDraft(sourceUri: string): Promise<boolean>
  /**
   * Returns whether the current local-draft content is durably safe: true when
   * it was persisted or there was nothing to persist, false when there was
   * content that could not be kept (drafts disabled, or a storage failure).
   */
  saveDraft(): Promise<boolean>
  saveAndroidDocument(options?: SaveAndroidDocumentOptions): Promise<boolean>
  saveLocalDraftToAndroidDocument(options?: { returnHomeAfterSave?: boolean }): Promise<boolean>
  saveAndroidDocumentCopy(options?: { returnHomeAfterSave?: boolean }): Promise<boolean>
  shareCurrentMarkdownDocument(): Promise<boolean>
  exportCurrentDocumentPdf(): Promise<boolean>
  flushCurrentDocument(reason: string): Promise<void>
}

export interface SaveAndroidDocumentOptions {
  /** Wait for a coalesced save and then retry with the current editor snapshot. */
  waitForPendingSave?: boolean
  /** Let a caller that owns a fresher snapshot defer recovery persistence. */
  persistRecoveryDraftOnFailure?: boolean
}

/**
 * Orchestrates every way the current editor document is persisted or exported:
 * local-draft autosave, Android document save with in-flight coalescing,
 * draft-to-device save, save-a-copy, sharing, lifecycle flushes, and the
 * recovery-draft and recents bookkeeping around them. The save/share workflows
 * and document-state transitions are reused unchanged.
 */
export function createCurrentDocumentPersistence(
  options: CurrentDocumentPersistenceOptions,
): CurrentDocumentPersistence {
  let activeAndroidSave: Promise<boolean> | null = null
  let androidSaveRequestedAfterCurrent: symbol | null = null

  // A picker, the device write or IndexedDB cleanup can finish after another
  // edit or document switch. Only the saved snapshot can be closed or replaced.
  function isCurrent(session: symbol | null, snapshot: MarkdownDocumentState) {
    const current = options.documentState.value
    return session !== null && options.getSessionId() === session && current.id === snapshot.id
      && current.sourceUri === snapshot.sourceUri && current.markdown === snapshot.markdown
  }

  async function persistAndroidRecoveryDraft(sourceUri: string, markdown: string) {
    if (!options.canPersistAndroidRecoveryDrafts()) {
      options.documentLogger.warn('skip Android recovery draft because recovery drafts are disabled', {
        sourceUri,
        characters: markdown.length,
      })
      return false
    }

    const recoveryDraft = createAndroidRecoveryDraft(sourceUri, markdown, new Date().toISOString())
    if (!recoveryDraft) {
      return false
    }

    try {
      await options.persistLocalDrafts(upsertLocalDraft(options.localDrafts.value, recoveryDraft))
    } catch (error) {
      options.draftLogger.error('failed to persist Android recovery draft', { sourceUri, error })
      return false
    }

    options.draftLogger.warn('kept Android document edits as a local recovery draft', {
      sourceUri,
      characters: markdown.length,
    })
    return true
  }

  async function removeStoredDraft(id: string) {
    const session = options.getSessionId()
    if (!options.localDrafts.value.some(draft => draft.id === id)) return true
    try {
      await options.persistLocalDrafts(removeLocalDraft(options.localDrafts.value, id))
      return true
    } catch (error) {
      // The device write may already have succeeded. Keep the local copy.
      options.draftLogger.error('failed to remove local draft', error)
      if (options.getSessionId() !== session) return false
      options.homeNotice.value = 'Could not remove the local draft.'
      options.status.value = options.homeNotice.value
      return false
    }
  }

  function removeAndroidRecoveryDraft(sourceUri: string) {
    return removeStoredDraft(getAndroidRecoveryDraftId(sourceUri))
  }

  async function markAndroidRecentDocumentSaved(savedAt: string) {
    const sourceUri = options.documentState.value.sourceUri
    if (!sourceUri) {
      return
    }

    const nextDocuments = markSavedAndroidRecentDocument(
      options.androidRecentDocuments.value,
      sourceUri,
      {
        markdown: options.documentState.value.markdown,
        savedAt,
        canWrite: options.currentAndroidDocumentCanWrite.value,
      },
    )
    if (!nextDocuments) {
      options.documentLogger.warn('saved Android recent document not found', { sourceUri })
      return
    }

    options.persistAndroidRecentDocuments(nextDocuments)
    await removeAndroidRecoveryDraft(sourceUri)
  }

  async function saveDraft(markdown?: string) {
    options.clearDraftSaveTimer()

    const session = options.getSessionId()
    if (!session) return true

    if (options.documentState.value.autosaveTarget !== 'local-draft') {
      options.documentLogger.debug('skip local draft autosave for Android document', {
        id: options.documentState.value.id,
        sourceUri: options.documentState.value.sourceUri,
        autosaveState: options.documentState.value.autosaveState,
      })
      return true
    }

    const value = markdown ?? (options.hasEditor()
      ? options.getEditorMarkdownSnapshot(true)
      : options.documentState.value.markdown)

    if (!options.canPersistLocalDrafts()) {
      options.draftLogger.debug('skip local draft save because local drafts are disabled', {
        id: options.documentState.value.id,
      })
      // Nothing was persisted; the content is only safe if there is none to keep.
      return value.trim().length === 0
    }

    const localDraftAutosave = createLocalDraftAutosaveResult(
      options.documentState.value,
      value,
      options.localDrafts.value,
    )
    options.documentState.value = localDraftAutosave.savingDocument

    // Another keystroke or a document switch can land during IndexedDB I/O.
    const saving = options.documentState.value
    try {
      await options.persistLocalDrafts(localDraftAutosave.nextDrafts)
      if (options.getSessionId() !== session || options.documentState.value !== saving) return false
      options.documentState.value = localDraftAutosave.savedDocument
      options.status.value = localDraftAutosave.hasContent ? 'Autosaved locally' : 'Ready'
      options.draftLogger.debug('local draft saved', options.getDraftLogStats())
      return true
    } catch (error) {
      if (options.getSessionId() !== session || options.documentState.value !== saving) return false
      options.documentState.value = markDocumentSaveFailed(saving, error)
      options.status.value = 'Autosave failed'
      options.draftLogger.error('local draft save failed', error)
      return false
    }
  }

  async function saveAndroidDocument(saveOptions: SaveAndroidDocumentOptions = {}) {
    options.clearAndroidDocumentSaveTimer()

    const session = options.getSessionId()
    if (!session) return true

    const value = options.hasEditor()
      ? options.getEditorMarkdownSnapshot(true)
      : options.documentState.value.markdown
    const startResult = createSaveAndroidDocumentWorkflowStart({
      documentState: options.documentState.value,
      markdown: value,
      canWrite: options.currentAndroidDocumentCanWrite.value,
      markdownSaveSettings: options.markdownSaveSettings.value,
    })

    if (startResult.kind === 'not-android-document' || startResult.kind === 'clean') {
      return true
    }

    if (startResult.kind === 'missing-source') {
      options.status.value = startResult.status
      options.documentLogger.error('Android document save missing source URI', {
        id: startResult.documentId,
      })
      return false
    }

    if (startResult.kind === 'read-only') {
      options.status.value = startResult.status
      options.documentLogger.debug('skip Android document autosave without write access', {
        id: startResult.documentId,
        sourceUri: startResult.sourceUri,
      })
      return startResult.saved
    }

    if (activeAndroidSave) {
      if (saveOptions.waitForPendingSave) {
        await activeAndroidSave
        if (options.getSessionId() !== session) return false
        return saveAndroidDocument(saveOptions)
      }

      androidSaveRequestedAfterCurrent = session
      return false
    }

    options.documentState.value = startResult.request.savingDocument
    options.status.value = startResult.status

    const saveOperation = (async () => {
      const result = await saveAndroidDocumentWorkflow({
        request: startResult.request,
        getCurrentDocumentState: () => options.documentState.value,
        writeAndroidMarkdownDocument: options.writeAndroidMarkdownDocument,
        getAndroidDocumentUserMessage: options.getAndroidDocumentUserMessage,
        recoveryMessage: options.androidSaveRecoveryMessage,
        logger: options.documentLogger,
      })

      if (options.getSessionId() !== session) return false
      if (result.kind === 'saved') {
        options.documentState.value = result.savedDocument
        await markAndroidRecentDocumentSaved(result.savedAt)
        if (options.getSessionId() !== session) return false
        if (!isCurrent(session, result.savedDocument)) {
          androidSaveRequestedAfterCurrent = session
          return false
        }
        options.status.value = result.status
        return true
      }

      if (result.kind === 'changed-during-save') {
        androidSaveRequestedAfterCurrent = session
        return false
      }

      if (!isCurrent(session, startResult.request.savingDocument)) {
        androidSaveRequestedAfterCurrent = session
        return false
      }
      options.documentState.value = result.failedDocument
      const recoveryKept =
        saveOptions.persistRecoveryDraftOnFailure !== false
        && options.canPersistAndroidRecoveryDrafts()
        && await persistAndroidRecoveryDraft(result.recoveryDraft.sourceUri, result.recoveryDraft.markdown)
      if (!isCurrent(session, result.failedDocument)) return false
      options.status.value = recoveryKept
        ? result.status
        : options.getAndroidDocumentUserMessage(result.error)
      return false
    })()
    activeAndroidSave = saveOperation

    try {
      return await saveOperation
    } finally {
      if (activeAndroidSave === saveOperation) {
        activeAndroidSave = null
      }
      if (androidSaveRequestedAfterCurrent) {
        const requestedSession = androidSaveRequestedAfterCurrent
        androidSaveRequestedAfterCurrent = null
        if (
          options.getSessionId() === requestedSession
          && options.hasEditor()
          && options.documentState.value.autosaveTarget === 'android-document'
          && options.currentAndroidDocumentCanWrite.value
        ) {
          options.scheduleAndroidDocumentSave()
        }
      }
    }
  }

  async function saveLocalDraftToAndroidDocument(
    saveOptions: { returnHomeAfterSave?: boolean } = {},
  ) {
    const session = options.getSessionId()
    options.closeEditorMenu()

    if (
      !session
      || !options.isLocalDraftDocument()
      || options.savingLocalDraftToAndroid.value
    ) {
      return false
    }

    options.savingLocalDraftToAndroid.value = true
    try {
      const id = options.documentState.value.id
      const savedLocally = await saveDraft()
      if (session !== options.getSessionId() || options.documentState.value.id !== id || !options.isLocalDraftDocument()) return false
      const draftDocument = options.syncDocumentFromEditor(false, true)

      const reopenPromptOnCancel
        = options.draftExitPromptOpen.value && saveOptions.returnHomeAfterSave === true
      options.draftExitPromptOpen.value = false
      options.status.value = 'Choose a location'

      const result = await saveLocalDraftToAndroidDocumentWorkflow({
        draftDocument,
        returnHomeAfterSave: saveOptions.returnHomeAfterSave === true,
        reopenPromptOnCancel,
        transientAccessMessage: options.getTransientAndroidSaveMessage(),
        createAndroidMarkdownDocument: options.createAndroidMarkdownDocument,
        getAndroidDocumentUserMessage: options.getAndroidDocumentUserMessage,
        markdownSaveSettings: options.markdownSaveSettings.value,
        logger: options.documentLogger,
      })

      if (!isCurrent(session, draftDocument)) return false
      if (result.kind === 'empty') {
        options.status.value = result.status
        return false
      }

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
        options.homeNotice.value = result.homeNotice
        options.currentAndroidDocumentCanWrite.value = false
        if (result.closeEditorToHome) {
          options.closeEditorToHome()
        }
        return false
      }

      if (result.kind === 'saved') {
        await removeStoredDraft(result.removeLocalDraftId)
        if (!isCurrent(session, draftDocument)) return false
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

      options.documentState.value = result.failedDocument
      options.status.value = result.status
      if (result.reopenPrompt) {
        options.draftExitPromptOpen.value = true
      }
      return false
    } finally {
      options.savingLocalDraftToAndroid.value = false
    }
  }

  async function saveAndroidDocumentCopy(saveOptions: { returnHomeAfterSave?: boolean } = {}) {
    const session = options.getSessionId()
    options.closeEditorMenu()

    if (
      !session
      || !options.canSaveAndroidDocumentCopy()
      || options.savingAndroidDocumentCopy.value
    ) {
      return false
    }

    const originalSourceUri = options.documentState.value.sourceUri
    const copySourceDocument = options.syncDocumentFromEditor(
      options.documentState.value.isDirty,
      true,
    )

    options.savingAndroidDocumentCopy.value = true
    options.status.value = 'Choose a location'

    try {
      const result = await saveAndroidDocumentCopyWorkflow({
        copySourceDocument,
        originalSourceUri,
        reservedDisplayNames: options.androidRecentDocuments.value.map(
          document => document.displayName,
        ),
        returnHomeAfterSave: saveOptions.returnHomeAfterSave === true,
        transientAccessMessage: options.getTransientAndroidSaveMessage(),
        createAndroidMarkdownDocument: options.createAndroidMarkdownDocument,
        getAndroidDocumentUserMessage: options.getAndroidDocumentUserMessage,
        markdownSaveSettings: options.markdownSaveSettings.value,
        logger: options.documentLogger,
      })

      if (!isCurrent(session, copySourceDocument)) return false
      if (result.kind === 'canceled') {
        options.status.value = options.getAndroidEditorStatus()
        return false
      }

      if (result.kind === 'transient') {
        if (result.recoveryDraft && options.canPersistAndroidRecoveryDrafts()) {
          await persistAndroidRecoveryDraft(result.recoveryDraft.sourceUri, result.recoveryDraft.markdown)
          if (!isCurrent(session, copySourceDocument)) return false
        }
        options.status.value = result.status
        return false
      }

      if (result.kind === 'saved') {
        if (result.removeRecoveryDraftSourceUri) {
          await removeAndroidRecoveryDraft(result.removeRecoveryDraftSourceUri)
          if (!isCurrent(session, copySourceDocument)) return false
        }
        options.rememberAndroidDocument(result.createdDocument)
        options.currentAndroidDocumentCanWrite.value = result.canWrite
        options.promptLocalDraftSaveOnExit.value = false
        options.documentState.value = result.savedDocument
        options.status.value = options.getAndroidEditorStatus()
        options.androidExitPromptOpen.value = false
        if (result.closeEditorToHome) {
          options.closeEditorToHome()
        }
        return true
      }

      if (result.recoveryDraft && options.canPersistAndroidRecoveryDrafts()) {
        await persistAndroidRecoveryDraft(result.recoveryDraft.sourceUri, result.recoveryDraft.markdown)
        if (!isCurrent(session, copySourceDocument)) return false
      }
      options.documentState.value = result.failedDocument
      options.status.value = result.status
      return false
    } finally {
      options.savingAndroidDocumentCopy.value = false
    }
  }

  async function shareCurrentMarkdownDocument() {
    const session = options.getSessionId()
    options.closeEditorMenu()

    if (
      !options.hasEditor()
      || !options.canShareCurrentDocument()
      || options.sharingCurrentDocument.value
    ) {
      return false
    }

    const currentDocument = options.syncDocumentFromEditor(
      options.documentState.value.isDirty,
      true,
    )
    const imageSharingSettings = { ...options.imageSharingSettings.value }
    const markdownSaveSettings = { ...options.markdownSaveSettings.value }
    options.sharingCurrentDocument.value = true
    try {
      if (currentDocument.autosaveTarget === 'local-draft') {
        await saveDraft(currentDocument.markdown)
        if (!isCurrent(session, currentDocument)) return false
      }
      options.status.value = 'Sharing'
      const result = await shareAndroidMarkdownDocumentWorkflow({
        currentDocument,
        shareAndroidMarkdownDocument: options.shareAndroidMarkdownDocument,
        getAndroidDocumentUserMessage: options.getAndroidDocumentUserMessage,
        imageSharingSettings,
        markdownSaveSettings,
        logger: options.documentLogger,
      })

      if (isCurrent(session, currentDocument)) options.status.value = result.status
      return result.kind === 'shared'
    } finally {
      if (session === options.getSessionId()) options.sharingCurrentDocument.value = false
    }
  }

  async function exportCurrentDocumentPdf() {
    const session = options.getSessionId()
    options.closeEditorMenu()

    if (
      !options.hasEditor()
      || !options.canShareCurrentDocument()
      || options.exportingPdfDocument.value
    ) {
      return false
    }

    const currentDocument = options.syncDocumentFromEditor(
      options.documentState.value.isDirty,
      true,
    )
    const textDirection = options.getPdfTextDirection()
    const renderPdfExportHtml = options.capturePdfRenderer()
    options.exportingPdfDocument.value = true
    try {
      if (currentDocument.autosaveTarget === 'local-draft') {
        await saveDraft(currentDocument.markdown)
        if (!isCurrent(session, currentDocument)) return false
      }
      options.status.value = 'Exporting PDF'
      const result = await exportAndroidPdfWorkflow({
        currentDocument,
        textDirection,
        renderPdfExportHtml,
        exportAndroidMarkdownPdf: options.exportAndroidMarkdownPdf,
        getAndroidDocumentUserMessage: options.getAndroidDocumentUserMessage,
        logger: options.documentLogger,
      })

      if (isCurrent(session, currentDocument)) options.status.value = result.status
      return result.kind === 'exported'
    } finally {
      if (session === options.getSessionId()) options.exportingPdfDocument.value = false
    }
  }

  async function flushCurrentDocument(reason: string) {
    if (options.currentScreen.value !== 'editor' || !options.hasEditor()) {
      return
    }

    options.appLogger.info('flush current editor document', {
      reason,
      autosaveTarget: options.documentState.value.autosaveTarget,
      isDirty: options.documentState.value.isDirty,
      autosaveState: options.documentState.value.autosaveState,
    })

    if (options.documentState.value.autosaveTarget === 'android-document') {
      await saveAndroidDocument({ waitForPendingSave: true })
    } else {
      await saveDraft()
    }
  }

  return {
    persistAndroidRecoveryDraft,
    removeStoredDraft,
    removeAndroidRecoveryDraft,
    saveDraft,
    saveAndroidDocument,
    saveLocalDraftToAndroidDocument,
    saveAndroidDocumentCopy,
    shareCurrentMarkdownDocument,
    exportCurrentDocumentPdf,
    flushCurrentDocument,
  }
}
