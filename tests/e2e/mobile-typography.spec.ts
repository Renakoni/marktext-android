import { expect, test, type Locator } from '@playwright/test'
import { getStoredDraftMarkdown, openLocalDraft } from './helpers/drafts'
import { TYPOGRAPHY_MARKDOWN } from './helpers/typography'

test.describe.configure({ timeout: 60000 })

async function checkQuickStrip(strip: Locator) {
  // Six commands plus the fixed expand button need at least 336px.
  // On narrow phones only the strip scrolls, and both ends must be reachable.
  const buttons = strip.locator('button')
  await expect(buttons.first()).toBeInViewport({ ratio: 1 })
  if (await strip.evaluate(() => innerWidth >= 360)) {
    expect(await strip.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
  } else {
    await strip.evaluate(el => { el.scrollLeft = el.scrollWidth })
  }
  await expect(buttons.last()).toBeInViewport({ ratio: 1 })
}

const draft = {
  id: 'typography',
  title: /山地城市/,
  markdown: TYPOGRAPHY_MARKDOWN,
}

for (const [width, fontSize, lineHeight, textDirection = 'ltr'] of [
  [320, 12, 1.2],
  [412, 16, 1.6],
  [320, 24, 2],
  [360, 32, 1.6],
  [412, 32, 1.6, 'rtl'],
] as const) {
  test(`fits long headings beside their controls at ${width}px / ${fontSize}px / ${textDirection}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 })
    await openLocalDraft(page, {
      ...draft,
      settings: { fontSize, lineHeight, textDirection, themeMode: fontSize === 24 ? 'dark' : 'light' },
    })
    const host = page.getByTestId('editor-host')
    const body = host.locator('.mu-container > p').first()
    await expect(body).toHaveCSS('direction', textDirection)
    await expect(body).toHaveCSS('font-size', `${fontSize}px`)
    expect(await body.evaluate(el => parseFloat(getComputedStyle(el).lineHeight)))
      .toBeCloseTo(fontSize * lineHeight)
    const headings = host.locator('.mu-atx-heading')
    const metrics = await headings.evaluateAll(async elements => {
      await document.fonts.ready
      return elements.map(el => {
        const style = getComputedStyle(el)
        const text = el.querySelector('.mu-content')!
        const content = text.getBoundingClientRect()
        const center = content.top + parseFloat(getComputedStyle(text).paddingTop) +
          parseFloat(style.lineHeight) / 2
        const buttons = [...el.querySelectorAll(':scope > [role=button]')]
        const clear = buttons.length === 2 && buttons.every(button => {
          const rect = button.getBoundingClientRect()
          return rect.width >= 48 && rect.height >= 48 &&
            Math.abs(rect.top + rect.height / 2 - center) < 1 &&
            rect.left >= 0 && rect.right <= innerWidth &&
            (rect.right <= content.left || rect.left >= content.right)
        })
        return {
          size: parseFloat(style.fontSize),
          leading: parseFloat(style.lineHeight) / parseFloat(style.fontSize),
          startsOnFirstLine: text.querySelector('.mu-plain-text')!.getBoundingClientRect().top < center,
          clear,
          overflow: text.scrollWidth - text.clientWidth,
        }
      })
    })
    expect(metrics.map(m => m.size)).toEqual([10, 6, 3, 2, 1, 0].map(step => fontSize + step))
    for (const heading of metrics) {
      expect(heading.leading).toBeGreaterThanOrEqual(1.4)
      expect(heading.startsOnFirstLine).toBe(true)
      expect(heading.clear).toBe(true)
      expect(heading.overflow).toBeLessThanOrEqual(1)
    }
    await expect(headings.first()).toHaveCSS('margin-top', '0px')
    await expect(host.locator('.mu-link')).toHaveCSS('text-decoration-line', 'underline')
    await expect(host.locator('a.mu-auto-link-extension').last()).toHaveCSS('text-decoration-line', 'underline')
    const strip = page.locator('.toolbar-quick-strip')
    await checkQuickStrip(strip)
    const task = host.locator('.mu-task-list-item').first()
    expect(await task.evaluate(el => el.getBoundingClientRect().height)).toBeGreaterThanOrEqual(48)
    expect(await host.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
    expect(await getStoredDraftMarkdown(page)).toBe(TYPOGRAPHY_MARKDOWN)
  })
}

test('uses the actual column for heading scale and limits CJK stroke by role', async ({ page }) => {
  await page.setViewportSize({ width: 960, height: 500 })
  await openLocalDraft(page, { ...draft, settings: { fontSize: 32 } })
  const host = page.getByTestId('editor-host')
  const title = host.locator('h1')
  expect(await title.evaluate(el => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThan(42)
  await host.evaluate(el => el.style.setProperty('--editor-area-width', '420px'))
  await expect(title).toHaveCSS('font-size', '42px')
  await expect(title).toHaveCSS('-webkit-text-stroke-width', '0px')
  await page.evaluate(() => { document.documentElement.dataset.cjkBoldCompensation = 'true' })
  const stroke = (selector: string) => host.locator(selector).first()
    .evaluate(el => parseFloat(getComputedStyle(el).webkitTextStrokeWidth))
  expect(await stroke('h1')).toBeGreaterThan(0)
  expect(await stroke('h1')).toBeLessThan(await stroke('p strong'))
  expect(await stroke('h2 strong')).toEqual(await stroke('h2'))
  expect(await stroke('.mu-table-inner tr:first-child td')).toEqual(await stroke('p strong'))
  expect(await stroke('.mu-table-inner tr:last-child td')).toBe(0)
  expect(await stroke('p')).toBe(0)
})

test('keeps a wrapped CJK caret and undo history across a system theme switch', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 440 })
  await page.emulateMedia({ colorScheme: 'light' })
  await openLocalDraft(page, { ...draft, settings: { fontSize: 32, themeMode: 'system' } })
  const title = page.getByTestId('editor-host').locator('h1')
  const text = '山地城市的公共空间与步行路线观察记录'
  const offset = text.indexOf('步')
  const point = await title.locator('.mu-plain-text').evaluate(async (span, offset) => {
    await document.fonts.ready
    const range = document.createRange()
    range.setStart(span.firstChild!, offset)
    range.setEnd(span.firstChild!, offset + 1)
    const rect = range.getBoundingClientRect()
    return { x: rect.left + rect.width / 4, y: rect.top + rect.height / 2 }
  }, offset)
  await page.touchscreen.tap(point.x, point.y)
  await page.keyboard.insertText('夜')
  await expect(title).toContainText(text.replace('步', '夜步'))
  await page.emulateMedia({ colorScheme: 'dark' })
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'cadmium-dark')
  await page.keyboard.insertText('间')
  await expect(title).toContainText(text.replace('步', '夜间步'))
  await page.getByTestId('toolbar-command-edit.undo').tap()
  await expect(title).toContainText(text)
})

test('keeps embedded CSS strings in the shared Prism palette', async ({ page }) => {
  await openLocalDraft(page, {
    ...draft,
    markdown: [draft.markdown, '', '```html', '<style>p::after { content: "A" }</style>', '```'].join('\n'),
    settings: { themeMode: 'custom', customTheme: 'sea-glass' },
  })
  const code = page.getByTestId('editor-host').locator('.mu-code')
  const operator = await code.locator('.token.operator').first().evaluate(el => getComputedStyle(el).color)
  await expect(code.locator('.language-css .token.string')).toHaveCSS('color', operator)
})

test('Sea Glass keeps a solid page, visible tools and an opaque reduced-transparency menu', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 680 })
  await openLocalDraft(page, {
    ...draft,
    settings: { themeMode: 'custom', customTheme: 'sea-glass' },
  })
  const host = page.getByTestId('editor-host')
  await expect(host).toHaveCSS('background-color', 'rgb(248, 252, 252)')
  await expect(host).toHaveCSS('backdrop-filter', 'none')
  for (const selector of ['p strong', '.mu-code .token.comment']) {
    const selection = await host.locator(selector).first().evaluate(el => {
      const style = getComputedStyle(el, '::selection')
      return [style.backgroundColor, style.color]
    })
    expect(selection).toEqual(['rgb(0, 110, 121)', 'rgb(248, 252, 252)'])
  }
  const strip = page.locator('.toolbar-quick-strip')
  await checkQuickStrip(strip)
  await page.getByTestId('editor-menu-button').tap()
  const menu = page.locator('.editor-action-panel')
  await expect(menu).toHaveCSS('backdrop-filter', /blur/)
  const session = await page.context().newCDPSession(page)
  await session.send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-transparency', value: 'reduce' }],
  })
  await expect(menu).toHaveCSS('backdrop-filter', 'none')
  await expect(menu).toHaveCSS('background-color', 'rgb(247, 253, 253)')
  await page.getByTestId('reading-mode-toggle-button').tap()
  await expect(host.locator('.mu-link')).toHaveCSS('text-decoration-line', 'underline')
  await expect(host.locator('h1')).toHaveCSS('font-size', '26px')
  expect(await getStoredDraftMarkdown(page)).toBe(TYPOGRAPHY_MARKDOWN)
})
