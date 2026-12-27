import { describe, expect, it, vi } from 'vitest'
import {
  ANDROID_RECENT_DOCUMENTS_STORAGE_KEY,
  LEGACY_DRAFT_STORAGE_KEY,
  LOCAL_DRAFTS_STORAGE_KEY,
  PINNED_DOCUMENTS_STORAGE_KEY,
  readLegacyDraft,
  readStoredAndroidRecentDocumentIndex,
  readStoredLocalDrafts,
  readStoredPinnedDocumentIndex,
  restoreStoredLocalDrafts,
  writeStoredAndroidRecentDocuments,
  writeStoredLocalDrafts,
  writeStoredPinnedDocuments,
} from './documentStorage'
import { createRecentDocumentFromLocalDraft } from './recentDocuments'
import { legacyMarkdown, oldDrafts, partialRecents, storedRecent } from './documentStorage.fixtures'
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

  it('preserves old draft bodies, names, times and recovery references across a rewrite', async () => {
    const storage = new MemoryStorage()
    storage.setItem(LOCAL_DRAFTS_STORAGE_KEY, JSON.stringify(oldDrafts))
    const records = await readStoredLocalDrafts(storage)
    await writeStoredLocalDrafts(records, storage)
    expect(await readStoredLocalDrafts(storage)).toEqual(oldDrafts.map(draft => ({
      ...draft, createdAt: draft.createdAt ?? draft.updatedAt,
    })))
  })

  it.each([legacyMarkdown, ' \t\r\n', ''])('imports an exact legacy body once alongside other drafts (%j)', async body => {
    const storage = new MemoryStorage()
    storage.setItem(LEGACY_DRAFT_STORAGE_KEY, body)
    storage.setItem(LOCAL_DRAFTS_STORAGE_KEY, JSON.stringify(oldDrafts))
    const restored = await restoreStoredLocalDrafts(storage)
    expect(restored.status).toBe('complete')
    expect(restored.records).toHaveLength(oldDrafts.length + 1)
    expect(restored.records[0].markdown).toBe(body)
    expect(restored.records.slice(1)).toMatchObject(oldDrafts)
    expect(readLegacyDraft(storage)).toBeNull()
    expect(await restoreStoredLocalDrafts(storage)).toEqual(restored)
  })

  it('resumes an interrupted legacy import without creating a duplicate', async () => {
    const storage = new MemoryStorage()
    storage.setItem(LEGACY_DRAFT_STORAGE_KEY, legacyMarkdown)
    vi.spyOn(storage, 'removeItem').mockImplementationOnce(() => { throw new Error('interrupted') })
    const first = await restoreStoredLocalDrafts(storage)
    expect(first.status).toBe('partial')
    expect(readLegacyDraft(storage)).toBe(legacyMarkdown)
    const second = await restoreStoredLocalDrafts(storage)
    expect(second).toEqual({ status: 'complete', records: first.records })
    expect(second.records).toHaveLength(1)
    expect(readLegacyDraft(storage)).toBeNull()
  })

  it('keeps both sources when the legacy text changes during migration', async () => {
    const storage = new MemoryStorage()
    storage.setItem(LEGACY_DRAFT_STORAGE_KEY, legacyMarkdown)
    const write = storage.setItem.bind(storage)
    vi.spyOn(storage, 'setItem').mockImplementationOnce((key, value) => {
      write(key, value)
      write(LEGACY_DRAFT_STORAGE_KEY, 'another version')
    })
    expect((await restoreStoredLocalDrafts(storage)).status).toBe('partial')
    expect((await restoreStoredLocalDrafts(storage)).status).toBe('partial')
    expect(readLegacyDraft(storage)).toBe('another version')
    expect((await readStoredLocalDrafts(storage))[0].markdown).toBe(legacyMarkdown)
  })

  it('leaves the legacy key available after a failed write or failed verification', async () => {
    const storage = new MemoryStorage()
    storage.setItem(LEGACY_DRAFT_STORAGE_KEY, legacyMarkdown)
    vi.spyOn(storage, 'setItem')
      .mockImplementationOnce(() => { throw new Error('denied') })
      .mockImplementationOnce(() => {})
    for (let attempt = 0; attempt < 2; attempt++) {
      expect((await restoreStoredLocalDrafts(storage)).status).toBe('partial')
      expect(readLegacyDraft(storage)).toBe(legacyMarkdown)
    }
    expect((await restoreStoredLocalDrafts(storage)).status).toBe('complete')
    expect(readLegacyDraft(storage)).toBeNull()
  })

  it('only displays readable drafts when a snapshot is damaged, leaving both keys untouched', async () => {
    const storage = new MemoryStorage()
    const raw = JSON.stringify([localDraft, { id: 'unreadable' }])
    storage.setItem(LOCAL_DRAFTS_STORAGE_KEY, raw)
    storage.setItem(LEGACY_DRAFT_STORAGE_KEY, legacyMarkdown)
    expect(await restoreStoredLocalDrafts(storage)).toEqual({ status: 'partial', records: [localDraft] })
    expect(storage.getItem(LOCAL_DRAFTS_STORAGE_KEY)).toBe(raw)
    expect(readLegacyDraft(storage)).toBe(legacyMarkdown)
  })

  it('does not fall back to a legacy draft if the IndexedDB snapshot is unavailable', async () => {
    const storage = new MemoryStorage()
    storage.setItem(LOCAL_DRAFTS_STORAGE_KEY, 'indexeddb:v1')
    storage.setItem(LEGACY_DRAFT_STORAGE_KEY, legacyMarkdown)
    expect(await restoreStoredLocalDrafts(storage)).toEqual({ status: 'unavailable', records: [] })
    expect(storage.getItem(LOCAL_DRAFTS_STORAGE_KEY)).toBe('indexeddb:v1')
    expect(readLegacyDraft(storage)).toBe(legacyMarkdown)
  })

  it('does not remove an unverified legacy draft when saving another draft', () => {
    const storage = new MemoryStorage()
    storage.setItem(LEGACY_DRAFT_STORAGE_KEY, legacyMarkdown)

    writeStoredLocalDrafts([localDraft], storage)

    expect(readStoredLocalDrafts(storage)).toEqual([localDraft])
    expect(readLegacyDraft(storage)).toBe(legacyMarkdown)
  })

  it('does not treat a clear of the current snapshot as a verified legacy import', () => {
    const storage = new MemoryStorage()
    storage.setItem(LOCAL_DRAFTS_STORAGE_KEY, JSON.stringify([localDraft]))
    storage.setItem(LEGACY_DRAFT_STORAGE_KEY, '# Legacy draft')

    writeStoredLocalDrafts([], storage)

    expect(storage.getItem(LOCAL_DRAFTS_STORAGE_KEY)).toBeNull()
    expect(storage.getItem(LEGACY_DRAFT_STORAGE_KEY)).toBe('# Legacy draft')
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
