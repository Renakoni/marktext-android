import { expect, test } from '@playwright/test'
import { installAndroidAppMock, type MockCapacitorWindow } from './helpers/androidAppMock'
import { openLocalDraft } from './helpers/drafts'

test('PDF export wraps unbroken code with and without syntax highlighting', async ({ page }) => {
  await installAndroidAppMock(page)
  const identifier = 'longIdentifier'.repeat(32)
  await openLocalDraft(page, {
    id: 'print-code',
    title: /Code report/,
    markdown: ['# Code report', '', '~~~javascript', 'const ' + identifier + ' = 1', '~~~', '', '~~~', identifier, '~~~', ''].join('\n'),
  })
  await page.getByTestId('editor-menu-button').click()
  await page.getByTestId('export-pdf-button').click()
  const html = await page.waitForFunction(() => (window as unknown as MockCapacitorWindow).__lastAndroidPdfHtml)
  await page.emulateMedia({ media: 'print' })
  await page.setContent(await html.jsonValue() ?? '')

  const fences = page.locator('.markdown-body pre')
  await expect(fences).toHaveCount(2)
  for (const fence of await fences.all()) {
    const code = fence.locator('code')
    await expect(code).toContainText(identifier)
    await expect(code).toHaveCSS('white-space', 'pre-wrap')
    const overflow = await fence.evaluate(el => el.scrollWidth - el.clientWidth)
    expect(overflow).toBeLessThanOrEqual(1)
  }
})
