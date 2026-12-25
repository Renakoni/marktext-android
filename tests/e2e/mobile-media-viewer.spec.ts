import { expect, test } from '@playwright/test'
import { installAndroidAppMock, type MockCapacitorWindow } from './helpers/androidAppMock'
import { openLocalDraft } from './helpers/drafts'

test('diagram preview zooms without duplicating live SVG ids or leaving the document', async ({ page }) => {
  await installAndroidAppMock(page)
  await openLocalDraft(page, {
    id: 'diagram-viewer',
    title: /Diagram viewer/,
    markdown: '# Diagram viewer\n\n```mermaid\ngraph TD\n  A[Start] --> B[Done]\n```\n',
  })
  const view = page.locator('.mu-diagram-view')
  await expect(view).toBeVisible({ timeout: 30000 })
  await view.click()
  const dialog = page.getByTestId('media-viewer')
  await expect(dialog).toBeVisible()
  await expect.poll(() => dialog.locator('img').evaluate(img => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)
  await expect(page.getByTestId('viewer-close')).toBeFocused()
  await expect(page.locator('svg[id^="mu-mermaid-"]')).toHaveCount(1)
  await page.getByTestId('viewer-zoom-in').click()
  await expect(page.getByTestId('viewer-fit')).toHaveText('150%')
  await page.getByTestId('viewer-fit').click()
  await expect(page.getByTestId('viewer-fit')).toHaveText('100%')
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(view).toBeFocused()

  await page.getByTestId('editor-menu-button').click()
  await page.getByTestId('reading-mode-toggle-button').click()
  await page.locator('.mu-diagram-preview').click()
  await expect(dialog).toBeVisible()
  await page.evaluate(() => (window as MockCapacitorWindow).__emitCapacitorAppBackButton?.())
  await expect(dialog).toBeHidden()
  await expect(page.locator('.mu-editor')).toHaveAttribute('contenteditable', 'false')
})
