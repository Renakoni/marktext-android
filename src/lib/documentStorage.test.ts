import { describe, expect, it } from 'vitest'
import {
  ANDROID_RECENT_DOCUMENTS_STORAGE_KEY,
  LEGACY_DRAFT_STORAGE_KEY,
  LOCAL_DRAFTS_STORAGE_KEY,
  PINNED_DOCUMENTS_STORAGE_KEY,
  readLegacyDraft,
  readStoredAndroidRecentDocumentIndex,
  readStoredLocalDrafts,
  readStoredPinnedDocumentIndex,
  writeStoredAndroidRecentDocuments,
  writeStoredLocalDrafts,
  writeStoredPinnedDocuments,
} from './documentStorage'
import { createRecentDocumentFromLocalDraft } from './recentDocuments'
import { partialRecents, storedRecent } from './documentStorage.fixtures'
import type { LocalDraftRecord } from './localDrafts'
import type { RecentDocumentRecord } from './recentDocuments'

class MemoryStorage {
  private readonly values = new Map<string, string>()

  getItem(key: string) {
    return this.values.get(key) ?? null
  }

  setItem(key: string, value: string) {
    this.values.set(key, value)
  }

  removeItem(key: string) {
    this.values.delete(key)
  }
}

const localDraft: LocalDraftRecord = {
  id: 'draft-1',
  markdown: '# Draft\n\nbody',
  createdAt: '2026-06-29T00:00:00.000Z',
  updatedAt: '2026-06-29T00:01:00.000Z',
  lastSavedAt: null,
}

const androidDocument: RecentDocumentRecord = {
  id: 'android-document:content://provider/notes.md',
  kind: 'android-document',
  displayName: 'notes.md',
  title: 'notes',
  sourceUri: 'content://provider/notes.md',
  providerName: 'Documents',
  pathHint: 'Documents/notes.md',
  markdownPreview: null,
  createdAt: '2026-06-29T00:02:00.000Z',
  updatedAt: '2026-06-29T00:02:00.000Z',
  lastOpenedAt: '2026-06-29T00:02:00.000Z',
  lastSavedAt: null,
  autosaveState: 'clean',
  canWrite: true,
}

describe('documentStorage', () => {
  it.each([null, '[]'])('recognizes an empty index (%s)', raw => {
    const storage = { getItem: () => raw }
    expect(readStoredAndroidRecentDocumentIndex(storage)).toEqual({ status: 'complete', records: [] })
    expect(readStoredPinnedDocumentIndex(storage)).toEqual({ status: 'complete', records: [] })
  })

  it.each(['', 'null', '{', '{}', '[{}]'])('does not mistake a damaged index (%s) for empty', raw => {
    const storage = new MemoryStorage()
    storage.setItem(ANDROID_RECENT_DOCUMENTS_STORAGE_KEY, raw)
    storage.setItem(PINNED_DOCUMENTS_STORAGE_KEY, raw)
    expect(readStoredAndroidRecentDocumentIndex(storage).status).toBe('unavailable')
    expect(readStoredPinnedDocumentIndex(storage).status).toBe('unavailable')
    writeStoredAndroidRecentDocuments([androidDocument], storage)
    writeStoredPinnedDocuments([], storage)
    expect(storage.getItem(ANDROID_RECENT_DOCUMENTS_STORAGE_KEY)).toBe(raw)
    expect(storage.getItem(PINNED_DOCUMENTS_STORAGE_KEY)).toBe(raw)
  })

  it('distinguishes blocked storage from a fresh installation', () => {
    const storage = { getItem: () => { throw new Error('denied') } }
    expect(readStoredAndroidRecentDocumentIndex(storage).status).toBe('unavailable')
    expect(readStoredPinnedDocumentIndex(storage).status).toBe('unavailable')
  })

  it.each([null, '', ' ', 'invalid', 'content://', 'content://test/other'])(
    'does not trust missing or inconsistent recent document references (%s)', sourceUri => {
      const raw = JSON.stringify([storedRecent, { ...androidDocument, sourceUri }])
      const index = readStoredAndroidRecentDocumentIndex({ getItem: () => raw })
      expect(index.status).toBe('partial')
      expect(index.records.map(record => record.sourceUri)).toEqual([storedRecent.sourceUri])
    },
  )

  it('accepts legacy timestamps and cloud records alongside SAF records', () => {
    const sourceUri = 'cloud:onedrive:sample'
    const raw = JSON.stringify([storedRecent, {
      ...androidDocument, id: `android-document:${sourceUri}`, sourceUri,
    }])
    const index = readStoredAndroidRecentDocumentIndex({ getItem: () => raw })
    expect(index.status).toBe('complete')
    expect(index.records.map(record => record.sourceUri)).toEqual([storedRecent.sourceUri, sourceUri])
  })

  it('keeps the original recent index after a partial read and a subsequent write or clear', () => {
    const storage = new MemoryStorage()
    storage.setItem(ANDROID_RECENT_DOCUMENTS_STORAGE_KEY, partialRecents)
    expect(readStoredAndroidRecentDocumentIndex(storage).status).toBe('partial')
    const visible = readStoredAndroidRecentDocumentIndex(storage).records
    expect(visible).toEqual([{ ...storedRecent, createdAt: storedRecent.lastOpenedAt }])

    expect(writeStoredAndroidRecentDocuments([...visible, androidDocument], storage)).toBeNull()
    expect(storage.getItem(ANDROID_RECENT_DOCUMENTS_STORAGE_KEY)).toBe(partialRecents)
    writeStoredAndroidRecentDocuments([], storage)
    expect(storage.getItem(ANDROID_RECENT_DOCUMENTS_STORAGE_KEY)).toBe(partialRecents)
  })

  it('keeps the original pin list after a partial read and pruning', () => {
    const storage = new MemoryStorage()
    const pin = { id: localDraft.id, pinnedAt: localDraft.updatedAt }
    const raw = JSON.stringify([pin, { id: 'unreadable' }])
    storage.setItem(PINNED_DOCUMENTS_STORAGE_KEY, raw)
    expect(readStoredPinnedDocumentIndex(storage).status).toBe('partial')
    expect(readStoredPinnedDocumentIndex(storage).records).toEqual([pin])
    expect(writeStoredPinnedDocuments([], storage)).toBe(false)
    expect(storage.getItem(PINNED_DOCUMENTS_STORAGE_KEY)).toBe(raw)
  })

  it('reads local drafts from the stable drafts key', () => {
    const storage = new MemoryStorage()
    storage.setItem(LOCAL_DRAFTS_STORAGE_KEY, JSON.stringify([localDraft]))

    expect(readStoredLocalDrafts(storage)).toEqual([localDraft])
  })

  it('writes local drafts and clears the legacy draft key', () => {
    const storage = new MemoryStorage()
    storage.setItem(LEGACY_DRAFT_STORAGE_KEY, '# Legacy draft')

    writeStoredLocalDrafts([localDraft], storage)

    expect(readStoredLocalDrafts(storage)).toEqual([localDraft])
    expect(readLegacyDraft(storage)).toBeNull()
  })

  it('removes the local drafts key and legacy key for an empty draft list', () => {
    const storage = new MemoryStorage()
    storage.setItem(LOCAL_DRAFTS_STORAGE_KEY, JSON.stringify([localDraft]))
    storage.setItem(LEGACY_DRAFT_STORAGE_KEY, '# Legacy draft')

    writeStoredLocalDrafts([], storage)

    expect(storage.getItem(LOCAL_DRAFTS_STORAGE_KEY)).toBeNull()
    expect(storage.getItem(LEGACY_DRAFT_STORAGE_KEY)).toBeNull()
  })

  it('reads only Android recent documents from the recent documents key', () => {
    const storage = new MemoryStorage()
    storage.setItem(
      ANDROID_RECENT_DOCUMENTS_STORAGE_KEY,
      JSON.stringify([createRecentDocumentFromLocalDraft(localDraft), androidDocument]),
    )

    expect(readStoredAndroidRecentDocumentIndex(storage).records).toEqual([androidDocument])
  })

  it('writes only Android recent documents and returns the stored records', () => {
    const storage = new MemoryStorage()
    const localRecentDocument = createRecentDocumentFromLocalDraft(localDraft)

    const storedRecords = writeStoredAndroidRecentDocuments(
      [localRecentDocument, androidDocument],
      storage,
    )

    expect(storedRecords).toEqual([androidDocument])
    expect(readStoredAndroidRecentDocumentIndex(storage).records).toEqual([androidDocument])
  })

  it('removes the Android recent documents key when no Android records remain', () => {
    const storage = new MemoryStorage()
    storage.setItem(ANDROID_RECENT_DOCUMENTS_STORAGE_KEY, JSON.stringify([androidDocument]))

    writeStoredAndroidRecentDocuments(
      [createRecentDocumentFromLocalDraft(localDraft)],
      storage,
    )

    expect(storage.getItem(ANDROID_RECENT_DOCUMENTS_STORAGE_KEY)).toBeNull()
  })

  it('keeps every Android record across writes and reloads', () => {
    const storage = new MemoryStorage()
    const base = Date.parse('2026-07-01T00:00:00.000Z')
    const records = Array.from({ length: 102 }, (_, index) => ({
      ...androidDocument,
      id: `android-document:content://provider/doc-${index}.md`,
      sourceUri: `content://provider/doc-${index}.md`,
      updatedAt: new Date(base + index * 60_000).toISOString(),
      lastOpenedAt: new Date(base + index * 60_000).toISOString(),
    }))

    writeStoredAndroidRecentDocuments(records, storage)

    expect(readStoredAndroidRecentDocumentIndex(storage).records).toEqual(records.reverse())
  })

  it('round-trips pinned documents through their own storage key', () => {
    const storage = new MemoryStorage()
    const pins = [{ id: 'draft-1', pinnedAt: '2026-07-08T00:00:00.000Z' }]

    writeStoredPinnedDocuments(pins, storage)

    expect(readStoredPinnedDocumentIndex(storage).records).toEqual(pins)
  })

  it('removes the pinned documents key when the last pin is cleared', () => {
    const storage = new MemoryStorage()
    storage.setItem(
      PINNED_DOCUMENTS_STORAGE_KEY,
      JSON.stringify([{ id: 'draft-1', pinnedAt: '2026-07-08T00:00:00.000Z' }]),
    )

    writeStoredPinnedDocuments([], storage)

    expect(storage.getItem(PINNED_DOCUMENTS_STORAGE_KEY)).toBeNull()
  })
})
