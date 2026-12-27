import { expect, test, type Page } from '@playwright/test'
import { installAndroidAppMock, type MockCapacitorWindow } from './helpers/androidAppMock'
import { getStoredDraftMarkdown, openLocalDraft } from './helpers/drafts'
import { recordOpenedLinks } from './helpers/linkLauncher'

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

test('code, relative paths, anchors and unknown schemes never leave any editor mode', async ({ page }) => {
  const markdown = [
    '# Reading Probe', '',
    '[File](./chapter.md) [Section](#part) [Custom](notes:chapter) [Empty]()', '',
    '`https://inline.test`', '',
    '```txt', 'https://block.test', '```', '',
    'user@server @name prefixedhttps://example.org', '',
    'https://example.org/guide', '',
  ].join('\n')
  await openLocalDraft(page, { ...draft, markdown })
  const opened = await recordOpenedLinks(page)
  const host = page.getByTestId('editor-host')
  const overlay = page.getByTestId('link-action-overlay')
  for (const reading of [false, true]) {
    if (reading) await toggleReading(page)
    for (const label of ['File', 'Section', 'Custom', 'Empty', 'https://inline.test', 'https://block.test']) {
      const item = host.getByText(label, { exact: true }).first()
      await item.click({ modifiers: reading ? [] : ['Control'] })
      await expect(overlay).toBeHidden()
      if (reading) await page.waitForTimeout(350)
      expect(await opened(), label).toEqual([])
    }
    await expect(host.locator('a.mu-auto-link-extension')).toHaveCount(1)
  }

  await toggleReading(page)
  await page.getByTestId('editor-menu-button').click()
  await page.getByTestId('source-mode-toggle-button').click()
  const source = page.getByTestId('source-mode-editor')
  await expect(source).toHaveValue(/https:\/\/example\.org\/guide/)
  await source.click({ modifiers: ['Control'] })
  await expect(overlay).toBeHidden()
  expect(await opened()).toEqual([])
})

test('reading targets preserve Markdown spelling and open once per tap', async ({ page, baseURL }) => {
  const long = 'https://a.test/path?q=' + 'a%20b'.repeat(24) + '&next=%2Fnotes#top'
  const targets = [
    'https://a.test/d',
    'https://a.test/ref',
    'https://a.test/a%20b',
    'https://a.test/wiki/A_(B)',
    'https://b.test/指南',
    long,
    'https://a.test/image',
  ]
  const markdown = [
    '# Reading Probe', '',
    '[Direct](' + targets[0] + ') [Reference][ref] <' + targets[2] + '>',
    '(' + targets[3] + ')，' + targets[4] + '。',
    long, '',
    '[![icon](' + new URL('/favicon.svg', baseURL).href + ')](' + targets[6] + ')', '',
    '`https://code.test` user@chat @name', '',
    '[ref]: ' + targets[1], '',
  ].join('\n')
  await openLocalDraft(page, { ...draft, markdown })
  const opened = await recordOpenedLinks(page)
  await toggleReading(page)
  const host = page.getByTestId('editor-host')
  const links = host.getByRole('link')
  await expect(links).toHaveCount(targets.length)
  await expect(links.nth(3)).toHaveCSS('text-decoration-line', /underline/)
  for (const [index, target] of targets.entries()) {
    const link = links.nth(index)
    await expect(link).toHaveAttribute('href', target)
    const hit = index === targets.length - 1 ? link.locator('img') : link
    await hit.tap()
    await expect.poll(opened).toEqual(targets.slice(0, index + 1))
  }
  await toggleReading(page)
  expect(await getStoredDraftMarkdown(page)).toBe(markdown)
})

test('reading cancels a delayed tap on scroll, selection, a long press or a second click', async ({ page }) => {
  await openLocalDraft(page, {
    ...draft,
    markdown: '# Reading Probe\n\n[Guide](https://example.org/guide)\n\n' + 'text\n\n'.repeat(50),
  })
  const opened = await recordOpenedLinks(page)
  await toggleReading(page)
  const guide = page.getByRole('link', { name: 'Guide' })
  const host = page.getByTestId('editor-host')
  for (const action of ['scroll', 'select', 'contextmenu', 'double']) {
    if (action === 'double') {
      await guide.dblclick()
    } else {
      await guide.click()
      if (action === 'scroll') await host.evaluate(node => node.scrollBy(0, 16))
      if (action === 'select') await guide.selectText()
      if (action === 'contextmenu') await guide.dispatchEvent('contextmenu')
    }
    // A negative assertion must outlast Muya's single-tap delay.
    await page.waitForTimeout(400)
    expect(await opened(), action).toEqual([])
    await page.evaluate(() => document.getSelection()?.removeAllRanges())
  }
  await guide.press('Enter')
  await expect.poll(opened).toEqual(['https://example.org/guide'])
})

test('an unhandled reading link offers copy even with the editing popup disabled', async ({ page }) => {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  const address = 'mailto:reader@example.org'
  await openLocalDraft(page, {
    ...draft, settings: { linkPopup: false },
    markdown: '# Reading Probe\n\n[Contact](' + address + ')\n\nDismiss here\n',
  })
  const opened = await recordOpenedLinks(page, true)
  await toggleReading(page)
  await page.getByRole('link', { name: 'Contact' }).tap()
  await expect.poll(opened).toEqual([address])
  await expect(page.getByTestId('link-action-status')).toBeVisible()
  await page.getByTestId('link-action-copy').tap()
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(address)
  await page.getByText('Dismiss here').tap()
  await expect(page.getByTestId('link-action-overlay')).toBeHidden()
  expect(await opened()).toEqual([address])
})
