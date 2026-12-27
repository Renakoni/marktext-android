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
        tx.onabort = () => reject(tx.error)
        try {
          const request = issue(tx.objectStore('snapshots'))
          tx.oncomplete = () => resolve(request.result)
        } catch (error) {
          // A synchronous failure queuing the second write must undo the first.
          tx.abort()
          reject(error)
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
  return snapshotTransaction('readonly', store => store.get(MIGRATION_SOURCE))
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
    const request = store.put(value, 'drafts')
    if (source !== undefined) store.put(source, MIGRATION_SOURCE)
    return request
  })
  return null
}
