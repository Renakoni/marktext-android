import { describe, expect, it, vi } from 'vitest'
import {
  ImportedImageCleanupBlockedError,
  cleanupUnusedImportedImages,
} from './importedImageMaintenance'

const cleanupResult = {
  fileCount: 1,
  bytes: 12,
  removedFileCount: 2,
  removedBytes: 34,
  failedFileCount: 0,
}

const complete = {
  referencesCurrent: () => true,
  readRegistry: () => ({
    status: 'complete' as const,
    registry: { managedFileNames: ['orphan.png'], protectedFileNames: [] },
  }),
}

describe('imported image maintenance', () => {
  it('protects references from the current document, drafts, and readable recents', async () => {
    const readRecentMarkdown = vi.fn(async (sourceUri: string) => ({
      markdown: sourceUri.endsWith('/one')
        ? '![recent](marktext-image://local/recent.png)'
        : '![disk](marktext-image://local/disk.png)',
    }))
    const cleanup = vi.fn(async () => cleanupResult)

    await expect(cleanupUnusedImportedImages({
      ...complete,
      currentDocument: {
        sourceUri: 'content://current',
        markdown: '![current](marktext-image://local/shared.png)',
      },
      localDrafts: [
        { id: 'hidden', markdown: '![draft](marktext-image://local/draft.png)' },
        { id: 'android-recovery:content://removed', markdown: '![](marktext-image://local/recovery.png)' },
      ],
      recentDocuments: [
        { sourceUri: 'content://current' },
        { sourceUri: 'content://recent/one' },
        { sourceUri: 'content://recent/one' },
        { sourceUri: 'content://recent/two' },
        { sourceUri: null },
      ],
      readRecentMarkdown,
      cleanup,
    })).resolves.toEqual(cleanupResult)

    expect(readRecentMarkdown).toHaveBeenCalledTimes(4)
    expect(readRecentMarkdown).toHaveBeenCalledWith('content://removed')
    expect(readRecentMarkdown).toHaveBeenCalledWith('content://current')
    expect(cleanup).toHaveBeenCalledWith(
      [
        'shared.png',
        'draft.png',
        'recovery.png',
        'disk.png',
        'recent.png',
      ],
      ['orphan.png'],
    )
  })

  it('skips provider reads when no managed image is eligible for cleanup', async () => {
    const cleanup = vi.fn()
    const readRecentMarkdown = vi.fn()

    await cleanupUnusedImportedImages({
      ...complete,
      currentDocument: { sourceUri: null, markdown: '' },
      localDrafts: [],
      recentDocuments: [{ sourceUri: 'cloud:onedrive:1' }],
      readRecentMarkdown,
      readRegistry: () => ({
        status: 'complete',
        registry: {
          managedFileNames: ['archived.png'],
          protectedFileNames: ['archived.png'],
        },
      }),
      cleanup,
    })

    expect(readRecentMarkdown).not.toHaveBeenCalled()
    expect(cleanup).not.toHaveBeenCalled()
  })

  it('deletes nothing when any tracked recent document cannot be checked', async () => {
    const cleanup = vi.fn(async () => cleanupResult)

    const operation = cleanupUnusedImportedImages({
      ...complete,
      currentDocument: { sourceUri: null, markdown: '' },
      localDrafts: [],
      recentDocuments: [
        { sourceUri: 'content://recent/readable' },
        { sourceUri: 'content://recent/unreadable' },
      ],
      readRecentMarkdown: vi.fn(async sourceUri => {
        if (sourceUri.endsWith('/unreadable')) {
          throw new Error('permission lost')
        }
        return { markdown: '' }
      }),
      cleanup,
    })

    await expect(operation).rejects.toBeInstanceOf(ImportedImageCleanupBlockedError)
    await expect(operation).rejects.toMatchObject({
      code: 'RECENT_DOCUMENT_UNREADABLE',
      unreadableDocumentCount: 1,
    })

    expect(cleanup).not.toHaveBeenCalled()
  })

  it.each(['document', 'registry'])('stops when the %s changes during the scan', async change => {
    const cleanup = vi.fn()
    let changed = false
    await expect(cleanupUnusedImportedImages({
      currentDocument: { sourceUri: 'content://current', markdown: '' },
      localDrafts: [],
      recentDocuments: [],
      referencesCurrent: () => !(changed && change === 'document'),
      readRegistry: () => ({
        status: 'complete',
        registry: {
          managedFileNames: changed && change === 'registry' ? ['new.png'] : ['orphan.png'],
          protectedFileNames: [],
        },
      }),
      readRecentMarkdown: async () => {
        changed = true
        return { markdown: '' }
      },
      cleanup,
    })).rejects.toMatchObject({ code: 'REFERENCES_UNVERIFIED' })
    expect(cleanup).not.toHaveBeenCalled()
  })
})
