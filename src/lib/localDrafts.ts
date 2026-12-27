import {
  getCustomDisplayName,
  getUntitledNumber,
  hasDerivedTitle,
} from './documentState'
import { parseStoredIndex } from './storedIndex'

export interface LocalDraftRecord {
  id: string
  markdown: string
  createdAt: string
  updatedAt: string
  lastSavedAt: string | null
  /** Explicit user-chosen name; when set it beats content-derived titles. */
  displayName?: string
}

type StoredLocalDraftRecord = Omit<LocalDraftRecord, 'createdAt'> & {
  createdAt?: string
}

function isStoredLocalDraftRecord(value: unknown): value is StoredLocalDraftRecord {
  if (!value || typeof value !== 'object') {
    return false
  }

  const record = value as Partial<LocalDraftRecord>
  return (
    typeof record.id === 'string' && record.id.trim().length > 0 &&
    typeof record.markdown === 'string' &&
    (typeof record.createdAt === 'string' || record.createdAt === undefined) &&
    typeof record.updatedAt === 'string' &&
    (typeof record.lastSavedAt === 'string' || record.lastSavedAt === null) &&
    (typeof record.displayName === 'string' || record.displayName === undefined)
  )
}

function normalizeLocalDraftRecord(record: StoredLocalDraftRecord): LocalDraftRecord {
  return {
    ...record,
    createdAt: record.createdAt ?? record.updatedAt,
  }
}

function compareDraftsByUpdateTime(left: StoredLocalDraftRecord, right: StoredLocalDraftRecord) {
  return Date.parse(right.updatedAt) - Date.parse(left.updatedAt)
}

/**
 * Sorts drafts newest-first. Only the editor knows whether clearing text
 * should remove a record. Persistence must never cap this list: each record is
 * the only durable copy of that draft's content, so evicting the oldest to fit
 * a limit would silently lose a user's work ("never lose a word"). Any list
 * length limit belongs to the home projection as a presentation-only slice
 * (see `normalizeRecentDocuments`), never here.
 */
export function normalizeLocalDrafts(records: StoredLocalDraftRecord[]) {
  const seen = new Set<string>()
  const normalized: LocalDraftRecord[] = []

  for (const rawRecord of [...records].sort(compareDraftsByUpdateTime)) {
    const record = normalizeLocalDraftRecord(rawRecord)
    if (seen.has(record.id)) {
      continue
    }

    seen.add(record.id)
    normalized.push(record)
  }

  return normalized
}

export function parseLocalDraftIndex(value: string | null) {
  return parseStoredIndex(value, rows => normalizeLocalDrafts(rows.filter(isStoredLocalDraftRecord)))
}

export function parseLocalDrafts(value: string | null) {
  // An empty or partial result would let the next autosave erase unreadable drafts.
  const index = parseLocalDraftIndex(value)
  if (index.status !== 'complete') throw new Error('Invalid draft snapshot')
  return index.records
}

export function serializeLocalDrafts(records: LocalDraftRecord[]) {
  return JSON.stringify(normalizeLocalDrafts(records))
}

export function upsertLocalDraft(records: LocalDraftRecord[], draft: LocalDraftRecord) {
  const existingDraft = records.find(record => record.id === draft.id)
  const nextDraft = {
    ...draft,
    createdAt: existingDraft?.createdAt ?? draft.createdAt,
    displayName: draft.displayName ?? existingDraft?.displayName,
  }

  return normalizeLocalDrafts([
    nextDraft,
    ...records.filter(record => record.id !== draft.id),
  ])
}

export function removeLocalDraft(records: LocalDraftRecord[], id: string) {
  return records.filter(record => record.id !== id)
}

/**
 * One-time migration for drafts saved before per-draft numbering: a draft with
 * no name of its own and no content title used to fall back to the shared
 * `Untitled-1`, so several read as the same thing. Give each such draft a
 * distinct, gap-filled `Untitled-N` (oldest first) alongside any numbers that
 * are already frozen, leaving named and content-titled drafts untouched.
 * Returns the same array reference when nothing needs assigning.
 */
export function assignUntitledDraftNames(records: LocalDraftRecord[]): LocalDraftRecord[] {
  const taken = new Set<number>()
  for (const record of records) {
    const number = getUntitledNumber(record.displayName)
    if (number !== null) {
      taken.add(number)
    }
  }

  const assigned = new Map<string, string>()
  const oldestFirst = [...records].sort(
    (left, right) => Date.parse(left.createdAt) - Date.parse(right.createdAt),
  )
  let next = 1
  for (const record of oldestFirst) {
    const needsNumber =
      getCustomDisplayName(record.displayName ?? '') === undefined &&
      getUntitledNumber(record.displayName) === null &&
      !hasDerivedTitle(record.markdown)
    if (!needsNumber) {
      continue
    }

    while (taken.has(next)) {
      next += 1
    }
    taken.add(next)
    assigned.set(record.id, `Untitled-${next}`)
  }

  if (assigned.size === 0) {
    return records
  }

  return records.map(record =>
    assigned.has(record.id) ? { ...record, displayName: assigned.get(record.id) } : record,
  )
}

export function renameLocalDraft(records: LocalDraftRecord[], id: string, displayName: string) {
  const trimmedName = displayName.trim()

  // A rename needs a name; the rename sheet enforces this, and treating an
  // empty one as a no-op keeps the helper safe for any caller.
  if (!trimmedName) {
    return records
  }

  return records.map(record =>
    record.id === id ? { ...record, displayName: trimmedName } : record,
  )
}
