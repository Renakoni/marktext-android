// Synthetic persisted data for startup and maintenance tests. No provider access needed.
export const storedRecent = {
  id: 'android-document:content://test/visible',
  kind: 'android-document',
  sourceUri: 'content://test/visible',
  displayName: 'visible.md',
  title: 'Visible',
  providerName: null,
  pathHint: null,
  markdownPreview: null,
  updatedAt: '2026-06-29T00:02:00.000Z',
  lastOpenedAt: '2026-06-29T00:03:00.000Z',
  lastSavedAt: null,
  autosaveState: 'clean',
  canWrite: true,
}

export const partialRecents = JSON.stringify([
  storedRecent,
  { id: 'android-document:content://test/hidden', sourceUri: 'content://test/hidden' },
])

export const partialImageRegistry = JSON.stringify({
  version: 1,
  managedFileNames: ['visible.png', 'hidden.png'],
  protectedFileNames: ['visible.png', null],
})
