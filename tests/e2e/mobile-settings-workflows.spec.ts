import { expect, test, type Page } from '@playwright/test'
import { installAndroidAppMock } from './helpers/androidAppMock'
import { DRAFTS_STORAGE_KEY, SETTINGS_STORAGE_KEY } from './helpers/drafts'

test.describe.configure({ timeout: 60000 })

async function showSettings(page: Page, settings: Record<string, unknown> = {}) {
  await installAndroidAppMock(page)
  await page.goto('/')
  await page.evaluate(({ draftsKey, settingsKey, settings }) => {
    localStorage.clear()
    const now = '2026-07-07T10:00:00Z'
    localStorage.setItem(draftsKey, JSON.stringify([{
      id: 'my-draft', markdown: '# Private field notes', updatedAt: now, lastSavedAt: now,
    }]))
    localStorage.setItem(settingsKey, JSON.stringify(settings))
  }, { draftsKey: DRAFTS_STORAGE_KEY, settingsKey: SETTINGS_STORAGE_KEY, settings })
  await page.reload()
  await page.getByTestId('bottom-nav-settings').click()
  await expect(page.getByTestId('settings-index')).toBeVisible()
}

test('prioritizes what to change over toolbar and maintenance options', async ({ page }) => {
  await showSettings(page)
  const index = page.getByTestId('settings-index')
  const buttons = index.getByRole('button')
  const firstFour = await buttons.evaluateAll(rows => rows.slice(0, 4).map(row => row.dataset.testid))
  expect(firstFour).toEqual([
    'settings-entry-appearance', 'settings-entry-editing',
    'settings-entry-documents', 'settings-entry-images-sharing',
  ])
  await expect(buttons.nth(0)).toContainText('Font size')
  await expect(buttons.nth(1)).toContainText('Keyboard')
  await expect(buttons.nth(2)).toContainText('recovery')
})

test('previews appearance using sample text only, preserving older settings and toolbar order', async ({ page }) => {
  const original = {
    themeMode: 'retired-theme',
    toolbarCustomQuickCommands: '["italic","bold","link"]',
    selectionToolbarCustomCommands: '["copy","cut"]',
    fontSize: '23.8',
    trimTrailingNewline: 1,
    unknownFutureOption: 'preserve',
    unknownNestedOption: { choices: ['old', 'new'] },
  }
  await showSettings(page, original)
  const draft = () => page.evaluate(key => localStorage.getItem(key), DRAFTS_STORAGE_KEY)
  const before = await draft()
  await page.getByTestId('settings-entry-appearance').click()
  const sample = page.getByTestId('appearance-sample')
  await expect(sample).toContainText('Morning walk')
  await expect(sample).not.toContainText('Private field notes')
  await expect(sample.getByRole('textbox')).toHaveCount(0)
  await expect(page.getByTestId('editor-host')).toHaveCount(0)
  await expect(sample).toHaveCSS('font-size', '24px')
  await expect(page.getByTestId('settings-appearance-font-size')).toContainText('24px')
  const fallback = page.getByTestId('settings-appearance-theme-mode-fallback')
  await expect(fallback).toContainText('default')
  await expect(page.getByTestId('settings-appearance-theme-mode-option-system')).toHaveAttribute('aria-pressed', 'true')
  await page.getByTestId('settings-appearance-font-size').getByRole('slider').fill('32')
  await expect(sample).toHaveCSS('font-size', '32px')
  await page.getByTestId('settings-appearance-line-height').getByRole('slider').fill('2')
  await expect(sample).toHaveCSS('line-height', '64px')
  const settings = () => page.evaluate(key => JSON.parse(localStorage.getItem(key)!), SETTINGS_STORAGE_KEY)
  expect(await settings()).toMatchObject({ ...original, fontSize: 32, lineHeight: 2 })
  const light = await sample.evaluate(el => getComputedStyle(el).color)
  await page.getByTestId('settings-appearance-theme-mode-option-dark').click()
  await expect(fallback).toBeHidden()
  await expect(sample).not.toHaveCSS('color', light)
  expect((await settings()).themeMode).toBe('dark')
  await page.getByTestId('settings-detail-back').click()
  await page.getByTestId('settings-entry-advanced').click()
  await expect(page.getByTestId('settings-advanced-trailing-newline')).toContainText('Ensure one')
  await expect(page.getByTestId('settings-advanced-trailing-newline-fallback')).toHaveCount(0)
  await page.reload()
  expect(await draft()).toEqual(before)
})

test('keeps a single settings detail and unconfirmed work when resizing', async ({ page }) => {
  await page.setViewportSize({ width: 1120, height: 760 })
  await showSettings(page)
  const index = page.getByTestId('settings-index')
  const entry = page.getByTestId('settings-entry-appearance')
  await entry.click()
  const sample = page.getByTestId('appearance-sample')
  await expect(sample).toBeVisible()
  await expect(entry).toHaveAttribute('aria-current', 'page')
  const list = (await index.boundingBox())!
  const detail = (await sample.boundingBox())!
  expect(list.x + list.width).toBeLessThanOrEqual(detail.x)
  await page.getByTestId('settings-entry-advanced').click()
  await page.getByTestId('settings-advanced-clear-drafts-action').click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  for (const width of [320, 1120]) {
    await page.setViewportSize({ width, height: 640 })
    await expect(dialog).toHaveCount(1)
    await expect(page.getByTestId('settings-maintenance-cancel')).toBeInViewport()
    await expect(page.getByTestId('editor-host')).toHaveCount(0)
  }
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await page.setViewportSize({ width: 320, height: 640 })
  await expect(index).toBeHidden()
  await expect(page.getByTestId('settings-advanced-clear-drafts-action')).toBeFocused()
  await expect(page.getByTestId('settings-advanced-clear-drafts')).toBeInViewport()
  await page.getByTestId('settings-detail-back').click()
  await expect(page.getByTestId('settings-entry-advanced')).toBeFocused()
  await page.getByTestId('bottom-nav-documents').click()
  await expect(page.getByText('Private field notes')).toBeVisible()
})

test('fits a narrow window at double text size', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  await showSettings(page)
  const labelSize = () => page.getByTestId('settings-entry-appearance').getByText('Appearance', { exact: true })
    .evaluate(el => parseFloat(getComputedStyle(el).fontSize))
  const normal = await labelSize()
  await page.evaluate(() => { document.documentElement.style.fontSize = '200%' })
  expect(await labelSize()).toBeCloseTo(2 * normal)
  const screen = page.getByTestId('settings-screen')
  for (const id of ['appearance', 'editing', 'documents', 'images-sharing', 'advanced']) {
    await page.getByTestId('settings-entry-' + id).click()
    await expect(page.getByTestId('settings-detail-back')).toBeInViewport()
    await expect(page.getByTestId('settings-index')).toBeHidden()
    expect(await screen.evaluate(el => el.scrollWidth <= el.clientWidth), id).toBe(true)
    await page.getByTestId('settings-detail-back').click()
  }
})
