import { expect, test } from '@playwright/test'
import { openLocalDraft } from './helpers/drafts'
import { recordOpenedLinks } from './helpers/linkLauncher'

test.describe.configure({ timeout: 60000 })

const OPENABLE_MARKDOWN = `# Link overlay probe

[Baidu](https://www.baidu.com/)

following paragraph
`

test('reveals the link overlay with the href when the caret enters an openable link', async ({
  page,
}) => {
  await openLocalDraft(page, {
    id: 'link-overlay-openable',
    markdown: OPENABLE_MARKDOWN,
    title: /Link overlay probe/,
  })

  const editor = page.getByTestId('editor-host')
  const overlay = page.getByTestId('link-action-overlay')

  // A caret outside every link keeps the overlay hidden.
  await editor.getByText('following paragraph').click()
  await expect(overlay).toBeHidden()

  // Entering the link surfaces the overlay anchored to it, offering both actions.
  await editor.locator('.mu-link').filter({ hasText: 'Baidu' }).click()
  await expect(overlay).toBeVisible()
  await expect(page.getByTestId('link-action-open')).toBeVisible()
  await expect(page.getByTestId('link-action-copy')).toBeVisible()

  // Leaving the link again dismisses it.
  await editor.getByText('following paragraph').click()
  await expect(overlay).toBeHidden()
})

test('keeps the overlay hidden for a relative link with no Android target', async ({ page }) => {
  await openLocalDraft(page, {
    id: 'link-overlay-relative',
    markdown: `# Relative probe

[Notes](./notes.md)

following paragraph
`,
    title: /Relative probe/,
  })

  const editor = page.getByTestId('editor-host')
  await editor.locator('.mu-link').filter({ hasText: 'Notes' }).click()
  await expect(page.getByTestId('link-action-overlay')).toBeHidden()
})

test('keeps the overlay hidden for an in-document anchor link', async ({ page }) => {
  await openLocalDraft(page, {
    id: 'link-overlay-anchor',
    markdown: `# Anchor probe

[Jump](#section)

following paragraph
`,
    title: /Anchor probe/,
  })

  const editor = page.getByTestId('editor-host')
  await editor.locator('.mu-link').filter({ hasText: 'Jump' }).click()
  await expect(page.getByTestId('link-action-overlay')).toBeHidden()
})

test('confirms in place and writes the link to the clipboard on a successful copy', async ({
  page,
}) => {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await openLocalDraft(page, {
    id: 'link-overlay-copy',
    markdown: OPENABLE_MARKDOWN,
    title: /Link overlay probe/,
  })

  const editor = page.getByTestId('editor-host')
  await editor.locator('.mu-link').filter({ hasText: 'Baidu' }).click()

  const copyButton = page.getByTestId('link-action-copy')
  await expect(copyButton).toBeVisible()
  await copyButton.click()

  // The confirmation appears only after a real write...
  await expect(copyButton.locator('.link-action-icon-check')).toBeVisible()
  // ...and the clipboard actually holds the link.
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toBe('https://www.baidu.com/')
})

test('does not confirm when every copy channel fails', async ({ page }) => {
  // Force the web Clipboard API to reject on every navigation; there is no
  // Android bridge on the web, so the copy then has no working channel at all.
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: () => Promise.reject(new Error('denied')) },
    })
  })
  await openLocalDraft(page, {
    id: 'link-overlay-copy-fail',
    markdown: OPENABLE_MARKDOWN,
    title: /Link overlay probe/,
  })

  const editor = page.getByTestId('editor-host')
  await editor.locator('.mu-link').filter({ hasText: 'Baidu' }).click()

  const copyButton = page.getByTestId('link-action-copy')
  await expect(copyButton).toBeVisible()
  await copyButton.click()

  await expect(page.getByTestId('link-action-status')).toBeVisible()
  await expect(copyButton.locator('.link-action-icon-check')).toHaveCount(0)
  await expect(copyButton).toBeVisible()
})

test('honors the linkPopup setting: the overlay stays hidden when disabled', async ({ page }) => {
  await openLocalDraft(page, {
    id: 'link-overlay-disabled',
    markdown: OPENABLE_MARKDOWN,
    title: /Link overlay probe/,
    settings: { linkPopup: false },
  })

  const editor = page.getByTestId('editor-host')
  await editor.locator('.mu-link').filter({ hasText: 'Baidu' }).click()
  await expect(page.getByTestId('link-action-overlay')).toBeHidden()
})

test('modifier click follows the enclosing link once and keeps ordinary image taps local', async ({
  page, baseURL,
}) => {
  const image = new URL('/favicon.svg', baseURL).href
  await openLocalDraft(page, {
    id: 'linked-image-pointer',
    markdown: '# Mouse\n\n[![icon](' + image + ')](https://example.org/docs)\n\n[Local](./local.md)\n',
    title: /Mouse/,
  })
  await page.evaluate(() => {
    window.open = url => {
      document.body.dataset.opened = (document.body.dataset.opened ?? '') + String(url)
      return null
    }
  })
  const editor = page.getByTestId('editor-host')
  await expect(editor.locator('.mu-container')).toHaveCSS('cursor', 'text')
  const icon = editor.locator('.mu-link .mu-inline-image img')
  await expect(icon).toBeVisible()
  await editor.locator('.mu-link').filter({ hasText: 'Local' }).click({ modifiers: ['Control'] })
  await icon.click()
  await expect(page.locator('body')).not.toHaveAttribute('data-opened')
  await icon.click({ modifiers: ['Control'] })
  await expect(page.locator('body')).toHaveAttribute('data-opened', 'https://example.org/docs')
})

test('a toolbar tap launches exactly once and a stale button cannot launch another target', async ({ page }) => {
  await openLocalDraft(page, {
    id: 'link-overlay-retarget', title: /Link overlay probe/,
    markdown: OPENABLE_MARKDOWN + '\n[Other](https://other.test)\n',
  })
  const opened = await recordOpenedLinks(page)
  const links = page.getByTestId('editor-host').locator('.mu-link')
  await links.first().click()
  const open = page.getByTestId('link-action-open')
  await open.tap()
  await expect.poll(opened).toEqual(['https://www.baidu.com/'])
  // Change the native selection just before the deferred selectionchange render.
  await links.last().evaluate(link => {
    document.addEventListener('click', () => document.getSelection()?.collapse(link, 0), {
      capture: true, once: true,
    })
  })
  await open.click()
  await links.last().click()
  await open.tap()
  await expect.poll(opened).toEqual(['https://www.baidu.com/', 'https://other.test'])
})

test('clipboard completion belongs to one link even if another has the same address', async ({ page }) => {
  await openLocalDraft(page, {
    id: 'link-overlay-slow-copy', title: /Link overlay probe/,
    markdown: OPENABLE_MARKDOWN + '\n[Again](https://www.baidu.com/)\n',
  })
  await page.evaluate(() => {
    navigator.clipboard.writeText = () => new Promise<void>(resolve => {
      document.body.dataset.copyStarted = 'yes'
      document.addEventListener('finish-copy', () => resolve(), { once: true })
    })
  })
  const links = page.getByTestId('editor-host').locator('.mu-link')
  await links.first().click()
  const copy = page.getByTestId('link-action-copy')
  await copy.tap()
  await expect(page.locator('body')).toHaveAttribute('data-copy-started', 'yes')
  await links.last().evaluate(link => {
    document.getSelection()?.collapse(link, 0)
    document.dispatchEvent(new Event('selectionchange'))
  })
  await expect(copy).toBeVisible()
  await page.evaluate(async () => {
    await new Promise(requestAnimationFrame)
    document.dispatchEvent(new Event('finish-copy'))
    await new Promise(requestAnimationFrame)
  })
  await expect(copy.locator('.link-action-icon-check')).toHaveCount(0)
})

test('a scrolled-out caret leaves no link actions pinned over other text', async ({ page }) => {
  await openLocalDraft(page, {
    id: 'link-overlay-scroll', title: /Link overlay probe/,
    markdown: OPENABLE_MARKDOWN + '\nother\n\n'.repeat(40),
  })
  const host = page.getByTestId('editor-host')
  await host.locator('.mu-link').click()
  const overlay = page.getByTestId('link-action-overlay')
  await expect(overlay).toBeVisible()
  await host.evaluate(node => node.scrollTo(0, node.scrollHeight))
  await expect(overlay).toBeHidden()
  await host.evaluate(node => node.scrollTo(0, 0))
  await expect(overlay).toBeVisible()
})
