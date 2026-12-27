import { getAndroidDocumentErrorCode } from '../../lib/androidDocuments'
import {
  markDocumentSaved,
  markDocumentSaveFailed,
  markDocumentSaving,
  prepareMarkdownForSave,
  type MarkdownDocumentState,
} from '../../lib/documentState'
import {
  DEFAULT_MARKDOWN_SAVE_SETTINGS,
  type MarkdownEncoding,
  type MarkdownSaveSettings,
} from '../settings/advancedSettings'

export interface SaveAndroidDocumentWorkflowRequest {
  sourceUri: string
  savingDocument: MarkdownDocumentState
  markdownForSave: string
  encoding: MarkdownEncoding
  writeBom: boolean
}

export type SaveAndroidDocumentWorkflowStartResult =
  | { kind: 'not-android-document' }
  | { kind: 'clean' }
  | { kind: 'missing-source' }
  | { kind: 'read-only', sourceUri: string, saved: boolean }
  | { kind: 'ready', request: SaveAndroidDocumentWorkflowRequest }

export type SaveAndroidDocumentWorkflowResult =
  | { kind: 'saved', savedDocument: MarkdownDocumentState, savedAt: string }
  | { kind: 'failed' | 'conflict', failedDocument: MarkdownDocumentState, error: unknown }

interface CreateSaveAndroidDocumentWorkflowStartOptions {
  documentState: MarkdownDocumentState
  canWrite: boolean
  markdownSaveSettings?: MarkdownSaveSettings
}

interface SaveAndroidDocumentWorkflowOptions {
  request: SaveAndroidDocumentWorkflowRequest
  writeAndroidMarkdownDocument: (
    sourceUri: string,
    markdown: string,
    options: { encoding: MarkdownEncoding; writeBom: boolean },
  ) => Promise<unknown>
  now?: () => string
}

export function createSaveAndroidDocumentWorkflowStart({
  documentState,
  canWrite,
  markdownSaveSettings = DEFAULT_MARKDOWN_SAVE_SETTINGS,
}: CreateSaveAndroidDocumentWorkflowStartOptions): SaveAndroidDocumentWorkflowStartResult {
  if (documentState.autosaveTarget !== 'android-document') return { kind: 'not-android-document' }
  const { sourceUri } = documentState
  if (!sourceUri) return { kind: 'missing-source' }
  if (!canWrite) return { kind: 'read-only', sourceUri, saved: !documentState.isDirty }
  if (!documentState.isDirty && documentState.autosaveState !== 'save-failed') return { kind: 'clean' }

  return {
    kind: 'ready',
    request: {
      sourceUri,
      savingDocument: markDocumentSaving(documentState),
      markdownForSave: prepareMarkdownForSave(documentState.markdown, documentState, markdownSaveSettings),
      encoding: markdownSaveSettings.encoding,
      writeBom: documentState.hasEncodingBom,
    },
  }
}

// Report only the captured write. The session owner checks the revision before
// applying the result, attempting recovery or touching the recent index.
export async function saveAndroidDocumentWorkflow({
  request,
  writeAndroidMarkdownDocument,
  now = () => new Date().toISOString(),
}: SaveAndroidDocumentWorkflowOptions): Promise<SaveAndroidDocumentWorkflowResult> {
  try {
    await writeAndroidMarkdownDocument(request.sourceUri, request.markdownForSave, {
      encoding: request.encoding,
      writeBom: request.writeBom,
    })
  } catch (error) {
    return {
      kind: getAndroidDocumentErrorCode(error) === 'CLOUD_DOCUMENT_CONFLICT' ? 'conflict' : 'failed',
      failedDocument: markDocumentSaveFailed(request.savingDocument, error),
      error,
    }
  }

  const savedAt = now()
  return {
    kind: 'saved',
    savedDocument: markDocumentSaved(request.savingDocument, { now: savedAt }),
    savedAt,
  }
}
