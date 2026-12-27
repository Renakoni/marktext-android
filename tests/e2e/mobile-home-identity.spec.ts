import { expect, test, type Page } from '@playwright/test'
import { installAndroidAppMock, longPress, type MockCapacitorWindow } from './helpers/androidAppMock'

test.describe.configure({ timeout: 60000 })

type HomeState = 'files' | 'hidden' | 'damaged' | 'partial' | 'empty' | 'long'

async function seedHome(page: Page, state: HomeState = 'files') {
  await installAndroidAppMock(page)
  await page.goto('/')
  await page.evaluate(state => {
    localStorage.clear()
    const store = (key: string, value: unknown) =>
      localStorage.setItem('marktext-for-android:' + key, JSON.stringify(value))
    const now = '2026-07-04T09:10:00.000Z'
    if (state === 'damaged') {
      localStorage.setItem('marktext-for-android:recent-documents', '{')
    } else if (state === 'hidden') {
      store('settings-ui', { localDrafts: false })
      store('drafts', [{ id: 'private', markdown: '# Hidden', updatedAt: now, lastSavedAt: now }])
    } else if (state === 'long') {
      store('drafts', Array.from({ length: 105 }, (_, i) => ({
        id: 'draft-' + i, markdown: '# Draft ' + i, updatedAt: now, lastSavedAt: now,
      })))
    } else if (state === 'files' || state === 'partial') {
      const files = ['East', 'West'].map((folder, i) => ({
        kind: 'android-document', id: 'android-document:content://test/' + i,
        sourceUri: 'content://test/' + i, title: 'Field notes', displayName: 'walk.md',
        pathHint: folder + '/walk.md', providerName: 'Documents', markdownPreview: null,
        updatedAt: now, createdAt: now, lastOpenedAt: now, lastSavedAt: now,
        autosaveState: 'clean', canWrite: i === 0,
      }))
      store('recent-documents', state === 'partial' ? [...files, { broken: true }] : files)
      store('pinned-documents', [{ id: files[1].id, pinnedAt: now }])
      store('drafts', [{
        id: 'android-recovery:' + files[0].sourceUri, markdown: '# Field notes\n\nUnsaved local words',
        createdAt: now, updatedAt: '2026-07-05T09:10:00.000Z', lastSavedAt: null,
      }])
    }
  }, state)
  await page.reload()
  await expect(page.getByTestId('documents-screen')).toBeVisible()
}

const file = (page: Page, id: number) => page.locator(`[data-doc-id="android-document:content://test/${id}"]`)
const recovery = (page: Page) => page.locator('[data-doc-id="android-recovery:content://test/0"]')

test('identifies same-title files and the separate local recovery copy', async ({ page }) => {
  await seedHome(page)
  await expect(recovery(page)).toContainText('Local recovery copy')
  await expect(recovery(page)).toContainText('East/walk.md')
  await expect(file(page, 0)).toContainText('East/walk.md')
  await expect(file(page, 1)).toContainText('West/walk.md')
  await expect(file(page, 1)).toContainText('Read only')
  await expect(page.getByTestId('documents-screen')).not.toContainText('content://')
  await longPress(page, file(page, 1))
  await page.getByTestId('home-selection-menu').click()
  await expect(page.getByTestId('home-selection-rename')).toHaveCount(0)
  await expect(page.getByTestId('home-selection-share')).toBeVisible()
})

test('distinguishes removing a recent from permanently deleting a draft', async ({ page }) => {
  await seedHome(page)
  await longPress(page, file(page, 0))
  const remove = page.getByTestId('home-selection-delete')
  await expect(remove).toHaveAccessibleName('Remove from Recents')
  await remove.click()
  await expect(page.getByTestId('home-delete-confirm')).toHaveText('Remove from Recents')
  await page.getByTestId('home-delete-cancel').click()
  await recovery(page).click()
  await file(page, 1).click()
  await remove.click()
  const sheet = page.getByTestId('home-delete-sheet')
  await expect(sheet).toContainText(/Local drafts.*1/)
  await expect(sheet).toContainText(/Remove from Recents.*2/)
  await expect(sheet).toContainText('Original files are kept')
  const back = () => page.evaluate(() => (window as unknown as MockCapacitorWindow).__emitCapacitorAppBackButton!())
  await back()
  await expect(sheet).toBeHidden()
  await expect(page.getByTestId('home-selection-count')).toHaveText('3')
  await back()
  await expect(remove).toBeHidden()
  await expect(page.locator('[data-doc-id]')).toHaveCount(3)
})

test('keeps sharing available without offering index changes after a partial read', async ({ page }) => {
  await seedHome(page, 'partial')
  await expect(page.getByTestId('documents-screen')).toContainText('Reopen the app')
  await longPress(page, file(page, 0))
  await expect(page.getByTestId('home-selection-delete')).toHaveCount(0)
  await expect(page.getByTestId('home-selection-pin')).toHaveCount(0)
  await page.getByTestId('home-selection-menu').click()
  await expect(page.getByTestId('home-selection-rename')).toHaveCount(0)
  await expect(page.getByTestId('home-selection-share')).toBeVisible()
})

test('wraps home actions and file labels at double text size', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  await seedHome(page)
  const titleSize = () => recovery(page).getByText('Field notes')
    .evaluate(el => parseFloat(getComputedStyle(el).fontSize))
  const normal = await titleSize()
  await page.evaluate(() => { document.documentElement.style.fontSize = '200%' })
  await expect(page.getByTestId('new-document-button')).toBeInViewport()
  await expect(page.getByTestId('open-file-button')).toBeInViewport()
  expect(await titleSize()).toBeCloseTo(2 * normal)
  const label = page.getByTestId('bottom-nav-documents').getByText('Documents')
  expect(await label.evaluate(el => el.clientHeight <= Math.ceil(parseFloat(getComputedStyle(el).lineHeight)))).toBe(true)
  for (const root of [page.getByTestId('documents-screen'), page.getByRole('navigation')]) {
    expect(await root.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  }
})

test('keeps the real file name and unconfirmed rename through window changes', async ({ page }) => {
  await seedHome(page)
  await longPress(page, file(page, 0))
  await page.getByTestId('home-selection-menu').click()
  await page.getByTestId('home-selection-rename').click()
  const sheet = page.getByTestId('home-rename-sheet')
  const name = page.getByTestId('home-rename-input')
  await expect(sheet).toContainText('walk.md')
  await expect(name).toHaveValue('walk')
  await name.fill('tentative')
  for (const width of [1080, 320]) {
    await page.setViewportSize({ width, height: 540 })
    await expect(name).toHaveValue('tentative')
    await expect(file(page, 0)).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByTestId('home-rename-cancel')).toBeInViewport()
  }
  await page.getByTestId('home-rename-cancel').click()
  await expect(file(page, 0)).toContainText('East/walk.md')
})

test('keeps the selection controls reachable at the end of a long list', async ({ page }) => {
  await seedHome(page, 'long')
  await page.getByTestId('home-show-all-button').click()
  const last = page.locator('[data-doc-id]').last()
  await last.scrollIntoViewIfNeeded()
  await longPress(page, last)
  await expect(page.getByTestId('home-selection-menu')).toBeInViewport()
  for (const width of [1080, 320]) {
    await page.setViewportSize({ width, height: 560 })
    await expect(last).toHaveAttribute('aria-pressed', 'true')
    await expect(last).toBeInViewport()
  }
})

for (const state of ['empty', 'damaged', 'hidden'] as const) {
  test(`the ${state} home gives the right next step`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 })
    await seedHome(page, state)
    const home = page.getByTestId('documents-screen')
    await expect(home.getByTestId('new-document-button')).toHaveText('New document')
    await expect(home.getByTestId('open-file-button')).toBeInViewport()
    const empty = page.getByText('No recent Markdown files')
    if (state === 'empty') {
      await expect(empty).toBeVisible()
    } else {
      await expect(empty).toBeHidden()
      await expect(home).toContainText(state === 'hidden' ? 'Hidden by document settings' : 'Reopen the app')
    }
  })
}
