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

// Jump upgrade from the single-key format with a newer draft array also present.
export const legacyMarkdown = '\uFEFF# 旧单稿\r\n\r\n空格  \r\n\t\n'
export const oldDrafts = [
  {
    id: 'renamed', displayName: '山路', markdown: '保留尾部空格  \r\n',
    createdAt: '2026-06-10T09:00:00.000Z', updatedAt: '2026-06-20T12:00:00.000Z',
    lastSavedAt: '2026-06-20T12:00:00.000Z',
  },
  {
    id: 'numbered', displayName: 'Untitled-7', markdown: ' \t\r\n',
    updatedAt: '2026-06-19T12:00:00.000Z', lastSavedAt: null,
  },
  {
    id: 'empty', displayName: 'Cleared', markdown: '',
    updatedAt: '2026-06-18T12:00:00.000Z', lastSavedAt: null,
  },
  {
    id: 'android-recovery:content://test/hidden',
    markdown: '![hidden](marktext-image://local/hidden.png)\r\n',
    updatedAt: '2026-06-17T12:00:00.000Z', lastSavedAt: null,
  },
]
