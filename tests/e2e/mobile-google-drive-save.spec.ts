import { expect, test, type Page } from '@playwright/test'
import { installAndroidAppMock, type MockCapacitorWindow } from './helpers/androidAppMock'
import { newBlankDocument } from './helpers/drafts'

test.describe.configure({ timeout: 60000 })

async function chooseDrive(page: Page, connected: boolean) {
  await installAndroidAppMock(page, undefined, { googleDriveCloud: { connected } })
  await newBlankDocument(page)
  await page.getByTestId('editor-host').click()
  await page.keyboard.insertText('Drive draft')
  await chooseDestination(page)
}

async function chooseDestination(page: Page) {
  await page.getByTestId('editor-menu-button').click()
  await page.getByTestId('save-to-device-button').click()
  await page.getByRole('button', { name: /Google Drive/ }).click()
  await page.getByTestId('cloud-name-input').fill('Notes.md')
}

function currentTrip(page: Page) {
  return page.evaluate(() => (window as unknown as MockCapacitorWindow).__cloudRequestId)
}

async function completeAuth(page: Page, pickedFileIds: string[]) {
  await page.evaluate(ids => {
    const win = window as unknown as MockCapacitorWindow
    win.__googleDriveAuthComplete?.({
      provider: 'googledrive', connected: true, pickedFileIds: ids,
      requestId: win.__cloudRequestId, accountSession: 'picker-session',
    })
  }, pickedFileIds)
}

for (const target of ['root', 'sign-in', 'folder'] as const) {
  test(`Google Drive Save as keeps the editor and uses the chosen parent (${target})`, async ({ page }) => {
    await chooseDrive(page, target !== 'sign-in')
    if (target !== 'folder') {
      await page.getByRole('radio', { name: 'My Drive' }).check()
    }
    await page.getByTestId('cloud-name-confirm').click()

    if (target !== 'root') {
      await expect.poll(() => page.evaluate(() =>
        (window as unknown as MockCapacitorWindow).__googleDrivePickMode,
      )).toBe(target === 'folder' ? 'folder' : 'root')
      await completeAuth(page, target === 'folder' ? ['nested-folder'] : [])
    }
    await expect.poll(() => page.evaluate(() =>
      (window as unknown as MockCapacitorWindow).__cloudCreateOptions,
    )).toMatchObject({
      provider: 'googledrive',
      accountSession: target === 'root' ? 'drive-session' : 'picker-session',
      parentId: target === 'folder' ? 'nested-folder' : '',
      name: 'Notes.md',
      markdown: expect.stringContaining('Drive draft'),
    })
    if (target === 'root') {
      expect(await page.evaluate(() =>
        (window as unknown as MockCapacitorWindow).__googleDrivePickMode,
      )).toBeUndefined()
    }
    await expect(page.getByTestId('editor-host')).toContainText('Drive draft')
    await expect(page.locator('main.app-shell')).not.toHaveAttribute('inert', '')
    await expect.poll(() => page.evaluate(() =>
      localStorage.getItem('marktext-for-android:recent-documents'),
    )).toContain('cloud:googledrive:drive-copy')
  })
}

test('Back cancels the My Drive sign-in and ignores a late completion', async ({ page }) => {
  await chooseDrive(page, false)
  await page.getByRole('radio', { name: 'My Drive' }).check()
  await page.getByTestId('cloud-name-confirm').click()
  await expect(page.getByRole('dialog', { name: /browser sign-in/ })).toBeVisible()
  await page.evaluate(() => (window as unknown as MockCapacitorWindow).__emitCapacitorAppBackButton?.())
  await expect(page.getByRole('dialog', { name: 'Save as' })).toBeHidden()
  await completeAuth(page, [])
  await expect(page.getByTestId('editor-host')).toContainText('Drive draft')
  expect(await page.evaluate(() =>
    (window as unknown as MockCapacitorWindow).__cloudCreateOptions,
  )).toBeUndefined()
})

test('a canceled folder picker cannot supply the destination or account for a later pick', async ({ page }) => {
  await chooseDrive(page, true)
  await page.getByTestId('cloud-name-confirm').click()
  await expect.poll(() => currentTrip(page)).toBeTruthy()
  const first = await currentTrip(page)
  await page.evaluate(() => (window as unknown as MockCapacitorWindow).__emitCapacitorAppBackButton?.())
  await expect(page.locator('#drive-folder-pick-title')).toBeHidden()
  await chooseDestination(page)
  await page.getByTestId('cloud-name-confirm').click()
  await expect.poll(() => currentTrip(page)).not.toBe(first)

  await page.evaluate(async requestId => {
    const win = window as unknown as MockCapacitorWindow
    win.__googleDriveAuthComplete?.({
      provider: 'googledrive', requestId, accountSession: 'old-session',
      connected: true, pickedFileIds: ['old-folder'],
    })
    await new Promise(resolve => requestAnimationFrame(resolve))
  }, first)
  await expect(page.locator('#drive-folder-pick-title')).toBeVisible()
  expect(await page.evaluate(() => (window as unknown as MockCapacitorWindow).__cloudCreateOptions))
    .toBeUndefined()
  await completeAuth(page, ['new-folder'])
  await expect.poll(() => page.evaluate(() => (window as unknown as MockCapacitorWindow).__cloudCreateOptions))
    .toMatchObject({ parentId: 'new-folder', accountSession: 'picker-session' })
})

test('browser Back without a redirect releases the save overlay and preserves the draft', async ({ page }) => {
  await chooseDrive(page, true)
  await page.getByTestId('cloud-name-confirm').click()
  await expect.poll(() => currentTrip(page)).toBeTruthy()
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await expect(page.locator('#drive-folder-pick-title')).toBeHidden()
  await expect(page.getByTestId('editor-host')).toContainText('Drive draft')
  await completeAuth(page, ['abandoned'])
  expect(await page.evaluate(() => (window as unknown as MockCapacitorWindow).__cloudCreateOptions))
    .toBeUndefined()
})
