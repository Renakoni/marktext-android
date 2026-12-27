import {
  getSuggestedMarkdownFileName,
  prepareMarkdownForSave,
  type MarkdownDocumentState,
} from '../../lib/documentState'
import type { AndroidShareOptions, AndroidShareResult } from '../../lib/androidDocuments'
import {
  getShareImageOptions,
  markdownShareStatus,
  type ImageSharingSettings,
} from './imageSharingSettings'
import {
  DEFAULT_MARKDOWN_SAVE_SETTINGS,
  type MarkdownSaveSettings,
} from '../settings/advancedSettings'

interface WorkflowLogger {
  info(message: string, data?: unknown): void
  error(message: string, data?: unknown): void
}

export type ShareAndroidMarkdownDocumentResult =
  | {
      kind: 'shared'
      status: ReturnType<typeof markdownShareStatus>
      shareResult: AndroidShareResult
    }
  | {
      kind: 'failed'
      status: string
      error: unknown
    }

interface ShareAndroidMarkdownDocumentWorkflowOptions {
  currentDocument: MarkdownDocumentState
  shareAndroidMarkdownDocument: (
    markdown: string,
    suggestedName: string,
    options: AndroidShareOptions,
  ) => Promise<AndroidShareResult>
  getAndroidDocumentUserMessage: (error: unknown) => string
  imageSharingSettings: Pick<ImageSharingSettings, 'shareImages' | 'shareLinkedImages'>
  markdownSaveSettings?: MarkdownSaveSettings
  logger?: WorkflowLogger
}

export async function shareAndroidMarkdownDocumentWorkflow({
  currentDocument,
  shareAndroidMarkdownDocument,
  getAndroidDocumentUserMessage,
  imageSharingSettings,
  markdownSaveSettings = DEFAULT_MARKDOWN_SAVE_SETTINGS,
  logger,
}: ShareAndroidMarkdownDocumentWorkflowOptions): Promise<ShareAndroidMarkdownDocumentResult> {
  const markdownForShare = prepareMarkdownForSave(currentDocument.markdown, currentDocument, markdownSaveSettings)
  const suggestedName = getSuggestedMarkdownFileName(
    currentDocument.markdown,
    currentDocument.displayName,
  )

  try {
    const result = await shareAndroidMarkdownDocument(markdownForShare, suggestedName, {
      ...getShareImageOptions(imageSharingSettings),
      encoding: markdownSaveSettings.encoding,
    })
    logger?.info('Android share sheet opened', {
      displayName: result.displayName,
      bytes: result.bytes,
      imageCount: result.imageCount,
      sharedFileCount: result.sharedFileCount,
      autosaveTarget: currentDocument.autosaveTarget,
    })

    return {
      kind: 'shared',
      status: markdownShareStatus(result),
      shareResult: result,
    }
  } catch (error) {
    logger?.error('Android share failed', error)

    return {
      kind: 'failed',
      status: getAndroidDocumentUserMessage(error),
      error,
    }
  }
}
