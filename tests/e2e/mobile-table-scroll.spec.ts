import { expect, test } from '@playwright/test'
import { installAndroidAppMock, type MockCapacitorWindow } from './helpers/androidAppMock'
import { openLocalDraft } from './helpers/drafts'

test.describe.configure({ timeout: 60000 })

const IDENTIFIER = 'a'.repeat(200)
const COMPACT_TABLE = `# Compact table

| ID | Name | OK |
| --- | --- | --- |
| 1 | ${IDENTIFIER} | |
`

// Enough columns to overflow even when narrow values fit their contents.
const WIDE_TABLE_MARKDOWN = `# Wide table

| A | B | C | D | E | F | G | H | I | J | K | L |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 |
`

async function overflow(locator: import('@playwright/test').Locator) {
  return locator.evaluate(el => ({
    scrollWidth: el.scrollWidth,
    clientWidth: el.clientWidth,
    scrollLeft: el.scrollLeft,
  }))
}

test('short columns fit beside a long identifier and empty cells stay editable', async ({ page }) => {
  await openLocalDraft(page, { id: 'compact-table', markdown: COMPACT_TABLE, title: /Compact table/ })
  const figure = page.getByTestId('editor-host').locator('figure.mu-table')
  await expect(figure).toContainText(IDENTIFIER)
  const { scrollWidth, clientWidth } = await overflow(figure)
  expect(scrollWidth).toBeLessThanOrEqual(clientWidth + 1)

  const empty = figure.locator('td').last()
  await empty.tap()
  await page.keyboard.insertText('yes')
  await expect(empty).toHaveText('yes')
})

test('PDF export wraps long identifiers within the printed table', async ({ page }) => {
  await installAndroidAppMock(page)
  await openLocalDraft(page, { id: 'print-table', markdown: COMPACT_TABLE, title: /Compact table/ })
  await page.getByTestId('editor-menu-button').click()
  await page.getByTestId('export-pdf-button').click()
  const html = await page.waitForFunction(() => (window as unknown as MockCapacitorWindow).__lastAndroidPdfHtml)
  await page.emulateMedia({ media: 'print' })
  await page.setContent(await html.jsonValue() ?? '')
  const body = page.locator('.markdown-body')
  await expect(body.locator('table')).toContainText(IDENTIFIER)
  const { scrollWidth, clientWidth } = await overflow(body)
  expect(scrollWidth).toBeLessThanOrEqual(clientWidth + 1)
})

test('a wide table scrolls inside its own figure, never the editor root', async ({ page }) => {
  await openLocalDraft(page, {
    id: 'wide-table-draft',
    markdown: WIDE_TABLE_MARKDOWN,
    title: /Wide table/,
    now: '2026-07-01T10:00:00.000Z',
  })

  const table = page.getByTestId('editor-host').locator('figure.mu-table')
  const shell = page.locator('.editor-host-shell')
  await expect(table).toBeVisible()

  // The table genuinely overflows its own figure — the horizontal scroll it owns.
  const tableBefore = await overflow(table)
  expect(tableBefore.scrollWidth).toBeGreaterThan(tableBefore.clientWidth)

  // The editor root does not overflow sideways: nothing slides the whole editor.
  const shellBefore = await overflow(shell)
  expect(shellBefore.scrollWidth).toBeLessThanOrEqual(shellBefore.clientWidth + 1)

  // Swiping the table scrolls the table itself...
  await table.evaluate(el => el.scrollTo({ left: 9999 }))
  expect((await overflow(table)).scrollLeft).toBeGreaterThan(0)

  // ...while the editor root stays pinned and cannot be scrolled horizontally.
  await shell.evaluate(el => el.scrollTo({ left: 9999 }))
  expect((await overflow(shell)).scrollLeft).toBe(0)

  // Landscape keeps the same invariant: the wide table still owns its overflow
  // and the root never slides horizontally.
  await page.setViewportSize({ width: 851, height: 393 })
  const shellLandscape = await overflow(shell)
  expect(shellLandscape.scrollWidth).toBeLessThanOrEqual(shellLandscape.clientWidth + 1)
})
