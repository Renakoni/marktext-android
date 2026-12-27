import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core'
import { AndroidDocumentError, isAndroidDocumentAccessAvailable } from './androidDocuments'
import type { AndroidMarkdownSettings } from '../features/settings/advancedSettings'
import type { MarkdownEncoding } from '../features/settings/advancedSettings'

export type CloudProviderId = 'onedrive' | 'googledrive' | 'webdav'

export interface CloudAccountState {
  connected: boolean
  accountSession: string | null
  /** False while the OAuth client id is not configured in this build. */
  available: boolean
  accountName: string | null
}

export interface CloudFolderEntry {
  id: string
  name: string
  isFolder: boolean
  size: number
  lastModified: string
}

export interface CloudDocumentContent {
  accountSession: string
  fileId: string
  displayName: string
  markdown: string
  encoding: MarkdownEncoding
  hasEncodingBom: boolean
  eTag: string
  providerName: string
  canWrite: boolean
}

export interface CloudDocumentWriteResult {
  accountSession: string
  fileId: string
  displayName: string
  eTag: string
  lastModified: string
}

export interface CloudRenameTarget {
  provider: CloudProviderId
  accountSession: string
  fileId: string
  displayName: string
  eTag: string
}

/** Root creation needs sign-in only. The other modes invoke Google's picker. */
export type CloudPickMode = 'document' | 'folder' | 'root'

export interface CloudAuthEvent {
  provider: CloudProviderId
  requestId: string
  accountSession: string | null
  connected: boolean
  accountName: string | null
  /**
   * Files chosen in Google's in-flow picker (the authorization page hosts
   * the picker itself; the selection rides the OAuth redirect).
   */
  pickedFileIds?: string[]
  errorCode?: string
  message?: string
}

/**
 * Fired the moment a valid OAuth redirect is consumed, before the (slow)
 * token exchange: the UI locks into a "completing" state that a mere
 * app-visibility flip must not clear.
 */
export interface CloudAuthPendingEvent {
  provider: CloudProviderId
  requestId: string
}

interface CloudDocumentsPlugin {
  addListener(
    eventName: 'cloudAuthCompleted',
    listenerFunc: (event: CloudAuthEvent) => void,
  ): Promise<PluginListenerHandle>
  addListener(
    eventName: 'cloudAuthPending',
    listenerFunc: (event: CloudAuthPendingEvent) => void,
  ): Promise<PluginListenerHandle>
  getCloudAccountState(options: { provider: CloudProviderId }): Promise<CloudAccountState>
  connectCloudAccount(options: {
    provider: CloudProviderId
    requestId: string
    pickMode: CloudPickMode
  }): Promise<{ started: boolean }>
  cancelCloudAuth(options: {
    provider: CloudProviderId
    requestId: string
    onlyWaiting: boolean
  }): Promise<{ canceled: boolean }>
  disconnectCloudAccount(options: { provider: CloudProviderId; accountSession: string }): Promise<void>
  getCloudRenameTarget(options: {
    provider: CloudProviderId
    accountSession: string
    fileId: string
  }): Promise<Omit<CloudRenameTarget, 'provider'>>
  renameCloudDocument(options: {
    provider: CloudProviderId
    accountSession: string
    fileId: string
    eTag: string
    newName: string
  }): Promise<Omit<CloudRenameTarget, 'provider'>>
  listCloudFolder(options: {
    provider: CloudProviderId
    accountSession: string
    folderId?: string
  }): Promise<{ entries: CloudFolderEntry[] }>
  readCloudDocument(options: {
    provider: CloudProviderId
    accountSession: string
    fileId: string
    defaultEncoding?: string
    autoDetectEncoding?: boolean
  }): Promise<CloudDocumentContent>
  writeCloudDocument(options: {
    provider: CloudProviderId
    accountSession: string
    fileId: string
    markdown: string
    encoding?: string
    writeBom?: boolean
    eTag: string
  }): Promise<CloudDocumentWriteResult>
  createCloudDocument(options: {
    provider: CloudProviderId
    accountSession: string
    parentId?: string
    name: string
    markdown: string
    encoding?: string
    writeBom?: boolean
  }): Promise<CloudDocumentWriteResult>
}

const CloudDocuments = registerPlugin<CloudDocumentsPlugin>('CloudDocuments')

export function isCloudDocumentAccessAvailable() {
  return isAndroidDocumentAccessAvailable() && Capacitor.isPluginAvailable('CloudDocuments')
}

/** Wraps plugin rejections so existing error-code branching applies. */
async function wrapCloudErrors<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation()
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error) {
      const { code, message } = error as { code?: unknown; message?: unknown }
      throw new AndroidDocumentError(
        typeof code === 'string' ? code : 'UNKNOWN',
        typeof message === 'string' ? message : 'Cloud request failed',
      )
    }
    throw error
  }
}

export async function getCloudAccountState(provider: CloudProviderId) {
  return wrapCloudErrors(() => CloudDocuments.getCloudAccountState({ provider }))
}

export async function connectCloudAccount(
  provider: CloudProviderId,
  requestId: string,
  pickMode: CloudPickMode,
) {
  return wrapCloudErrors(() => CloudDocuments.connectCloudAccount({ provider, requestId, pickMode }))
}

export async function cancelCloudAuth(provider: CloudProviderId, requestId: string, onlyWaiting: boolean) {
  return wrapCloudErrors(() => CloudDocuments.cancelCloudAuth({ provider, requestId, onlyWaiting }))
}

export async function disconnectCloudAccount(provider: CloudProviderId, accountSession: string) {
  return wrapCloudErrors(() => CloudDocuments.disconnectCloudAccount({ provider, accountSession }))
}

export async function getCloudRenameTarget(provider: CloudProviderId, fileId: string) {
  if (provider === 'webdav' || !isCloudDocumentAccessAvailable()) return null
  const { accountSession, connected, available } = await getCloudAccountState(provider)
  if (!available) return null
  if (!connected || !accountSession) {
    throw new AndroidDocumentError('CLOUD_NOT_CONNECTED', 'Sign in to rename this file')
  }
  const item = await wrapCloudErrors(() =>
    CloudDocuments.getCloudRenameTarget({ provider, fileId, accountSession }),
  )
  if (item.fileId !== fileId || item.accountSession !== accountSession || !item.eTag) return null
  return { ...item, provider }
}

export async function renameCloudDocument(target: CloudRenameTarget, newName: string) {
  const { provider, accountSession, fileId, eTag } = target
  return wrapCloudErrors(() =>
    CloudDocuments.renameCloudDocument({ provider, accountSession, fileId, eTag, newName }),
  )
}

export async function listCloudFolder(provider: CloudProviderId, accountSession: string, folderId?: string) {
  const result = await wrapCloudErrors(() =>
    CloudDocuments.listCloudFolder({ provider, accountSession, folderId }),
  )
  return result.entries
}

export async function readCloudDocument(
  provider: CloudProviderId,
  fileId: string,
  settings?: Partial<AndroidMarkdownSettings>,
  selectedSession?: string,
) {
  // Recent documents and background reads have no folder/picker selection.
  const accountSession = selectedSession ?? (await getCloudAccountState(provider)).accountSession
  if (!accountSession) throw new AndroidDocumentError('CLOUD_NOT_CONNECTED', 'Sign in to read this file')
  return wrapCloudErrors(() =>
    CloudDocuments.readCloudDocument({
      provider,
      accountSession,
      fileId,
      defaultEncoding: settings?.defaultEncoding,
      autoDetectEncoding: settings?.autoDetectEncoding,
    }),
  )
}

export async function writeCloudDocument(
  provider: CloudProviderId,
  fileId: string,
  markdown: string,
  options: { encoding?: string; writeBom?: boolean; eTag: string; accountSession: string },
) {
  return wrapCloudErrors(() =>
    CloudDocuments.writeCloudDocument({
      provider,
      accountSession: options.accountSession,
      fileId,
      markdown,
      encoding: options.encoding,
      writeBom: options.writeBom,
      eTag: options.eTag,
    }),
  )
}

export async function createCloudDocument(
  provider: CloudProviderId,
  options: {
    accountSession: string
    parentId?: string
    name: string
    markdown: string
    encoding?: string
    writeBom?: boolean
  },
) {
  return wrapCloudErrors(() =>
    CloudDocuments.createCloudDocument({
      provider,
      accountSession: options.accountSession,
      parentId: options.parentId,
      name: options.name,
      markdown: options.markdown,
      encoding: options.encoding,
      writeBom: options.writeBom,
    }),
  )
}

export async function addCloudAuthListener(listener: (event: CloudAuthEvent) => void) {
  return CloudDocuments.addListener('cloudAuthCompleted', listener)
}

export async function addCloudAuthPendingListener(
  listener: (event: CloudAuthPendingEvent) => void,
) {
  return CloudDocuments.addListener('cloudAuthPending', listener)
}
