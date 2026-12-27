import type { Ref } from 'vue'
import {
  installAndroidDocumentIntentListeners,
  type AndroidDocumentIntentListeners,
} from './androidDocumentIntentListeners'
import {
  createAndroidDocumentOpenResult,
  createAndroidOpenWithDocumentEventAction,
  createAndroidShareDocumentEventAction,
  createImportedIncomingDocumentOpenResult,
  createSharedTextDocumentOpenResult,
  getIncomingDocumentPreservationAction,
  shouldKeepAndroidRecoveryAfterPreserveFailure,
  type AndroidIncomingDocumentAction,
} from './androidDocumentOpenWorkflow'
import type {
  AndroidOpenWithDocumentEvent,
  AndroidShareDocumentEvent,
  OpenedAndroidDocument,
} from '../../lib/androidDocuments'
import { saveBeforeLeaving, type DocumentOpenRequest } from '../document-session/documentSession'
import type { MarkdownDocumentState } from '../../lib/documentState'
import { upsertLocalDraft, type LocalDraftRecord } from '../../lib/localDrafts'
import type { SaveAndroidDocumentOptions } from '../document-session/currentDocumentPersistence'

interface OrchestrationLogger {
  info(message: string, context?: unknown): void
  warn(message: string, context?: unknown): void
  error(message: string, context?: unknown): void
}

type IncomingOpen = Exclude<AndroidIncomingDocumentAction, { kind: 'rejected' }>

export interface BlockedIncomingOpenRequest {
  /** Display name of the incoming document, for the confirmation copy. */
  incomingName: string
  /** Runs the deferred replacement once the user chooses to discard. */
  proceed: () => Promise<void>
}

export interface IncomingDocumentOrchestrationOptions {
  // App-owned state the incoming flows read and write.
  beginOpen: () => DocumentOpenRequest
  hasDocument: () => boolean
  isChoosingDestination: () => boolean
  documentState: Ref<MarkdownDocumentState>
  localDrafts: Ref<LocalDraftRecord[]>
  homeNotice: Ref<string | null>
  status: Ref<string>
  sharedTextImportedMessage: string
  incomingFileImportedMessage: string
  openWithTemporaryAccessMessage: string
  shareTemporaryAccessMessage: string
  // Marks imported images referenced by the incoming Markdown as protected
  // from cleanup: the external file keeps referencing them even after the
  // imported draft is deleted, so the protection registry — not the draft —
  // is what keeps them alive.
  protectIncomingDocumentImages: (document: OpenedAndroidDocument) => void
  saveAndroidDocument: (options?: SaveAndroidDocumentOptions) => Promise<boolean>
  saveDraft: () => boolean | Promise<boolean>
  syncDocumentFromEditor: (markDirty: boolean, flushPending: boolean) => void
  persistAndroidRecoveryDraft: (sourceUri: string, markdown: string) => boolean | Promise<boolean>
  canPersistLocalDrafts: () => boolean
  persistLocalDrafts: (drafts: LocalDraftRecord[]) => void | Promise<void>
  // Called instead of replacing the editor when preservation was blocked: keep
  // the current editor mounted and let the user keep editing or discard + open.
  confirmIncomingOpenAfterBlockedPreserve: (request: BlockedIncomingOpenRequest) => void
  getAndroidDocumentUserMessage: (error: unknown) => string
  appLogger: OrchestrationLogger
  documentLogger: OrchestrationLogger
}

export interface IncomingDocumentOrchestration {
  installListeners(): void
  removeListeners(): void
  handleOpenWithDocumentEvent(event: AndroidOpenWithDocumentEvent): Promise<void>
  handleShareDocumentEvent(event: AndroidShareDocumentEvent): Promise<void>
  /** Resume the incoming-open queue after the blocked prompt is answered. */
  resolveIncomingDecision(): Promise<void>
  resumeAfterSaveAs(): Promise<void>
}

/**
 * Orchestrates Android open-with/share intents: rejects bad events, preserves
 * the currently edited document, closes editor chrome, and routes the incoming
 * document through the shared open paths. Owns the intent-listener lifecycle.
 */
export function createIncomingDocumentOrchestration(
  options: IncomingDocumentOrchestrationOptions,
): IncomingDocumentOrchestration {
  let listeners: AndroidDocumentIntentListeners | null = null

  function prepareCandidate(action: IncomingOpen) {
    if (action.kind === 'open-shared-text') {
      return createSharedTextDocumentOpenResult(action.document, {
        sharedTextImportedMessage: options.sharedTextImportedMessage,
        logger: options.documentLogger,
      })
    }

    if (action.remember) {
      return createAndroidDocumentOpenResult(action.document, {
        source: action.source,
        logger: options.documentLogger,
      })
    }

    // Without a durable grant, the named draft is the only reopenable copy.
    options.protectIncomingDocumentImages(action.document)
    return createImportedIncomingDocumentOpenResult(action.document, {
      existingDrafts: options.localDrafts.value,
      canPersistLocalDrafts: options.canPersistLocalDrafts(),
      incomingFileImportedMessage: options.incomingFileImportedMessage,
      temporaryAccessMessage: action.source === 'open-with'
        ? options.openWithTemporaryAccessMessage
        : options.shareTemporaryAccessMessage,
      logger: options.documentLogger,
    })
  }

  function currentMarkdown() {
    if (options.hasDocument()) options.syncDocumentFromEditor(options.documentState.value.isDirty, true)
    return options.documentState.value.markdown
  }

  async function preserveCurrentDocument(request: DocumentOpenRequest): Promise<boolean> {
    const action = getIncomingDocumentPreservationAction({
      hasDocument: options.hasDocument(),
      autosaveTarget: options.documentState.value.autosaveTarget,
    })
    if (action.kind === 'none') return true

    const result = await saveBeforeLeaving(request.isCurrent, currentMarkdown, async () => {
      if (action.kind === 'save-local-draft') return options.saveDraft()
      const saved = await options.saveAndroidDocument({
        waitForPendingSave: true,
        persistRecoveryDraftOnFailure: false,
      })
      if (saved || !request.isCurrent()) return saved
      const { sourceUri } = options.documentState.value
      const markdown = currentMarkdown()
      if (!sourceUri || !shouldKeepAndroidRecoveryAfterPreserveFailure(saved, sourceUri, markdown)) {
        return false
      }
      return options.persistAndroidRecoveryDraft(sourceUri, markdown)
    })
    return result?.saved ?? false
  }

  // Incoming opens are serialized so two intents can never race or replace the
  // editor behind a pending prompt. Only one transaction runs at a time; while a
  // blocked prompt awaits the user's decision the editor is frozen, so newer
  // intents wait (latest-wins) instead of opening. `awaitingDecision` is cleared
  // by resolveIncomingDecision when the user keeps or discards.
  let transactionActive = false
  let awaitingDecision = false
  let queuedTransaction: IncomingOpen | null = null

  function scheduleIncomingTransaction(action: AndroidIncomingDocumentAction) {
    if (action.kind === 'rejected') {
      options.homeNotice.value = action.message
      options.status.value = action.message
      return Promise.resolve()
    }
    queuedTransaction = action
    return drainIncomingTransactions()
  }

  async function drainIncomingTransactions(): Promise<void> {
    if (transactionActive || awaitingDecision || options.isChoosingDestination()) {
      return
    }

    const next = queuedTransaction
    queuedTransaction = null
    if (!next) {
      return
    }

    transactionActive = true
    const request = options.beginOpen()
    try {
      await runIncomingTransaction(request, next)
    } catch (error) {
      if (request.isCurrent()) {
        const message = options.getAndroidDocumentUserMessage(error)
        options.homeNotice.value = message
        options.status.value = message
      }
      options.documentLogger.error('incoming Android document transaction failed', error)
    } finally {
      transactionActive = false
    }

    // A blocked transaction leaves awaitingDecision set and pauses the queue
    // until the user resolves it; otherwise keep draining any newer intent.
    if (!awaitingDecision) {
      await drainIncomingTransactions()
    }
  }

  // Runs one incoming open: replace the editor now when the current document is
  // preserved, or keep it mounted and ask (freezing the queue) when it is not.
  async function runIncomingTransaction(request: DocumentOpenRequest, action: IncomingOpen) {
    const incomingName = action.document.displayName
    const proceed = async () => {
      if (!request.isCurrent()) return
      const candidate = prepareCandidate(action)
      if ('localDraft' in candidate && candidate.localDraft && options.canPersistLocalDrafts()) {
        const before = currentMarkdown()
        await options.persistLocalDrafts(upsertLocalDraft(options.localDrafts.value, candidate.localDraft))
        if (!request.isCurrent()) return
        // The outgoing editor is still live during the import's IndexedDB write.
        if (before !== currentMarkdown() && !await preserveCurrentDocument(request)) {
          if (request.isCurrent()) {
            awaitingDecision = true
            options.confirmIncomingOpenAfterBlockedPreserve({
              incomingName, proceed: () => request.accept(candidate),
            })
          }
          return
        }
      }
      await request.accept(candidate)
    }

    const preserved = await preserveCurrentDocument(request)
    if (!request.isCurrent()) return
    if (!preserved) {
      awaitingDecision = true
      options.confirmIncomingOpenAfterBlockedPreserve({ incomingName, proceed })
      return
    }
    await proceed()
  }

  // Called by App once the user answers the blocked prompt (keep or discard);
  // resumes the queue so any intent that arrived while it was open is processed.
  function resolveIncomingDecision() {
    awaitingDecision = false
    return drainIncomingTransactions()
  }

  function handleOpenWithDocumentEvent(event: AndroidOpenWithDocumentEvent) {
    return scheduleIncomingTransaction(createAndroidOpenWithDocumentEventAction(event, {
      getAndroidDocumentUserMessage: options.getAndroidDocumentUserMessage,
      logger: options.documentLogger,
    }))
  }

  function handleShareDocumentEvent(event: AndroidShareDocumentEvent) {
    return scheduleIncomingTransaction(createAndroidShareDocumentEventAction(event, {
      getAndroidDocumentUserMessage: options.getAndroidDocumentUserMessage,
      logger: options.documentLogger,
    }))
  }

  function installListeners() {
    if (listeners) {
      return
    }

    listeners = installAndroidDocumentIntentListeners({
      onOpenWithDocument: (event) => {
        void handleOpenWithDocumentEvent(event)
      },
      onShareDocument: (event) => {
        void handleShareDocumentEvent(event)
      },
      logger: options.documentLogger,
    })
  }

  function removeListeners() {
    listeners?.remove()
    listeners = null
  }

  return {
    installListeners,
    removeListeners,
    handleOpenWithDocumentEvent,
    handleShareDocumentEvent,
    resolveIncomingDecision,
    resumeAfterSaveAs: drainIncomingTransactions,
  }
}
