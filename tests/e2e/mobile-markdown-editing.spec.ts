import { expect, test } from '@playwright/test'
import {
  getDraftStorage,
  getStoredDraftMarkdown,
  newBlankDocument,
  openLocalDraft,
} from './helpers/drafts'

test.describe.configure({ timeout: 60000 })

test('fits the emoji picker on screen near the left edge on a narrow phone', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  await newBlankDocument(page)
  await page.locator('.mu-editor p').first().click()
  await page.keyboard.type('::')
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.type('smi')

  const picker = page.locator('.mu-emoji-picker')
  await expect(picker.locator('.item').first()).toBeVisible()
  await expect.poll(() => picker.evaluate(node => {
    const box = node.getBoundingClientRect()
    return box.left >= 7 && box.right <= window.innerWidth - 7
  })).toBe(true)
  await picker.locator('[data-label="smile"]').click()
  await expect.poll(() => getStoredDraftMarkdown(page)).toContain(':smile:')
})

// The "/" quick-insert menu is deliberately not registered on Android (the
// toolbar is the insert surface), so the empty-paragraph hint must not
// advertise it.
test('the empty-paragraph hint does not promise the unregistered "/" menu', async ({ page }) => {
  await newBlankDocument(page)

  await expect(
    page.locator('[data-testid="editor-host"] [empty-hint]').first(),
  ).toHaveAttribute('empty-hint', 'Start writing...')
})

test('a soft break adds one line without a phantom quick-insert hint', async ({ page }) => {
  await newBlankDocument(page)
  const paragraph = page.locator('.mu-editor p').first()
  await paragraph.click()
  await page.keyboard.insertText('First line')
  const height = await paragraph.evaluate(node => node.getBoundingClientRect().height)
  await page.keyboard.press('Shift+Enter')
  const content = paragraph.locator('.mu-paragraph-content')
  await expect(content.locator('.mu-soft-line-break')).toHaveCount(1)
  const after = await content.evaluate(node => ({
    hint: getComputedStyle(node, '::after').content,
    line: Number.parseFloat(getComputedStyle(node).lineHeight),
  }))
  expect(after.hint).toBe('none')
  const grown = await paragraph.evaluate(node => node.getBoundingClientRect().height)
  expect(Math.abs(grown - height - after.line)).toBeLessThan(2)
})

test('toggles a task list checkbox and persists the checked markdown state', async ({ page }) => {
  await openLocalDraft(
    page,
    {
      id: 'markdown-editing-draft',
      markdown: `# Task Probe

- [ ] Tap this task
`,
      title: /Task Probe/,
    },
  )

  const checkbox = page.locator('.mu-task-list-checkbox').first()
  await expect(checkbox).toBeVisible()
  await checkbox.click()

  await expect.poll(() => getDraftStorage(page)).toContain('- [x] Tap this task')
})

test('tapping a distant task leaves that row in view without focusing its text', async ({ page }) => {
  const tasks = Array.from({ length: 80 }, (_, i) => `- [ ] Item ${i}`).join('\n')
  await openLocalDraft(page, {
    id: 'task-scroll',
    markdown: `# Long list\n\nIntro\n\n${tasks}\n`,
    title: /Long list/,
  })
  await page.locator('.mu-editor p').first().click()
  const checkbox = page.locator('.mu-task-list-checkbox').nth(60)
  await checkbox.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }))
  await expect(checkbox).toBeInViewport()
  const top = await checkbox.evaluate(el => el.getBoundingClientRect().top)
  await checkbox.tap()
  await expect.poll(() => getStoredDraftMarkdown(page)).toContain('- [x] Item 60')
  await expect(checkbox).toBeInViewport()
  expect(Math.abs(await checkbox.evaluate(el => el.getBoundingClientRect().top) - top)).toBeLessThan(2)
  expect(await page.evaluate(() => (document.activeElement as HTMLElement)?.isContentEditable)).toBe(false)
})

test('toggling a numbered task preserves other list markers, spacing and nested items', async ({ page }) => {
  const markdown = '# Numbered tasks\n\n3) [ ] First\n4) [x] Second\n\n- parent\n\n  20. child\n\n      141. grandchild\n'
  await openLocalDraft(page, { id: 'numbered', markdown, title: /Numbered tasks/ })

  const boxes = page.locator('ol.mu-task-list .mu-task-list-checkbox')
  await expect(boxes).toHaveCount(2)
  await boxes.first().tap()
  await expect.poll(() => getStoredDraftMarkdown(page)).toBe(markdown.replace('[ ]', '[x]'))

  await page.reload()
  await page.getByRole('button', { name: /Numbered tasks/ }).click()
  await expect(page.locator('ol.mu-task-list .mu-checkbox-checked')).toHaveCount(2)
})

test('keeps broken image alt text visible and accessible', async ({ page }) => {
  await page.route('https://example.com/broken-alt.png', route => route.abort())
  await openLocalDraft(page, {
    id: 'broken-image-alt-draft',
    markdown: `# Broken image

![Descriptive broken image alternative](https://example.com/broken-alt.png)
`,
    title: /Broken image/,
  })

  const fallback = page.locator('.mu-inline-image.mu-image-fail')
  const failureText = 'Load image failed: Descriptive broken image alternative'
  await expect(fallback).toHaveAttribute('role', 'img')
  await expect(fallback).toHaveAttribute('aria-label', failureText)
  await expect.poll(() =>
    fallback.evaluate(element => getComputedStyle(element, '::before').content),
  ).toContain(failureText)
})

test('continues unordered and ordered lists from mobile keyboard input', async ({ page }) => {
  await newBlankDocument(page)

  await page.getByTestId('editor-host').click()
  await page.keyboard.type('- first bullet')
  await page.keyboard.press('Enter')
  await page.keyboard.type('second bullet')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter')
  await page.keyboard.type('1. first step')
  await page.keyboard.press('Enter')
  await page.keyboard.type('second step')

  await expect(page.locator('ul').filter({ hasText: 'second bullet' })).toHaveCount(1)
  await expect(page.locator('ol').filter({ hasText: 'second step' })).toHaveCount(1)
  await expect.poll(() => getDraftStorage(page)).toContain('- first bullet')
  await expect.poll(() => getDraftStorage(page)).toContain('- second bullet')
  await expect.poll(() => getDraftStorage(page)).toContain('1. first step')
  await expect.poll(() => getDraftStorage(page)).toContain('2. second step')
})

test('converts a typed pipe row into a persisted Markdown table', async ({ page }) => {
  await newBlankDocument(page)

  await page.getByTestId('editor-host').click()
  await page.keyboard.type('| A | B |')
  await page.keyboard.press('Enter')
  await page.keyboard.type('alpha')

  const table = page.locator('figure.mu-table')
  await expect(table).toHaveCount(1)
  await expect(table).toContainText('A')
  await expect(table).toContainText('B')
  await expect(table).toContainText('alpha')
  await expect.poll(() => getDraftStorage(page)).toContain('| A')
  await expect.poll(() => getDraftStorage(page)).toContain('| B')
  await expect.poll(() => getDraftStorage(page)).toContain('| ----- | --- |')
  await expect.poll(() => getDraftStorage(page)).toContain('| alpha')
})

test('converts typed dollar fences into a persisted math block', async ({ page }) => {
  await newBlankDocument(page)

  await page.getByTestId('editor-host').click()
  await page.keyboard.type('$$')
  await page.keyboard.press('Enter')
  await page.keyboard.type('a^2 + b^2 = c^2')

  await expect(page.locator('.mu-math-block')).toHaveCount(1)
  await expect.poll(() => page.locator('.katex').count()).toBeGreaterThan(0)
  await expect.poll(() => getDraftStorage(page)).toContain('a^2 + b^2 = c^2')
})

// The floating selection toolbar's visibility, action set, select-all
// retention, and dismissal behavior are owned by
// mobile-selection-toolbar.spec.ts; this file covers Markdown editing
// semantics only.
