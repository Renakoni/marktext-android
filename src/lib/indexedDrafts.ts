// The draft list remains a single atomic snapshot, including recovery drafts.
// Resolve only after commit. A successful put can still be rolled back at quota.
export function indexedDraftSnapshot(value?: string | null): Promise<string | null> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('marktext-for-android:drafts', 1)
    open.onupgradeneeded = () => open.result.createObjectStore('snapshots')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      try {
        const tx = db.transaction('snapshots', value === undefined ? 'readonly' : 'readwrite')
        const store = tx.objectStore('snapshots')
        const request = value === undefined
          ? store.get('drafts')
          : value === null ? store.delete('drafts') : store.put(value, 'drafts')
        tx.onabort = () => reject(tx.error)
        tx.oncomplete = () => {
          if (value === undefined && typeof request.result !== 'string') {
            reject(new Error('Missing draft snapshot'))
            return
          }
          resolve(value === undefined ? request.result : null)
        }
      } catch (error) {
        reject(error)
      } finally {
        db.close()
      }
    }
  })
}
