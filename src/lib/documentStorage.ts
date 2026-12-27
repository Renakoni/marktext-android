import { Capacitor } from '@capacitor/core'
import { indexedDraftMigrationSource, indexedDraftSnapshot } from './indexedDrafts'
import {
  assignUntitledDraftNames,
  parseLocalDraftIndex,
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
import { sha256Hex } from './resumePositions'
import type { StoredIndex } from './storedIndex'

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

function readDraftSnapshot(storage: DocumentStorage) {
  const value = storage.getItem(LOCAL_DRAFTS_STORAGE_KEY)
  return value === INDEXED_DRAFTS ? indexedDraftSnapshot() : value
}

export function readStoredLocalDrafts(storage: DocumentStorage = localStorage) {
  const snapshot = readDraftSnapshot(storage)
  return snapshot instanceof Promise ? snapshot.then(parseLocalDrafts) : parseLocalDrafts(snapshot)
}

function migrationSource(snapshot: string | null) {
  return snapshot === null ? 'missing' : sha256Hex(snapshot)
}

// Run before enabling edits. A crash between committing the list and retiring
// the single-draft key must not import the same draft a second time.
export async function restoreStoredLocalDrafts(
  storage?: DocumentStorage,
): Promise<StoredIndex<LocalDraftRecord>> {
  let records: LocalDraftRecord[] = []
  try {
    storage ??= localStorage
    const source = storage.getItem(LOCAL_DRAFTS_STORAGE_KEY)
    let index = parseLocalDraftIndex(source === INDEXED_DRAFTS ? await indexedDraftSnapshot() : source)
    if (index.status !== 'complete') return index
    records = index.records
    if (source !== INDEXED_DRAFTS) {
      // Android may kill the process after IndexedDB commits but before the
      // localStorage marker reaches disk. Never overwrite an independent edit.
      const previous = await indexedDraftMigrationSource()
      if (previous !== undefined) {
        if (!previous || previous !== await migrationSource(source)) return { status: 'partial', records }
        const recovered = parseLocalDraftIndex(await indexedDraftSnapshot())
        if (recovered.status !== 'complete' || storage.getItem(LOCAL_DRAFTS_STORAGE_KEY) !== source) {
          return { status: 'partial', records }
        }
        storage.setItem(LOCAL_DRAFTS_STORAGE_KEY, INDEXED_DRAFTS)
        index = recovered
        records = index.records
      }
    }
    const legacy = readLegacyDraft(storage)
    if (legacy !== null) {
      const id = 'legacy-draft'
      const imported = records.find(record => record.id === id)
      if (imported && imported.markdown !== legacy) return { status: 'partial', records }
      if (!imported) {
        const now = new Date().toISOString()
        records = [{ id, markdown: legacy, createdAt: now, updatedAt: now, lastSavedAt: now }, ...records]
      }
    }

    records = assignUntitledDraftNames(records)
    if (records !== index.records) {
      await writeStoredLocalDrafts(records, storage)
      if (legacy !== null && (await readDraftSnapshot(storage)) !== serializeLocalDrafts(records)) {
        return { status: 'partial', records }
      }
    }
    if (legacy !== null) {
      if (readLegacyDraft(storage) !== legacy) return { status: 'partial', records }
      storage.removeItem(LEGACY_DRAFT_STORAGE_KEY)
    }
    return { status: 'complete', records }
  } catch {
    return { status: records.length ? 'partial' : 'unavailable', records }
  }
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
  const source = storage.getItem(LOCAL_DRAFTS_STORAGE_KEY)
  if (source === INDEXED_DRAFTS) {
    // Clearing is one transaction too. A crash after deleting the snapshot
    // would otherwise leave a marker pointing at a nonexistent record.
    return indexedDraftSnapshot(value ?? '[]').then(() => undefined)
  }
  // WebView can lose a successful localStorage write on process death, even
  // for a small edit. Commit the first Android change before acknowledging it.
  if (Capacitor.getPlatform() === 'android') {
    return migrateDraftSnapshot(value ?? '[]', source, storage)
  }
  if (value === null) {
    storage.removeItem(LOCAL_DRAFTS_STORAGE_KEY)
  } else {
    try {
      storage.setItem(LOCAL_DRAFTS_STORAGE_KEY, value)
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'QuotaExceededError')) throw error
      // Replace the old array only after the full snapshot is durable.
      return migrateDraftSnapshot(value, source, storage)
    }
  }
}

async function migrateDraftSnapshot(value: string, source: string | null, storage: DocumentStorage) {
  await indexedDraftSnapshot(value, await migrationSource(source))
  try {
    if (storage.getItem(LOCAL_DRAFTS_STORAGE_KEY) !== source) throw new Error('Draft source changed')
    storage.setItem(LOCAL_DRAFTS_STORAGE_KEY, INDEXED_DRAFTS)
  } catch (error) {
    await indexedDraftSnapshot(null)
    throw error
  }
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

export function writeStoredAndroidRecentDocuments(
  records: RecentDocumentRecord[],
  storage: DocumentStorage = localStorage,
) {
  const current = readStoredAndroidRecentDocumentIndex(storage)
  if (current.status !== 'complete') return null
  const androidDocuments = records.filter(record => record.kind === 'android-document')

  if (androidDocuments.length > 0) {
    storage.setItem(ANDROID_RECENT_DOCUMENTS_STORAGE_KEY, serializeRecentDocuments(androidDocuments))
  } else {
    storage.removeItem(ANDROID_RECENT_DOCUMENTS_STORAGE_KEY)
  }

  return androidDocuments
}
