import {
  getSuggestedMarkdownCopyFileName,
  prepareMarkdownForSave,
  type MarkdownDocumentState,
} from '../../lib/documentState'
import {
  createSavedDocumentStateFromAndroidDocument,
  type SavedAndroidDocumentStateSource,
} from '../document-session/documentSessionState'
import {
  DEFAULT_MARKDOWN_SAVE_SETTINGS,
  type MarkdownEncoding,
  type MarkdownSaveSettings,
} from '../settings/advancedSettings'
import type { OpenedAndroidDocument } from '../../lib/androidDocuments'

interface CanceledAndroidDocumentCreate {
  canceled: true
}

type AndroidDocumentCreateResult = OpenedAndroidDocument | CanceledAndroidDocumentCreate

interface WorkflowLogger {
  info(message: string, data?: unknown): void
  warn(message: string, data?: unknown): void
  error(message: string, data?: unknown): void
}

interface AndroidRecoveryDraftRequest {
  sourceUri: string
  markdown: string
}

export type SaveAndroidDocumentCopyResult =
  | {
      kind: 'canceled'
    }
  | {
      kind: 'transient'
      status: string
      createdDocument: OpenedAndroidDocument
      recoveryDraft: AndroidRecoveryDraftRequest | null
    }
  | {
      kind: 'saved'
      savedDocument: MarkdownDocumentState
      createdDocument: SavedAndroidDocumentStateSource
      canWrite: boolean
      closeEditorToHome: boolean
    }
  | {
      kind: 'failed'
      status: string
      recoveryDraft: AndroidRecoveryDraftRequest | null
      error: unknown
    }

interface SaveAndroidDocumentCopyWorkflowOptions {
  copySourceDocument: MarkdownDocumentState
  originalSourceUri: string | null
  reservedDisplayNames: string[]
  returnHomeAfterSave: boolean
  transientAccessMessage: string
  createAndroidMarkdownDocument: (
    markdown: string,
    suggestedName: string,
    options: { encoding: MarkdownEncoding; writeBom: boolean },
  ) => Promise<AndroidDocumentCreateResult>
  getAndroidDocumentUserMessage: (error: unknown) => string
  markdownSaveSettings?: MarkdownSaveSettings
  now?: () => string
  logger?: WorkflowLogger
}

function createRecoveryDraftRequest(
  originalSourceUri: string | null,
  copySourceDocument: MarkdownDocumentState,
): AndroidRecoveryDraftRequest | null {
  if (!originalSourceUri || !copySourceDocument.isDirty) {
    return null
  }

  return {
    sourceUri: originalSourceUri,
    markdown: copySourceDocument.markdown,
  }
}

export async function saveAndroidDocumentCopyWorkflow({
  copySourceDocument,
  originalSourceUri,
  reservedDisplayNames,
  returnHomeAfterSave,
  transientAccessMessage,
  createAndroidMarkdownDocument,
  getAndroidDocumentUserMessage,
  markdownSaveSettings = DEFAULT_MARKDOWN_SAVE_SETTINGS,
  now = () => new Date().toISOString(),
  logger,
}: SaveAndroidDocumentCopyWorkflowOptions): Promise<SaveAndroidDocumentCopyResult> {
  const markdownForSave = prepareMarkdownForSave(
    copySourceDocument.markdown,
    copySourceDocument,
    markdownSaveSettings,
  )
  const suggestedName = getSuggestedMarkdownCopyFileName(
    copySourceDocument.markdown,
    copySourceDocument.displayName,
    reservedDisplayNames,
  )

  try {
    const document = await createAndroidMarkdownDocument(markdownForSave, suggestedName, {
      encoding: markdownSaveSettings.encoding,
      writeBom: copySourceDocument.hasEncodingBom,
    })
    if (document.canceled) {
      logger?.info('Android document save copy canceled', {
        sourceUri: originalSourceUri,
      })
      return {
        kind: 'canceled',
      }
    }

    const createdDocument = {
      ...document,
      encoding: document.encoding ?? markdownSaveSettings.encoding,
      hasEncodingBom: document.hasEncodingBom ?? copySourceDocument.hasEncodingBom,
      markdown: copySourceDocument.markdown,
    }

    if (!document.persisted) {
      logger?.warn('saved Android document copy without persisted access', {
        originalSourceUri,
        displayName: document.displayName,
        sourceUri: document.sourceUri,
        characters: copySourceDocument.markdown.length,
      })

      return {
        kind: 'transient',
        status: transientAccessMessage,
        createdDocument,
        recoveryDraft: createRecoveryDraftRequest(originalSourceUri, copySourceDocument),
      }
    }

    const savedAt = now()
    logger?.info('Android document saved as copy', {
      originalSourceUri,
      displayName: document.displayName,
      sourceUri: document.sourceUri,
      characters: copySourceDocument.markdown.length,
    })

    return {
      kind: 'saved',
      savedDocument: createSavedDocumentStateFromAndroidDocument(
        createdDocument, savedAt,
        markdownSaveSettings.lineEnding === 'default' ? copySourceDocument.lineEnding : markdownSaveSettings.lineEnding,
      ),
      createdDocument,
      canWrite: document.canWrite,
      closeEditorToHome: returnHomeAfterSave,
    }
  } catch (error) {
    logger?.error('Android document save copy failed', {
      originalSourceUri,
      error,
    })

    return {
      kind: 'failed',
      status: getAndroidDocumentUserMessage(error),
      recoveryDraft: createRecoveryDraftRequest(originalSourceUri, copySourceDocument),
      error,
    }
  }
}
