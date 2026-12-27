import {
  getSuggestedPdfFileName,
  type MarkdownDocumentState,
} from '../../lib/documentState'
import { getAndroidDocumentErrorCode, type AndroidPdfExportResult } from '../../lib/androidDocuments'

interface WorkflowLogger {
  info(message: string, data?: unknown): void
  error(message: string, data?: unknown): void
}

export type ExportAndroidPdfResult =
  | {
      kind: 'exported'
      status: 'Share sheet opened' | 'PDF created with missing images'
      exportResult: AndroidPdfExportResult
    }
  | { kind: 'cancelled'; status: 'PDF export cancelled' }
  | {
      kind: 'failed'
      status: string
      error: unknown
    }

export interface ExportAndroidPdfWorkflowOptions {
  currentDocument: MarkdownDocumentState
  signal?: AbortSignal
  textDirection: 'ltr' | 'rtl'
  renderPdfExportHtml: (options: {
    markdown: string
    title: string
    textDirection: 'ltr' | 'rtl'
  }) => Promise<string>
  exportAndroidMarkdownPdf: (
    html: string,
    suggestedName: string,
    signal?: AbortSignal,
  ) => Promise<AndroidPdfExportResult>
  getAndroidDocumentUserMessage: (error: unknown) => string
  logger?: WorkflowLogger
}

// Renders the current document to the self-contained export HTML, hands it to
// the native printer, and reports the outcome the same way the Markdown share
// workflow does. Rendering failures and native failures share one failure
// shape so the caller only needs the status text.
export async function exportAndroidPdfWorkflow({
  currentDocument,
  signal,
  textDirection,
  renderPdfExportHtml,
  exportAndroidMarkdownPdf,
  getAndroidDocumentUserMessage,
  logger,
}: ExportAndroidPdfWorkflowOptions): Promise<ExportAndroidPdfResult> {
  const suggestedName = getSuggestedPdfFileName(
    currentDocument.markdown,
    currentDocument.displayName,
  )

  const cancelled = { kind: 'cancelled', status: 'PDF export cancelled' } as const
  try {
    if (signal?.aborted) return cancelled
    const html = await renderPdfExportHtml({
      markdown: currentDocument.markdown,
      title: suggestedName.replace(/\.pdf$/i, ''),
      textDirection,
    })
    if (signal?.aborted) return cancelled
    const result = signal
      ? await exportAndroidMarkdownPdf(html, suggestedName, signal)
      : await exportAndroidMarkdownPdf(html, suggestedName)
    if (signal?.aborted) return cancelled
    logger?.info('Android PDF share sheet opened', {
      displayName: result.displayName,
      bytes: result.bytes,
      autosaveTarget: currentDocument.autosaveTarget,
    })

    return {
      kind: 'exported',
      status: result.hasMissingImages ? 'PDF created with missing images' : 'Share sheet opened',
      exportResult: result,
    }
  } catch (error) {
    if (signal?.aborted || getAndroidDocumentErrorCode(error) === 'PDF_EXPORT_CANCELLED') return cancelled
    logger?.error('Android PDF export failed', error)

    return {
      kind: 'failed',
      status: getAndroidDocumentUserMessage(error),
      error,
    }
  }
}
