import {
  cleanupAndroidDocumentGrants,
  isAndroidDocumentAccessAvailable,
  type AndroidDocumentGrantCleanupResult,
} from '../../lib/androidDocuments'
import { isCloudSourceUri } from '../../lib/cloudDocumentUris'
import { readLegacyDraft } from '../../lib/documentStorage'
import { hasPendingEditorRecoveryHandoff } from '../editor/editorRecoveryHandoff'
import { getAndroidRecoverySourceUri } from './androidRecoveryDrafts'

export function hasPendingDocumentRecovery() {
  try {
    return hasPendingEditorRecoveryHandoff() || readLegacyDraft() !== null
  } catch {
    return true
  }
}

interface ReferencedDocumentSource {
  sourceUri: string | null
}

interface DocumentReferences {
  currentDocument: ReferencedDocumentSource
  recentDocuments: readonly ReferencedDocumentSource[]
  localDrafts: readonly { id: string }[]
}

export interface DocumentGrantSyncOptions extends DocumentReferences {
  referencesComplete: boolean
}

// Include hidden recovery drafts even when the original was removed from
// recents. The image scan also needs the on-disk versions of these files.
export function collectReferencedDocumentUris(options: DocumentReferences): string[] {
  const referenced = new Set<string>()
  if (options.currentDocument.sourceUri) {
    referenced.add(options.currentDocument.sourceUri)
  }
  for (const document of options.recentDocuments) {
    if (document.sourceUri) {
      referenced.add(document.sourceUri)
    }
  }
  for (const draft of options.localDrafts) {
    const sourceUri = getAndroidRecoverySourceUri(draft.id)
    if (sourceUri) referenced.add(sourceUri)
  }
  return [...referenced].sort()
}

interface DocumentGrantSyncDependencies {
  cleanup?: (referencedUris: readonly string[]) => Promise<AndroidDocumentGrantCleanupResult>
  isAvailable?: () => boolean
}

/**
 * Returns a sync function that pushes the referenced-URI set to the native
 * grant cleanup whenever it changes. The native side is idempotent and
 * conservative (it releases only settled, unreferenced document grants it
 * itself recorded), so the memo here is purely traffic suppression: recents
 * persist on every autosave tick, but the URI set only changes when a
 * document is opened, saved-as, or removed. A cleanup that failed — the
 * call rejected, OR it resolved with failedReleaseCount > 0 (the native
 * side restores those ledger entries and resolves) — must leave the memo
 * unset so the next invocation retries even with an unchanged set.
 */
export function createDocumentGrantSync(dependencies: DocumentGrantSyncDependencies = {}) {
  const cleanup = dependencies.cleanup ?? cleanupAndroidDocumentGrants
  const isAvailable = dependencies.isAvailable ?? isAndroidDocumentAccessAvailable
  let lastSync: { key: string } | null = null

  return async function syncDocumentGrants(
    options: DocumentGrantSyncOptions,
  ): Promise<AndroidDocumentGrantCleanupResult | null> {
    if (!isAvailable() || !options.referencesComplete) {
      lastSync = null
      return null
    }

    const referencedUris = collectReferencedDocumentUris(options).filter(uri => !isCloudSourceUri(uri))
    const key = JSON.stringify(referencedUris)
    if (key === lastSync?.key) return null

    // A URI change and its recents update can arrive in the same tick.
    const request = { key }
    lastSync = request
    let succeeded = false
    try {
      const result = await cleanup(referencedUris)
      succeeded = result.failedReleaseCount === 0
      return result
    } finally {
      if (!succeeded && lastSync === request) lastSync = null
    }
  }
}
