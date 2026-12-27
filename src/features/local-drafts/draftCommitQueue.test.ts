import { describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { removeLocalDraft, renameLocalDraft, upsertLocalDraft, type LocalDraftRecord } from '../../lib/localDrafts'
import { createDraftCommitQueue } from './draftCommitQueue'

const first: LocalDraftRecord = {
  id: 'one', markdown: 'original', createdAt: '2026-07-01', updatedAt: '2026-07-02', lastSavedAt: null,
}
const second = { ...first, id: 'two' }

describe('draftCommitQueue', () => {
  it('does not carry a failed deletion into the next successful rename', async () => {
    const drafts = ref([first, second])
    let reject!: (error: Error) => void
    const write = vi.fn().mockImplementationOnce(() =>
      new Promise<void>((_, fail) => { reject = fail }))
    const { persistLocalDrafts, getCommittedDrafts } = createDraftCommitQueue(drafts, write)
    const deleting = persistLocalDrafts(records => removeLocalDraft(records, first.id))
    const renaming = persistLocalDrafts(records => renameLocalDraft(records, second.id, 'New name'))
    expect(drafts.value).toEqual([{ ...second, displayName: 'New name' }])
    expect(getCommittedDrafts()).toBeNull()
    expect(write).toHaveBeenCalledOnce()
    reject(new Error('full'))
    await expect(deleting).rejects.toThrow('full')
    await renaming
    expect(write).toHaveBeenLastCalledWith([first, { ...second, displayName: 'New name' }])
    expect(getCommittedDrafts()).toEqual([first, { ...second, displayName: 'New name' }])
  })

  it('restores the last confirmed edit when a queued rename and delete fail', async () => {
    const drafts = ref([first])
    const write = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValue(new Error('full'))
    const { persistLocalDrafts, getCommittedDrafts } = createDraftCommitQueue(drafts, write)
    const edit = persistLocalDrafts(records => upsertLocalDraft(records, { ...first, markdown: 'new' }))
    const rename = persistLocalDrafts(records => renameLocalDraft(records, first.id, 'Unconfirmed'))
    const remove = persistLocalDrafts(records => removeLocalDraft(records, first.id))
    expect(drafts.value).toEqual([])
    const outcomes = await Promise.allSettled([edit, rename, remove])
    expect(outcomes.map(result => result.status)).toEqual(['fulfilled', 'rejected', 'rejected'])
    expect(drafts.value).toEqual([{ ...first, markdown: 'new' }])
    expect(getCommittedDrafts()).toBe(drafts.value)
  })
})
