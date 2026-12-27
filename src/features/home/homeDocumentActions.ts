import type { Ref } from 'vue'
import type { DocumentSelection } from './useDocumentSelection'
import { getAndroidRecoveryDraftId } from '../android-documents/androidRecoveryDrafts'
import {
  renameAndroidRecentDocumentWorkflow,
  type ReadDocumentForRename,
} from '../android-documents/renameRecentDocumentWorkflow'
import { shareRecentDocumentsWorkflow } from '../android-documents/shareRecentDocumentsWorkflow'
import type { ImageSharingSettings } from '../android-documents/imageSharingSettings'
import type { MarkdownSaveSettings } from '../settings/advancedSettings'
import type {
  AndroidShareDocumentPayload,
  AndroidShareOptions,
  AndroidShareResult,
  RenamedAndroidDocument,
} from '../../lib/androidDocuments'
import type { CloudRenameTarget } from '../../lib/cloudDocuments'
import { createUntitledDocument, getDocumentTitle, type MarkdownDocumentState } from '../../lib/documentState'
import { renameLocalDraft, type LocalDraftRecord } from '../../lib/localDrafts'
import type { DraftChange } from '../local-drafts/draftCommitQueue'
import {
  togglePinnedDocuments,
  type PinnedDocumentRecord,
} from '../../lib/pinnedDocuments'
import type { RecentDocumentListItem, RecentDocumentRecord } from '../../lib/recentDocuments'

interface ActionsLogger {
  info(message: string, context?: unknown): void
  warn(message: string, context?: unknown): void
  error(message: string, context?: unknown): void
}

export interface HomeDocumentActionsOptions {
  // Home list + selection state owned by App.
  documentItems: Ref<RecentDocumentListItem[]>
  selection: DocumentSelection
  homeNotice: Ref<string | null>
  canChangeDocumentIndexes: (includesAndroid: boolean) => boolean
  // Document stores and their persistence, owned by App.
  localDrafts: Ref<LocalDraftRecord[]>
  persistLocalDrafts: (change: DraftChange) => void | Promise<void>
  androidRecentDocuments: Ref<RecentDocumentRecord[]>
  persistAndroidRecentDocuments: (records: RecentDocumentRecord[]) => void
  pinnedDocuments: Ref<PinnedDocumentRecord[]>
  persistPinnedDocuments: (records: PinnedDocumentRecord[]) => void
  // Open editor session state: deletes and renames must not desync it.
  documentState: Ref<MarkdownDocumentState>
  getSessionId: () => symbol | null
  currentAndroidDocumentCanWrite: Ref<boolean>
  // Native adapters (settings-wrapped where the platform call needs them).
  readAndroidMarkdownDocument: ReadDocumentForRename
  shareAndroidMarkdownDocument: (
    markdown: string,
    suggestedName: string,
    options: AndroidShareOptions,
  ) => Promise<AndroidShareResult>
  shareAndroidMarkdownDocuments: (
    documents: AndroidShareDocumentPayload[],
    options: AndroidShareOptions,
  ) => Promise<AndroidShareResult>
  renameAndroidMarkdownDocument: (
    sourceUri: string,
    newName: string,
  ) => Promise<RenamedAndroidDocument>
  getAndroidDocumentUserMessage: (error: unknown) => string
  imageSharingSettings: Ref<ImageSharingSettings>
  markdownSaveSettings: Ref<MarkdownSaveSettings>
  renameTemporaryAccessMessage: string
  appLogger: ActionsLogger
  documentLogger: ActionsLogger
}

export interface HomeDocumentActions {
  pinSelectedDocuments(): void
  deleteSelectedDocuments(): Promise<void>
  shareSelectedDocuments(): Promise<void>
  renameSelectedDocument(id: string, name: string, cloudTarget?: CloudRenameTarget | null): Promise<void>
}

/**
 * Orchestrates the home selection-mode actions (pin, delete, share, rename)
 * over the App-owned stores. Rendering stays in the home components; storage
 * shapes and the share/rename workflows are reused unchanged.
 */
export function createHomeDocumentActions(options: HomeDocumentActionsOptions): HomeDocumentActions {
  const pendingRenames = new Set<string>()

  function getSelectedDocumentRecords() {
    const selectedIds = options.selection.selectedIds.value
    return options.documentItems.value.filter(record => selectedIds.has(record.id))
  }

  async function saveDrafts(change: DraftChange) {
    try {
      await options.persistLocalDrafts(change)
      return true
    } catch (error) {
      options.appLogger.error('failed to update local drafts', error)
      options.homeNotice.value = 'Autosave failed'
      return false
    }
  }

  function pinSelectedDocuments() {
    const selectedIds = [...options.selection.selectedIds.value]
    if (selectedIds.length === 0) {
      return
    }

    const includesAndroid = getSelectedDocumentRecords().some(record => record.kind === 'android-document')
    if (!options.canChangeDocumentIndexes(includesAndroid)) return
    options.persistPinnedDocuments(
      togglePinnedDocuments(options.pinnedDocuments.value, selectedIds, new Date().toISOString()),
    )
    options.appLogger.info('toggled home document pins', { count: selectedIds.length })
    options.selection.clear()
  }

  async function deleteSelectedDocuments() {
    const selectedRecords = getSelectedDocumentRecords()
    if (selectedRecords.length === 0) {
      return
    }

    const session = options.getSessionId()
    const selection = options.selection.selectedIds.value
    const draftIds = new Set<string>()
    const fileIds = new Set<string>()
    for (const record of selectedRecords) {
      if (record.kind === 'local-draft') draftIds.add(record.id)
      else if (record.kind === 'android-document') fileIds.add(record.id)
    }
    if (!options.canChangeDocumentIndexes(fileIds.size > 0)) return

    if (draftIds.size && !await saveDrafts(records => records.filter(draft => !draftIds.has(draft.id)))) return

    // An incoming Intent may have reopened the same file during the write.
    const sameSession = session === options.getSessionId()
    if (!sameSession) fileIds.delete(options.documentState.value.id)
    if (fileIds.size) {
      options.persistAndroidRecentDocuments(
        options.androidRecentDocuments.value.filter(record => !fileIds.has(record.id)),
      )
    }

    const removed = (id: string) => draftIds.has(id) || fileIds.has(id)
    const pins = options.pinnedDocuments.value
    const keptPins = pins.filter(pin => !removed(pin.id))
    if (keptPins.length !== pins.length) options.persistPinnedDocuments(keptPins)

    if (sameSession && removed(options.documentState.value.id)) {
      options.documentState.value = createUntitledDocument({ autosaveTarget: 'local-draft' })
      options.currentAndroidDocumentCanWrite.value = false
    }

    options.appLogger.info('deleted home documents', { drafts: draftIds.size, androidDocuments: fileIds.size })
    if (selection === options.selection.selectedIds.value) options.selection.clear()
  }

  async function shareSelectedDocuments() {
    const selectedRecords = getSelectedDocumentRecords()
    if (selectedRecords.length === 0) {
      return
    }

    const selection = options.selection.selectedIds.value
    const result = await shareRecentDocumentsWorkflow({
      documents: selectedRecords,
      readAndroidMarkdownDocument: options.readAndroidMarkdownDocument,
      shareAndroidMarkdownDocument: options.shareAndroidMarkdownDocument,
      shareAndroidMarkdownDocuments: options.shareAndroidMarkdownDocuments,
      getAndroidDocumentUserMessage: options.getAndroidDocumentUserMessage,
      imageSharingSettings: options.imageSharingSettings.value,
      markdownSaveSettings: options.markdownSaveSettings.value,
      logger: options.documentLogger,
    })

    if (selection !== options.selection.selectedIds.value) return
    if (result.kind === 'failed') {
      // Keep the selection so a transient failure can be retried as-is.
      options.homeNotice.value = result.status
      return
    }

    options.homeNotice.value = result.status === 'Share sheet opened' ? null : result.status
    options.selection.clear()
  }

  async function renameSelectedDocument(id: string, name: string, cloudTarget?: CloudRenameTarget | null) {
    const record = options.documentItems.value.find(item => item.id === id)
    if (!record) {
      options.appLogger.warn('rename target not found', { id })
      return
    }

    const session = options.getSessionId()
    const selection = options.selection.selectedIds.value
    const stillSelected = () => session === options.getSessionId() && selection === options.selection.selectedIds.value
    if (record.kind === 'local-draft') {
      if (!await saveDrafts(records => renameLocalDraft(records, id, name)) || !stillSelected()) return
      if (options.documentState.value.id === id) {
        // Keeps the new name flowing through the next autosave of an open session.
        options.documentState.value = { ...options.documentState.value, displayName: name.trim() }
      }
      options.appLogger.info('renamed local draft', { id })
      options.homeNotice.value = null
      options.selection.clear()
      return
    }

    if (pendingRenames.has(id) || selection.size !== 1 || !selection.has(id)
      || !options.canChangeDocumentIndexes(true)) return
    const recent = options.androidRecentDocuments.value.find(item => item.id === id)
    if (!recent) return
    const isCurrent = () => stillSelected() && options.androidRecentDocuments.value.includes(recent)
      && options.canChangeDocumentIndexes(true)
    pendingRenames.add(id)
    const result = await renameAndroidRecentDocumentWorkflow({
      record,
      newName: name,
      cloudTarget,
      isCurrent,
      readAndroidMarkdownDocument: options.readAndroidMarkdownDocument,
      renameAndroidMarkdownDocument: options.renameAndroidMarkdownDocument,
      getAndroidDocumentUserMessage: options.getAndroidDocumentUserMessage,
      logger: options.documentLogger,
    }).finally(() => pendingRenames.delete(id))

    if (result.kind === 'superseded') return
    if (result.kind === 'failed') {
      if (isCurrent()) options.homeNotice.value = result.status
      return
    }

    // A successful SAF rename can move the file. Keep its references valid
    // even if the user dismissed the selection after dispatch.
    if (cloudTarget ? !isCurrent() : !options.androidRecentDocuments.value.includes(recent)) return
    const remainingRecentDocuments = options.androidRecentDocuments.value.filter(
      item => item.id !== result.previousId,
    )
    options.persistAndroidRecentDocuments(
      result.accessRetained
        ? [result.updatedRecord, ...remainingRecentDocuments]
        : remainingRecentDocuments,
    )

    const next = result.updatedRecord
    const pinChanges = new Map<string, string | null>()
    if (!result.accessRetained) {
      pinChanges.set(id, null)
      pinChanges.set(next.id, null)
    } else if (id !== next.id) {
      pinChanges.set(id, next.id)
    }

    let recoverySaved = true
    if (record.sourceUri && next.sourceUri && record.sourceUri !== next.sourceUri) {
      const previousId = getAndroidRecoveryDraftId(record.sourceUri)
      const nextId = getAndroidRecoveryDraftId(next.sourceUri)
      // Two distinct recovery copies must never be normalized to one key.
      const drafts = options.localDrafts.value
      if (drafts.some(draft => draft.id === previousId) && !drafts.some(draft => draft.id === nextId)) {
        recoverySaved = await saveDrafts(records => {
          if (records !== drafts && records.some(draft => draft.id === nextId)) return records
          return records.map(draft => draft.id === previousId ? { ...draft, id: nextId } : draft)
        })
        if (recoverySaved && !options.localDrafts.value.some(draft => draft.id === previousId)) {
          pinChanges.set(previousId, nextId)
        }
      }
    }

    const pins = options.pinnedDocuments.value
    if (pinChanges.size && pins.some(pin => pinChanges.has(pin.id))) {
      options.persistPinnedDocuments(pins.flatMap(pin => {
        const newId = pinChanges.get(pin.id)
        return newId === null ? [] : newId ? { ...pin, id: newId } : pin
      }))
    }
    if (session !== options.getSessionId()) return
    if (options.documentState.value.id === result.previousId) {
      options.documentState.value = {
        ...options.documentState.value,
        id: next.id,
        sourceUri: next.sourceUri,
        displayName: next.displayName,
        title: getDocumentTitle(options.documentState.value.markdown, next.displayName),
      }
    }

    // The rename itself succeeded, but a session-scoped URI must not survive in
    // durable Recents. Tell the user how to restore the entry explicitly.
    if (recoverySaved) {
      options.homeNotice.value = result.accessRetained ? null : options.renameTemporaryAccessMessage
    }
    if (selection === options.selection.selectedIds.value) options.selection.clear()
  }

  return {
    pinSelectedDocuments,
    deleteSelectedDocuments,
    shareSelectedDocuments,
    renameSelectedDocument,
  }
}
