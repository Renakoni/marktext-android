import { expect, test } from '@playwright/test'
import { installAndroidAppMock, type MockCapacitorWindow } from './helpers/androidAppMock'
import { openLocalDraft } from './helpers/drafts'

test('diagram preview zooms without duplicating live SVG ids or leaving the document', async ({ page }) => {
  await installAndroidAppMock(page)
  await openLocalDraft(page, {
    id: 'diagram-viewer',
    title: /Diagram viewer/,
    markdown: '# Diagram viewer\n\n```mermaid\ngraph TD\n  A[Start] --> B[Done]\n```\n',
  })
  const view = page.locator('.mu-diagram-view')
  await expect(view).toBeVisible({ timeout: 30000 })
  await view.click()
  const dialog = page.getByTestId('media-viewer')
  await expect(dialog).toBeVisible()
  await expect.poll(() => dialog.locator('img').evaluate(img => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)
  await expect(page.getByTestId('viewer-close')).toBeFocused()
  await expect(page.locator('svg[id^="mu-mermaid-"]')).toHaveCount(1)
  await page.getByTestId('viewer-zoom-in').click()
  await expect(page.getByTestId('viewer-fit')).toHaveText('150%')
  await page.getByTestId('viewer-fit').click()
  await expect(page.getByTestId('viewer-fit')).toHaveText('100%')
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(view).toBeFocused()

  await page.getByTestId('editor-menu-button').click()
  await page.getByTestId('reading-mode-toggle-button').click()
  await page.locator('.mu-diagram-preview').click()
  await expect(dialog).toBeVisible()
  await page.evaluate(() => (window as MockCapacitorWindow).__emitCapacitorAppBackButton?.())
  await expect(dialog).toBeHidden()
  await expect(page.locator('.mu-editor')).toHaveAttribute('contenteditable', 'false')
})

test('Android receives a standalone PNG for a diagram with text labels', async ({ page }) => {
  await installAndroidAppMock(page)
  await openLocalDraft(page, {
    id: 'diagram-export',
    title: /Image export/,
    markdown: '# Image export\n\n```mermaid\ngraph LR\n  A[First stage] --> B[Second stage]\n```\n',
  })
  await page.locator('.mu-diagram-view').click({ timeout: 30000 })
  await page.getByTestId('viewer-share-png').click()
  await expect.poll(() => page.evaluate(() => (window as MockCapacitorWindow).__sharedPng?.slice(0, 8)))
    .toBe('iVBORw0K')
  const hasDrawing = await page.evaluate(async () => {
    const image = new Image()
    image.src = 'data:image/png;base64,' + (window as MockCapacitorWindow).__sharedPng
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = image.naturalWidth
    canvas.height = image.naturalHeight
    const context = canvas.getContext('2d')!
    context.drawImage(image, 0, 0)
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data
    return pixels.some((channel, i) => channel !== pixels[i % 4])
  })
  expect(hasDrawing).toBe(true)
  await expect(page.getByTestId('viewer-close')).toBeVisible()
})

test('shares a local image from the reader and leaves cross-origin images viewable', async ({ page, baseURL }) => {
  await installAndroidAppMock(page)
  const local = new URL('/favicon.svg', baseURL).href
  const remote = 'https://images.example.org/remote.svg'
  await page.route(remote, route => route.fulfill({
    contentType: 'image/svg+xml',
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="50" height="50"><rect width="50" height="50"/></svg>',
  }))
  await openLocalDraft(page, {
    id: 'picture-viewer',
    title: /Picture viewer/,
    markdown: `# Picture viewer\n\n![local](${local})\n\n![remote](${remote})\n`,
  })
  await page.getByTestId('editor-menu-button').click()
  await page.getByTestId('reading-mode-toggle-button').click()
  const images = page.locator('.mu-inline-image img')
  await images.first().click()
  await page.getByTestId('viewer-share-png').click()
  await expect.poll(() => page.evaluate(() => (window as MockCapacitorWindow).__sharedPng?.slice(0, 8)))
    .toBe('iVBORw0K')
  await page.getByTestId('viewer-close').click()
  await images.last().click()
  await expect(page.getByTestId('media-viewer').locator('img')).toHaveAttribute('src', remote)
  await expect(page.getByTestId('viewer-share-png')).toHaveCount(0)
  await page.getByTestId('viewer-close').click()
})
