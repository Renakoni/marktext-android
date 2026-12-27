import type { Ref } from 'vue'
import { shareAndroidMarkdownDocumentWorkflow } from '../android-documents/shareAndroidMarkdownDocumentWorkflow'
import { exportAndroidPdfWorkflow, type ExportAndroidPdfWorkflowOptions } from '../android-documents/exportAndroidPdfWorkflow'
import type { ImageSharingSettings } from '../android-documents/imageSharingSettings'
import type { MarkdownSaveSettings } from '../settings/advancedSettings'
import type { DocumentSnapshot } from './documentSnapshot'
import type { CurrentDocumentPersistence } from './currentDocumentPersistence'

interface DocumentDeliveryOptions {
  captureCurrentDocument: CurrentDocumentPersistence['captureCurrentDocument']
  saveSnapshot: CurrentDocumentPersistence['saveSnapshot']
  isCurrent: (snapshot: DocumentSnapshot) => boolean
  getSessionId: () => symbol | null
  status: Ref<string>
  sharingCurrentDocument: Ref<boolean>
  exportingPdfDocument: Ref<boolean>
  closeEditorMenu: () => void
  canShareCurrentDocument: () => boolean
  imageSharingSettings: Ref<ImageSharingSettings>
  markdownSaveSettings: Ref<MarkdownSaveSettings>
  shareAndroidMarkdownDocument: Parameters<typeof shareAndroidMarkdownDocumentWorkflow>[0]['shareAndroidMarkdownDocument']
  capturePdfRenderer: () => ExportAndroidPdfWorkflowOptions['renderPdfExportHtml']
  exportAndroidMarkdownPdf: ExportAndroidPdfWorkflowOptions['exportAndroidMarkdownPdf']
  getPdfTextDirection: () => 'ltr' | 'rtl'
  getAndroidDocumentUserMessage: (error: unknown) => string
  documentLogger: ExportAndroidPdfWorkflowOptions['logger']
}

export function createDocumentDelivery(options: DocumentDeliveryOptions) {
  async function deliver(format: 'markdown' | 'pdf') {
    options.closeEditorMenu()
    const pdf = format === 'pdf'
    const busy = pdf ? options.exportingPdfDocument : options.sharingCurrentDocument
    if (busy.value || !options.canShareCurrentDocument()) return null
    const snapshot = options.captureCurrentDocument()
    if (!snapshot || snapshot.editorGeneration === null) return null

    // Both the content and the output settings belong to the initiating action.
    const common = {
      currentDocument: snapshot.document,
      getAndroidDocumentUserMessage: options.getAndroidDocumentUserMessage,
      logger: options.documentLogger,
    }
    const settings = pdf ? {
      textDirection: options.getPdfTextDirection(),
      renderPdfExportHtml: options.capturePdfRenderer(),
      exportAndroidMarkdownPdf: options.exportAndroidMarkdownPdf,
    } : {
      imageSharingSettings: { ...options.imageSharingSettings.value },
      markdownSaveSettings: { ...options.markdownSaveSettings.value },
      shareAndroidMarkdownDocument: options.shareAndroidMarkdownDocument,
    }

    busy.value = true
    try {
      const save = snapshot.document.autosaveTarget === 'local-draft'
        ? await options.saveSnapshot(snapshot)
        : null
      if (!options.isCurrent(snapshot)) return null
      const failed = save ? save.kind === 'failed' : snapshot.document.autosaveState === 'save-failed'
      if (!failed) options.status.value = pdf ? 'Exporting PDF' : 'Sharing'
      const result = settings.renderPdfExportHtml
        ? await exportAndroidPdfWorkflow({ ...common, ...settings })
        : await shareAndroidMarkdownDocumentWorkflow({ ...common, ...settings })
      if (options.isCurrent(snapshot) && (!failed || result.kind === 'failed')) {
        options.status.value = result.status
      }
      return result
    } finally {
      if (snapshot.session === options.getSessionId()) busy.value = false
    }
  }

  return {
    shareCurrentMarkdownDocument: () => deliver('markdown'),
    exportCurrentDocumentPdf: () => deliver('pdf'),
  }
}
