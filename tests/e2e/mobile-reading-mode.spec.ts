import { expect, test, type Page } from '@playwright/test'
import { installAndroidAppMock, type MockCapacitorWindow } from './helpers/androidAppMock'
import { openLocalDraft } from './helpers/drafts'

const draft = {
  id: 'reading-mode-draft',
  markdown: '# Reading Probe\n\nhello **world**\n\n- [ ] task\n',
  title: /Reading Probe/,
}

async function toggleReading(page: Page) {
  await page.getByTestId('editor-menu-button').click()
  await page.getByTestId('reading-mode-toggle-button').click()
  await expect(page.getByTestId('editor-action-sheet')).toBeHidden()
}

test('reading mode keeps copy, outline and visible-text find without editing commands', async ({ page }) => {
  await openLocalDraft(page, draft)
  await toggleReading(page)
  const host = page.getByTestId('editor-host')
  const root = host.locator('.mu-editor')
  await expect(root).toHaveAttribute('contenteditable', 'false')
  await expect(root.locator('[contenteditable="true"]')).toHaveCount(0)
  await expect(page.getByTestId('mobile-editor-toolbar')).toHaveCount(0)
  await expect(page.getByTestId('outline-open-button')).toBeVisible()

  await root.locator('p').first().click()
  await page.keyboard.insertText('forbidden')
  await expect(root).not.toContainText('forbidden')
  const checkbox = root.locator('input[type="checkbox"]').first()
  await checkbox.evaluate(node => (node as HTMLInputElement).click())
  await expect(checkbox).not.toBeChecked()

  await page.getByTestId('search-open-button').click()
  await page.getByTestId('search-input').fill('hello world')
  await expect(page.getByTestId('search-count')).toHaveText('1/1')
  await expect(page.getByTestId('search-input')).toBeFocused()
  await expect(page.getByTestId('search-replace-toggle')).toHaveCount(0)
  await expect(page.getByTestId('search-case-toggle')).toBeVisible()
  await page.getByTestId('search-close-button').click()

  await root.locator('strong').first().selectText()
  await expect(page.getByTestId('selection-command-copy')).toBeVisible()
  await expect(page.getByTestId('selection-command-cut')).toHaveCount(0)
  await expect(page.getByTestId('selection-command-paste')).toHaveCount(0)
  await page.getByTestId('editor-menu-button').click()
  await expect(page.getByTestId('source-mode-toggle-button')).toHaveCount(0)
  await expect(page.getByTestId('reading-mode-toggle-button')).toHaveAttribute('aria-checked', 'true')
  await page.getByTestId('reading-mode-toggle-button').click()
  await expect(root).toHaveAttribute('contenteditable', 'true')
  await expect(page.getByTestId('mobile-editor-toolbar')).toBeVisible()
})

test('Android Back closes find and reading before leaving the editor', async ({ page }) => {
  await installAndroidAppMock(page)
  await openLocalDraft(page, draft)
  await toggleReading(page)
  await page.getByTestId('search-open-button').click()
  await expect(page.getByTestId('search-input')).toBeVisible()
  const back = () => page.evaluate(() => (window as MockCapacitorWindow).__emitCapacitorAppBackButton?.())
  await back()
  await expect(page.getByTestId('search-input')).toBeHidden()
  await expect(page.getByTestId('editor-host').locator('.mu-editor')).toHaveAttribute('contenteditable', 'false')
  await back()
  await expect(page.getByTestId('editor-host').locator('.mu-editor')).toHaveAttribute('contenteditable', 'true')
})

test('follows trusted reading links once and keeps local targets inside the editor', async ({ page }) => {
  await openLocalDraft(page, {
    ...draft,
    markdown: draft.markdown + '\n[Local](./note.md) [Guide](https://example.org/guide)\n',
  })
  await toggleReading(page)
  await page.evaluate(() => {
    window.open = url => {
      document.body.dataset.opened = (document.body.dataset.opened ?? '') + String(url)
      return null
    }
  })
  const local = page.getByRole('link', { name: 'Local' })
  const guide = page.getByRole('link', { name: 'Guide' })
  await local.press('Enter')
  await guide.dispatchEvent('keydown', { key: 'Enter', bubbles: true })
  await expect(page.locator('body')).not.toHaveAttribute('data-opened')
  await guide.click()
  await expect(page.locator('body')).toHaveAttribute('data-opened', 'https://example.org/guide')
})
