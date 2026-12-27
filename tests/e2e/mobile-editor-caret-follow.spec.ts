import { expect, test, type Page } from '@playwright/test'
import { installAndroidAppMock } from './helpers/androidAppMock'
import { openLocalDraft } from './helpers/drafts'

test.describe.configure({ timeout: 60000 })

// Pressing Enter rebuilds the paragraph DOM and re-applies the selection
// programmatically, so the WebView's native caret-follow (which covers typed
// characters) never fires. The caretFollow module must keep the collapsed
// caret inside the shell viewport after every structural edit; without it the
// caret walks off the bottom edge line by line.

const MARKDOWN = `# Caret Follow

${Array.from({ length: 40 }, (_, index) => `Line ${index + 1}`).join('\n\n')}
`

interface CaretMetrics {
  caretTop: number
  shellTop: number
  caretBottom: number
  shellBottom: number
  scrollTop: number
}

function readCaretMetrics(page: Page): Promise<CaretMetrics | null> {
  return page.evaluate(() => {
    const shell = document.querySelector<HTMLElement>('.editor-host-shell')
    const selection = window.getSelection()
    if (!shell || !selection || selection.rangeCount === 0) {
      return null
    }

    const range = selection.getRangeAt(0).cloneRange()
    const rects = range.getClientRects()
    let rect: DOMRect | undefined = rects.length > 0 ? rects[rects.length - 1] : undefined
    if (!rect) {
      const node = range.startContainer
      const element = node instanceof Element ? node : node.parentElement
      rect = element?.getBoundingClientRect()
    }

    if (!rect) {
      return null
    }

    const bounds = shell.getBoundingClientRect()
    return {
      caretTop: rect.top,
      shellTop: bounds.top,
      caretBottom: rect.bottom,
      shellBottom: bounds.bottom,
      scrollTop: shell.scrollTop,
    }
  })
}

test('keeps the caret visible while Enter appends lines at the bottom', async ({ page }) => {
  await openLocalDraft(page, {
    id: 'caret-follow-draft',
    markdown: MARKDOWN,
    title: /Caret Follow/,
  })

  // Scroll to the end and put the caret into the last line.
  await page.evaluate(() => {
    const shell = document.querySelector<HTMLElement>('.editor-host-shell')!
    shell.scrollTop = shell.scrollHeight
  })
  const lastParagraph = page.locator('.mu-editor p.mu-paragraph').last()
  await lastParagraph.click()

  const initial = await readCaretMetrics(page)
  expect(initial).not.toBeNull()

  // Enough presses to walk well past the shell height even with generous
  // editor bottom padding; the invariant must hold after every single one.
  for (let press = 0; press < 30; press += 1) {
    await page.keyboard.press('Enter')
    const metrics = await readCaretMetrics(page)
    expect(metrics, `caret metrics after Enter #${press + 1}`).not.toBeNull()
    expect(
      metrics!.caretBottom,
      `caret left the viewport after Enter #${press + 1}`,
    ).toBeLessThanOrEqual(metrics!.shellBottom + 1)
  }

  const final = await readCaretMetrics(page)
  expect(final!.scrollTop).toBeGreaterThan(initial!.scrollTop)
})

test('keeps the last line visible above the landscape IME and restores the expanded toolbar', async ({ page }) => {
  await installAndroidAppMock(page, undefined, { imeVisible: true })
  await openLocalDraft(page, {
    id: 'caret-landscape',
    markdown: MARKDOWN,
    title: /Caret Follow/,
  })
  const shell = page.locator('.editor-host-shell')
  await shell.evaluate(element => { element.scrollTop = element.scrollHeight })
  await page.locator('.mu-editor p.mu-paragraph').last().click()
  const expand = page.getByTestId('toolbar-expand-button')
  await expand.tap()
  await expect(expand).toHaveAttribute('aria-expanded', 'true')

  const expectVisibleCaret = () => expect.poll(async () => {
    const metrics = await readCaretMetrics(page)
    return !!metrics && metrics.caretTop >= metrics.shellTop - 1 &&
      metrics.caretBottom <= metrics.shellBottom + 1
  }).toBe(true)
  await page.setViewportSize({ width: 740, height: 234 })
  await expectVisibleCaret()
  await expect(page.getByTestId('mobile-editor-toolbar-body')).toBeVisible()
  await page.setViewportSize({ width: 740, height: 174 })
  await expectVisibleCaret()

  // Android 15 and Gboard in landscape leave just 97 CSS pixels above the IME.
  await page.setViewportSize({ width: 712, height: 97 })
  await expectVisibleCaret()
  await page.keyboard.insertText('中')
  await expect(shell.locator('p.mu-paragraph').last()).toContainText('中')
  await expectVisibleCaret()
  await page.setViewportSize({ width: 712, height: 312 })
  await expect(expand).toBeVisible()
  await expect(expand).toHaveAttribute('aria-expanded', 'true')
})

test('shrinking the editor reveals a newly clipped caret without undoing manual scrolling', async ({ page }) => {
  await openLocalDraft(page, {
    id: 'caret-resize',
    markdown: MARKDOWN,
    title: /Caret Follow/,
  })
  const shell = page.locator('.editor-host-shell')
  await shell.evaluate(element => { element.scrollTop = element.scrollHeight })
  await page.locator('.mu-editor p.mu-paragraph').last().click()
  const initial = await readCaretMetrics(page)
  expect(initial!.caretBottom).toBeGreaterThan(420)
  // Resize only the host, as happens when expanding the bottom toolbar.
  await shell.evaluate(element => { element.style.height = '240px' })
  await expect.poll(async () => {
    const metrics = await readCaretMetrics(page)
    return metrics!.caretBottom - metrics!.shellBottom
  }).toBeLessThanOrEqual(1)

  await shell.evaluate(element => {
    element.scrollTop = 50
    element.style.height = '190px'
  })
  await page.evaluate(() => new Promise<void>(resolve => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
  }))
  expect(await shell.evaluate(element => element.scrollTop)).toBe(50)
})

test('does not recenter visible lines when the user taps near the viewport edges', async ({
  page,
}) => {
  await openLocalDraft(page, {
    id: 'gentle-caret-follow-draft',
    markdown: MARKDOWN,
    title: /Caret Follow/,
  })

  const shell = page.locator('.editor-host-shell')
  await shell.evaluate(element => {
    element.scrollTop = 500
  })

  const paragraphs = page.locator('.mu-editor p.mu-paragraph')
  const nearBottomIndex = await paragraphs.evaluateAll(elements => {
    const shellRect = document.querySelector('.editor-host-shell')!.getBoundingClientRect()
    let candidate = -1
    elements.forEach((element, index) => {
      const rect = element.getBoundingClientRect()
      if (rect.top >= shellRect.top && rect.bottom <= shellRect.bottom) {
        candidate = index
      }
    })
    return candidate
  })
  expect(nearBottomIndex).toBeGreaterThanOrEqual(0)
  const nearBottom = paragraphs.nth(nearBottomIndex)
  const before = await shell.evaluate(element => element.scrollTop)
  await nearBottom.click({ position: { x: 20, y: 4 } })
  await page.waitForTimeout(250)
  const after = await shell.evaluate(element => element.scrollTop)

  expect(after).toBe(before)
})
