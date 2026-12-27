import { expect, test } from '@playwright/test'
import type { MuyaEditor } from '../../src/features/editor/editorRuntime'
import { installAndroidAppMock, type MockCapacitorWindow } from './helpers/androidAppMock'
import { newBlankDocument } from './helpers/drafts'

test('shares a first-frame edit and the entire pending tail, then finds the last heading', async ({ page }) => {
  test.setTimeout(60_000)
  await installAndroidAppMock(page)
  await newBlankDocument(page)
  const markdown = 'Start\n\n' + '## Repeat\n\n'.repeat(650) + '## Tail marker\n'

  // Keep the edit and the real Share command in one task. Waiting for a
  // locator between them could let every pending block mount on a fast CI host.
  const pending = await page.evaluate(async content => {
    const root = document.querySelector('.mu-container') as HTMLElement & {
      __MUYA_BLOCK__: { muya: MuyaEditor }
    }
    const muya = root.__MUYA_BLOCK__.muya
    muya.setContent(content)
    const first = muya.editor.scrollPage!.firstContentInDescendant()!
    first.setCursor(0, 0, true)
    document.execCommand('insertText', false, 'Edited ')
    document.querySelector<HTMLButtonElement>('[data-testid="editor-menu-button"]')!.click()
    await Promise.resolve()
    document.querySelector<HTMLButtonElement>('[data-testid="share-document-button"]')!.click()
    return muya.editor.scrollPage!.mounting
  }, markdown)
  expect(pending).toBe(true)
  await expect.poll(() => page.evaluate(() =>
    (window as unknown as MockCapacitorWindow).__lastAndroidShareOptions?.markdown,
  )).toBe('Edited ' + markdown)

  await page.getByTestId('search-open-button').click()
  await page.getByTestId('search-input').fill('Tail marker')
  await expect(page.getByTestId('search-count')).toHaveText('1/1', { timeout: 15_000 })
  await expect(page.locator('.mu-highlight')).toBeInViewport()
  await page.getByTestId('search-close-button').click()
  await page.getByTestId('outline-open-button').click()
  await expect(page.getByTestId('outline-row').last()).toHaveText('Tail marker')
  await expect(page.getByTestId('outline-row').last()).toHaveAttribute('aria-current', 'location')
})
