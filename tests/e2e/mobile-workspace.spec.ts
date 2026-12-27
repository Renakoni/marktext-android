import { expect, test, type Page } from '@playwright/test'
import { installAndroidAppMock, type MockAndroidDocument, type MockCapacitorWindow } from './helpers/androidAppMock'
import { chooseThisPhoneSaveDestination } from './helpers/saveAs'
import { getStoredDraftMarkdown, openLocalDraft } from './helpers/drafts'

const file = {
  sourceUri: 'content://test/workspace',
  displayName: 'Hillside routes and field notes (December revision).md',
  markdown: '# Hillside routes\n\nKeep this line visible.',
  canWrite: true,
}

async function openFile(page: Page, overrides: Partial<MockAndroidDocument> = {}) {
  const document = { ...file, ...overrides }
  await installAndroidAppMock(page, document, {
    pendingOpenWithEvent: { document: { ...document, persisted: true } },
  })
  await page.goto('/')
  await expect(page.getByTestId('editor-host')).toBeVisible()
}

test('matches Android bar icons to the system when the editor theme is fixed', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' })
  await installAndroidAppMock(page)
  await page.addInitScript(() => {
    const bridge = (window as MockCapacitorWindow).Capacitor!
    const send = bridge.nativePromise!
    bridge.PluginHeaders!.push({ name: 'SystemBars', methods: [{ name: 'setStyle', rtype: 'promise' }] })
    bridge.nativePromise = async (plugin, method, options) => {
      if (plugin === 'SystemBars' && method === 'setStyle') {
        document.documentElement.dataset.nativeBars = String(options?.style)
        return
      }
      return send(plugin, method, options)
    }
    const themeMode = matchMedia('(prefers-color-scheme: dark)').matches ? 'light' : 'dark'
    localStorage.setItem('marktext-for-android:settings-ui', JSON.stringify({ themeMode }))
  })
  await page.goto('/')
  const root = page.locator('html')
  await expect(root).toHaveAttribute('data-theme', 'cadmium-dark')
  await expect(root).toHaveAttribute('data-native-bars', 'LIGHT')
  await page.emulateMedia({ colorScheme: 'dark' })
  await expect(root).toHaveAttribute('data-native-bars', 'DARK')
  await expect(root).toHaveAttribute('data-theme', 'cadmium-dark')
  await page.reload()
  await expect(root).toHaveAttribute('data-theme', 'graphite-light')
  await expect(root).toHaveAttribute('data-native-bars', 'DARK')
})

test('shows the full file name and keeps one editor through reading and source mode', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 590 })
  await openFile(page)
  const host = await page.getByTestId('editor-host').elementHandle()
  await page.getByTestId('document-info-button').click()
  const sheet = page.getByTestId('editor-action-sheet')
  await expect(sheet).toContainText(file.displayName)
  await expect(sheet).toContainText('Original file')
  await page.getByTestId('menu-outline-button').click()
  await expect(page.getByTestId('outline-sheet')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('editor-menu-button')).toBeFocused()
  await page.getByTestId('editor-menu-button').click()
  await page.getByTestId('reading-mode-toggle-button').click()
  await expect(page.getByTestId('mobile-editor-toolbar')).toBeHidden()
  await page.getByTestId('editor-menu-button').click()
  await expect(page.getByTestId('source-mode-toggle-button')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await page.getByTestId('exit-reading-mode-button').click()
  await page.getByTestId('editor-menu-button').click()
  await page.getByTestId('source-mode-toggle-button').click()
  await expect(page.getByTestId('source-mode-editor')).toHaveValue(/Keep this line/)
  await page.getByTestId('exit-source-mode-button').click()
  await expect(page.getByTestId('editor-host')).toBeVisible()
  expect(await host.evaluate(node => node === document.querySelector('[data-testid="editor-host"]'))).toBe(true)
})

test('keeps search results and all document actions reachable above a landscape keyboard', async ({ page }) => {
  await openFile(page)
  await page.setViewportSize({ width: 740, height: 234 })
  await page.getByTestId('search-open-button').click()
  await page.getByTestId('search-input').fill('line')
  await page.getByTestId('search-replace-toggle').click()
  await expect(page.getByTestId('mobile-editor-toolbar')).toBeHidden()
  expect(await page.locator('.editor-pane').evaluate(el => el.clientHeight)).toBeGreaterThan(150)
  await page.evaluate(() => (window as MockCapacitorWindow).__emitAndroidImeVisibility!(true))
  await page.setViewportSize({ width: 712, height: 97 })
  await expect(page.getByTestId('search-replace-input')).toBeInViewport({ ratio: 1 })
  expect(await page.locator('.editor-pane').evaluate(el => el.clientHeight)).toBeGreaterThanOrEqual(40)
  await page.setViewportSize({ width: 393, height: 740 })
  await expect(page.getByTestId('toolbar-expand-button')).toBeVisible()
  await expect(page.getByTestId('search-input')).toHaveValue('line')
  await page.getByTestId('search-close-button').click()
  await page.evaluate(() => (window as MockCapacitorWindow).__emitAndroidImeVisibility!(false))
  await page.setViewportSize({ width: 740, height: 234 })
  await page.getByTestId('editor-menu-button').click()
  const panel = page.locator('.editor-action-panel')
  expect(await panel.evaluate(el => el.getBoundingClientRect().height)).toBeLessThanOrEqual(234)
  const copy = page.getByTestId('save-copy-button')
  await expect(copy).toBeInViewport({ ratio: 1 })
  await page.keyboard.press('Escape')
  await expect(panel).toBeHidden()
})

test('leaves room for both inputs with a long translated no-match count', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('marktext-for-android:locale', 'pt'))
  await openFile(page)
  await page.getByTestId('search-open-button').click()
  await page.getByTestId('search-input').fill('no-such-text')
  await page.getByTestId('search-replace-toggle').click()
  for (const [width, height] of [[320, 540], [600, 204], [740, 234]]) {
    await page.setViewportSize({ width, height })
    await expect(page.getByTestId('search-count')).toBeInViewport()
    for (const id of ['search-input', 'search-replace-input']) {
      const field = page.getByTestId(id)
      await expect(field).toBeInViewport({ ratio: 1 })
      expect((await field.boundingBox())!.width).toBeGreaterThanOrEqual(60)
    }
  }
})

test('keeps enlarged Chinese mode and status labels intact across the outline breakpoint', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 609 })
  await page.addInitScript(() => localStorage.setItem('marktext-for-android:locale', 'zh-CN'))
  await openLocalDraft(page, { id: 'large-labels', title: /山地城市/, markdown: '# 山地城市\n\n路线' })
  await page.addStyleTag({ content: '.document-meta { font-size: 24px } .mode-action { font-size: 30px }' })
  const labels = page.locator('.document-meta > *')
  const checkWidths = async () => {
    for (const width of [360, 320]) {
      await page.setViewportSize({ width, height: 609 })
      await expect(page.getByTestId('outline-open-button')).toHaveCount(width === 360 ? 1 : 0)
      const clipped = await labels.evaluateAll(items =>
        items.filter(el => el.scrollWidth > el.clientWidth).map(el => el.textContent),
      )
      expect(clipped, `clipped labels at ${width}px`).toEqual([])
    }
  }
  await expect(labels).toHaveText(['本地草稿', '就绪'])
  await checkWidths()
  await page.getByTestId('document-info-button').click()
  const source = page.getByTestId('source-mode-toggle-button').locator('.editor-action-label')
  expect(await source.evaluate(el => el.clientHeight / parseFloat(getComputedStyle(el).lineHeight))).toBeLessThan(1.1)
  await page.getByTestId('reading-mode-toggle-button').click()
  await expect(labels).toHaveText(['阅读', '就绪'])
  await checkWidths()
})

test('exposes only the settled autosave to a live region', async ({ page }) => {
  await openLocalDraft(page, {
    id: 'spoken-save', title: /Walk/, markdown: '# Walk\n\nAlong the path',
  })
  const status = page.locator('.document-meta p')
  const spoken = page.locator('.document-meta [role=status]')
  await page.getByTestId('editor-host').getByText('Along the path', { exact: true }).click()
  await page.keyboard.press('End')
  await spoken.evaluate(el => {
    new MutationObserver(() => {
      if (el.textContent) el.dataset.spoken = (el.dataset.spoken || '') + el.textContent
    }).observe(el, { subtree: true, characterData: true, childList: true })
  })
  await page.keyboard.insertText(' by')
  await expect(status).toHaveText('Autosaved locally')
  await expect(spoken).toBeEmpty()
  await page.keyboard.insertText(' the lake')
  await expect(status).toHaveText('Autosaved locally')
  await expect(spoken).toHaveText('Autosaved locally', { timeout: 8000 })
  await expect(spoken).toHaveAttribute('data-spoken', 'Autosaved locally')
})

test('never announces a saved prefix while the IME still holds the rest', async ({ page }) => {
  await openLocalDraft(page, { id: 'ime-save', title: /Walk/, markdown: '# Walk\n\nAlong' })
  const line = page.getByTestId('editor-host').getByText('Along', { exact: true })
  await line.click()
  await page.keyboard.press('End')
  await page.keyboard.insertText(' a')
  const paragraph = page.locator('.mu-editor p').last()
  await paragraph.dispatchEvent('compositionstart', { bubbles: true })
  await page.keyboard.insertText(' path')
  const status = page.locator('.document-meta p')
  const spoken = status.getByRole('status')
  await expect.poll(() => getStoredDraftMarkdown(page)).toMatch(/Along a\s*$/)
  await expect(status).toHaveText('Editing')
  await expect(spoken).toBeEmpty()
  await paragraph.dispatchEvent('compositionend', { bubbles: true, data: ' path' })
  await expect.poll(() => getStoredDraftMarkdown(page)).toContain('Along a path')
  await expect(spoken).toHaveText('Autosaved locally', { timeout: 8000 })

  // An IME can start and discard a new word without a document change.
  await paragraph.dispatchEvent('compositionstart', { bubbles: true })
  await expect(status).toHaveText('Editing')
  await expect(spoken).toBeEmpty()
  await paragraph.dispatchEvent('compositionend', { bubbles: true, data: '' })
  await expect(status).toHaveText('Autosaved locally')
})

test('keeps a reading link under the finger when a draft finishes saving', async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 740 })
  await openLocalDraft(page, {
    id: 'workspace-reading', title: /Walk/,
    markdown: '# Walk\n\nA path\n\n[Guide](https://example.org/guide)',
    // Keep the idle timer out of the way while the menu triggers a blur save.
    settings: { autoSaveDelay: 10 },
  })
  const host = page.getByTestId('editor-host')
  const status = page.locator('.document-meta p')
  const paragraph = host.locator('p').filter({ hasText: 'Guide' }).first()
  const position = () => paragraph.evaluate(el => el.getBoundingClientRect().top)
  const start = await position()
  await host.getByText('A path', { exact: true }).click()
  await page.keyboard.press('End')
  await page.keyboard.insertText(' outside')
  await expect(status).toHaveText('Waiting to save')
  await expect(status.getByRole('status')).toBeEmpty()
  await page.getByTestId('editor-menu-button').click()
  await page.getByTestId('reading-mode-toggle-button').click()
  await expect(page.getByTestId('editor-action-sheet')).toBeHidden()
  await expect.poll(() => getStoredDraftMarkdown(page)).toContain('A path outside')
  await expect(status).toHaveText('Autosaved locally')
  await expect(status).toBeVisible()
  await expect(host.getByRole('link', { name: 'Guide' })).toBeInViewport()
  expect(Math.abs(await position() - start)).toBeLessThan(2)
})

test('announces a failed copy inside the keyboard dialog without losing the original edit', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 520 })
  await openFile(page, {
    writeError: { code: 'DOCUMENT_PERMISSION_LOST', message: 'internal' },
    createError: { code: 'DOCUMENT_CREATOR_UNAVAILABLE', message: 'internal' },
  })
  const host = page.getByTestId('editor-host')
  await host.click()
  await page.keyboard.press('End')
  await page.keyboard.insertText(' latest')
  await page.getByTestId('back-button').press('Enter')
  const prompt = page.getByTestId('android-exit-prompt')
  const save = prompt.getByTestId('prompt-save-copy-button')
  await expect(save).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(prompt.getByTestId('prompt-discard-android-changes-button')).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(save).toBeFocused()
  await page.keyboard.press('Enter')
  await chooseThisPhoneSaveDestination(page)
  await expect(prompt).toContainText('Could not create a Markdown file on this device.')
  await expect(prompt).toContainText('Recovery draft saved')
  await page.keyboard.press('Escape')
  await expect(prompt).toBeHidden()
  await expect(host).toContainText('latest')
  await expect(page.getByTestId('back-button')).toBeFocused()
})

test('does not replace the exit warning with a late share result', async ({ page }) => {
  await openFile(page, { writeError: { code: 'DOCUMENT_PERMISSION_LOST', message: 'internal' } })
  await page.evaluate(() => {
    const bridge = (window as MockCapacitorWindow).Capacitor!
    const send = bridge.nativePromise!
    bridge.nativePromise = async (plugin, method, options) => {
      if (method === 'shareMarkdownDocument') {
        await new Promise(resolve => window.addEventListener('finish-share', resolve, { once: true }))
      }
      return send(plugin, method, options)
    }
  })
  await page.getByTestId('editor-host').click()
  await page.keyboard.insertText('latest')
  await page.getByTestId('editor-menu-button').click()
  await page.getByTestId('share-document-button').click()
  await page.getByTestId('back-button').click()
  const prompt = page.getByTestId('android-exit-prompt')
  await expect(prompt).toContainText('Reopen this file from Android')
  await page.evaluate(() => window.dispatchEvent(new Event('finish-share')))
  await expect(page.getByText('Share sheet opened', { exact: true }).first()).toBeAttached()
  await expect(prompt).toContainText('Reopen this file from Android')
})

test('keeps the document usable under translated warnings and enlarged controls', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('marktext-for-android:locale', 'fr'))
  await blockDraftWrites(page)
  await openFile(page, { writeError: { code: 'DOCUMENT_PERMISSION_LOST', message: 'internal' } })
  const host = page.getByTestId('editor-host')
  await host.getByText('Keep this line visible.', { exact: true }).click()
  await page.keyboard.press('End')
  await page.keyboard.insertText(' latest')
  await expect(host).toContainText('Keep this line visible. latest')
  const back = page.getByTestId('back-button')
  await back.click()
  const prompt = page.getByTestId('android-exit-prompt')
  await expect(prompt.getByTestId('prompt-save-copy-button')).toBeFocused()
  await prompt.getByTestId('cancel-exit-button').click()
  await expect(back).toBeFocused()
  await page.getByTestId('editor-menu-button').click()
  await page.getByTestId('share-document-button').click()
  await expect(page.getByTestId('save-issue')).toHaveRole('alert')
  await expect(page.locator('.workspace-notice [role="status"]')).toHaveCount(1)
  await expect(page.locator('.document-meta [role=status]')).toBeEmpty()
  await page.evaluate(() => (window as MockCapacitorWindow).__emitAndroidImeVisibility!(true))
  const body = page.locator('.editor-pane')
  await page.setViewportSize({ width: 712, height: 97 })
  await expect(page.locator('.workspace-notice button').first()).toBeInViewport({ ratio: 1 })
  expect(await body.evaluate(el => el.clientHeight)).toBeGreaterThanOrEqual(32)
  await page.getByTestId('editor-menu-button').click()
  await expect(page.getByTestId('editor-action-sheet')).toContainText(file.displayName)
  await expect(page.getByTestId('editor-action-sheet')).toContainText(await page.getByTestId('save-issue').innerText())
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('editor-action-sheet')).toBeHidden()
  await page.setViewportSize({ width: 320, height: 540 })
  await page.addStyleTag({ content: '.workspace-notice, .workspace-notice [role="status"] { font-size: 28px !important }' })
  expect(await body.evaluate(el => el.clientHeight)).toBeGreaterThanOrEqual(100)
  const save = page.locator('.workspace-notice button').first()
  await save.scrollIntoViewIfNeeded()
  await expect(save).toBeInViewport({ ratio: 1 })
  await expect(host).toContainText('Keep this line visible. latest')
})

test('keeps the selection and visible paragraph on menu dismissal in both rendered modes', async ({ page }) => {
  const markdown = Array.from({ length: 60 }, (_, index) => 'Walk along **route ' + index + '**.').join('\n\n')
  await openFile(page, { markdown })
  const host = page.getByTestId('editor-host')
  const word = host.locator('strong').nth(30)
  await word.scrollIntoViewIfNeeded()
  const position = () => host.evaluate(node => node.scrollTop)
  const top = await position()
  expect(top).toBeGreaterThan(0)
  for (const mode of ['editing', 'reading']) {
    await word.selectText()
    await page.getByTestId('editor-menu-button').click()
    await expect(page.getByTestId('reading-mode-toggle-button')).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('editor-action-sheet')).toBeHidden()
    expect(await page.evaluate(() => document.getSelection()?.toString())).toBe('route 30')
    if (mode === 'editing') {
      await page.getByTestId('document-info-button').click()
      await page.getByTestId('reading-mode-toggle-button').click()
    } else {
      await page.getByTestId('exit-reading-mode-button').click()
    }
    await expect(word).toBeInViewport()
    expect(await position()).toBe(top)
  }
})

function incoming(page: Page, name: string) {
  return page.evaluate(title => {
    (window as MockCapacitorWindow).__emitAndroidOpenWithDocument!({
      document: {
        sourceUri: 'content://test/' + title, displayName: title + '.md',
        markdown: '# ' + title, persisted: true, canWrite: true,
      },
    })
  }, name)
}

test('clears reading, hidden search and its query when an external file replaces the document', async ({ page }) => {
  await openFile(page)
  await page.getByTestId('editor-menu-button').click()
  await page.getByTestId('reading-mode-toggle-button').click()
  await page.getByTestId('search-open-button').click()
  await page.getByTestId('search-input').fill('line')
  await incoming(page, 'Next')
  await expect(page.getByTestId('editor-host')).toContainText('Next')
  await expect(page.getByTestId('search-input')).toHaveCount(0)
  await expect(page.getByTestId('mobile-editor-toolbar')).toBeVisible()
  await page.getByTestId('search-open-button').click()
  await expect(page.getByTestId('search-input')).toHaveValue('')
})

test('protects source input and undo from two incoming files when both writes fail', async ({ page }) => {
  await blockDraftWrites(page)
  await openFile(page, { writeError: { code: 'DOCUMENT_PERMISSION_LOST', message: 'private detail' } })
  await page.getByTestId('editor-menu-button').click()
  await page.getByTestId('source-mode-toggle-button').click()
  const source = page.getByTestId('source-mode-editor')
  const original = await source.inputValue()
  await source.fill(original + ' only here')
  await page.getByTestId('editor-menu-button').click()
  await incoming(page, 'First')
  const prompt = page.getByTestId('incoming-open-prompt')
  const keep = page.getByTestId('prompt-keep-editing-button')
  await expect(prompt).toContainText('First.md')
  await expect(page.getByTestId('editor-action-sheet')).toBeHidden()
  await expect(keep).toBeFocused()
  // Space activates the focused button and would resolve the first request before Back.
  await page.keyboard.type('background')
  await incoming(page, 'Second')
  await expect(prompt).toContainText('First.md')
  await expect(keep).toBeFocused()
  await page.evaluate(() => (window as MockCapacitorWindow).__emitCapacitorAppBackButton!())
  await expect(prompt).toContainText('Second.md')
  await expect(keep).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(prompt).toBeHidden()
  await expect(source).toHaveValue(original + ' only here')
  await page.getByTestId('exit-source-mode-button').click()
  const host = page.getByTestId('editor-host')
  await expect(host).toContainText('only here')
  await page.getByTestId('toolbar-command-edit.undo').click()
  await expect(host).not.toContainText('only here')
  await expect(host).toContainText('Keep this line visible.')
})

function blockDraftWrites(page: Page) {
  return page.addInitScript(() => {
    const set = Storage.prototype.setItem
    Storage.prototype.setItem = function (key, value) {
      if (key === 'marktext-for-android:drafts') throw new DOMException('full', 'QuotaExceededError')
      set.call(this, key, value)
    }
  })
}

for (const recovered of [true, false]) {
  test(`keeps save protection separate from focus and sharing (recovered=${recovered})`, async ({ page }) => {
    if (!recovered) await blockDraftWrites(page)
    await openFile(page, { writeError: { code: 'DOCUMENT_PERMISSION_LOST', message: 'private detail' } })
    const host = page.getByTestId('editor-host')
    await host.click()
    await page.keyboard.press('End')
    await page.keyboard.type(' new words')
    await page.getByTestId('back-button').click()
    const prompt = page.getByTestId('android-exit-prompt')
    await expect(prompt).toBeVisible()
    await prompt.getByTestId('cancel-exit-button').click()
    await host.click()
    const issue = page.getByTestId('save-issue')
    const protection = recovered ? 'Recovery draft saved' : 'Changes only in this window'
    await expect(issue).toContainText(protection)
    await expect(issue).toHaveAccessibleName('Save failed ' + protection)
    await expect(issue).not.toContainText('private detail')
    await page.getByTestId('editor-menu-button').click()
    await page.getByTestId('share-document-button').click()
    await expect(page.getByText('Share sheet opened', { exact: true })).toBeVisible()
    await expect(issue).toContainText(protection)
    await expect(host).toContainText('new words')
  })
}
