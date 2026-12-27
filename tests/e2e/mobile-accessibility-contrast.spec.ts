import { expect, test } from '@playwright/test'
import { APP_THEME_IDS } from '../../src/features/settings/themeRuntime'
import { openLocalDraft } from './helpers/drafts'

test('search results, focus and editor text stay distinct in every palette', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await openLocalDraft(page, {
    id: 'contrast',
    title: /Field notes/,
    markdown: '# Field notes\n\nMap and map. [Route](https://example.org)\n\n```js\nconst step = 1 // map\n```',
  })
  await page.getByTestId('search-open-button').click()
  await page.getByTestId('search-input').fill('map')
  const current = page.locator('.mu-highlight').first()
  await expect(current).toBeVisible()
  await expect(current).toHaveCSS('outline-style', 'solid')
  await expect(current).toHaveCSS('animation-name', 'none')
  await expect(page.locator('.mu-selection').first()).toHaveCSS('text-decoration-style', 'dashed')
  await expect(page.locator('.search-field')).toHaveCSS('transition-duration', '0s')
  await expect(page.locator('.mu-code-block .token.keyword').first()).toBeVisible()

  const failures = await page.evaluate(themes => {
    // Paint from the page down to each element, including translucent search
    // and code backgrounds. CSS token tests alone cannot catch cascade errors.
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 1
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!
    function paint(color: string) {
      ctx.fillStyle = color
      ctx.fillRect(0, 0, 1, 1)
    }
    function luminance() {
      const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data
      const linear = (n: number) => n <= 10 ? n / 3294.6 : ((n / 255 + 0.055) / 1.055) ** 2.4
      return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b)
    }

    const issues: string[] = []
    for (const theme of themes) {
      document.documentElement.dataset.theme = theme
      for (const selector of [
        '.mu-atx-heading', '.mu-link', '.mu-code-block .token.keyword', '.mu-highlight',
        '.mu-selection', '.mu-code-block .mu-selection', '.search-input', '.search-count', '.search-field',
      ]) {
        const element = document.querySelector(selector)!
        const colors = []
        for (let node: Element | null = element; node; node = node.parentElement) {
          colors.push(getComputedStyle(node).backgroundColor)
        }
        paint('white')
        colors.reverse().forEach(paint)
        const background = luminance()
        const focus = selector === '.search-field'
        const style = getComputedStyle(element)
        paint(focus ? style.outlineColor : style.color)
        const foreground = luminance()
        const ratio = (Math.max(background, foreground) + 0.05) / (Math.min(background, foreground) + 0.05)
        if (ratio < (focus ? 3 : 4.5)) issues.push(`${theme} ${selector} ${ratio.toFixed(2)}`)
      }
    }
    return issues
  }, APP_THEME_IDS)
  expect(failures).toEqual([])
})
