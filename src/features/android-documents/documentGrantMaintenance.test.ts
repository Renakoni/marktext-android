import { describe, expect, it, vi } from 'vitest'

import {
  collectReferencedDocumentUris,
  createDocumentGrantSync,
} from './documentGrantMaintenance'

const complete = { referencesComplete: true, localDrafts: [] }
const CLEAN_RESULT = { grantCount: 3, releasedGrantCount: 0, failedReleaseCount: 0 }

describe('collectReferencedDocumentUris', () => {
  it('unions the current document with recents, dropping nulls and duplicates', () => {
    const referenced = collectReferencedDocumentUris({
      localDrafts: [],
      currentDocument: { sourceUri: 'content://docs/current' },
      recentDocuments: [
        { sourceUri: 'content://docs/b' },
        { sourceUri: null },
        { sourceUri: 'content://docs/a' },
        { sourceUri: 'content://docs/current' },
      ],
    })

    expect(referenced).toEqual([
      'content://docs/a',
      'content://docs/b',
      'content://docs/current',
    ])
  })

  it('handles a local-draft current document', () => {
    expect(
      collectReferencedDocumentUris({
        localDrafts: [],
        currentDocument: { sourceUri: null },
        recentDocuments: [],
      }),
    ).toEqual([])
  })
})

describe('createDocumentGrantSync', () => {
  it('does nothing off Android', async () => {
    const cleanup = vi.fn()
    const sync = createDocumentGrantSync({ cleanup, isAvailable: () => false })

    await expect(
      sync({ ...complete, currentDocument: { sourceUri: 'content://docs/a' }, recentDocuments: [] }),
    ).resolves.toBeNull()
    expect(cleanup).not.toHaveBeenCalled()
  })

  it('pushes the sorted unique referenced set to the cleanup', async () => {
    const cleanup = vi.fn().mockResolvedValue(CLEAN_RESULT)
    const sync = createDocumentGrantSync({ cleanup, isAvailable: () => true })

    const result = await sync({
      ...complete,
      currentDocument: { sourceUri: 'content://docs/current' },
      localDrafts: [{ id: 'android-recovery:content://docs/b' }, { id: 'android-recovery:cloud:onedrive:2' }],
      recentDocuments: [{ sourceUri: 'content://docs/a' }, { sourceUri: 'cloud:onedrive:1' }],
    })

    expect(result).toEqual(CLEAN_RESULT)
    expect(cleanup).toHaveBeenCalledWith(['content://docs/a', 'content://docs/b', 'content://docs/current'])
  })

  it('suppresses repeat calls for an unchanged referenced set', async () => {
    const cleanup = vi.fn().mockResolvedValue(CLEAN_RESULT)
    const sync = createDocumentGrantSync({ cleanup, isAvailable: () => true })
    const options = {
      ...complete,
      currentDocument: { sourceUri: null },
      recentDocuments: [{ sourceUri: 'content://docs/a' }],
    }

    await Promise.all([sync(options), sync(options)])
    await expect(sync(options)).resolves.toBeNull()
    expect(cleanup).toHaveBeenCalledTimes(1)
  })

  it('ignores a late cleanup result when deciding what to retry', async () => {
    let resolveFirst!: (result: typeof CLEAN_RESULT) => void
    const cleanup = vi.fn()
      .mockReturnValueOnce(new Promise<typeof CLEAN_RESULT>(resolve => { resolveFirst = resolve }))
      .mockResolvedValue(CLEAN_RESULT)
    const sync = createDocumentGrantSync({ cleanup, isAvailable: () => true })
    const empty = { ...complete, currentDocument: { sourceUri: null }, recentDocuments: [] }
    const first = sync(empty)
    await sync({ ...empty, currentDocument: { sourceUri: 'content://docs/new' } })
    resolveFirst(CLEAN_RESULT)
    await first

    await sync(empty)
    expect(cleanup).toHaveBeenCalledTimes(3)
    expect(cleanup).toHaveBeenLastCalledWith([])
  })

  it('fires again when the referenced set changes', async () => {
    const cleanup = vi.fn().mockResolvedValue(CLEAN_RESULT)
    const sync = createDocumentGrantSync({ cleanup, isAvailable: () => true })

    await sync({
      ...complete,
      currentDocument: { sourceUri: null },
      recentDocuments: [{ sourceUri: 'content://docs/a' }],
    })
    await sync({
      ...complete,
      currentDocument: { sourceUri: null },
      recentDocuments: [{ sourceUri: 'content://docs/a' }, { sourceUri: 'content://docs/b' }],
    })

    expect(cleanup).toHaveBeenCalledTimes(2)
    expect(cleanup).toHaveBeenLastCalledWith(['content://docs/a', 'content://docs/b'])
  })

  it('retries after a failed cleanup instead of memoizing it', async () => {
    const cleanup = vi
      .fn()
      .mockRejectedValueOnce(new Error('bridge down'))
      .mockResolvedValue(CLEAN_RESULT)
    const sync = createDocumentGrantSync({ cleanup, isAvailable: () => true })
    const options = {
      ...complete,
      currentDocument: { sourceUri: null },
      recentDocuments: [{ sourceUri: 'content://docs/a' }],
    }

    await expect(sync(options)).rejects.toThrow('bridge down')
    await expect(sync(options)).resolves.toEqual(CLEAN_RESULT)
    expect(cleanup).toHaveBeenCalledTimes(2)
  })

  it('retries a resolved cleanup that reported failed releases', async () => {
    // The native side resolves (not rejects) when a provider refuses a
    // release, restoring the ledger entry and reporting the count — the
    // memo must not swallow the retry.
    const failedResult = { grantCount: 3, releasedGrantCount: 0, failedReleaseCount: 1 }
    const cleanup = vi
      .fn()
      .mockResolvedValueOnce(failedResult)
      .mockResolvedValue(CLEAN_RESULT)
    const sync = createDocumentGrantSync({ cleanup, isAvailable: () => true })
    const options = {
      ...complete,
      currentDocument: { sourceUri: null },
      recentDocuments: [{ sourceUri: 'content://docs/a' }],
    }

    await expect(sync(options)).resolves.toEqual(failedResult)
    await expect(sync(options)).resolves.toEqual(CLEAN_RESULT)
    await expect(sync(options)).resolves.toBeNull()
    expect(cleanup).toHaveBeenCalledTimes(2)
  })
})
