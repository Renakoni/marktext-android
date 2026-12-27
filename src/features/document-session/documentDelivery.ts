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
  deliveryStatus: Ref<string>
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
  let activePdf: AbortController | null = null

  function cancelCurrentPdfExport() {
    if (!activePdf) return
    activePdf.abort()
    activePdf = null
    options.exportingPdfDocument.value = false
    options.deliveryStatus.value = 'PDF export cancelled'
  }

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
    const controller = pdf ? new AbortController() : null
    const settings = controller ? {
      signal: controller.signal,
      textDirection: options.getPdfTextDirection(),
      renderPdfExportHtml: options.capturePdfRenderer(),
      exportAndroidMarkdownPdf: options.exportAndroidMarkdownPdf,
    } : {
      imageSharingSettings: { ...options.imageSharingSettings.value },
      markdownSaveSettings: { ...options.markdownSaveSettings.value },
      shareAndroidMarkdownDocument: options.shareAndroidMarkdownDocument,
    }

    const pendingStatus = pdf ? 'Exporting PDF' : 'Sharing'
    if (controller) activePdf = controller
    busy.value = true
    options.deliveryStatus.value = pendingStatus
    try {
      if (snapshot.document.autosaveTarget === 'local-draft') await options.saveSnapshot(snapshot)
      if (snapshot.session !== options.getSessionId()) return null
      if (!pdf && !options.isCurrent(snapshot)) return null
      const result = settings.renderPdfExportHtml
        ? await exportAndroidPdfWorkflow({ ...common, ...settings })
        : await shareAndroidMarkdownDocumentWorkflow({ ...common, ...settings })
      if (snapshot.session === options.getSessionId() && !controller?.signal.aborted
        && options.deliveryStatus.value === pendingStatus) {
        options.deliveryStatus.value = result.kind === 'exported' && result.status === 'Share sheet opened'
          ? 'PDF share sheet opened' : result.status
      }
      return result
    } finally {
      if (snapshot.session === options.getSessionId() && !controller?.signal.aborted) {
        busy.value = false
        if (options.deliveryStatus.value === pendingStatus) options.deliveryStatus.value = ''
      }
      if (controller === activePdf) activePdf = null
    }
  }

  return {
    shareCurrentMarkdownDocument: () => deliver('markdown'),
    exportCurrentDocumentPdf: () => deliver('pdf'),
    cancelCurrentPdfExport,
  }
}
