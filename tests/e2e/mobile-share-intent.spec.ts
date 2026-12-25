import { expect, test } from '@playwright/test'
import { installAndroidAppMock, longPress, type MockCapacitorWindow } from './helpers/androidAppMock'
import { expectEditorReady } from './helpers/editor'

test.describe.configure({ timeout: 60000 })

test('imports shared Android text as a local draft on app launch', async ({ page }) => {
  await installAndroidAppMock(page, undefined, {
    pendingShareEvent: {
      document: {
        sourceUri: null,
        displayName: 'Shared From QQ.md',
        providerName: 'Android share',
        pathHint: 'Shared From QQ.md',
        mimeType: 'text/plain',
        markdown: '# Shared From QQ\n\nreceived as plain text',
        canWrite: false,
        persisted: false,
        shareKind: 'text',
      },
    },
  })
  await page.addInitScript(() => localStorage.clear())
  await page.goto('/')

  await expectEditorReady(page)
  await expect(page.getByTestId('editor-host')).toContainText('Shared From QQ')
  await expect(page.getByText('Imported shared text as a local draft.')).toBeVisible()

  const storage = await page.evaluate(() => ({
    drafts: localStorage.getItem('marktext-for-android:drafts') ?? '',
    recentDocuments: localStorage.getItem('marktext-for-android:recent-documents') ?? '',
  }))
  expect(storage.drafts).toContain('received as plain text')
  expect(storage.recentDocuments).not.toContain('Shared From QQ')
})

test('imports a shared Markdown file without durable access as a local draft', async ({ page }) => {
  await installAndroidAppMock(page, undefined, {
    pendingShareEvent: {
      document: {
        sourceUri: 'content://test/share-stream',
        displayName: 'Shared Stream.md',
        providerName: 'Test Documents',
        pathHint: 'Shared Stream.md',
        mimeType: 'text/markdown',
        markdown: '# Shared Stream\n\nreceived as a content URI',
        canWrite: false,
        persisted: false,
        shareKind: 'stream',
      },
    },
  })
  await page.addInitScript(() => localStorage.clear())
  await page.goto('/')

  await expectEditorReady(page)
  await expect(page.getByTestId('editor-host')).toContainText('Shared Stream')
  await expect(page.getByText('Imported this file as a local draft.')).toBeVisible()

  const storage = await page.evaluate(() => ({
    drafts: localStorage.getItem('marktext-for-android:drafts') ?? '',
    recentDocuments: localStorage.getItem('marktext-for-android:recent-documents') ?? '',
  }))
  expect(storage.drafts).toContain('Shared Stream.md')
  expect(storage.drafts).toContain('received as a content URI')
  expect(storage.recentDocuments).not.toContain('content://test/share-stream')
})

test('shares the current draft as a Markdown file through Android', async ({ page }) => {
  await installAndroidAppMock(page)
  await page.addInitScript(() => localStorage.clear())
  await page.goto('/')
  await page.waitForFunction(() => {
    const win = window as unknown as MockCapacitorWindow
    return (win.__androidDocumentListenerCount?.('shareDocument') ?? 0) > 0
  })

  await page.getByTestId('new-document-button').click()
  await expectEditorReady(page)
  await page.getByTestId('editor-host').click()
  await page.keyboard.type('# Share Out Note')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter')
  await page.keyboard.type('send to QQ or another Android target')
  await expect(page.getByTestId('editor-host')).toContainText('send to QQ')
  await expect
    .poll(async () => page.evaluate(() => localStorage.getItem('marktext-for-android:drafts') ?? ''))
    .toContain('Share Out Note')

  await page.getByTestId('editor-menu-button').click()
  await expect(page.getByTestId('share-document-button')).toBeVisible()
  await page.getByTestId('share-document-button').click()

  await expect(page.getByText('Share sheet opened')).toBeVisible()
  const shareOptions = await page.evaluate(() => {
    const win = window as unknown as MockCapacitorWindow
    return win.__lastAndroidShareOptions
  })
  expect(shareOptions?.suggestedName).toBe('Share Out Note.md')
  expect(shareOptions?.markdown).toContain('send to QQ or another Android target')
  expect(shareOptions?.attachImages).toBe(true)
  expect(shareOptions?.attachLinkedImages).toBe(false)
})

test('passes the Markdown-only image sharing setting to Android share', async ({ page }) => {
  await installAndroidAppMock(page)
  await page.goto('/')
  await page.evaluate(() => {
    localStorage.clear()
    localStorage.setItem('marktext-for-android:settings-ui', JSON.stringify({
      shareImages: 'link-only',
      shareLinkedImages: true,
    }))
  })
  await page.reload()
  await page.waitForFunction(() => {
    const win = window as unknown as MockCapacitorWindow
    return (win.__androidDocumentListenerCount?.('shareDocument') ?? 0) > 0
  })

  await page.getByTestId('new-document-button').click()
  await expectEditorReady(page)
  await page.getByTestId('editor-host').click()
  await page.keyboard.type('# Markdown Only Share')

  await page.getByTestId('editor-menu-button').click()
  await page.getByTestId('share-document-button').click()
  await expect(page.getByText('Share sheet opened')).toBeVisible()

  const shareOptions = await page.evaluate(() => {
    const win = window as unknown as MockCapacitorWindow
    return win.__lastAndroidShareOptions
  })
  expect(shareOptions?.attachImages).toBe(false)
  expect(shareOptions?.attachLinkedImages).toBe(false)
})

test('shares image destinations across a selection only after opting in to linked images', async ({ page }) => {
  await installAndroidAppMock(page)
  const src = 'marktext-image://android/content%3A%2F%2Fgallery%2F1'
  await page.addInitScript(source => {
    localStorage.clear()
    localStorage.setItem('marktext-for-android:settings-ui', JSON.stringify({ shareLinkedImages: true }))
    localStorage.setItem('marktext-for-android:drafts', JSON.stringify(
      ['Mountain draft', 'Beach draft'].map((title, index) => ({
        id: `share-${index}`,
        markdown: `# ${title}\n\n![](${source})\n\n${source}`,
        updatedAt: `2026-07-01T0${8 - index}:00:00.000Z`,
        lastSavedAt: `2026-07-01T0${8 - index}:00:00.000Z`,
      })),
    ))
  }, src)
  await page.goto('/')
  await longPress(page, page.getByRole('button', { name: /Beach draft/ }))
  await page.getByRole('button', { name: /Mountain draft/ }).click()
  await expect(page.getByTestId('home-selection-count')).toHaveText('2')
  await page.getByTestId('home-selection-menu').click()
  await page.getByTestId('home-selection-share').click()
  await expect(page.getByTestId('home-selection-bar')).toBeHidden()
  const options = await page.evaluate(() => (window as unknown as MockCapacitorWindow).__lastAndroidShareOptions)
  expect(options).toMatchObject({ attachImages: true, attachLinkedImages: true })
  const documents = options?.documents as Array<{ markdown: string, imageRanges: unknown[] }>
  expect(documents).toHaveLength(2)
  for (const document of documents) {
    const start = document.markdown.indexOf(src)
    expect(start).toBeGreaterThan(0)
    expect(document.imageRanges).toEqual([{ start, end: start + src.length }])
  }
})

test('preserves an active local draft before opening a warm Android share', async ({ page }) => {
  await installAndroidAppMock(page)
  await page.addInitScript(() => localStorage.clear())
  await page.goto('/')
  await page.waitForFunction(() => {
    const win = window as unknown as MockCapacitorWindow
    return (win.__androidDocumentListenerCount?.('shareDocument') ?? 0) > 0
  })

  await page.getByTestId('new-document-button').click()
  await expectEditorReady(page)
  await page.getByTestId('editor-host').click()
  await page.keyboard.type('# Draft Before Share')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter')
  await page.keyboard.type('preserve this draft')
  await expect(page.getByTestId('editor-host')).toContainText('preserve this draft')
  await expect
    .poll(async () => page.evaluate(() => localStorage.getItem('marktext-for-android:drafts') ?? ''))
    .toContain('Draft Before Share')

  await page.evaluate(() => {
    const win = window as unknown as MockCapacitorWindow
    win.__emitAndroidShareDocument?.({
      document: {
        sourceUri: null,
        displayName: 'Warm Share.md',
        providerName: 'Android share',
        pathHint: 'Warm Share.md',
        mimeType: 'text/plain',
        markdown: '# Warm Share\n\nincoming while editing',
        canWrite: false,
        persisted: false,
        shareKind: 'text',
      },
    })
  })

  await expect(page.getByTestId('editor-host')).toContainText('Warm Share')
  const drafts = await page.evaluate(() => localStorage.getItem('marktext-for-android:drafts') ?? '')
  expect(drafts).toContain('Draft Before Share')
  expect(drafts).toContain('Warm Share')
})

test('a warm Android share closes an open table sheet and never touches the new document', async ({
  page,
}) => {
  await installAndroidAppMock(page)
  await page.addInitScript(() => localStorage.clear())
  await page.goto('/')
  await page.waitForFunction(() => {
    const win = window as unknown as MockCapacitorWindow
    return (win.__androidDocumentListenerCount?.('shareDocument') ?? 0) > 0
  })

  await page.getByTestId('new-document-button').click()
  await expectEditorReady(page)
  await page.getByTestId('editor-host').click()
  await page.keyboard.type('document A body')

  await page.getByTestId('toolbar-expand-button').click()
  await page.getByTestId('toolbar-group-switcher').click()
  await page.getByTestId('toolbar-section-option-insert').click()
  await page.getByTestId('toolbar-command-paragraph.table').click()
  await expect(page.getByTestId('table-insert-sheet')).toBeVisible()

  await page.evaluate(() => {
    const win = window as unknown as MockCapacitorWindow
    win.__emitAndroidShareDocument?.({
      document: {
        sourceUri: null,
        displayName: 'Warm Share.md',
        providerName: 'Android share',
        pathHint: 'Warm Share.md',
        mimeType: 'text/plain',
        markdown: '# Warm Share\n\nreplaced under the sheet',
        canWrite: false,
        persisted: false,
        shareKind: 'text',
      },
    })
  })

  await expect(page.getByTestId('editor-host')).toContainText('replaced under the sheet')
  // The sheet was opened for document A: it must not survive the editor
  // replacement, and no stale insertion may reach the new document.
  await expect(page.getByTestId('table-insert-sheet')).toBeHidden()
  await expect(page.getByTestId('editor-host').locator('figure.mu-table')).toHaveCount(0)
})

test('a warm Android share closes an open link sheet and never touches the new document', async ({
  page,
}) => {
  await installAndroidAppMock(page)
  await page.addInitScript(() => localStorage.clear())
  await page.goto('/')
  await page.waitForFunction(() => {
    const win = window as unknown as MockCapacitorWindow
    return (win.__androidDocumentListenerCount?.('shareDocument') ?? 0) > 0
  })

  await page.getByTestId('new-document-button').click()
  await expectEditorReady(page)
  await page.getByTestId('editor-host').click()
  await page.keyboard.type('document A body')

  await page.getByTestId('toolbar-expand-button').click()
  await page.getByTestId('toolbar-group-switcher').click()
  await page.getByTestId('toolbar-section-option-insert').click()
  await page.getByTestId('toolbar-command-format.hyperlink').click()
  await expect(page.getByTestId('link-insert-sheet')).toBeVisible()
  await page.getByTestId('link-url-input').fill('https://example.com/stale')

  await page.evaluate(() => {
    const win = window as unknown as MockCapacitorWindow
    win.__emitAndroidShareDocument?.({
      document: {
        sourceUri: null,
        displayName: 'Warm Share.md',
        providerName: 'Android share',
        pathHint: 'Warm Share.md',
        mimeType: 'text/plain',
        markdown: '# Warm Share\n\nreplaced under the link sheet',
        canWrite: false,
        persisted: false,
        shareKind: 'text',
      },
    })
  })

  await expect(page.getByTestId('editor-host')).toContainText('replaced under the link sheet')
  // The sheet was opened for document A: it must not survive the editor
  // replacement, and the staged URL must never reach the new document.
  await expect(page.getByTestId('link-insert-sheet')).toBeHidden()
  await expect(page.getByTestId('editor-host')).not.toContainText('example.com/stale')
})

test('shows a safe notice when an Android share is rejected', async ({ page }) => {
  await installAndroidAppMock(page, undefined, {
    pendingShareEvent: {
      errorCode: 'UNSUPPORTED_SHARE_DOCUMENT',
      message: 'Share a Markdown file',
    },
  })
  await page.addInitScript(() => localStorage.clear())
  await page.goto('/')

  await expect(page.getByRole('heading', { name: 'MarkText' })).toBeVisible()
  await expect(page.getByText('Share Markdown text or a Markdown file.')).toBeVisible()
  await expect(page.getByTestId('editor-host')).toBeHidden()
})

test('uses share-specific copy for unsupported shared file URIs', async ({ page }) => {
  await installAndroidAppMock(page, undefined, {
    pendingShareEvent: {
      errorCode: 'INVALID_SHARE_SOURCE_URI',
      message: 'This Android share did not provide a supported file URI',
    },
  })
  await page.addInitScript(() => localStorage.clear())
  await page.goto('/')

  await expect(page.getByRole('heading', { name: 'MarkText' })).toBeVisible()
  await expect(page.getByText('This Android share did not provide a supported file URI.')).toBeVisible()
  await expect(page.getByText('This recent file can no longer be opened.')).toBeHidden()
})
