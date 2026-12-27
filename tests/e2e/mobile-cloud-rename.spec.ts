import { expect, test, type Page } from '@playwright/test'
import { installAndroidAppMock, longPress, type MockCapacitorWindow } from './helpers/androidAppMock'

test.describe.configure({ timeout: 60000 })

type Provider = 'onedrive' | 'googledrive'
interface RenameWindow extends MockCapacitorWindow {
  calls: { method: string; options: Record<string, unknown> }[]
  allowPreviousMenu?: () => void
}

async function selectCloudItem(page: Page, provider: Provider, failure?: string, locale = 'en') {
  await installAndroidAppMock(page, undefined, {
    oneDriveCloud: { accountName: 'Test', folders: {} },
    googleDriveCloud: { connected: true },
  })
  const sourceUri = `cloud:${provider}:note`
  const id = `android-document:${sourceUri}`
  const providerName = provider === 'onedrive' ? 'OneDrive' : 'Google Drive'
  await page.goto('/')
  await page.evaluate(({ sourceUri, id, providerName, locale }) => {
    const now = '2026-07-01T08:00:00.000Z'
    localStorage.clear()
    localStorage.setItem('marktext-for-android:locale', locale)
    localStorage.setItem('marktext-for-android:recent-documents', JSON.stringify([{
      id, sourceUri, providerName, kind: 'android-document', displayName: 'notes.md', title: 'notes',
      pathHint: 'notes.md', canWrite: true, markdownPreview: null, autosaveState: 'clean',
      createdAt: now, updatedAt: now, lastOpenedAt: now, lastSavedAt: null,
    }]))
    localStorage.setItem('marktext-for-android:pinned-documents', JSON.stringify([{ id, pinnedAt: now }]))
    localStorage.setItem('marktext-for-android:drafts', JSON.stringify([{
      id: `android-recovery:${sourceUri}`, markdown: 'Unsaved local edit', createdAt: now, updatedAt: now, lastSavedAt: null,
    }]))
  }, { sourceUri, id, providerName, locale })
  await page.reload()
  await page.evaluate(({ providerName, failure }) => {
    const win = window as unknown as RenameWindow
    const bridge = win.Capacitor!
    const original = bridge.nativePromise!
    win.calls = []
    bridge.nativePromise = (plugin, method, options = {}) => {
      if ((plugin === 'CloudDocuments' && method !== 'getCloudAccountState') || method === 'renameMarkdownDocument') {
        win.calls.push({ method, options })
      }
      const item = {
        fileId: 'note', displayName: 'notes.md', eTag: 'A', accountSession: options.accountSession,
      }
      if (method === 'getCloudRenameTarget') {
        if (failure === 'permission-race' && !win.allowPreviousMenu) {
          return new Promise(resolve => { win.allowPreviousMenu = () => resolve(item) })
        }
        if (failure === 'CLOUD_PERMISSION_DENIED' || failure === 'permission-race') {
          return Promise.reject({ code: 'CLOUD_PERMISSION_DENIED' })
        }
        return Promise.resolve(item)
      }
      if (method === 'readCloudDocument') return Promise.resolve({
        ...item, providerName, canWrite: true, encoding: 'utf8', markdown: '',
      })
      if (method === 'renameCloudDocument') {
        if (failure) return Promise.reject({ code: failure })
        return Promise.resolve({ ...item, displayName: 'trip-plan.md', eTag: 'B' })
      }
      return original(plugin, method, options)
    }
  }, { providerName, failure })
  await longPress(page, page.locator(`[data-doc-id="${id}"]`))
  expect(await page.evaluate(() => (window as unknown as RenameWindow).calls)).toEqual([])
  await page.getByTestId('home-selection-menu').click()
  return { id, sourceUri, providerName }
}

async function submitRename(page: Page) {
  await page.getByTestId('home-selection-rename').click()
  await expect(page.getByTestId('home-rename-input')).toHaveValue('notes')
  await page.getByTestId('home-rename-input').fill('trip-plan')
  await page.getByTestId('home-rename-confirm').click()
}

function readStorage(page: Page) {
  return page.evaluate(() => ({
    calls: (window as unknown as RenameWindow).calls,
    recents: JSON.parse(localStorage.getItem('marktext-for-android:recent-documents')!),
    pins: JSON.parse(localStorage.getItem('marktext-for-android:pinned-documents')!),
    drafts: JSON.parse(localStorage.getItem('marktext-for-android:drafts')!),
  }))
}

for (const provider of ['onedrive', 'googledrive'] as const) {
  test(`${provider} renames in place and retains the pin and recovery draft after reload`, async ({ page }) => {
    const { id, sourceUri, providerName } = await selectCloudItem(page, provider)
    await submitRename(page)
    await expect(page.locator(`[data-doc-id="${id}"]`)).toContainText('trip-plan')
    const { calls } = await readStorage(page)
    expect(calls.map(call => call.method)).toEqual(['getCloudRenameTarget', 'readCloudDocument', 'renameCloudDocument'])
    const accountSession = provider === 'onedrive' ? 'onedrive-session' : 'drive-session'
    expect(calls[2].options).toEqual({ provider, fileId: 'note', accountSession, eTag: 'A', newName: 'trip-plan' })

    await page.reload()
    await expect(page.locator(`[data-doc-id="${id}"]`)).toContainText('trip-plan')
    const { recents, pins, drafts } = await readStorage(page)
    expect(recents).toEqual([expect.objectContaining({
      id, sourceUri, providerName, title: 'trip-plan', displayName: 'trip-plan.md', pathHint: 'trip-plan.md',
    })])
    expect(pins).toEqual([expect.objectContaining({ id })])
    expect(drafts).toEqual([expect.objectContaining({
      id: `android-recovery:${sourceUri}`, markdown: 'Unsaved local edit',
    })])
  })

  test(`${provider} keeps the original record on a failed rename`, async ({ page }) => {
    const collision = provider === 'onedrive'
    await selectCloudItem(page, provider, collision ? 'CLOUD_NAME_EXISTS' : 'CLOUD_DOCUMENT_CONFLICT')
    const before = await readStorage(page)
    await submitRename(page)
    await expect(page.getByText(collision ? 'Choose another name' : 'changed in the cloud')).toBeVisible()
    const after = await readStorage(page)
    expect(after.recents).toEqual(before.recents)
    expect(after.pins).toEqual(before.pins)
    expect(after.drafts).toEqual(before.drafts)
    await expect(page.getByTestId('home-selection-bar')).toBeVisible()
  })
}

test('hides cloud rename and explains lost permission in the selected language', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 })
  await selectCloudItem(page, 'googledrive', 'CLOUD_PERMISSION_DENIED', 'zh-CN')
  const notice = page.getByRole('status').filter({ hasText: '检查权限' })
  await expect(notice).toBeInViewport({ ratio: 1 })
  // A visible home banner behind the open menu can still be unreadable.
  await expect.poll(() => notice.evaluate(element => {
    const { x, y, width, height } = element.getBoundingClientRect()
    return element.contains(document.elementFromPoint(x + width / 2, y + height / 2))
  })).toBe(true)
  await expect(page.getByTestId('home-selection-rename')).toHaveCount(0)
  await expect(page.getByTestId('home-selection-share')).toBeVisible()
  expect((await readStorage(page)).calls.map(call => call.method)).toEqual(['getCloudRenameTarget'])
})

test('ignores a late permission check after the menu was closed and reopened', async ({ page }) => {
  await selectCloudItem(page, 'onedrive', 'permission-race')
  await expect(page.getByText('Loading…')).toBeVisible()
  const menu = page.getByTestId('home-selection-menu')
  await menu.press('Escape')
  await expect(page.getByTestId('home-selection-share')).toBeHidden()
  await menu.click()
  await expect(page.getByText('Check access')).toBeVisible()
  await page.evaluate(async () => {
    (window as unknown as RenameWindow).allowPreviousMenu!()
    await new Promise(requestAnimationFrame)
  })
  await expect(page.getByText('Check access')).toBeVisible()
  await expect(page.getByTestId('home-selection-rename')).toHaveCount(0)
})
