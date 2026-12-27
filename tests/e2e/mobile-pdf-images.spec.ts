import { expect, test } from '@playwright/test'
import { installAndroidAppMock, type MockCapacitorWindow } from './helpers/androidAppMock'
import { openLocalDraft } from './helpers/drafts'

test('PDF export resolves only app image sources and keeps code examples literal', async ({ page }) => {
  await installAndroidAppMock(page)
  const local = 'marktext-image://local/photo%201.png'
  const uri = "content://media/album(1)/John's%20photo?x=1&y=2"
  const linked = 'marktext-image://android/' + encodeURIComponent(uri)
  const markdown = [
    '# Image export',
    '![copied](' + local + ')',
    '![linked](' + linked + ')',
    '![external](https://offline.invalid/remote.png)',
    '`' + local + '`',
    '<img alt="html" src="' + linked + '" onload="void 0">',
    '<img alt="other" src="content://media/unlinked">',
    '<a href="' + local + '">sample</a>',
  ].join('\n\n')
  const requests: string[] = []
  await page.route(/^https:\/\/(offline|print\.marktext)\.invalid\//, route => {
    requests.push(route.request().url())
    return route.abort()
  })
  await openLocalDraft(page, { id: 'print-images', markdown, title: /Image export/ })
  await page.getByTestId('editor-menu-button').click()
  requests.length = 0
  await page.getByTestId('export-pdf-button').click()
  const html = await page.waitForFunction(() => (window as unknown as MockCapacitorWindow).__lastAndroidPdfHtml)
  expect(requests).toEqual([])
  const output = await html.evaluate(value => {
    const doc = new DOMParser().parseFromString(value ?? '', 'text/html')
    return {
      images: Array.from(doc.querySelectorAll('img'), img => [img.alt, img.getAttribute('src')]),
      example: doc.querySelector('code')?.textContent,
      unsafe: doc.querySelectorAll('[onload], a[href]').length,
    }
  })
  const printImage = (source: string) => 'https://print.marktext.invalid/image/' + encodeURIComponent(source)
  expect(output.images).toEqual([
    ['copied', printImage(local)],
    ['linked', printImage(linked)],
    ['external', 'https://offline.invalid/remote.png'],
    ['html', printImage(linked)],
    ['other', null],
  ])
  expect(output.example).toBe(local)
  expect(output.unsafe).toBe(0)
})
