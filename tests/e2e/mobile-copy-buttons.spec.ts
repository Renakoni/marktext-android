import { expect, test } from '@playwright/test'
import { installAndroidAppMock } from './helpers/androidAppMock'
import { openLocalDraft } from './helpers/drafts'

test.use({ permissions: ['clipboard-read', 'clipboard-write'] })

test('copies raw code and distinct heading anchors on a phone', async ({ page }) => {
  await installAndroidAppMock(page)
  const code = 'const text = "例子"\n  console.log(text)'
  await openLocalDraft(page, {
    id: 'copy-buttons',
    title: /Copy buttons/,
    markdown: [
      '# Copy buttons', '> ## Repeat', '## Repeat', '##   Repeat  ###',
      '```js\n' + code + '\n```', '<a id="repeat">taken</a>',
    ].join('\n\n'),
  })
  const editor = page.getByTestId('editor-host')
  const clipboard = () => page.evaluate(() => navigator.clipboard.readText())
  const button = editor.locator('button.mu-code-copy')
  await expect(button).toBeInViewport()
  await button.tap()
  // Windows Chromium converts LF to CRLF on the clipboard. The source
  // in the document is still checked byte-for-byte below.
  const clipboardCode = process.platform === 'win32' ? code.replace(/\n/g, '\r\n') : code
  await expect.poll(clipboard).toBe(clipboardCode)
  await expect(button).toHaveClass(/mu-copy-success/)

  await editor.locator('h2 .mu-copy-header-link').first().tap()
  await expect.poll(clipboard).toBe('#repeat-1')

  const link = editor.locator('h2 .mu-copy-header-link').last()
  await expect(link).toBeInViewport()
  await link.tap()
  await expect.poll(clipboard).toBe('#repeat-3')
  await expect(link).toHaveClass(/mu-copy-success/)

  await button.press('Enter')
  await expect.poll(clipboard).toBe(clipboardCode)
  await expect(editor.locator('.mu-code-block .mu-language-input')).toHaveText('js')
  expect(await editor.locator('.mu-code-block .mu-codeblock-content').textContent()).toBe(code)
})
