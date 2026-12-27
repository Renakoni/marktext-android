import { expect, test } from '@playwright/test'
import { installAndroidAppMock, type MockCapacitorWindow } from './helpers/androidAppMock'
import { newBlankDocument } from './helpers/drafts'
import { expectEditorReady } from './helpers/editor'
import { chooseThisPhoneSaveDestination } from './helpers/saveAs'

test.describe.configure({ timeout: 60000 })

interface CloudWindow extends MockCapacitorWindow {
  writes?: Record<string, unknown>[]
  folders?: Array<[unknown, unknown]>
}

test('a cloud conflict preserves the edit and lets the user save a local copy', async ({ page }) => {
  await installAndroidAppMock(page, {
    sourceUri: 'content://test/copy', displayName: 'Copy.md', markdown: '',
  }, {
    oneDriveCloud: {
      accountName: 'Test',
      folders: { '': [{ id: 'note', name: 'Note.md', isFolder: false }] },
    },
  })
  await page.goto('/')
  await page.evaluate(() => {
    const win = window as unknown as CloudWindow
    const bridge = win.Capacitor!
    const original = bridge.nativePromise!
    win.writes = []
    bridge.nativePromise = (plugin, method, options = {}) => {
      if (method === 'readCloudDocument') return Promise.resolve({
        fileId: 'note', displayName: 'Note.md', providerName: 'OneDrive', canWrite: true,
        encoding: 'utf8', markdown: 'Opened version', eTag: 'A', accountSession: options.accountSession,
      })
      if (method === 'writeCloudDocument') {
        win.writes!.push(options)
        return Promise.reject({ code: 'CLOUD_DOCUMENT_CONFLICT' })
      }
      return original(plugin, method, options)
    }
  })
  await page.getByTestId('open-file-button').click()
  await page.getByRole('button', { name: /OneDrive/ }).click()
  await page.getByRole('button', { name: 'Note.md' }).click()
  await expectEditorReady(page)
  await page.getByTestId('editor-host').click()
  await page.keyboard.press('End')
  await page.keyboard.insertText(' New edit')
  await expect(page.getByTestId('editor-host')).toContainText('New edit')
  await page.getByTestId('back-button').click()
  await expect(page.getByTestId('android-exit-prompt')).toContainText('changed in the cloud')
  await expect(page.getByTestId('prompt-keep-recovery-button')).toBeVisible()
  const writes = await page.evaluate(() => (window as unknown as CloudWindow).writes!)
  expect(writes.length).toBeGreaterThan(0)
  for (const write of writes) expect(write).toMatchObject({
    provider: 'onedrive', fileId: 'note', eTag: 'A', accountSession: 'onedrive-session',
  })
  await page.getByTestId('prompt-save-copy-button').click()
  await chooseThisPhoneSaveDestination(page)
  await expect.poll(() => page.evaluate(() =>
    (window as unknown as CloudWindow).__lastAndroidCreateOptions?.markdown,
  )).toContain('New edit')
})

test('OneDrive reauthorization clears the old folder before Save here is enabled', async ({ page }) => {
  await installAndroidAppMock(page, undefined, {
    oneDriveCloud: {
      accountName: 'Test',
      folders: { '': [{ id: 'old-folder', name: 'Before', isFolder: true }] },
    },
  })
  await newBlankDocument(page)
  await page.evaluate(() => {
    const win = window as unknown as CloudWindow
    const bridge = win.Capacitor!
    const original = bridge.nativePromise!
    win.folders = []
    bridge.nativePromise = (plugin, method, options = {}) => {
      if (method === 'listCloudFolder') {
        win.folders!.push([options.accountSession, options.folderId ?? ''])
        if (options.folderId === 'old-folder') return Promise.reject({ code: 'CLOUD_AUTH_EXPIRED' })
        if (options.accountSession === 'next-session') return Promise.resolve({ entries: [] })
      }
      if (method === 'createCloudDocument') {
        win.__cloudCreateOptions = options
        return Promise.resolve({
          fileId: 'new', displayName: options.name, eTag: 'created', accountSession: options.accountSession,
        })
      }
      return original(plugin, method, options)
    }
  })
  await page.getByTestId('editor-host').click()
  await page.keyboard.insertText('Draft for OneDrive')
  await page.getByTestId('editor-menu-button').click()
  await page.getByTestId('save-to-device-button').click()
  await page.getByRole('button', { name: /OneDrive/ }).click()
  await page.getByTestId('cloud-name-confirm').click()
  await page.getByRole('button', { name: 'Before' }).click()
  await expect(page.getByRole('alert')).toContainText(/sign in/i)
  await expect(page.getByRole('button', { name: 'Save here' })).toBeHidden()
  await page.getByRole('button', { name: 'Sign in to OneDrive' }).click()
  await page.evaluate(() => {
    const win = window as unknown as CloudWindow
    win.__googleDriveAuthComplete!({
      provider: 'onedrive', requestId: win.__cloudRequestId, connected: true,
      accountSession: 'next-session', accountName: 'Test',
    })
  })
  await page.getByRole('button', { name: 'Save here' }).click()
  expect(await page.evaluate(() => (window as unknown as CloudWindow).folders)).toEqual([
    ['onedrive-session', ''], ['onedrive-session', 'old-folder'], ['next-session', ''],
  ])
  await expect.poll(() => page.evaluate(() => (window as unknown as CloudWindow).__cloudCreateOptions))
    .toMatchObject({ provider: 'onedrive', accountSession: 'next-session', parentId: '' })
})
