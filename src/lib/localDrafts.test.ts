import { describe, expect, it } from 'vitest'
import {
  assignUntitledDraftNames,
  normalizeLocalDrafts,
  parseLocalDrafts,
  removeLocalDraft,
  renameLocalDraft,
  serializeLocalDrafts,
  upsertLocalDraft,
  type LocalDraftRecord,
} from './localDrafts'

const olderDraft: LocalDraftRecord = {
  id: 'older',
  markdown: '# Older draft\n\nhello',
  createdAt: '2026-06-28T23:59:00.000Z',
  updatedAt: '2026-06-29T00:00:00.000Z',
  lastSavedAt: '2026-06-29T00:00:00.000Z',
}

const newerDraft: LocalDraftRecord = {
  id: 'newer',
  markdown: '# Newer draft\n\n你好',
  createdAt: '2026-06-29T00:01:00.000Z',
  updatedAt: '2026-06-29T00:02:00.000Z',
  lastSavedAt: '2026-06-29T00:02:00.000Z',
}

describe('localDrafts', () => {
  it('distinguishes an empty store from an unreadable snapshot', () => {
    expect(parseLocalDrafts(null)).toEqual([])
    expect(parseLocalDrafts('[]')).toEqual([])
    expect(() => parseLocalDrafts('not-json')).toThrow()
    expect(() => parseLocalDrafts(JSON.stringify({ id: 'not-array' }))).toThrow()
    expect(() => parseLocalDrafts(JSON.stringify([olderDraft, { markdown: 'unreadable' }]))).toThrow()
  })

  it('rejects ambiguous draft identities instead of replacing one body with another', () => {
    expect(() => parseLocalDrafts(JSON.stringify([olderDraft, { ...newerDraft, id: olderDraft.id }]))).toThrow()
    expect(() => parseLocalDrafts(JSON.stringify([{ ...olderDraft, id: '' }]))).toThrow()
  })

  it('sorts drafts newest first and preserves intentionally empty records', () => {
    const drafts = normalizeLocalDrafts([
      olderDraft,
      { ...newerDraft, id: 'blank', markdown: '   ' },
      newerDraft,
    ])

    expect(drafts.map(draft => draft.id)).toEqual(['blank', 'newer', 'older'])
  })

  it('migrates legacy untitled drafts to distinct gap-filled numbers', () => {
    const untitledOld: LocalDraftRecord = {
      id: 'u-old',
      markdown: '```\n```',
      createdAt: '2026-06-28T00:00:00.000Z',
      updatedAt: '2026-06-28T00:00:00.000Z',
      lastSavedAt: null,
    }
    const untitledNew: LocalDraftRecord = {
      ...untitledOld,
      id: 'u-new',
      createdAt: '2026-06-30T00:00:00.000Z',
    }
    const migrated = assignUntitledDraftNames([
      untitledNew,
      untitledOld,
      olderDraft, // has a content title — keeps deriving it, earns no number
      { ...newerDraft, id: 'held', markdown: '```\n```', displayName: 'Untitled-1' }, // frozen
    ])

    const byId = new Map(migrated.map(draft => [draft.id, draft.displayName]))
    // Oldest untitled first, filling around the already-held number 1.
    expect(byId.get('u-old')).toBe('Untitled-2')
    expect(byId.get('u-new')).toBe('Untitled-3')
    expect(byId.get('held')).toBe('Untitled-1')
    expect(byId.get('older')).toBeUndefined()
  })

  it('leaves the draft list untouched when no untitled draft needs a number', () => {
    const drafts = [olderDraft, { ...newerDraft, displayName: 'Trip plan' }]
    expect(assignUntitledDraftNames(drafts)).toBe(drafts)
  })

  it('upserts drafts by id and keeps the latest markdown', () => {
    const drafts = upsertLocalDraft([olderDraft], {
      ...olderDraft,
      markdown: '# Updated draft',
      updatedAt: '2026-06-29T00:03:00.000Z',
    })

    expect(drafts).toHaveLength(1)
    expect(drafts[0].markdown).toBe('# Updated draft')
    expect(drafts[0].createdAt).toBe(olderDraft.createdAt)
  })

  it('keeps every draft when a new one pushes past the old 20-draft cap', () => {
    // Twenty saved drafts, oldest (draft-1) to newest (draft-20).
    const existing: LocalDraftRecord[] = Array.from({ length: 20 }, (_, index) => {
      const minute = String(index).padStart(2, '0')
      return {
        id: `draft-${index + 1}`,
        markdown: `# Draft ${index + 1}\n\nbody`,
        createdAt: `2026-06-29T00:${minute}:00.000Z`,
        updatedAt: `2026-06-29T00:${minute}:00.000Z`,
        lastSavedAt: `2026-06-29T00:${minute}:00.000Z`,
      }
    })

    const withTwentyFirst = upsertLocalDraft(existing, {
      id: 'draft-21',
      markdown: '# Draft 21\n\nbody',
      createdAt: '2026-06-29T00:20:00.000Z',
      updatedAt: '2026-06-29T00:20:00.000Z',
      lastSavedAt: '2026-06-29T00:20:00.000Z',
    })

    // The 21st draft must not evict the oldest — all 21 survive, in storage too.
    expect(withTwentyFirst).toHaveLength(21)
    const persistedIds = parseLocalDrafts(serializeLocalDrafts(withTwentyFirst)).map(
      draft => draft.id,
    )
    expect(persistedIds).toContain('draft-1')
    expect(persistedIds).toHaveLength(21)
  })

  it('migrates legacy draft records without created time', () => {
    const legacyDraft = {
      id: 'legacy',
      markdown: '# Legacy draft',
      updatedAt: '2026-06-29T00:04:00.000Z',
      lastSavedAt: null,
    }

    expect(parseLocalDrafts(JSON.stringify([legacyDraft]))[0]).toMatchObject({
      ...legacyDraft,
      createdAt: legacyDraft.updatedAt,
    })
  })

  it('removes drafts by id', () => {
    expect(removeLocalDraft([olderDraft, newerDraft], 'older').map(draft => draft.id)).toEqual([
      'newer',
    ])
  })

  it('serializes normalized drafts for local storage', () => {
    const serialized = serializeLocalDrafts([olderDraft, newerDraft])

    expect(parseLocalDrafts(serialized).map(draft => draft.id)).toEqual(['newer', 'older'])
  })

  it('renames drafts and trims the chosen name', () => {
    const drafts = renameLocalDraft([olderDraft, newerDraft], 'older', '  Trip plan  ')

    expect(drafts.find(draft => draft.id === 'older')?.displayName).toBe('Trip plan')
    expect(drafts.find(draft => draft.id === 'newer')?.displayName).toBeUndefined()
    // Renaming is a metadata change, not an edit — it must not reorder the list.
    expect(drafts.find(draft => draft.id === 'older')?.updatedAt).toBe(olderDraft.updatedAt)
  })

  it('ignores empty rename requests', () => {
    const renamed = renameLocalDraft([olderDraft], 'older', 'Trip plan')

    expect(renameLocalDraft(renamed, 'older', '   ')).toEqual(renamed)
  })

  it('keeps a rename through storage round-trips and content upserts', () => {
    const renamed = renameLocalDraft([olderDraft], 'older', 'Trip plan')

    expect(parseLocalDrafts(serializeLocalDrafts(renamed))[0].displayName).toBe('Trip plan')

    const updated = upsertLocalDraft(renamed, {
      ...olderDraft,
      markdown: '# Updated content',
      updatedAt: '2026-06-29T00:05:00.000Z',
    })
    expect(updated[0].displayName).toBe('Trip plan')
  })
})
