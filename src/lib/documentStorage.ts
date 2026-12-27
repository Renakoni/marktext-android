import { indexedDraftSnapshot } from './indexedDrafts'
import {
  parseLocalDrafts,
  serializeLocalDrafts,
  type LocalDraftRecord,
} from './localDrafts'
import {
  parsePinnedDocumentIndex,
  serializePinnedDocuments,
  type PinnedDocumentRecord,
} from './pinnedDocuments'
import {
  parseAndroidRecentDocumentIndex,
  serializeRecentDocuments,
  type RecentDocumentRecord,
} from './recentDocuments'

export const LEGACY_DRAFT_STORAGE_KEY = 'marktext-for-android:draft'
export const LOCAL_DRAFTS_STORAGE_KEY = 'marktext-for-android:drafts'
export const ANDROID_RECENT_DOCUMENTS_STORAGE_KEY =
  'marktext-for-android:recent-documents'
export const PINNED_DOCUMENTS_STORAGE_KEY = 'marktext-for-android:pinned-documents'
const INDEXED_DRAFTS = 'indexeddb:v1'
let pendingDraftWrite: Promise<void> | undefined

interface DocumentStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

export function readStoredLocalDrafts(storage: DocumentStorage = localStorage) {
  const value = storage.getItem(LOCAL_DRAFTS_STORAGE_KEY)
  return value === INDEXED_DRAFTS
    ? indexedDraftSnapshot().then(parseLocalDrafts)
    : parseLocalDrafts(value)
}

export function writeStoredLocalDrafts(
  records: LocalDraftRecord[],
  storage: DocumentStorage = localStorage,
) {
  const value = records.length > 0 ? serializeLocalDrafts(records) : null
  const write = () => writeDraftSnapshot(value, storage)
  // A save, rename or clear during the first migration must follow it.
  const result = pendingDraftWrite ? pendingDraftWrite.then(write, write) : write()
  if (result) {
    const pending = result.finally(() => {
      if (pendingDraftWrite === pending) pendingDraftWrite = undefined
    })
    pendingDraftWrite = pending
    return pending
  }
}

function writeDraftSnapshot(value: string | null, storage: DocumentStorage) {
  if (storage.getItem(LOCAL_DRAFTS_STORAGE_KEY) === INDEXED_DRAFTS) {
    return indexedDraftSnapshot(value).then(() => {
      if (value === null) storage.removeItem(LOCAL_DRAFTS_STORAGE_KEY)
    })
  }
  if (value === null) {
    storage.removeItem(LOCAL_DRAFTS_STORAGE_KEY)
  } else {
    try {
      storage.setItem(LOCAL_DRAFTS_STORAGE_KEY, value)
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'QuotaExceededError')) throw error
      // Replace the old array only after the full snapshot is durable.
      return indexedDraftSnapshot(value).then(async () => {
        try {
          storage.setItem(LOCAL_DRAFTS_STORAGE_KEY, INDEXED_DRAFTS)
        } catch (error) {
          await indexedDraftSnapshot(null)
          throw error
        }
        storage.removeItem(LEGACY_DRAFT_STORAGE_KEY)
      })
    }
  }

  storage.removeItem(LEGACY_DRAFT_STORAGE_KEY)
}

export function readLegacyDraft(storage: DocumentStorage = localStorage) {
  return storage.getItem(LEGACY_DRAFT_STORAGE_KEY)
}

function readIndexValue(key: string, storage?: Pick<DocumentStorage, 'getItem'>) {
  try {
    return (storage ?? localStorage).getItem(key)
  } catch {
    return undefined
  }
}

export function readStoredPinnedDocumentIndex(storage?: Pick<DocumentStorage, 'getItem'>) {
  return parsePinnedDocumentIndex(readIndexValue(PINNED_DOCUMENTS_STORAGE_KEY, storage))
}

export function readStoredPinnedDocuments(storage?: DocumentStorage) {
  return readStoredPinnedDocumentIndex(storage).records
}

export function writeStoredPinnedDocuments(
  records: PinnedDocumentRecord[],
  storage: DocumentStorage = localStorage,
) {
  if (readStoredPinnedDocumentIndex(storage).status !== 'complete') return false
  if (records.length > 0) {
    storage.setItem(PINNED_DOCUMENTS_STORAGE_KEY, serializePinnedDocuments(records))
  } else {
    storage.removeItem(PINNED_DOCUMENTS_STORAGE_KEY)
  }
  return true
}

export function readStoredAndroidRecentDocumentIndex(storage?: Pick<DocumentStorage, 'getItem'>) {
  return parseAndroidRecentDocumentIndex(readIndexValue(ANDROID_RECENT_DOCUMENTS_STORAGE_KEY, storage))
}

export function readStoredAndroidRecentDocuments(storage?: DocumentStorage) {
  return readStoredAndroidRecentDocumentIndex(storage).records
}

export function writeStoredAndroidRecentDocuments(
  records: RecentDocumentRecord[],
  storage: DocumentStorage = localStorage,
) {
  const current = readStoredAndroidRecentDocumentIndex(storage)
  if (current.status !== 'complete') return current.records
  const androidDocuments = records.filter(record => record.kind === 'android-document')

  if (androidDocuments.length > 0) {
    storage.setItem(ANDROID_RECENT_DOCUMENTS_STORAGE_KEY, serializeRecentDocuments(androidDocuments))
  } else {
    storage.removeItem(ANDROID_RECENT_DOCUMENTS_STORAGE_KEY)
  }

  return androidDocuments
}
