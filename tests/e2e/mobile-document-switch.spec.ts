import { expect, test, type Page } from '@playwright/test'
import { installAndroidAppMock, type MockCapacitorWindow } from './helpers/androidAppMock'
import { expectEditorReady } from './helpers/editor'

test.describe.configure({ timeout: 60000 })

interface PendingReadWindow extends MockCapacitorWindow {
  readCount?: number
  finishRead?: (fail: boolean) => void
}

async function delayRead(page: Page, method: string) {
  await page.evaluate(method => {
    const win = window as unknown as PendingReadWindow
    const bridge = win.Capacitor!
    const nativePromise = bridge.nativePromise!
    bridge.nativePromise = (plugin, name, options) => {
      if (name !== method) return nativePromise(plugin, name, options)
      win.readCount = (win.readCount ?? 0) + 1
      return new Promise((resolve, reject) => {
        win.finishRead = fail => {
          if (fail) reject({ code: 'DOCUMENT_NOT_FOUND', message: 'missing' })
          else resolve({
            fileId: 'slow', displayName: 'Slow.md', markdown: '# Previous file',
            sourceUri: 'content://test/slow', canWrite: false, persisted: true,
            providerName: 'OneDrive', encoding: 'utf8', hasEncodingBom: false, eTag: 'old',
            accountSession: options?.accountSession,
          })
        }
      })
    }
  }, method)
}

async function finishRead(page: Page, fail: boolean) {
  await page.evaluate(async fail => {
    const win = window as unknown as PendingReadWindow
    win.finishRead!(fail)
    // Let the bridge promise and Vue's render queue settle before inspecting the UI.
    await new Promise(resolve => requestAnimationFrame(resolve))
  }, fail)
}

async function startDownload(page: Page) {
  await installAndroidAppMock(page, undefined, {
    oneDriveCloud: {
      accountName: 'Test',
      folders: {
        '': [
          { id: 'slow', name: 'Slow.md', isFolder: false },
          { id: 'folder', name: 'Folder', isFolder: true },
        ],
        folder: [{ id: 'other', name: 'Other.md', isFolder: false }],
      },
    },
  })
  await page.goto('/')
  await page.getByTestId('open-file-button').click()
  await delayRead(page, 'readCloudDocument')
  await page.getByRole('button', { name: /OneDrive/ }).click()
  await page.getByRole('button', { name: /Slow.md/ }).click()
  await expect(page.getByRole('button', { name: /Slow.md/ }).getByRole('status'))
    .toHaveText('Opening the picked document…')
}

test('a late OneDrive download cannot replace a newly edited draft or update Recents', async ({ page }) => {
  await startDownload(page)
  await page.locator('.cloud-browser-back').click()
  await page.locator('.open-locations-back').click()
  await page.getByTestId('new-document-button').click()
  await expectEditorReady(page)
  const host = page.getByTestId('editor-host')
  await host.locator('.mu-paragraph').first().click()
  await page.keyboard.insertText('Current draft')
  await expect(host).toContainText('Current draft')

  await finishRead(page, false)

  await expect(host).toContainText('Current draft')
  await expect(page.getByText('Read only', { exact: true })).toBeHidden()
  expect(await host.evaluate(el => el.contains(document.activeElement))).toBe(true)
  expect(await page.evaluate(() => localStorage.getItem('marktext-for-android:recent-documents') ?? ''))
    .not.toContain('Slow.md')
})

test('a late download error cannot replace the folder list after leaving and returning', async ({ page }) => {
  await startDownload(page)
  await page.locator('.cloud-browser-back').click()
  await page.getByRole('button', { name: /OneDrive/ }).click()
  await expect(page.getByRole('button', { name: /Slow.md/ })).toBeVisible()
  await finishRead(page, true)
  await expect(page.getByRole('button', { name: /Slow.md/ })).toBeEnabled()
  await expect(page.getByRole('alert')).toBeHidden()
})

test('a failed system picker cannot navigate away from a later visit to Open', async ({ page }) => {
  await installAndroidAppMock(page)
  await page.goto('/')
  await page.getByTestId('open-file-button').click()
  await delayRead(page, 'openMarkdownDocument')
  await page.getByRole('button', { name: /This phone/ }).click()
  await page.locator('.open-locations-back').click()
  await page.getByTestId('open-file-button').click()
  await finishRead(page, true)
  await expect(page.getByRole('button', { name: /This phone/ })).toBeVisible()
})

test('selecting a different folder abandons a download on the same screen', async ({ page }) => {
  await startDownload(page)
  await page.getByRole('button', { name: 'Folder' }).click()
  await finishRead(page, false)
  await expect(page.getByRole('button', { name: 'Other.md' })).toBeEnabled()
  await expect(page.getByTestId('editor-host')).toBeHidden()
})

test('returning to Open ignores a previous login and keeps the current exchange locked', async ({ page }) => {
  await installAndroidAppMock(page, undefined, { googleDriveCloud: { connected: true } })
  await page.goto('/')
  await page.getByTestId('open-file-button').click()
  await delayRead(page, 'readCloudDocument')
  const drive = page.getByRole('button', { name: /Google Drive/ })
  const requestId = () => page.evaluate(() => (window as unknown as MockCapacitorWindow).__cloudRequestId)
  await drive.click()
  await expect.poll(requestId).toBeTruthy()
  const first = await requestId()
  await page.locator('.open-locations-back').click()
  await page.getByTestId('open-file-button').click()
  await drive.click()
  await expect.poll(requestId).not.toBe(first)
  await page.evaluate(async previous => {
    const win = window as unknown as PendingReadWindow
    win.__googleDriveAuthComplete!({
      provider: 'googledrive', requestId: previous, accountSession: 'old-session',
      connected: true, pickedFileIds: ['old'],
    })
    win.__cloudAuthPending!({ provider: 'googledrive', requestId: win.__cloudRequestId })
    document.dispatchEvent(new Event('visibilitychange'))
    await new Promise(resolve => requestAnimationFrame(resolve))
  }, first)
  await expect(drive).toBeDisabled()
  expect(await page.evaluate(() => (window as unknown as PendingReadWindow).readCount)).toBeUndefined()
  await page.evaluate(() => {
    const win = window as unknown as PendingReadWindow
    win.__googleDriveAuthComplete!({
      provider: 'googledrive', requestId: win.__cloudRequestId, connected: false,
      errorCode: 'CLOUD_AUTH_CANCELED',
    })
  })
  await expect(drive).toBeEnabled()
  await expect(page.getByRole('alert')).toBeHidden()
})

test('a duplicate Drive completion starts only one download', async ({ page }) => {
  await installAndroidAppMock(page, undefined, { googleDriveCloud: { connected: true } })
  await page.goto('/')
  await page.getByTestId('open-file-button').click()
  await delayRead(page, 'readCloudDocument')
  await page.getByRole('button', { name: /Google Drive/ }).click()
  await page.evaluate(() => {
    const win = window as unknown as PendingReadWindow
    const event = {
      provider: 'googledrive', connected: true, pickedFileIds: ['slow'],
      requestId: win.__cloudRequestId, accountSession: 'drive-session',
    }
    win.__googleDriveAuthComplete!(event)
    win.__googleDriveAuthComplete!(event)
  })
  await expect.poll(() => page.evaluate(() => (window as unknown as PendingReadWindow).readCount)).toBe(1)
  await finishRead(page, false)
  await expect(page.getByTestId('editor-host')).toContainText('Previous file', { timeout: 30000 })
  await expect(page.locator('.document-heading p')).toHaveText('Read only')
})

test('Back from a destination picker protects the draft before opening an Intent', async ({ page }) => {
  await installAndroidAppMock(page)
  await page.addInitScript(() => {
    localStorage.setItem('marktext-for-android:settings-ui', JSON.stringify({ localDrafts: false }))
  })
  await page.goto('/')
  await page.getByTestId('new-document-button').click()
  await expectEditorReady(page)
  await page.getByTestId('editor-host').click()
  await page.keyboard.insertText('Only copy')
  await page.getByTestId('editor-menu-button').click()
  await page.getByTestId('save-to-device-button').click()
  await expect(page.locator('.save-flow-screen')).toBeVisible()
  await page.evaluate(() => {
    const win = window as unknown as MockCapacitorWindow
    win.__emitAndroidOpenWithDocument!({
      document: {
        sourceUri: 'content://test/incoming', displayName: 'Incoming.md',
        markdown: 'Incoming', persisted: true,
      },
    })
    win.__emitCapacitorAppBackButton!()
  })
  await expect(page.getByTestId('incoming-open-prompt')).toBeVisible()
  await page.getByTestId('prompt-keep-editing-button').click()
  await expect(page.getByTestId('editor-host')).toContainText('Only copy')
  await expect(page.locator('.save-flow-screen')).toBeHidden()
})
