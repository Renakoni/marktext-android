const DATABASE_NAME = 'marktext-for-android:drafts'
const MIGRATION_SOURCE = 'migration-source'

// The draft list remains a single atomic snapshot, including recovery drafts.
// Resolve only after commit. A successful put can still be rolled back at quota.
function snapshotTransaction(
  mode: 'readonly' | 'readwrite',
  issue: (store: IDBObjectStore) => IDBRequest,
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DATABASE_NAME, 1)
    open.onupgradeneeded = () => open.result.createObjectStore('snapshots')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      try {
        const tx = db.transaction('snapshots', mode, { durability: 'strict' })
        tx.onabort = () => reject(tx.error ?? new DOMException('Draft transaction aborted', 'AbortError'))
        try {
          const request = issue(tx.objectStore('snapshots'))
          tx.oncomplete = () => resolve(request.result)
        } catch (error) {
          // A synchronous failure queuing the second write must undo the first.
          reject(error)
          tx.abort()
        }
      } catch (error) {
        reject(error)
      } finally {
        db.close()
      }
    }
  })
}

export async function indexedDraftMigrationSource() {
  if (typeof indexedDB === 'undefined') return undefined
  // Avoid creating a database on every startup for users still on localStorage.
  if (indexedDB.databases && !(await indexedDB.databases()).some(db => db.name === DATABASE_NAME)) {
    return undefined
  }
  let hasSnapshot = false
  const source = await snapshotTransaction('readonly', store => {
    const key = store.getKey('drafts')
    key.onsuccess = () => { hasSnapshot = key.result !== undefined }
    return store.get(MIGRATION_SOURCE)
  })
  // An older build may have committed data without recording the source.
  // Distinguish that ambiguous state from a database left empty by an abort.
  return source === undefined && hasSnapshot ? null : source
}

export async function indexedDraftSnapshot(value?: string | null, source?: string | null) {
  if (value === undefined) {
    const snapshot = await snapshotTransaction('readonly', store => store.get('drafts'))
    if (typeof snapshot !== 'string') throw new Error('Missing draft snapshot')
    return snapshot
  }
  await snapshotTransaction('readwrite', store => {
    if (value === null) {
      store.delete(MIGRATION_SOURCE)
      return store.delete('drafts')
    }
    if (source !== undefined) store.add(source, MIGRATION_SOURCE)
    return store.put(value, 'drafts')
  })
  return null
}
