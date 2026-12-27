export interface StoredIndex<T> {
  status: 'complete' | 'partial' | 'unavailable'
  records: T[]
}

// Only a missing key or an explicit [] proves an empty list. A projection
// that dropped any rows can be displayed, but must not drive a rewrite.
export function parseStoredIndex<T>(
  value: string | null | undefined,
  project: (rows: unknown[]) => T[],
): StoredIndex<T> {
  if (value === null) return { status: 'complete', records: [] }
  const unavailable: StoredIndex<T> = { status: 'unavailable', records: [] }
  if (!value) return unavailable
  try {
    const rows: unknown = JSON.parse(value)
    if (!Array.isArray(rows)) return unavailable
    const records = project(rows)
    if (records.length === rows.length) return { status: 'complete', records }
    return records.length ? { status: 'partial', records } : unavailable
  } catch {
    return unavailable
  }
}
