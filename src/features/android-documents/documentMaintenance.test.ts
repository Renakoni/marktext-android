// @vitest-environment happy-dom

import { describe, expect, it, vi } from 'vitest'
import { LEGACY_DRAFT_STORAGE_KEY, readStoredAndroidRecentDocumentIndex } from '../../lib/documentStorage'
import { partialImageRegistry, partialRecents } from '../../lib/documentStorage.fixtures'
import { createDocumentGrantSync, hasPendingDocumentRecovery } from './documentGrantMaintenance'
import { cleanupUnusedImportedImages } from './importedImageMaintenance'
import { readImportedImageRegistryState } from './importedImageRegistry'

const empty = {
  currentDocument: { sourceUri: null, markdown: '' },
  localDrafts: [],
  recentDocuments: [],
}

describe('maintenance reference completeness', () => {
  it('keeps cleanup suspended until a legacy draft has been retired', () => {
    localStorage.setItem(LEGACY_DRAFT_STORAGE_KEY, '![](marktext-image://local/legacy.png)')
    expect(hasPendingDocumentRecovery()).toBe(true)
    localStorage.removeItem(LEGACY_DRAFT_STORAGE_KEY)
    expect(hasPendingDocumentRecovery()).toBe(false)
  })

  it.each([partialRecents, '{', '[]'])('guards both cleanup calls for recents %s', async raw => {
    const index = readStoredAndroidRecentDocumentIndex({ getItem: () => raw })
    const references = {
      ...empty,
      recentDocuments: index.records,
      referencesComplete: index.status === 'complete',
    }
    const release = vi.fn().mockResolvedValue({ failedReleaseCount: 0 })
    const cleanup = vi.fn()
    const sync = createDocumentGrantSync({ cleanup: release, isAvailable: () => true })
    await sync(references)
    const images = cleanupUnusedImportedImages({
      ...references,
      referencesCurrent: () => references.referencesComplete,
      readRecentMarkdown: vi.fn(),
      readRegistry: () => ({
        status: 'complete',
        registry: { managedFileNames: ['lost.png'], protectedFileNames: [] },
      }),
      cleanup,
    })
    if (raw === '[]') {
      await images
      expect(release).toHaveBeenCalledWith([])
      expect(cleanup).toHaveBeenCalledWith([], ['lost.png'])
      return
    }
    await expect(images).rejects.toMatchObject({ code: 'REFERENCES_UNVERIFIED' })
    expect(release).not.toHaveBeenCalled()
    expect(cleanup).not.toHaveBeenCalled()
  })

  it.each([null, partialImageRegistry, '{'])('never removes images with registry %s', async raw => {
    const cleanup = vi.fn()
    const images = cleanupUnusedImportedImages({
      ...empty,
      referencesCurrent: () => true,
      readRecentMarkdown: vi.fn(),
      readRegistry: () => readImportedImageRegistryState({ getItem: () => raw, setItem: vi.fn() }),
      cleanup,
    })
    if (raw === null) await expect(images).resolves.toBeNull()
    else await expect(images).rejects.toMatchObject({ code: 'REFERENCES_UNVERIFIED' })
    expect(cleanup).not.toHaveBeenCalled()
  })
})
