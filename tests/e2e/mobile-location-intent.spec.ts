import { expect, test, type Page } from '@playwright/test'
import { installAndroidAppMock, type MockCapacitorWindow } from './helpers/androidAppMock'
import { newBlankDocument } from './helpers/drafts'
import { expectEditorReady } from './helpers/editor'

test.describe.configure({ timeout: 60000 })

const account = 'Fieldwork-' + 'project'.repeat(7)
const parentFolder = 'Summer-' + 'documentation'.repeat(6)
const leafFolder = 'West bank'
const cloud = {
  accountName: account,
  folders: {
    '': [{ id: 'parent', name: parentFolder, isFolder: true }],
    parent: [{ id: 'leaf', name: leafFolder, isFolder: true }],
    leaf: [{ id: 'note', name: 'Field notes.md', isFolder: false }],
  },
}

async function showDestinations(page: Page) {
  await installAndroidAppMock(page, undefined, {
    oneDriveCloud: cloud,
    googleDriveCloud: { connected: false },
  })
  await newBlankDocument(page)
  await page.getByTestId('editor-host').click()
  await page.keyboard.insertText('Trip journal')
  await page.getByTestId('editor-menu-button').click()
  await page.getByTestId('save-to-device-button').click()
  await expect(page.getByRole('dialog', { name: 'Save as', exact: true })).toBeVisible()
}

test('a phone file still opens when neither cloud plugin is available', async ({ page }) => {
  await installAndroidAppMock(page, {
    sourceUri: 'content://test/local', displayName: 'Local.md', markdown: '# On this phone',
  })
  await page.goto('/')
  await page.getByTestId('open-file-button').click()
  await expect(page.getByRole('heading', { name: 'Open', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: /OneDrive/ })).toBeDisabled()
  await expect(page.getByRole('button', { name: /Google Drive/ })).toBeDisabled()
  await page.getByRole('button', { name: /This phone/ }).click()
  await expectEditorReady(page)
  await expect(page.getByTestId('editor-host')).toContainText('On this phone')
})

test('save labels the next step and cancel keeps the active draft', async ({ page }) => {
  await showDestinations(page)
  const save = page.getByRole('dialog', { name: 'Save as', exact: true })
  await expect(save.getByRole('button', { name: /Google Drive/ })).toContainText('Sign in to save')
  await expect(save.getByRole('button', { name: /This phone/ })).toContainText('Choose a folder')
  await save.getByRole('button', { name: 'Cancel' }).click()
  await expect(save).toBeHidden()
  await expect(page.getByTestId('editor-host')).toContainText('Trip journal')
  await expect(page.getByTestId('editor-host')).toHaveCount(1)
})

test('shows the account and full destination, and cancels from a nested folder', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  await showDestinations(page)
  await page.getByRole('button', { name: /OneDrive/ }).click()
  await expect(page.getByTestId('cloud-name-confirm')).toHaveText('Choose a folder')
  await page.getByTestId('cloud-name-confirm').click()
  const dialog = page.getByRole('dialog', { name: /Choose a folder/ })
  await expect(dialog.locator('.cloud-browser-screen')).toHaveCSS('width', '320px')
  await dialog.getByRole('button', { name: parentFolder }).click()
  await dialog.getByRole('button', { name: leafFolder }).click()
  await expect(dialog).toContainText(account)
  await expect(dialog).toContainText(parentFolder)
  await expect(dialog).toContainText(leafFolder)
  await expect(dialog.getByRole('button', { name: 'Field notes.md' })).toBeDisabled()
  for (const [width, height] of [[740, 320], [320, 640]]) {
    await page.setViewportSize({ width, height })
    if (width === 320) await page.evaluate(() => { document.documentElement.style.fontSize = '200%' })
    const save = dialog.getByRole('button', { name: 'Save here' })
    await expect(save).toBeInViewport()
    await expect(save).toHaveAccessibleDescription(leafFolder)
    await expect(dialog.locator('.cloud-browser-destination')).toBeInViewport()
    for (const block of ['.cloud-browser-content', '.cloud-browser-account', '.cloud-browser-path']) {
      const label = dialog.locator(block)
      await expect(label).toBeVisible()
      expect(await label.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    }
  }
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(dialog).toBeHidden()
  await expect(page.getByTestId('editor-host')).toContainText('Trip journal')
  expect(await page.evaluate(() => (window as unknown as MockCapacitorWindow).__cloudCreateOptions)).toBeUndefined()
})

for (const operation of ['open', 'save'] as const) {
  test(`keeps the chosen OneDrive folder with the recent file after ${operation}`, async ({ page }) => {
    if (operation === 'open') {
      await installAndroidAppMock(page, undefined, { oneDriveCloud: cloud })
      await page.goto('/')
      await page.getByTestId('open-file-button').click()
    } else {
      await showDestinations(page)
    }
    await page.evaluate(() => {
      const bridge = (window as unknown as MockCapacitorWindow).Capacitor!
      const original = bridge.nativePromise!
      bridge.nativePromise = (plugin, method, options) => {
        if (method !== 'readCloudDocument' && method !== 'createCloudDocument') {
          return original(plugin, method, options)
        }
        return Promise.resolve({
          accountSession: options?.accountSession, fileId: 'note', displayName: 'Field notes.md',
          providerName: 'OneDrive', markdown: '# Morning walk', canWrite: true, eTag: 'v1',
          encoding: 'utf8', hasEncodingBom: false,
        })
      }
    })
    await page.getByRole('button', { name: /OneDrive/ }).click()
    if (operation === 'save') {
      await page.getByTestId('cloud-name-input').fill('Field notes.md')
      await page.getByTestId('cloud-name-confirm').click()
    }
    await page.getByRole('button', { name: parentFolder }).click()
    await page.getByRole('button', { name: leafFolder }).click()
    await page.getByRole('button', { name: operation === 'save' ? 'Save here' : 'Field notes.md' }).click()
    await expect.poll(() => page.evaluate(() =>
      JSON.parse(localStorage.getItem('marktext-for-android:recent-documents') ?? '[]')[0],
    )).toMatchObject({
      sourceUri: 'cloud:onedrive:note',
      displayName: 'Field notes.md',
      pathHint: parentFolder + '/' + leafFolder + '/Field notes.md',
    })
  })
}

test('opening a folder announces loading and retry, with no save action', async ({ page }) => {
  await installAndroidAppMock(page, undefined, { oneDriveCloud: cloud })
  await page.goto('/')
  interface Pending extends MockCapacitorWindow { ready?: () => void; fail?: () => void }
  await page.evaluate(() => {
    const win = window as unknown as Pending
    const bridge = win.Capacitor!
    const original = bridge.nativePromise!
    bridge.nativePromise = (plugin, method, options) => {
      if (method === 'getCloudAccountState' && options?.provider === 'onedrive') {
        return new Promise(resolve => { win.ready = () => resolve(original(plugin, method, options)) })
      }
      if (method === 'listCloudFolder' && !win.fail) {
        return new Promise((_, reject) => {
          win.fail = () => reject({ code: 'CLOUD_NETWORK_FAILED' })
        })
      }
      return original(plugin, method, options)
    }
  })
  await page.getByTestId('open-file-button').click()
  const oneDrive = page.getByRole('button', { name: /OneDrive/ })
  await expect(oneDrive).toBeDisabled()
  await expect(page.getByRole('button', { name: /This phone/ })).toBeEnabled()
  await page.evaluate(() => (window as unknown as Pending).ready!())
  await oneDrive.click()
  await expect(page.getByRole('status')).toContainText('Loading')
  await page.evaluate(() => (window as unknown as Pending).fail!())
  await expect(page.getByRole('alert')).toContainText('Check the connection')
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByRole('button', { name: parentFolder })).toBeEnabled()
  await expect(page.getByRole('button', { name: 'Save here' })).toHaveCount(0)
})

test('Escape cancels the name or folder step without creating a file', async ({ page }) => {
  await showDestinations(page)
  await page.getByRole('button', { name: /OneDrive/ }).click()
  await expect(page.getByTestId('cloud-name-input')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.getByTestId('editor-menu-button').click()
  await page.getByTestId('save-to-device-button').click()
  await page.getByRole('button', { name: /OneDrive/ }).click()
  await page.getByTestId('cloud-name-confirm').click()
  await expect(page.getByRole('button', { name: 'Save here' })).toBeEnabled()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByTestId('editor-host')).toContainText('Trip journal')
  expect(await page.evaluate(() => (window as unknown as MockCapacitorWindow).__cloudCreateOptions)).toBeUndefined()
})

test('reports lost access in the selected language and keeps saving unavailable', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('marktext-for-android:locale', 'zh-CN'))
  await installAndroidAppMock(page, undefined, { oneDriveCloud: cloud })
  await newBlankDocument(page)
  await page.evaluate(() => {
    const bridge = (window as unknown as MockCapacitorWindow).Capacitor!
    const original = bridge.nativePromise!
    bridge.nativePromise = (plugin, method, options) => method === 'listCloudFolder'
      ? Promise.reject({ code: 'CLOUD_PERMISSION_DENIED' })
      : original(plugin, method, options)
  })
  await page.getByTestId('editor-host').click()
  await page.keyboard.insertText('Draft')
  await page.getByTestId('editor-menu-button').click()
  await page.getByTestId('save-to-device-button').click()
  await page.getByRole('button', { name: /OneDrive/ }).click()
  await page.getByTestId('cloud-name-confirm').click()
  await expect(page.getByRole('alert')).toContainText('访问权限')
  await expect(page.getByRole('button', { name: '重试' })).toBeEnabled()
  await expect(page.locator('.cloud-browser-save-bar button')).toBeDisabled()
})
