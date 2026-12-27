import { getDocumentTitle } from '../../lib/documentState'
import { AndroidDocumentError, type RenamedAndroidDocument } from '../../lib/androidDocuments'
import { buildCloudSourceUri, isCloudSourceUri } from '../../lib/cloudDocumentUris'
import type { CloudRenameTarget } from '../../lib/cloudDocuments'
import type { RecentDocumentRecord } from '../../lib/recentDocuments'
import { renameRoutedCloudDocument, type RoutedDocument } from '../cloud-documents/cloudDocumentBridge'

interface WorkflowLogger {
  info(message: string, data?: unknown): void
  error(message: string, data?: unknown): void
}

export type RenameAndroidRecentDocumentResult =
  | { kind: 'superseded' }
  | {
      kind: 'renamed'
      previousId: string
      updatedRecord: RecentDocumentRecord
      /**
       * False when the provider migrated only a session-scoped grant to the
       * renamed URI. The file works until the app restarts, but callers must
       * not persist updatedRecord as a durable recent entry.
       */
      accessRetained: boolean
    }
  | {
      kind: 'failed'
      status: string
      error: unknown
    }

export type ReadDocumentForRename = (sourceUri: string, accountSession?: string) => Promise<RoutedDocument>

interface RenameAndroidRecentDocumentWorkflowOptions {
  record: RecentDocumentRecord
  newName: string
  cloudTarget?: CloudRenameTarget | null
  isCurrent?: () => boolean
  readAndroidMarkdownDocument: ReadDocumentForRename
  renameAndroidMarkdownDocument: (
    sourceUri: string,
    newName: string,
  ) => Promise<RenamedAndroidDocument>
  getAndroidDocumentUserMessage: (error: unknown) => string
  logger?: WorkflowLogger
}

export async function renameAndroidRecentDocumentWorkflow({
  record,
  newName,
  cloudTarget,
  isCurrent,
  readAndroidMarkdownDocument,
  renameAndroidMarkdownDocument,
  getAndroidDocumentUserMessage,
  logger,
}: RenameAndroidRecentDocumentWorkflowOptions): Promise<RenameAndroidRecentDocumentResult> {
  if (record.kind !== 'android-document' || !record.sourceUri) {
    const error = new Error('Only Android documents can be renamed on device')
    return { kind: 'failed', status: getAndroidDocumentUserMessage(error), error }
  }

  try {
    if (isCloudSourceUri(record.sourceUri) || cloudTarget) {
      if (!cloudTarget || !record.canWrite
        || buildCloudSourceUri(cloudTarget.provider, cloudTarget.fileId) !== record.sourceUri) {
        throw new AndroidDocumentError('CLOUD_PERMISSION_DENIED', 'Cloud rename is unavailable')
      }
    }

    // Read before the irreversible provider operation. The recent record does
    // not store Android document content, and title/display-name equality is
    // not enough to tell a same-named heading from a filename-derived title.
    const document = cloudTarget
      ? await readAndroidMarkdownDocument(record.sourceUri, cloudTarget.accountSession)
      : await readAndroidMarkdownDocument(record.sourceUri)
    if (isCurrent && !isCurrent()) return { kind: 'superseded' }
    const renamed = cloudTarget
      ? await renameRoutedCloudDocument(cloudTarget, newName, document)
      : await renameAndroidMarkdownDocument(record.sourceUri, newName)

    const updatedRecord: RecentDocumentRecord = {
      ...record,
      // Renaming can change the SAF document URI, and the record id embeds it.
      id: `android-document:${renamed.sourceUri}`,
      sourceUri: renamed.sourceUri,
      displayName: renamed.displayName,
      title: getDocumentTitle(document.markdown, renamed.displayName),
      providerName: renamed.providerName ?? record.providerName,
      pathHint: renamed.pathHint ?? renamed.displayName,
      canWrite: renamed.canWrite,
    }

    logger?.info('Renamed Android document', {
      persisted: renamed.persisted,
      uriChanged: renamed.sourceUri !== record.sourceUri,
    })

    return {
      kind: 'renamed',
      previousId: record.id,
      updatedRecord,
      accessRetained: renamed.persisted,
    }
  } catch (error) {
    logger?.error('Android document rename failed', error)

    return { kind: 'failed', status: getAndroidDocumentUserMessage(error), error }
  }
}
