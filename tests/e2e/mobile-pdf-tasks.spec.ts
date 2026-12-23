import { expect, test } from '@playwright/test'
import { installAndroidAppMock, type MockCapacitorWindow } from './helpers/androidAppMock'
import { openLocalDraft } from './helpers/drafts'

test('PDF export keeps numbered parents and distinguishes checked and unchecked tasks', async ({ page }) => {
  await installAndroidAppMock(page)
  await openLocalDraft(page, {
    id: 'print-tasks',
    title: /Task report/,
    markdown: '# Task report\n\n1. Parent\n   - [x] Done\n   - [ ] Pending\n2. Next\n',
  })
  await page.getByTestId('editor-menu-button').click()
  await page.getByTestId('export-pdf-button').click()
  const html = await page.waitForFunction(() => (window as unknown as MockCapacitorWindow).__lastAndroidPdfHtml)
  await page.emulateMedia({ media: 'print' })
  await page.setContent(await html.jsonValue() ?? '')

  const parent = page.locator('.markdown-body ol > li').first()
  await expect(parent).toContainText('Parent')
  await expect(parent).not.toHaveCSS('list-style-type', 'none')
  const tasks = parent.locator('ul > li')
  await expect(tasks).toHaveCount(2)
  await expect(tasks.first()).toHaveCSS('list-style-type', 'none')
  const boxes = tasks.locator('input[type="checkbox"]')
  await expect(boxes.first()).toBeChecked()
  await expect(boxes.last()).not.toBeChecked()
  await expect(boxes.first()).toHaveCSS('background-color', 'rgb(28, 28, 28)')
  await expect(boxes.last()).toHaveCSS('background-color', 'rgb(255, 255, 255)')
  expect(await boxes.first().evaluate(el => getComputedStyle(el, '::after').content)).toBe('""')
})
