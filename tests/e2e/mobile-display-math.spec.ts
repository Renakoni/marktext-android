import { expect, test } from '@playwright/test'
import { openLocalDraft } from './helpers/drafts'

test.describe.configure({ timeout: 60000 })

// Keep formulas inside a sentence on its baseline. A formula-only paragraph
// should still fill the column and center its KaTeX preview.
const MARKDOWN = 'Energy is $$E=mc^2$$ conserved, inline $x$ stays inline.\n\n$$E=mc^2$$'

test('centers standalone formulas without breaking up prose', async ({ page }) => {
  await openLocalDraft(page, {
    id: 'display-math-draft',
    markdown: MARKDOWN,
    title: /Energy is/,
  })

  const display = page.locator('.mu-math.mu-display-math').first()
  await expect(display).toBeVisible()
  await expect(display.locator('.katex-display')).toHaveCount(1)

  const layout = await display.evaluate(element => {
    const paragraph = element.closest('p.mu-paragraph')!
    const katex = element.querySelector('.katex')!
    const elementRect = element.getBoundingClientRect()
    const paragraphRect = paragraph.getBoundingClientRect()
    const katexRect = katex.getBoundingClientRect()

    return {
      display: getComputedStyle(element).display,
      widthDelta: Math.abs(elementRect.width - paragraphRect.width),
      centerDelta: Math.abs(
        katexRect.left + katexRect.width / 2 - (paragraphRect.left + paragraphRect.width / 2),
      ),
    }
  })
  expect(layout.display).toBe('block')
  expect(layout.widthDelta).toBeLessThanOrEqual(2)
  expect(layout.centerDelta).toBeLessThanOrEqual(2)

  const inline = page.locator('.mu-math:not(.mu-display-math)')
  await expect(inline).toHaveCount(2)
  await expect(inline.first()).toBeVisible()
  await expect(inline.locator('.katex-display')).toHaveCount(0)
})
