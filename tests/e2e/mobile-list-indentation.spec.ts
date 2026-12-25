import { expect, test } from '@playwright/test'
import { getStoredDraftMarkdown, openLocalDraft } from './helpers/drafts'
import { expectEditorReady } from './helpers/editor'

for (const { title, input, key, output } of [
  {
    title: 'indent an ordered item beside a task sublist',
    input: '1. Parent\n   - [ ] Nested\n2. Move me',
    key: 'Tab',
    output: '1. Parent\n   - [ ] Nested\n   1. Move me',
  },
  {
    title: 'keep the checkbox and child when lifting a task out of an empty parent',
    input: 'Parent\n\n- - [x] Move me\n    - Child',
    key: 'Shift+Tab',
    output: 'Parent\n\n- [x] Move me\n  - Child',
  },
  {
    title: 'lift a checked task between ordered items',
    input: '1. Parent\n   - [x] Move me\n2. Following',
    key: 'Shift+Tab',
    output: '1. Parent\n- [x] Move me\n2. Following',
  },
]) {
  test(title, async ({ page }) => {
    await openLocalDraft(page, { id: 'list-indent', markdown: input + '\n', title: /Parent/ })
    const editor = page.getByTestId('editor-host')
    await editor.getByText('Move me', { exact: true }).click()
    await page.keyboard.press('Home')
    await page.keyboard.press(key)
    await expect.poll(async () => (await getStoredDraftMarkdown(page)).trimEnd()).toBe(output)
    await page.reload()
    await page.getByRole('button', { name: /Parent/ }).click()
    await expectEditorReady(page)
    await expect(editor.getByText('Move me', { exact: true })).toBeVisible()
    await expect(editor.locator('input[type=checkbox]')).toHaveCount(1)
    await expect(editor.locator('input[type=checkbox]')).toBeChecked({ checked: output.includes('[x]') })
  })
}

test('Tab inside the text of an ordered list inserts whitespace without nesting the item', async ({ page }) => {
  await openLocalDraft(page, {
    id: 'list-mid-tab',
    markdown: '1. Parent\n2. Move me\n',
    title: /Parent/,
  })
  await page.getByTestId('editor-host').getByText('Move me', { exact: true }).click()
  await page.keyboard.press('Home')
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('Tab')
  await expect.poll(async () => (await getStoredDraftMarkdown(page)).trimEnd())
    .toBe('1. Parent\n2. M    ove me')
})
