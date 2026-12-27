import { expect, test, type Page } from '@playwright/test'
import { installAndroidAppMock, type MockCapacitorWindow } from './helpers/androidAppMock'
import { getStoredDraftMarkdown, openLocalDraft } from './helpers/drafts'

interface PrintWindow extends MockCapacitorWindow {
  printed?: Array<{ id: string, html: string }>
  cancelled?: string[]
  finishPrint?: (partial: boolean) => void
}

const report = '# Report\n\n| A | B |\n| - | - |\n| x | y |\n\nFirst revision\n'

async function openReport(page: Page) {
  await installAndroidAppMock(page)
  await openLocalDraft(page, { id: 'print', title: /Report/, markdown: report })
  await page.evaluate(() => {
    const win = window as PrintWindow
    win.printed = []
    win.cancelled = []
    const bridge = win.Capacitor!
    const call = bridge.nativePromise!
    bridge.PluginHeaders!.find(p => p.name === 'AndroidDocuments')!.methods.push({ name: 'cancelMarkdownPdf', rtype: 'promise' })
    bridge.nativePromise = async (plugin, name, options) => {
      if (plugin === 'AndroidDocuments' && name === 'cancelMarkdownPdf') {
        win.cancelled!.push(String(options!.requestId))
        return
      }
      if (plugin === 'AndroidDocuments' && name === 'exportMarkdownPdf') {
        win.printed!.push({ id: String(options!.requestId), html: String(options!.html) })
        const hasMissingImages = await new Promise<boolean>(resolve => { win.finishPrint = resolve })
        return { displayName: 'Report.pdf', mimeType: 'application/pdf', bytes: 1200, hasMissingImages }
      }
      return call(plugin, name, options)
    }
  })
}

async function startPrint(page: Page, count: number) {
  await page.getByTestId('editor-menu-button').click()
  await page.getByTestId('export-pdf-button').click()
  await page.waitForFunction(n => (window as PrintWindow).printed?.length === n, count)
  await expect(page.getByRole('button', { name: 'Cancel PDF export' })).toBeVisible()
}

test('PDF uses the chosen revision and cancellation leaves the next edit available for retry', async ({ page }) => {
  await openReport(page)
  await startPrint(page, 1)
  expect(await getStoredDraftMarkdown(page)).toBe(report)
  await page.getByTestId('editor-menu-button').click()
  await page.getByTestId('save-to-device-button').click()
  await page.getByRole('dialog', { name: 'Save as', exact: true }).getByRole('button', { name: 'Cancel' }).click()
  await expect(page.getByText('Exporting PDF', { exact: true })).toBeVisible()
  const editor = page.getByTestId('editor-host')
  await editor.locator('p').last().click()
  await page.keyboard.press('End')
  await page.keyboard.type(' newer text')
  await expect(editor).toContainText('newer text')
  await page.getByRole('button', { name: 'Cancel PDF export' }).click()
  await expect(page.getByText('PDF export cancelled')).toBeVisible()
  await page.evaluate(() => (window as PrintWindow).finishPrint!(false))
  await startPrint(page, 2)
  const [before, after] = await page.evaluate(() => (window as PrintWindow).printed!)
  expect(before.html).toContain('First revision')
  expect(before.html).not.toContain('newer text')
  expect(after.html).toContain('newer text')
  expect(before.id).not.toBe(after.id)
  expect(await page.evaluate(() => (window as PrintWindow).cancelled)).toEqual([before.id])
  await page.evaluate(() => (window as PrintWindow).finishPrint!(true))
  await expect(page.getByText('PDF created with missing images')).toBeVisible()
  await expect(editor).toContainText('newer text')
})

test('opening a new document cancels printing without a late share notice', async ({ page }) => {
  await openReport(page)
  await startPrint(page, 1)
  await page.evaluate(() => {
    (window as PrintWindow).__emitAndroidOpenWithDocument!({
      document: {
        sourceUri: 'content://test/next', displayName: 'Next.md',
        markdown: '# Next document', persisted: true, canWrite: true,
      },
    })
  })
  await expect(page.getByTestId('editor-host')).toContainText('Next document')
  await expect.poll(() => page.evaluate(() => (window as PrintWindow).cancelled?.length)).toBe(1)
  await page.evaluate(() => (window as PrintWindow).finishPrint!(true))
  await expect(page.getByText(/PDF (created|export cancelled|share sheet opened)|Exporting PDF/)).toHaveCount(0)
})

test('print allows a page break between consecutive peer headings', async ({ page }) => {
  await installAndroidAppMock(page)
  await openLocalDraft(page, {
    id: 'outline', title: /Outline/, markdown: '# Outline\n\n## First\n\n## Second\n\nDetails',
  })
  await page.getByTestId('editor-menu-button').click()
  await page.getByTestId('export-pdf-button').click()
  const html = await page.waitForFunction(() => (window as MockCapacitorWindow).__lastAndroidPdfHtml)
  await page.emulateMedia({ media: 'print' })
  await page.setContent(await html.jsonValue() ?? '')
  const headings = page.locator('.markdown-body h2')
  await expect(headings.first()).toHaveCSS('break-after', 'auto')
  await expect(headings.last()).toHaveCSS('break-after', 'avoid')
})

test('choosing ZIP persists without opting in to linked images', async ({ page }) => {
  await installAndroidAppMock(page)
  await page.goto('/')
  await page.getByTestId('bottom-nav-settings').click()
  await page.getByTestId('settings-entry-images-sharing').click()
  await page.getByTestId('settings-images-share-option-archive').click()
  await expect(page.getByTestId('settings-images-include-linked')).toHaveAttribute('aria-checked', 'false')
  await expect.poll(() => page.evaluate(() =>
    JSON.parse(localStorage.getItem('marktext-for-android:settings-ui') ?? '{}').shareImages,
  )).toBe('archive')
})

test('ZIP delivery marks unmanaged targets and sends only real image locations', async ({ page }) => {
  await installAndroidAppMock(page)
  const src = 'marktext-image://local/photo%20(1).png'
  const markdown = [
    '# Zip copy', '![relative](yyy.png)', '![figure][p]', '[p]: <' + src + '>',
    '<img src="' + src + '">', '`![example](' + src + ')`', '~~~\n![code](' + src + ')\n~~~',
  ].join('\n\n')
  await openLocalDraft(page, { id: 'zip', title: /Zip copy/, markdown, settings: { shareImages: 'archive' } })
  await page.evaluate(() => {
    const bridge = (window as MockCapacitorWindow).Capacitor!
    const call = bridge.nativePromise!
    bridge.nativePromise = async (plugin, method, options) => {
      const result = await call(plugin, method, options)
      if (plugin !== 'AndroidDocuments' || method !== 'shareMarkdownDocument') return result
      return { ...result as object, mimeType: 'application/zip', hasMissingImages: options!.hasExternalImages }
    }
  })
  await page.getByTestId('editor-menu-button').click()
  await page.getByTestId('share-document-button').click()
  await expect(page.getByText('Some images were left as links')).toBeVisible()
  const sent = await page.evaluate(() => (window as MockCapacitorWindow).__lastAndroidShareOptions!)
  expect(sent).toMatchObject({ archive: true, attachLinkedImages: false, hasExternalImages: true })
  const original = String(sent.markdown)
  const ranges = sent.imageRanges as Array<{ start: number, end: number }>
  expect(ranges.map(({ start, end }) => original.slice(start, end))).toEqual([src, src])
  expect(ranges.every(({ start }) => start < original.indexOf('`![example]'))).toBe(true)
  expect(original).toContain('![relative](yyy.png)')
})
