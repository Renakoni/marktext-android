import {
  AndroidDocumentError,
  readAndroidMarkdownDocument,
  writeAndroidMarkdownDocument,
  type AndroidReadOptions,
  type AndroidWriteOptions,
  type OpenedAndroidDocument,
  type RenamedAndroidDocument,
  type SavedAndroidDocument,
} from '../../lib/androidDocuments'
import {
  createCloudDocument,
  readCloudDocument,
  renameCloudDocument,
  writeCloudDocument,
  type CloudDocumentContent,
  type CloudProviderId,
  type CloudRenameTarget,
} from '../../lib/cloudDocuments'
import { buildCloudSourceUri, parseCloudSourceUri } from '../../lib/cloudDocumentUris'

// Reading (including share/cleanup reads) never establishes a write baseline.
// Each accepted open or save-as owns a fresh object, even for the same URI.
export type RoutedDocument = OpenedAndroidDocument & { cloudETag?: string; cloudAccountSession?: string }
let activeVersion: Pick<RoutedDocument, 'sourceUri' | 'cloudETag' | 'cloudAccountSession' | 'canWrite'> | null = null

export function adoptCloudDocument(document: RoutedDocument | null) {
  if (!document || !parseCloudSourceUri(document.sourceUri)) {
    activeVersion = null
    return
  }
  const { sourceUri, cloudETag, cloudAccountSession, canWrite } = document
  activeVersion = { sourceUri, cloudETag, cloudAccountSession, canWrite }
}

const CLOUD_PROVIDER_LABELS: Record<CloudProviderId, string> = {
  onedrive: 'OneDrive',
  googledrive: 'Google Drive',
  webdav: 'WebDAV',
}

export function toOpenedDocumentFromCloud(
  provider: CloudProviderId,
  content: CloudDocumentContent,
): RoutedDocument {
  const sourceUri = buildCloudSourceUri(provider, content.fileId)
  return {
    cloudETag: content.eTag,
    cloudAccountSession: content.accountSession,
    canceled: false,
    sourceUri,
    displayName: content.displayName,
    providerName: content.providerName,
    pathHint: content.displayName,
    mimeType: 'text/markdown',
    markdown: content.markdown,
    encoding: content.encoding,
    hasEncodingBom: content.hasEncodingBom,
    canWrite: content.canWrite,
    // Token-backed access survives restarts the way a persisted SAF grant
    // does, which is what downstream `persisted` consumers actually gate on.
    persisted: true,
  }
}

/** Save-as returns a candidate. Adopt its initial version only after the target switches. */
export async function createRoutedCloudDocument(
  provider: CloudProviderId,
  parentId: string | null,
  name: string,
  markdown: string,
  options: { encoding: OpenedAndroidDocument['encoding']; writeBom: boolean; accountSession: string },
): Promise<RoutedDocument> {
  const created = await createCloudDocument(provider, {
    accountSession: options.accountSession,
    parentId: parentId ?? undefined,
    name,
    markdown,
    encoding: options.encoding,
    writeBom: options.writeBom,
  })
  if (!created.accountSession || created.accountSession !== options.accountSession) {
    throw new AndroidDocumentError('CLOUD_ACCOUNT_CHANGED', 'The cloud account changed')
  }
  const sourceUri = buildCloudSourceUri(provider, created.fileId)
  return {
    cloudETag: created.eTag,
    cloudAccountSession: created.accountSession,
    canceled: false,
    sourceUri,
    displayName: created.displayName,
    providerName: CLOUD_PROVIDER_LABELS[provider],
    pathHint: created.displayName,
    mimeType: 'text/markdown',
    markdown,
    encoding: options.encoding,
    hasEncodingBom: options.writeBom,
    canWrite: true,
    persisted: true,
  }
}

/**
 * Drop-in replacements for the SAF read/write functions: `cloud:` source
 * URIs route to the cloud plugin, everything else passes through. Injected
 * where App.vue previously injected the SAF functions, so the entire
 * document pipeline (autosave, recovery, recents) stays unchanged.
 */
export async function readRoutedMarkdownDocument(
  sourceUri: string,
  options: AndroidReadOptions = {},
  accountSession?: string,
): Promise<RoutedDocument> {
  const cloud = parseCloudSourceUri(sourceUri)
  if (!cloud) {
    return readAndroidMarkdownDocument(sourceUri, options)
  }

  const content = await readCloudDocument(cloud.provider, cloud.fileId, options, accountSession)
  return toOpenedDocumentFromCloud(cloud.provider, content)
}

export async function renameRoutedCloudDocument(
  target: CloudRenameTarget,
  newName: string,
  document: RoutedDocument,
): Promise<RenamedAndroidDocument> {
  const sourceUri = buildCloudSourceUri(target.provider, target.fileId)
  if (document.sourceUri !== sourceUri) {
    throw new AndroidDocumentError('DOCUMENT_RENAME_FAILED', 'The cloud item could not be verified')
  }
  const active = activeVersion?.sourceUri === sourceUri ? activeVersion : null
  for (const version of [document, active]) {
    if (!version) continue
    if (!version.canWrite) throw new AndroidDocumentError('CLOUD_PERMISSION_DENIED', 'Read-only item')
    if (version.cloudAccountSession !== target.accountSession) {
      throw new AndroidDocumentError('CLOUD_ACCOUNT_CHANGED', 'The cloud account changed')
    }
    if (!target.eTag || version.cloudETag !== target.eTag) {
      throw new AndroidDocumentError('CLOUD_DOCUMENT_CONFLICT', 'The cloud item changed')
    }
  }

  const renamed = await renameCloudDocument(target, newName)
  if (renamed.fileId !== target.fileId || renamed.accountSession !== target.accountSession || !renamed.displayName) {
    throw new AndroidDocumentError('DOCUMENT_RENAME_FAILED', 'The cloud item could not be verified')
  }
  // OneDrive changes the item ETag on a conditional metadata-only update.
  // A different Drive content revision would represent an unseen edit.
  if (target.provider === 'onedrive' && active && active === activeVersion && active.cloudETag === target.eTag) {
    active.cloudETag = renamed.eTag
  }
  return {
    sourceUri, displayName: renamed.displayName, pathHint: renamed.displayName,
    providerName: CLOUD_PROVIDER_LABELS[target.provider], persisted: true, canWrite: true,
  }
}

export async function writeRoutedMarkdownDocument(
  sourceUri: string,
  markdown: string,
  options: AndroidWriteOptions,
): Promise<SavedAndroidDocument> {
  const cloud = parseCloudSourceUri(sourceUri)
  if (!cloud) {
    return writeAndroidMarkdownDocument(sourceUri, markdown, options)
  }

  // Fail closed without a baseline ETag (for example after a recovery
  // reload dropped this module's state): an ETag-less PUT would silently
  // overwrite whatever changed remotely in the meantime. The save-failed
  // path keeps the content in a recovery draft; reopening re-reads the
  // document and re-establishes the ETag.
  const version = activeVersion
  if (!version || version.sourceUri !== sourceUri || !version.cloudETag?.trim()) {
    throw new AndroidDocumentError(
      'CLOUD_VERSION_MISSING',
      'This document must be reopened before it can be saved to the cloud',
    )
  }
  if (!version.canWrite) {
    throw new AndroidDocumentError('CLOUD_PERMISSION_DENIED', 'This cloud file is read-only')
  }
  if (!version.cloudAccountSession) {
    throw new AndroidDocumentError('CLOUD_ACCOUNT_CHANGED', 'Reopen this file using its cloud account')
  }

  const written = await writeCloudDocument(cloud.provider, cloud.fileId, markdown, {
    encoding: options.encoding,
    writeBom: options.writeBom,
    eTag: version.cloudETag,
    accountSession: version.cloudAccountSession,
  })
  if (written.accountSession !== version.cloudAccountSession || written.fileId !== cloud.fileId) {
    throw new AndroidDocumentError('CLOUD_ACCOUNT_CHANGED', 'The cloud target changed')
  }
  version.cloudETag = written.eTag
  return {
    sourceUri,
    displayName: written.displayName,
    providerName: CLOUD_PROVIDER_LABELS[cloud.provider],
    pathHint: written.displayName,
    mimeType: 'text/markdown',
    encoding: options.encoding,
    canWrite: true,
    persisted: true,
  }
}
