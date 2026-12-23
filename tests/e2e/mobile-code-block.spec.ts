import { expect, test } from '@playwright/test'
import { getStoredDraftMarkdown, openLocalDraft } from './helpers/drafts'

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
