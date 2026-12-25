import { expect, test } from '@playwright/test'
import { getStoredDraftMarkdown, openLocalDraft } from './helpers/drafts'

test('moves a selected word with a mouse while leaving touch selection alone', async ({ page }) => {
  await openLocalDraft(page, {
    id: 'text-move',
    title: /Drag text/,
    markdown: '# Drag text\n\nABCDE\n\nTarget\n',
  })
  const editor = page.getByTestId('editor-host')
  const from = editor.locator('.mu-content').filter({ hasText: 'ABCDE' })
  const to = editor.locator('.mu-content').filter({ hasText: 'Target' })
  await from.click()
  await page.evaluate(() => document.fonts.ready)
  const point = await from.evaluate(element => {
    const node = document.createTreeWalker(element, NodeFilter.SHOW_TEXT).nextNode()!
    const range = document.createRange()
    range.setStart(node, 1)
    range.setEnd(node, 3)
    const selection = document.getSelection()!
    selection.removeAllRanges()
    selection.addRange(range)
    const rect = range.getBoundingClientRect()
    const x = rect.left + rect.width / 2
    const y = rect.top + rect.height / 2
    const touch = new PointerEvent('pointerdown', {
      pointerType: 'touch', pointerId: 42, clientX: x, clientY: y, bubbles: true, cancelable: true,
    })
    const allowed = node.parentElement!.dispatchEvent(touch)
    node.parentElement!.dispatchEvent(new PointerEvent('pointercancel', {
      pointerType: 'touch', pointerId: 42, bubbles: true,
    }))
    return { x, y, allowed }
  })
  expect(point.allowed).toBe(true)
  const rect = (await to.boundingBox())!
  await page.mouse.move(point.x, point.y)
  await page.mouse.down()
  await page.mouse.move(rect.x + 1, rect.y + rect.height / 2, { steps: 6 })
  await expect(editor.locator('.mu-text-drag-preview')).toHaveText('BC')
  await page.mouse.up()
  await expect(editor.locator('.mu-text-drag-preview')).toHaveCount(0)
  await expect.poll(() => getStoredDraftMarkdown(page)).toContain('ADE\n\nBCTarget')
  await page.getByTestId('toolbar-command-edit.undo').click()
  await expect.poll(() => getStoredDraftMarkdown(page)).toContain('ABCDE\n\nTarget')
})
