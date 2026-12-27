import { expect, test, type Page } from '@playwright/test'
import { getStoredDraftMarkdown, newBlankDocument, openLocalDraft } from './helpers/drafts'

// Android IME clipboard chips insert text via InputConnection.commitText,
// which reaches the page as an insertText beforeinput (the same path
// page.keyboard.insertText uses). Multi-line commits used to bypass Muya's
// block model entirely: the browser cloned unlinked content spans and the
// text became invisible to cut/delete/save.

function getDraftMarkdown(page: Page) {
  return getStoredDraftMarkdown(page)
}

async function startCompositionAfterSoftBreak(page: Page) {
  await newBlankDocument(page)
  const paragraph = page.locator('.mu-editor p').first()
  await paragraph.click()
  await page.keyboard.insertText('第一行')
  await page.keyboard.press('Shift+Enter')
  await expect(paragraph.locator('.mu-soft-line-break')).toHaveCount(1)

  // Drive Chromium's composition machinery so the browser owns the DOM mutation.
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Input.imeSetComposition', { text: 'dierhang', selectionStart: 8, selectionEnd: 8 })
  return { cdp, paragraph }
}

test('Ctrl+Backspace replaces a whole word at the end of a paragraph', async ({ page }) => {
  await newBlankDocument(page)
  const paragraph = page.locator('.mu-editor p').first()
  await paragraph.click()
  await page.keyboard.insertText('hello world')
  await page.keyboard.press('Control+Backspace')
  await page.keyboard.insertText('again')
  expect(await paragraph.textContent()).toBe('hello again')
  await expect.poll(() => getDraftMarkdown(page)).toBe('hello again\n')
})

test('arrow keys reach the empty row after a soft break without making a new paragraph', async ({ page }) => {
  await newBlankDocument(page)
  const paragraphs = page.locator('.mu-editor p')
  await paragraphs.first().click()
  await page.keyboard.insertText('start')
  await page.keyboard.press('Shift+Enter')
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('Home')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.insertText('next')
  await expect(paragraphs).toHaveCount(1)
  expect(await paragraphs.first().textContent()).toBe('start\nnext')
  await expect.poll(() => getDraftMarkdown(page)).toBe('start\nnext\n')
})

test('vertical arrows carry the caret column between adjacent paragraphs', async ({ page }) => {
  await newBlankDocument(page)
  await page.locator('.mu-editor p').first().click()
  await page.keyboard.insertText('abcdefghij')
  await page.keyboard.press('Enter')
  await page.keyboard.insertText('abcdefghij')
  for (const [key, text] of [['ArrowUp', 'X'], ['ArrowDown', 'Y']]) {
    await page.keyboard.press('Home')
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press(key)
    await page.keyboard.insertText(text)
  }
  await expect.poll(() => getDraftMarkdown(page)).toBe('abXcdefghij\n\nabYcdefghij\n')
})

test('ArrowDown on a wrapped paragraph visits the next visual row before its final break', async ({ page }) => {
  await newBlankDocument(page)
  const paragraph = page.locator('.mu-editor p').first()
  await paragraph.click()
  await page.keyboard.insertText('word '.repeat(24).trim())
  await page.keyboard.press('Shift+Enter')
  await paragraph.click({ position: { x: 8, y: 8 } })
  await page.keyboard.press('Home')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.insertText('X')
  expect(await paragraph.textContent()).toMatch(/^word .+X.+word\n$/)
})

test('a Chinese IME can compose after a soft break without losing the newline', async ({ page }) => {
  const { cdp, paragraph } = await startCompositionAfterSoftBreak(page)
  expect(await paragraph.textContent()).toContain('第一行\ndierhang')
  await cdp.send('Input.imeSetComposition', { text: '第二行', selectionStart: 3, selectionEnd: 3 })
  await cdp.send('Input.insertText', { text: '第二行' })
  await page.keyboard.insertText('。')

  await expect.poll(() => getDraftMarkdown(page)).toContain('第一行\n第二行。')
  expect(await paragraph.textContent()).toBe('第一行\n第二行。')
  await cdp.detach()
})

test('repeated IME commits in an empty cell preserve the text and leave no placeholder', async ({ page }) => {
  await openLocalDraft(page, {
    id: 'ime-table',
    title: /IME table/,
    markdown: '# IME table\n\n| A | B |\n| --- | --- |\n| a |  |\n',
  })
  const cell = page.locator('.mu-editor td').last()
  expect(await cell.textContent()).toBe('')
  await cell.click()
  const cdp = await page.context().newCDPSession(page)
  for (const [pinyin, text] of [['zhong', '中'], ['wen', '文']]) {
    await cdp.send('Input.imeSetComposition', {
      text: pinyin,
      selectionStart: pinyin.length,
      selectionEnd: pinyin.length,
    })
    await cdp.send('Input.insertText', { text })
  }
  expect(await cell.textContent()).toBe('中文')
  await page.keyboard.press('Backspace')
  await page.keyboard.insertText('国')
  expect(await cell.textContent()).toBe('中国')
  await expect.poll(() => getDraftMarkdown(page)).toContain('中国')
  expect(await getDraftMarkdown(page)).not.toContain('\u200B')
  await cdp.detach()
})

test('a composition preserves an intentional zero-width space in the committed text', async ({ page }) => {
  const { cdp, paragraph } = await startCompositionAfterSoftBreak(page)
  const text = '第\u200B二行'
  await cdp.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length })
  await cdp.send('Input.insertText', { text })
  await page.keyboard.insertText('。')

  const expected = '第一行\n' + text + '。'
  expect(await paragraph.textContent()).toBe(expected)
  await expect.poll(() => getDraftMarkdown(page)).toContain(expected)
  await cdp.detach()
})

test('cancelling composition leaves a clean soft break and an editable caret', async ({ page }) => {
  const { cdp, paragraph } = await startCompositionAfterSoftBreak(page)
  await cdp.send('Input.imeSetComposition', { text: '', selectionStart: 0, selectionEnd: 0 })
  expect(await paragraph.textContent()).toBe('第一行\n')
  await expect(paragraph.locator('.mu-soft-line-break.mu-line-end')).toHaveCount(1)
  await page.keyboard.insertText('重来')

  await expect.poll(() => getDraftMarkdown(page)).toContain('第一行\n重来')
  expect(await paragraph.textContent()).toBe('第一行\n重来')
  await cdp.detach()
})

test('spellcheck and private input diagnostics preserve a single English composition commit', async ({ page }) => {
  const trace: string[] = []
  page.on('console', message => {
    if (message.type() === 'debug' && message.text().includes('[editor] editor ')) {
      trace.push(message.text())
    }
  })
  await newBlankDocument(page, {
    selectionInputDiagnostics: true, spellcheckerEnabled: true, spellcheckerLanguage: 'en-US',
  })
  const paragraph = page.locator('.mu-editor p').first()
  await paragraph.click()
  const cdp = await page.context().newCDPSession(page)
  const candidate = 'privatcand'
  const commit = 'privatecandidate'
  await cdp.send('Input.imeSetComposition', {
    text: candidate, selectionStart: candidate.length, selectionEnd: candidate.length,
  })
  await cdp.send('Input.insertText', { text: commit })
  await cdp.detach()
  await expect.poll(() => getDraftMarkdown(page)).toBe(commit + '\n')
  expect(await paragraph.textContent()).toBe(commit)
  expect(trace.join('\n')).not.toContain(candidate)
  expect(trace.join('\n')).not.toContain(commit)
  const events = trace.filter(line => line.includes('"sequence":'))
  const start = events.findIndex(line => line.includes('editor compositionstart'))
  const end = events.findIndex(line => line.includes('editor compositionend'))
  expect(start).toBeGreaterThanOrEqual(0)
  expect(end).toBeGreaterThan(start)
  expect(events.slice(start, end).some(line => line.includes('editor input '))).toBe(true)
  expect(events.slice(end).some(line => line.includes('editor JSON changed'))).toBe(true)
  const steps = events.map(line => JSON.parse(line.slice(line.indexOf('{'))))
  expect(new Set(steps.map(step => step.generation)).size).toBe(1)
  expect(steps.map(step => step.sequence)).toEqual(steps.map((_, i) => i + 1))
})

test('replaces a selection with a soft break and keeps the suffix after the next input', async ({ page }) => {
  await newBlankDocument(page)
  const paragraphs = page.locator('.mu-editor p')
  await paragraphs.first().click()
  await page.keyboard.insertText('前删除后')
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('Shift+ArrowLeft')
  await page.keyboard.press('Shift+ArrowLeft')
  await expect.poll(() => page.evaluate(() => document.getSelection()?.toString())).toBe('删除')
  await page.keyboard.press('Shift+Enter')
  await page.keyboard.insertText('新')
  await expect.poll(() => getDraftMarkdown(page)).toContain('前\n新后')

  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('Shift+Enter')
  await expect(paragraphs).toHaveText(['前', '新后'])
  await expect.poll(() => getDraftMarkdown(page)).toContain('前\n\n新后')
})

test('multi-line IME text insert reaches the Muya model', async ({ page }) => {
  await newBlankDocument(page)

  await page.locator('.mu-editor p').first().click()
  // Blank lines between segments: normal-paste semantics split them into
  // separate paragraph blocks (a single \n is a markdown soft break).
  await page.keyboard.insertText('第一行文本\n\n第二行文本\n\n第三行文本')

  await expect(page.getByTestId('editor-host')).toContainText('第三行文本')
  await expect.poll(() => getDraftMarkdown(page)).toContain('第一行文本')
  await expect.poll(() => getDraftMarkdown(page)).toContain('第三行文本')

  const spanLinkage = await page.evaluate(() => {
    const blockKey = '__MUYA_BLOCK__'
    return Array.from(document.querySelectorAll('.mu-editor .mu-content')).map(span =>
      Boolean((span as unknown as Record<string, unknown>)[blockKey]),
    )
  })
  expect(spanLinkage.length).toBeGreaterThanOrEqual(3)
  expect(spanLinkage.every(Boolean)).toBe(true)
})

test('IME-inserted text stays editable: backspace and cut still work', async ({ page }) => {
  await newBlankDocument(page)

  await page.locator('.mu-editor p').first().click()
  await page.keyboard.insertText('甲乙丙丁\n戊己庚辛')
  await expect.poll(() => getDraftMarkdown(page)).toContain('戊己庚辛')

  await page.keyboard.press('Backspace')
  await expect(page.getByTestId('editor-host')).not.toContainText('戊己庚辛')
  await expect(page.getByTestId('editor-host')).toContainText('戊己庚')
  await expect.poll(() => getDraftMarkdown(page)).toContain('戊己庚')

  await page.evaluate(() => {
    const paragraph = Array.from(
      document.querySelectorAll('[data-testid="editor-host"] .mu-editor p'),
    ).find(node => node.textContent?.includes('甲乙丙丁'))
    if (!paragraph) {
      throw new Error('inserted paragraph not found')
    }

    const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT)
    const firstText = walker.nextNode() as Text | null
    if (!firstText) {
      throw new Error('inserted paragraph has no text nodes')
    }

    const range = document.createRange()
    range.setStart(firstText, 0)
    range.setEnd(firstText, firstText.length)
    const selection = document.getSelection()
    selection?.removeAllRanges()
    selection?.addRange(range)
  })

  const toolbar = page.getByTestId('mobile-selection-toolbar')
  await expect(toolbar).toBeVisible()
  await toolbar.getByTestId('selection-command-cut').tap()

  await expect(page.getByTestId('editor-host')).not.toContainText('甲乙丙丁')
  await expect.poll(() => getDraftMarkdown(page)).not.toContain('甲乙丙丁')
})
