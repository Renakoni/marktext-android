import { expect, test } from '@playwright/test'
import { getStoredDraftMarkdown, openLocalDraft } from './helpers/drafts'

test('inline and fenced code use the selected typeface and readable text color', async ({ page }) => {
  await openLocalDraft(page, {
    id: 'code-font',
    title: /Code font/,
    markdown: '# Code font\n\nUse `inline` here.\n\n```\nplain code\n```\n',
    settings: { codeFontFamily: 'system-mono', codeFontSize: 20 },
  })
  const block = page.locator('.mu-codeblock-content')
  const inline = page.locator('code.mu-inline-rule')
  await expect(block).toHaveCSS('font-size', '20px')
  await expect(block).toHaveCSS('font-family', /ui-monospace/)
  const family = await block.evaluate(node => getComputedStyle(node).fontFamily)
  await expect(inline).toHaveCSS('font-family', family)
  const color = await inline.evaluate(node => getComputedStyle(node).color)
  await expect(block).toHaveCSS('color', color)
})

test('Ctrl+Backspace replaces a whole word at the end of a highlighted code token', async ({ page }) => {
  await openLocalDraft(page, {
    id: 'delete-word',
    title: /Delete word/,
    markdown: '# Delete word\n\n```js\nconst value = true\n```\n',
  })
  const code = page.locator('.mu-codeblock-content')
  await expect(code.locator('.token.boolean')).toHaveText('true')
  await code.click()
  await page.keyboard.press('End')
  await page.keyboard.press('Control+Backspace')
  await page.keyboard.insertText('false')
  expect(await code.textContent()).toBe('const value = false')
  await expect.poll(() => getStoredDraftMarkdown(page)).toBe('# Delete word\n\n```js\nconst value = false\n```\n')
})

test('editing a tilde fence keeps its backtick attributes and inner fence intact', async ({ page }) => {
  const markdown = '# Tilde fence\n\n~~~~js title="a`b"\nvalue\n~~~\n~~~~\n'
  await openLocalDraft(page, { id: 'tilde-fence', title: /Tilde fence/, markdown })
  const block = page.locator('pre.mu-code-block')
  await block.locator('.mu-codeblock-content').click({ position: { x: 4, y: 4 } })
  await page.keyboard.press('End')
  await page.keyboard.insertText('2')
  await expect(block).toHaveClass(/mu-tilde-fence/)
  await expect.poll(() => getStoredDraftMarkdown(page)).toBe(markdown.replace('value', 'value2'))
})

test('turns an existing fence into a diagram when its language is committed', async ({ page }) => {
  await openLocalDraft(page, {
    id: 'diagram-language',
    title: /Diagram language/,
    markdown: '# Diagram language\n\n```\ngraph TD; A-->B\n```\n',
  })
  await page.locator('.mu-codeblock-content').click()
  await page.locator('.mu-language-input').click()
  await page.keyboard.type('mermaid')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Enter')

  await expect(page.locator('.mu-diagram-block')).toHaveCount(1)
  await expect(page.locator('.mu-diagram-preview svg').first()).toBeVisible({ timeout: 30000 })
  await expect.poll(() => getStoredDraftMarkdown(page)).toContain('```mermaid\ngraph TD; A-->B\n```')
})

test('Ctrl+Backspace on a final code line leaves the caret on that line and can be undone', async ({ page }) => {
  const markdown = '# Delete line\n\n```\n中文🙂\nword\n```\n'
  await openLocalDraft(page, { id: 'delete-line', title: /Delete line/, markdown })
  const code = page.locator('.mu-codeblock-content')
  await code.click({ position: { x: 4, y: 4 } })
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('End')
  await page.keyboard.press('Control+Backspace')
  expect(await code.textContent()).toBe('中文🙂\n')
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect.poll(() => code.textContent()).toBe('中文🙂\nword')
  await page.getByTestId('toolbar-expand-button').click()
  await page.getByTestId('toolbar-command-edit.redo').click()
  await expect.poll(() => code.textContent()).toBe('中文🙂\n')
  await page.keyboard.insertText('next')
  await expect.poll(() => getStoredDraftMarkdown(page)).toBe(markdown.replace('word', 'next'))
})

test('splitting a wrapped row updates the gutter even when the block height stays the same', async ({ page }) => {
  await openLocalDraft(page, {
    id: 'wrap-code',
    title: /Wrapped code/,
    markdown: '# Wrapped code\n\n```\n' + 'word '.repeat(30).trim() + '\n```\n',
    settings: { codeBlockLineNumbers: true, wrapCodeBlocks: true },
  })
  const pre = page.getByTestId('editor-host').locator('pre.mu-code-block')
  const code = pre.locator('.mu-codeblock-content')
  const rows = pre.locator('.mu-line-numbers-rows > span')
  await expect(rows).toHaveCount(1)
  await page.evaluate(() => document.fonts.ready)
  const lineHeight = await code.evaluate(el => Number.parseFloat(getComputedStyle(el).lineHeight))
  const before = (await code.boundingBox())!
  expect(before.height).toBeGreaterThan(lineHeight * 2)
  await code.click({ position: { x: 4, y: lineHeight * 1.5 } })
  await page.keyboard.press('Home')
  await page.keyboard.press('Enter')
  await expect(rows).toHaveCount(2)
  expect((await code.boundingBox())!.height).toBeCloseTo(before.height, 0)
  await expect.poll(() => rows.last().evaluate(el => Number.parseFloat((el as HTMLElement).style.top)))
    .toBeCloseTo(lineHeight, 0)
})

test('blank code rows keep their line numbers and accept composition after Enter', async ({ page }) => {
  const source = 'const a = 1\n\n\nlet b = 2'
  await openLocalDraft(page, {
    id: 'code-rows',
    title: /Code rows/,
    markdown: '# Code rows\n\n```js\n' + source + '\n```\n',
    settings: { codeBlockLineNumbers: true },
  })
  const pre = page.getByTestId('editor-host').locator('pre.mu-code-block')
  const code = pre.locator('.mu-codeblock-content')
  await code.locator('.token.number').last().click()
  await page.keyboard.press('End')
  await page.keyboard.press('Enter')
  expect(await code.textContent()).toBe(source + '\n')

  await expect.poll(() => pre.evaluate(el => {
    const content = el.querySelector('.mu-codeblock-content')!
    const lineHeight = Number.parseFloat(getComputedStyle(content).lineHeight)
    const top = content.getBoundingClientRect().top
    return Array.from(el.querySelectorAll('.mu-line-numbers-rows > span'), span =>
      Math.round((span.getBoundingClientRect().top - top) / lineHeight))
  })).toEqual([0, 1, 2, 3, 4])

  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Input.imeSetComposition', { text: 'zhu', selectionStart: 3, selectionEnd: 3 })
  await cdp.send('Input.insertText', { text: '注释' })
  await cdp.detach()
  await page.keyboard.insertText('。')
  expect(await code.textContent()).toBe(source + '\n注释。')
  await expect.poll(() => getStoredDraftMarkdown(page)).toContain(source + '\n注释。\n```')
})
