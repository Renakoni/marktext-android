import type { Ref } from 'vue'
import type { LocalDraftRecord } from '../../lib/localDrafts'

export type DraftChange = (drafts: LocalDraftRecord[]) => LocalDraftRecord[]

// Render optimistic changes immediately, but serialize each transaction against
// the last successful one. A later save must never commit an earlier failed delete.
export function createDraftCommitQueue(
  drafts: Ref<LocalDraftRecord[]>,
  write: (records: LocalDraftRecord[]) => void | Promise<void>,
) {
  let pending: Promise<void> | null = null
  let committed = drafts.value

  function persistLocalDrafts(change: DraftChange) {
    const before = drafts.value
    if (!pending) committed = before
    drafts.value = change(before)
    const optimistic = drafts.value
    async function commit() {
      const next = committed === before ? optimistic : change(committed)
      await write(next)
      committed = next
    }

    const operation = pending ? pending.then(commit, commit) : commit()
    const completion = operation.finally(() => {
      if (pending !== completion) return
      pending = null
      drafts.value = committed
    })
    pending = completion
    return completion
  }

  return { persistLocalDrafts, getCommittedDrafts: () => pending ? null : drafts.value }
}
