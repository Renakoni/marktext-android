import { expect, test } from '@playwright/test'
import { installAndroidAppMock, type MockCapacitorWindow } from './helpers/androidAppMock'
import { expectEditorReady } from './helpers/editor'
import { getDraftStorage, openLocalDraft } from './helpers/drafts'

test('opening and leaving a whitespace draft without editing preserves the original text', async ({ page }) => {
  await openLocalDraft(page, { id: 'spaces', markdown: '   ', title: /Untitled/ })
  await page.getByTestId('back-button').click()
  await expect(page.getByTestId('new-document-button')).toBeVisible()
  expect(JSON.parse(await getDraftStorage(page))).toMatchObject([{ id: 'spaces', markdown: '   ' }])
})

test('leaving the source textarea flushes an edit before the idle delay', async ({ page }) => {
  await openLocalDraft(page, {
    id: 'blur', markdown: '# Before', title: /Before/,
    settings: { sourceCodeModeEnabled: true, autoSaveDelay: 10 }, waitFor: 'source-mode',
  })
  const source = page.getByTestId('source-mode-editor')
  await source.fill('saved on blur')
  await source.blur()
  await expect.poll(async () => JSON.parse(await getDraftStorage(page) || '[]'), { timeout: 4000 })
    .toMatchObject([{ id: 'blur', markdown: 'saved on blur' }])
})

test('a background save distinguishes whitespace, deliberate clearing and a fresh empty draft', async ({ page }) => {
  await openLocalDraft(page, {
    id: 'retained', markdown: '# Before', title: /Before/,
    settings: { sourceCodeModeEnabled: true }, waitFor: 'source-mode',
  })
  const source = page.getByTestId('source-mode-editor')
  for (const markdown of ['   ', '\n', '']) {
    await source.fill(markdown)
    await page.evaluate(() => window.dispatchEvent(new Event('pagehide')))
    await expect.poll(async () => JSON.parse(await getDraftStorage(page) || '[]'))
      .toMatchObject([{ id: 'retained', markdown }])
  }
  await page.reload()
  await page.getByRole('button', { name: /Untitled/ }).click()
  await expect(source).toHaveValue('')
  await page.getByTestId('back-button').click()
  await page.getByTestId('new-document-button').click()
  await expect(source).toBeVisible()
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')))
  expect(JSON.parse(await getDraftStorage(page))).toMatchObject([{ id: 'retained', markdown: '' }])
})

interface PendingWritesWindow extends MockCapacitorWindow {
  writes: string[]
  finishWrite: () => void
}

test('background, blur and Back wait for the newest revision before reopening', async ({ page }) => {
  const file = {
    sourceUri: 'content://test/revisions', displayName: 'Revisions.md',
    markdown: '# Revisions\n\nStart', canWrite: true, persisted: true,
  }
  await installAndroidAppMock(page, file, { pendingOpenWithEvent: { document: file } })
  await page.goto('/')
  await expectEditorReady(page)
  await page.evaluate(() => {
    const win = window as unknown as PendingWritesWindow
    const bridge = win.Capacitor!
    const send = bridge.nativePromise!
    win.writes = []
    let committed = ''
    bridge.nativePromise = async (plugin, name, options) => {
      if (name === 'writeMarkdownDocument') {
        const text = String(options?.markdown)
        win.writes.push(text)
        await new Promise<void>(resolve => { win.finishWrite = resolve })
        committed = text
      }
      const result = await send(plugin, name, options)
      return name === 'readMarkdownDocument' ? { ...result as object, markdown: committed } : result
    }
  })

  const host = page.getByTestId('editor-host')
  await host.click()
  await page.keyboard.press('End')
  await page.keyboard.press('Enter')
  await page.keyboard.type('revision seven')
  await page.evaluate(() => (window as unknown as PendingWritesWindow).__emitCapacitorAppPause!())
  const writes = () => page.evaluate(() => (window as unknown as PendingWritesWindow).writes)
  await expect.poll(writes).toEqual([expect.stringContaining('revision seven')])

  await page.keyboard.type(' then eight')
  await expect(host).toContainText('revision seven then eight')
  await page.evaluate(() => {
    const win = window as unknown as PendingWritesWindow
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    win.__emitCapacitorAppStateChange!(false)
    win.__emitCapacitorAppPause!()
  })
  await page.getByTestId('back-button').click()
  expect(await writes()).toHaveLength(1)
  await page.evaluate(() => (window as unknown as PendingWritesWindow).finishWrite())
  await expect.poll(writes).toEqual([
    expect.stringContaining('revision seven'),
    expect.stringContaining('revision seven then eight'),
  ])
  await expect(host).toBeVisible()
  await page.evaluate(() => (window as unknown as PendingWritesWindow).finishWrite())
  await expect(page.getByTestId('new-document-button')).toBeVisible()
  await page.getByRole('button', { name: /Revisions/ }).first().click()
  await expectEditorReady(page)
  await expect(host).toContainText('revision seven then eight')
  expect(await writes()).toHaveLength(2)
})
