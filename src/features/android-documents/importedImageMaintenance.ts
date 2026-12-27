import {
  cleanupImportedAndroidImages,
  collectMarkTextLocalImageFileNames,
  type ImportedAndroidImageCleanupResult,
} from '../../lib/androidImages'
import type { AndroidReadOptions } from '../../lib/androidDocuments'
import { parseCloudSourceUri } from '../../lib/cloudDocumentUris'
import { readCloudDocument } from '../../lib/cloudDocuments'
import { readImportedImageRegistryState } from './importedImageRegistry'
import { collectReferencedDocumentUris } from './documentGrantMaintenance'

interface MarkdownSource {
  markdown: string
}

interface CurrentDocumentSource extends MarkdownSource {
  sourceUri: string | null
}

interface RecentDocumentSource {
  sourceUri: string | null
}

interface ImportedImageMaintenanceOptions {
  currentDocument: CurrentDocumentSource
  localDrafts: readonly (MarkdownSource & { id: string })[]
  recentDocuments: readonly RecentDocumentSource[]
  referencesCurrent: () => boolean
  readRecentMarkdown: (sourceUri: string) => Promise<MarkdownSource>
  readRegistry?: typeof readImportedImageRegistryState
  cleanup?: (
    referencedFileNames: readonly string[],
    managedFileNames: readonly string[],
  ) => Promise<ImportedAndroidImageCleanupResult>
}

export class ImportedImageCleanupBlockedError extends Error {
  readonly code: 'RECENT_DOCUMENT_UNREADABLE' | 'REFERENCES_UNVERIFIED'
  readonly unreadableDocumentCount: number

  constructor(unreadableDocumentCount = 0) {
    super(unreadableDocumentCount ? 'Could not check every document' : 'Could not verify image references')
    this.name = 'ImportedImageCleanupBlockedError'
    this.code = unreadableDocumentCount ? 'RECENT_DOCUMENT_UNREADABLE' : 'REFERENCES_UNVERIFIED'
    this.unreadableDocumentCount = unreadableDocumentCount
  }
}

// Maintenance must not adopt a newer cloud version for the editor's next save.
export async function readCloudMarkdownForImageScan(uri: string, settings: AndroidReadOptions) {
  const cloud = parseCloudSourceUri(uri)
  if (!cloud) throw new Error('Invalid cloud document reference')
  return readCloudDocument(cloud.provider, cloud.fileId, settings)
}

export async function cleanupUnusedImportedImages(options: ImportedImageMaintenanceOptions) {
  if (!options.referencesCurrent()) throw new ImportedImageCleanupBlockedError()
  const readRegistry = options.readRegistry ?? readImportedImageRegistryState
  const initial = readRegistry()
  if (initial.status === 'missing') return null
  if (initial.status !== 'complete') throw new ImportedImageCleanupBlockedError()

  const referencedFileNames = new Set(initial.registry.protectedFileNames)
  function collectReferences(markdown: string) {
    for (const name of collectMarkTextLocalImageFileNames(markdown)) referencedFileNames.add(name)
  }
  collectReferences(options.currentDocument.markdown)
  for (const draft of options.localDrafts) collectReferences(draft.markdown)
  if (initial.registry.managedFileNames.every(name => referencedFileNames.has(name))) return null

  const registryKey = JSON.stringify(initial.registry)
  let unreadableDocumentCount = 0

  // Unsaved edits may already have removed the last image reference from
  // the editor while the provider still stores the previous version.
  for (const sourceUri of collectReferencedDocumentUris(options)) {
    try {
      collectReferences((await options.readRecentMarkdown(sourceUri)).markdown)
    } catch {
      unreadableDocumentCount += 1
    }
  }

  if (unreadableDocumentCount > 0) {
    throw new ImportedImageCleanupBlockedError(unreadableDocumentCount)
  }

  // Never decide the fate of a newly registered file using an earlier scan.
  const latest = readRegistry()
  if (!options.referencesCurrent() || latest.status !== 'complete'
    || JSON.stringify(latest.registry) !== registryKey) {
    throw new ImportedImageCleanupBlockedError()
  }
  const cleanup = options.cleanup ?? cleanupImportedAndroidImages
  return cleanup([...referencedFileNames], latest.registry.managedFileNames)
}
