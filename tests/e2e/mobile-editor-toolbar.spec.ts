import { expect, test, type Page } from '@playwright/test'
import {
  getDraftStorage,
  getStoredDraftMarkdown,
  newBlankDocument,
  openLocalDraft,
} from './helpers/drafts'
import { expectEditorReady } from './helpers/editor'
import { installAndroidAppMock, type MockCapacitorWindow } from './helpers/androidAppMock'

test.describe.configure({ timeout: 60000 })

const SETTINGS_STORAGE_KEY = 'marktext-for-android:settings-ui'

interface ImagePickerMockCapacitorWindow {
  androidBridge?: unknown
  __lastAndroidImagePickOptions?: Record<string, unknown>
  __finishImagePick?: () => void
  Capacitor?: {
    PluginHeaders?: Array<{
      name: string
      methods: Array<{ name: string; rtype: string }>
    }>
    nativePromise?: (
      pluginName: string,
      methodName: string,
      options?: Record<string, unknown>,
    ) => Promise<unknown>
    nativeCallback?: (
      pluginName: string,
      methodName: string,
      options: Record<string, unknown>,
      callback?: (data: unknown) => void,
    ) => Promise<string>
  }
}

async function selectTextInFirstParagraph(page: Page, text: string) {
  await page.evaluate(selectedText => {
    const paragraph = document.querySelector('[data-testid="editor-host"] .mu-editor p')
    if (!paragraph?.textContent?.includes(selectedText)) {
      throw new Error(`paragraph text not found: ${selectedText}`)
    }

    const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT)
    const remainingStart = paragraph.textContent.indexOf(selectedText)
    const remainingEnd = remainingStart + selectedText.length
    let startNode: Text | null = null
    let endNode: Text | null = null
    let startOffset = 0
    let endOffset = 0
    let cursor = 0

    while (walker.nextNode()) {
      const node = walker.currentNode as Text
      const nextCursor = cursor + node.length
      if (!startNode && remainingStart >= cursor && remainingStart <= nextCursor) {
        startNode = node
        startOffset = remainingStart - cursor
      }
      if (!endNode && remainingEnd >= cursor && remainingEnd <= nextCursor) {
        endNode = node
        endOffset = remainingEnd - cursor
      }
      cursor = nextCursor
    }

    if (!startNode || !endNode) {
      throw new Error(`selection text nodes not found: ${selectedText}`)
    }

    const range = document.createRange()
    range.setStart(startNode, startOffset)
    range.setEnd(endNode, endOffset)
    const selection = document.getSelection()
    selection?.removeAllRanges()
    selection?.addRange(range)
    document.dispatchEvent(new Event('selectionchange'))
  }, text)
}

async function openToolbarSettings(page: Page) {
  await page.goto('/')
  await page.evaluate(() => localStorage.clear())
  await page.reload()
  await page.getByTestId('bottom-nav-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  await page.getByTestId('settings-entry-toolbar').click()
  await expect(page.getByTestId('settings-title')).toContainText('Toolbar')
}

async function selectToolbarPanel(page: Page, panelId: string) {
  const body = page.getByTestId('mobile-editor-toolbar-body')
  if (await body.isHidden()) {
    await page.getByTestId('toolbar-expand-button').click()
  }
  await page.getByTestId('toolbar-group-switcher').click()
  await expect(page.getByTestId('mobile-editor-toolbar-panel')).toBeVisible()
  await page.getByTestId(`toolbar-section-option-${panelId}`).click()
  await expect(page.getByTestId('mobile-editor-toolbar-panel')).toBeHidden()
}

async function waitForNativeImeListener(page: Page) {
  await expect.poll(() =>
    page.evaluate(() =>
      (window as unknown as MockCapacitorWindow)
        .__androidSelectionListenerCount?.('imeVisibilityChanged') ?? 0,
    ),
  ).toBe(1)
}

async function editorOwnsFocus(page: Page) {
  return page.evaluate(() => {
    const host = document.querySelector('[data-testid="editor-host"]')
    return Boolean(document.activeElement && host?.contains(document.activeElement))
  })
}

async function emitNativeImeVisibility(page: Page, visible: boolean) {
  await page.evaluate(nextVisible =>
    (window as unknown as MockCapacitorWindow).__emitAndroidImeVisibility?.(nextVisible),
  visible)
}

async function recordEditorFocusOuts(page: Page) {
  await page.evaluate(() => {
    const host = document.querySelector('[data-testid="editor-host"]')
    document.body.dataset.editorFocusOuts = '0'
    host?.addEventListener('focusout', () => {
      const count = Number(document.body.dataset.editorFocusOuts ?? '0')
      document.body.dataset.editorFocusOuts = String(count + 1)
    })
  })
}

async function editorFocusOutCount(page: Page) {
  return page.evaluate(() => Number(document.body.dataset.editorFocusOuts ?? '0'))
}

async function installAndroidImagePickerMock(page: Page, defer = false) {
  await page.addInitScript(deferred => {
    const win = window as unknown as ImagePickerMockCapacitorWindow

    win.androidBridge = {}
    win.Capacitor = {
      ...(win.Capacitor ?? {}),
      PluginHeaders: [
        ...((win.Capacitor?.PluginHeaders ?? []).filter(
          header => header.name !== 'App' && header.name !== 'AndroidDocuments',
        )),
        {
          name: 'App',
          methods: [
            { name: 'addListener', rtype: 'callback' },
            { name: 'removeListener', rtype: 'promise' },
            { name: 'exitApp', rtype: 'promise' },
          ],
        },
        {
          name: 'AndroidDocuments',
          methods: [
            { name: 'addListener', rtype: 'callback' },
            { name: 'removeListener', rtype: 'promise' },
            { name: 'getImportedImageDirectory', rtype: 'promise' },
            { name: 'pickImageDocument', rtype: 'promise' },
          ],
        },
      ],
      nativeCallback(pluginName, methodName, options) {
        if (pluginName === 'App' && methodName === 'addListener') {
          return Promise.resolve(`app-listener-${String(options.eventName)}`)
        }

        if (pluginName === 'AndroidDocuments' && methodName === 'addListener') {
          return Promise.resolve(`android-documents-listener-${String(options.eventName)}`)
        }

        return Promise.reject({
          code: 'UNIMPLEMENTED',
          message: `${pluginName}.${methodName} is not mocked`,
        })
      },
      nativePromise(pluginName, methodName, options = {}) {
        if (pluginName === 'App' && methodName === 'exitApp') {
          return Promise.resolve()
        }

        if (methodName === 'removeListener') {
          return Promise.resolve()
        }

        if (pluginName === 'AndroidDocuments' && methodName === 'getImportedImageDirectory') {
          return Promise.resolve({
            fileUri: 'file:///mock/images',
            webBaseUri: location.origin,
          })
        }

        if (pluginName === 'AndroidDocuments' && methodName === 'pickImageDocument') {
          win.__lastAndroidImagePickOptions = options
          const image = {
            canceled: false,
            sourceUri: 'content://test/picked-image',
            displayName: 'favicon.svg',
            mimeType: 'image/svg+xml',
            markdownSrc: 'marktext-image://local/favicon.svg',
            fileUri: 'file:///mock/images/favicon.svg',
            bytes: 512,
          }
          if (!deferred) return Promise.resolve(image)
          return new Promise(resolve => {
            win.__finishImagePick = () => resolve(image)
          })
        }

        return Promise.reject({
          code: 'UNIMPLEMENTED',
          message: `${pluginName}.${methodName} is not mocked`,
        })
      },
    }
  }, defer)
}

test('a tap outside the panel menu dismisses it like any popup', async ({ page }) => {
  await newBlankDocument(page)
  await page.getByTestId('editor-host').click()
  await page.keyboard.type('body text')

  await page.getByTestId('toolbar-expand-button').click()
  await page.getByTestId('toolbar-group-switcher').click()
  await expect(page.getByTestId('mobile-editor-toolbar-panel')).toBeVisible()

  // Tapping the document body closes the menu; the tap then places the
  // caret as it normally would.
  await page.getByTestId('editor-host').getByText('body text').click()
  await expect(page.getByTestId('mobile-editor-toolbar-panel')).toBeHidden()
})

test('the open panel menu keeps the editor selection and focus intact', async ({ page }) => {
  await newBlankDocument(page)
  const viewport = page.viewportSize()!
  await page.getByTestId('editor-host').click()
  await page.keyboard.type('caret anchor')

  // Shrink the window by a keyboard-sized amount: the IME visibility
  // estimate reads "keyboard up", which is the state this contract was
  // written for — with the keyboard up, toolbar taps must not disturb
  // editor focus (a focus move would dismiss the keyboard mid-typing).
  await page.setViewportSize({ width: viewport.width, height: viewport.height - 300 })

  // The native caret handle hides because the selection is RE-APPLIED
  // programmatically on menu open (Chromium only shows touch handles for
  // gesture-made selections). The selection itself and the editor focus
  // must survive.
  const editorSelectionState = () =>
    page.evaluate(() => {
      const host = document.querySelector('[data-testid="editor-host"]')
      const selection = document.getSelection()
      const focusInEditor = Boolean(
        document.activeElement && host?.contains(document.activeElement),
      )
      if (!selection || selection.rangeCount === 0) {
        return { focusInEditor, selection: 'none' }
      }
      const anchor = selection.getRangeAt(0).commonAncestorContainer
      return {
        focusInEditor,
        selection: host?.contains(anchor) ? 'in-editor' : 'elsewhere',
      }
    })

  await page.getByTestId('toolbar-expand-button').click()
  await page.getByTestId('toolbar-group-switcher').click()
  await expect(page.getByTestId('mobile-editor-toolbar-panel')).toBeVisible()
  await expect.poll(editorSelectionState).toEqual({
    focusInEditor: true,
    selection: 'in-editor',
  })

  await page.getByTestId('toolbar-section-option-insert').click()
  await expect(page.getByTestId('mobile-editor-toolbar-panel')).toBeHidden()
  await expect.poll(editorSelectionState).toEqual({
    focusInEditor: true,
    selection: 'in-editor',
  })

  // Growing back reads as "keyboard dismissed". From here the #200 guard
  // inverts the contract: a toolbar tap DROPS editor focus (so Chromium
  // cannot resummon the keyboard) while the selection stays for the
  // stats line and command restore-ranges.
  await page.setViewportSize(viewport)
  await page.getByTestId('toolbar-group-switcher').click()
  await expect(page.getByTestId('mobile-editor-toolbar-panel')).toBeVisible()
  await expect.poll(editorSelectionState).toEqual({
    focusInEditor: false,
    selection: 'in-editor',
  })
})

test('native IME visibility keeps focus for a no-resize floating keyboard', async ({ page }) => {
  await installAndroidAppMock(page, undefined, { imeVisible: true })
  await newBlankDocument(page)
  await waitForNativeImeListener(page)
  await emitNativeImeVisibility(page, true)

  await page.getByTestId('editor-host').click()
  await page.keyboard.type('floating keyboard')
  await page.getByTestId('toolbar-expand-button').click()

  await expect(page.getByTestId('mobile-editor-toolbar-body')).toBeVisible()
  await expect.poll(() => editorOwnsFocus(page)).toBe(true)
})

test('hidden native IME lets collapsed-caret edit commands restore editor focus', async ({ page }) => {
  await installAndroidAppMock(page, undefined, { imeVisible: false })
  await newBlankDocument(page)
  await waitForNativeImeListener(page)
  await emitNativeImeVisibility(page, false)

  const editor = page.getByTestId('editor-host')
  await editor.click()
  await page.keyboard.type('collapsed command')
  await recordEditorFocusOuts(page)

  await page.getByTestId('toolbar-command-format.strong').click()
  await expect.poll(() => editorFocusOutCount(page)).toBe(1)
  await expect.poll(() => editorOwnsFocus(page)).toBe(true)

  await page.getByTestId('toolbar-command-edit.undo').click()
  await expect.poll(() => editorFocusOutCount(page)).toBe(2)
  await expect.poll(() => editorOwnsFocus(page)).toBe(true)
  await page.getByTestId('toolbar-expand-button').click()
  await page.getByTestId('toolbar-command-edit.redo').click()
  await expect.poll(() => editorFocusOutCount(page)).toBe(3)
  await expect.poll(() => editorOwnsFocus(page)).toBe(true)
})

test('hidden native IME lets a table structure command restore editor focus', async ({ page }) => {
  await installAndroidAppMock(page, undefined, { imeVisible: false })
  await newBlankDocument(page)
  await waitForNativeImeListener(page)
  await emitNativeImeVisibility(page, false)

  await page.getByTestId('editor-host').click()
  await selectToolbarPanel(page, 'insert')
  await page.getByTestId('toolbar-command-paragraph.table').click()
  await page.getByTestId('table-insert-button').click()
  const table = page.getByTestId('editor-host').locator('figure.mu-table')
  await expect(table).toHaveCount(1)
  await table.locator('.mu-content').first().click()
  await expect.poll(() => editorOwnsFocus(page)).toBe(true)
  await recordEditorFocusOuts(page)

  await page.getByTestId('toolbar-table-table-insert-row-below').click()
  await expect(table.locator('tr')).toHaveCount(4)
  await expect.poll(() => editorFocusOutCount(page)).toBe(1)
  await expect.poll(() => editorOwnsFocus(page)).toBe(true)
})

test('applies quick toolbar inline formatting to selected editor text', async ({ page }) => {
  await newBlankDocument(page)

  await page.getByTestId('editor-host').click()
  await page.keyboard.type('bold from mobile toolbar')
  await page.keyboard.press('Control+A')
  await page.getByTestId('toolbar-command-format.strong').click()

  // Markdown result AND the rendered inline structure.
  await expect.poll(() => getDraftStorage(page)).toContain('**bold from mobile toolbar**')
  await expect(
    page.getByTestId('editor-host').locator('strong.mu-inline-rule'),
  ).toContainText('bold from mobile toolbar')
})

test('keeps selected text active while chaining quick inline formatting', async ({ page }) => {
  await newBlankDocument(page)

  await page.getByTestId('editor-host').click()
  await page.keyboard.type('abc')
  await selectTextInFirstParagraph(page, 'abc')
  await expect.poll(() => page.evaluate(() => document.getSelection()?.toString() ?? '')).toBe('abc')
  await page.evaluate(() => document.getSelection()?.removeAllRanges())

  await page.getByTestId('toolbar-command-format.strong').tap()

  await expect.poll(() => getDraftStorage(page)).toContain('**abc**')
  await expect.poll(() => page.evaluate(() => document.getSelection()?.toString() ?? '')).toBe('abc')
  await page.evaluate(() => document.getSelection()?.removeAllRanges())

  await page.getByTestId('toolbar-command-format.emphasis').tap()

  await expect.poll(() => getDraftStorage(page)).toContain('***abc***')
  // The chained result renders as nested strong + em inline structures.
  await expect(page.getByTestId('editor-host').locator('strong.mu-inline-rule')).toContainText('abc')
  await expect(page.getByTestId('editor-host').locator('em.mu-inline-rule')).toContainText('abc')
  await expect.poll(() => page.evaluate(() => document.getSelection()?.toString() ?? '')).toBe('abc')
})

test.describe('applies inline format commands from their panels to selected editor text', () => {
  const cases = [
    {
      commandId: 'format.inline-code',
      text: 'inline code from mobile toolbar',
      expected: '`inline code from mobile toolbar`',
      panelId: 'markdown',
    },
    {
      commandId: 'format.underline',
      text: 'underlined from mobile toolbar',
      expected: '<u>underlined from mobile toolbar</u>',
    },
    {
      commandId: 'format.strike',
      text: 'struck from mobile toolbar',
      expected: '~~struck from mobile toolbar~~',
      panelId: 'format',
    },
    {
      commandId: 'format.highlight',
      text: 'highlighted from mobile toolbar',
      expected: '<mark>highlighted from mobile toolbar</mark>',
      panelId: 'format',
    },
    {
      commandId: 'format.superscript',
      text: 'sup from mobile toolbar',
      expected: '<sup>sup from mobile toolbar</sup>',
      panelId: 'markdown',
    },
    {
      commandId: 'format.subscript',
      text: 'sub from mobile toolbar',
      expected: '<sub>sub from mobile toolbar</sub>',
      panelId: 'markdown',
    },
    {
      commandId: 'format.inline-math',
      text: 'x + y',
      expected: '$x + y$',
      panelId: 'markdown',
    },
  ] as const

  for (const testCase of cases) {
    const { commandId, text, expected } = testCase
    const panelId = 'panelId' in testCase ? testCase.panelId : null

    test(commandId, async ({ page }) => {
      await newBlankDocument(page)

      await page.getByTestId('editor-host').click()
      await page.keyboard.type(text)
      await page.keyboard.press('Control+A')
      if (panelId) {
        await selectToolbarPanel(page, panelId)
      }
      await page.getByTestId(`toolbar-command-${commandId}`).scrollIntoViewIfNeeded()
      await page.getByTestId(`toolbar-command-${commandId}`).click()

      await expect.poll(() => getDraftStorage(page)).toContain(expected)
    })
  }
})

test('uses opt-in Markdown highlights and clears them without losing text', async ({ page }) => {
  await newBlankDocument(page, { highlightSyntax: true })
  const editor = page.getByTestId('editor-host')
  await editor.click()
  await page.keyboard.type('highlight me')
  await page.keyboard.press('Control+A')
  await selectToolbarPanel(page, 'format')
  const highlight = page.getByTestId('toolbar-command-format.highlight')
  await highlight.click()
  await expect(editor.locator('mark.mu-inline-rule')).toContainText('highlight me')
  await expect.poll(() => getStoredDraftMarkdown(page)).toContain('==highlight me==')
  await highlight.click()
  await expect(editor.locator('mark.mu-inline-rule')).toHaveCount(0)
  await expect.poll(async () => (await getStoredDraftMarkdown(page)).trim()).toBe('highlight me')
})

test('clears inline formatting back to plain text', async ({ page }) => {
  await newBlankDocument(page)

  const editor = page.getByTestId('editor-host')
  await editor.click()
  await page.keyboard.type('formatted away')
  await page.keyboard.press('Control+A')
  await page.getByTestId('toolbar-command-format.strong').click()
  await expect.poll(() => getDraftStorage(page)).toContain('**formatted away**')
  await expect(editor.locator('strong.mu-inline-rule')).toContainText('formatted away')

  await selectToolbarPanel(page, 'format')
  await page.getByTestId('toolbar-command-format.clear-format').scrollIntoViewIfNeeded()
  await page.getByTestId('toolbar-command-format.clear-format').click()

  // The parsed Markdown is exactly the plain text again, and the rendered
  // strong structure is gone.
  await expect.poll(() => getStoredDraftMarkdown(page)).toBe('formatted away\n')
  await expect(editor.locator('strong.mu-inline-rule')).toHaveCount(0)
})

test('undo and redo from the toolbar walk the edit history', async ({ page }) => {
  await newBlankDocument(page)

  await page.getByTestId('editor-host').click()
  await page.keyboard.type('history probe')
  await expect.poll(() => getDraftStorage(page)).toContain('history probe')

  await page.getByTestId('toolbar-command-edit.undo').click()
  await expect.poll(() => getDraftStorage(page)).not.toContain('history probe')

  // Redo lives in the expanded toolbar header next to undo.
  await page.getByTestId('toolbar-expand-button').click()
  await page.getByTestId('toolbar-command-edit.redo').click()
  await expect.poll(() => getDraftStorage(page)).toContain('history probe')
})

test('converts the current paragraph through every heading level and back', async ({ page }) => {
  await newBlankDocument(page)

  await page.getByTestId('editor-host').click()
  await page.keyboard.type('Heading matrix probe')
  await selectToolbarPanel(page, 'paragraph')

  const editor = page.getByTestId('editor-host')
  for (let level = 1; level <= 6; level += 1) {
    await page.getByTestId(`toolbar-command-paragraph.heading-${level}`).scrollIntoViewIfNeeded()
    await page.getByTestId(`toolbar-command-paragraph.heading-${level}`).click()

    // Markdown result AND the rendered Muya block structure.
    await expect
      .poll(() => getDraftStorage(page))
      .toContain(`${'#'.repeat(level)} Heading matrix probe`)
    await expect(editor.locator(`h${level}.mu-atx-heading`)).toContainText('Heading matrix probe')
  }

  // The explicit Paragraph command converts the heading leaf back.
  await page.getByTestId('toolbar-command-paragraph.paragraph').scrollIntoViewIfNeeded()
  await page.getByTestId('toolbar-command-paragraph.paragraph').click()
  await expect.poll(() => getDraftStorage(page)).not.toContain('# Heading matrix probe')
  await expect.poll(() => getDraftStorage(page)).toContain('Heading matrix probe')
  await expect(editor.locator('p.mu-paragraph')).toContainText('Heading matrix probe')
})

test('converting a multiline paragraph to a heading preserves every line after reload', async ({ page }) => {
  await openLocalDraft(page, {
    id: 'multiline-heading',
    markdown: 'First line\nsecond line\nthird line\n\nNext paragraph\n',
    title: /First line/,
  })
  const editor = page.getByTestId('editor-host')
  await editor.locator('p.mu-paragraph').first().click()
  await selectToolbarPanel(page, 'paragraph')
  await page.getByTestId('toolbar-command-paragraph.heading-2').click()
  const title = 'First line second line third line'
  await expect.poll(async () => (await getStoredDraftMarkdown(page)).trimEnd())
    .toBe('## ' + title + '\n\nNext paragraph')
  await page.reload()
  await page.getByRole('button', { name: /First line/ }).click()
  await expectEditorReady(page)
  await expect(editor.locator('h2.mu-atx-heading')).toContainText(title)
  await expect(editor.locator('p.mu-paragraph')).toContainText('Next paragraph')
})

test('promotes and demotes the current heading level', async ({ page }) => {
  await newBlankDocument(page)

  await page.getByTestId('editor-host').click()
  await page.keyboard.type('### Level three')
  await expect.poll(() => getDraftStorage(page)).toContain('### Level three')

  await selectToolbarPanel(page, 'paragraph')
  await page.getByTestId('toolbar-command-paragraph.upgrade-heading').scrollIntoViewIfNeeded()
  await page.getByTestId('toolbar-command-paragraph.upgrade-heading').click()
  await expect.poll(() => getDraftStorage(page)).toContain('## Level three')
  await expect.poll(() => getDraftStorage(page)).not.toContain('### Level three')

  await page.getByTestId('toolbar-command-paragraph.degrade-heading').click()
  await expect.poll(() => getDraftStorage(page)).toContain('### Level three')
  await page.getByTestId('toolbar-command-paragraph.degrade-heading').click()
  await expect.poll(() => getDraftStorage(page)).toContain('#### Level three')
})

test('toggles bullet and ordered lists from the quick strip', async ({ page }) => {
  await newBlankDocument(page)

  await page.getByTestId('editor-host').click()
  await page.keyboard.type('first entry')
  await page.getByTestId('toolbar-command-paragraph.bullet-list').click()
  await expect.poll(() => getDraftStorage(page)).toContain('- first entry')
  await expect(
    page.getByTestId('editor-host').locator('ul.mu-bullet-list').filter({ hasText: 'first entry' }),
  ).toHaveCount(1)

  // Converting the same list to an ordered list swaps the kind in place.
  await page.getByTestId('toolbar-command-paragraph.order-list').click()
  await expect.poll(() => getDraftStorage(page)).toContain('1. first entry')
  await expect.poll(() => getDraftStorage(page)).not.toContain('- first entry')
  await expect(
    page.getByTestId('editor-host').locator('ol.mu-order-list').filter({ hasText: 'first entry' }),
  ).toHaveCount(1)
})

test('toggles list looseness from the paragraph panel', async ({ page }) => {
  // A tight list loaded from Markdown parses as loose: false, so the first
  // toggle makes it loose and the second returns it to tight.
  await openLocalDraft(page, {
    id: 'loose-list-draft',
    markdown: '- alpha\n- beta\n',
    title: /alpha/,
  })

  await page
    .locator('[data-testid="editor-host"] .mu-list-item')
    .filter({ hasText: 'alpha' })
    .click()
  await selectToolbarPanel(page, 'paragraph')
  await page.getByTestId('toolbar-command-paragraph.loose-list-item').scrollIntoViewIfNeeded()
  await page.getByTestId('toolbar-command-paragraph.loose-list-item').click()

  await expect.poll(() => getStoredDraftMarkdown(page)).toBe('- alpha\n\n- beta\n')

  await page.getByTestId('toolbar-command-paragraph.loose-list-item').click()
  await expect.poll(() => getStoredDraftMarkdown(page)).toBe('- alpha\n- beta\n')
})

test('inserts a fenced code block from the paragraph panel', async ({ page }) => {
  await newBlankDocument(page)

  await page.getByTestId('editor-host').click()
  await page.keyboard.type('above the fence')
  await selectToolbarPanel(page, 'paragraph')
  await page.getByTestId('toolbar-command-paragraph.code-fence').scrollIntoViewIfNeeded()
  await page.getByTestId('toolbar-command-paragraph.code-fence').click()

  await expect(page.getByTestId('editor-host').locator('.mu-code-block')).toHaveCount(1)
  await expect.poll(() => getDraftStorage(page)).toContain('above the fence')

  // The cursor lands in the new fence's language field; Enter moves it into
  // the code body.
  await page.keyboard.type('js')
  await page.keyboard.press('Enter')
  await page.keyboard.type('const fenced = true')
  await expect.poll(() => getDraftStorage(page)).toContain('```js\\nconst fenced = true\\n```')
})

// Android WebView scales marker GLYPHS by the user's system font size
// (textZoom) but not the fence markers' fixed px offsets, so Muya's literal
// ``` fence pseudo-markers collided with the language label above and the box
// border below. They are desktop editing chrome, redundant with the box, the
// language field, and the corner "fenced" tag, so the Android build hides
// them; the box and tag stay.
test('hides the literal fence pseudo-markers on an active code block', async ({ page }) => {
  await newBlankDocument(page)

  await page.getByTestId('editor-host').click()
  await selectToolbarPanel(page, 'paragraph')
  await page.getByTestId('toolbar-command-paragraph.code-fence').scrollIntoViewIfNeeded()
  await page.getByTestId('toolbar-command-paragraph.code-fence').click()

  const fence = page.getByTestId('editor-host').locator('pre.mu-code-block.mu-fenced-code')
  await expect(fence).toHaveCount(1)
  // The block is active (just inserted, cursor inside): the app override must
  // win the cascade over Muya's own marker rule.
  await expect(fence).toHaveClass(/mu-active/)

  const markerContent = await fence.evaluate(node => [
    getComputedStyle(node, '::before').content,
    getComputedStyle(node, '::after').content,
  ])
  expect(markerContent).toEqual(['none', 'none'])

  // The "fenced" tag (a different pseudo-element on .mu-code) is untouched.
  await expect(
    page.getByTestId('editor-host').locator('.mu-fenced-code.mu-active .mu-code'),
  ).toHaveCount(1)
})

// The Table command opens the size sheet (steppers, default 3×3) and inserts
// through `muya.createTable`. It must not route to `updateParagraph('table')`:
// that Muya path emits `muya-table-picker`, whose only subscriber is the
// desktop hover-grid chessboard, deliberately not registered on Android.
test('inserts a table from the insert panel through the size sheet', async ({ page }) => {
  await newBlankDocument(page)

  await page.getByTestId('editor-host').click()
  await page.keyboard.type('above the table')
  await selectToolbarPanel(page, 'insert')
  await page.getByTestId('toolbar-command-paragraph.table').scrollIntoViewIfNeeded()
  await page.getByTestId('toolbar-command-paragraph.table').click()

  const sheet = page.getByTestId('table-insert-sheet')
  await expect(sheet).toBeVisible()
  await expect(page.getByTestId('table-rows-value')).toHaveText('3')
  await expect(page.getByTestId('table-columns-value')).toHaveText('3')
  await page.getByTestId('table-insert-button').click()

  await expect(sheet).toBeHidden()
  const table = page.getByTestId('editor-host').locator('figure.mu-table')
  await expect(table).toHaveCount(1)
  await expect(table.locator('tr')).toHaveCount(3)
  await expect(table.locator('tr').first().locator('th, td')).toHaveCount(3)
  // The typed paragraph survives above the inserted table.
  await expect.poll(() => getStoredDraftMarkdown(page)).toMatch(
    /above the table[\s\S]*\|.*\|\n\| ?-+/,
  )
})

test('the table sheet keeps at least one column', async ({
  page,
}) => {
  await newBlankDocument(page)

  await page.getByTestId('editor-host').click()
  await selectToolbarPanel(page, 'insert')
  await page.getByTestId('toolbar-command-paragraph.table').click()
  await expect(page.getByTestId('table-insert-sheet')).toBeVisible()

  await page.getByTestId('table-rows-increment').click()
  await page.getByTestId('table-columns-decrement').click()
  await page.getByTestId('table-columns-decrement').click()
  await expect(page.getByTestId('table-rows-value')).toHaveText('4')
  await expect(page.getByTestId('table-columns-value')).toHaveText('1')
  // The column minimum is 1: the decrement control disables at the bound.
  await expect(page.getByTestId('table-columns-decrement')).toBeDisabled()

  await page.getByTestId('table-insert-button').click()

  const table = page.getByTestId('editor-host').locator('figure.mu-table')
  await expect(table).toHaveCount(1)
  await expect(table.locator('tr')).toHaveCount(4)
  await expect(table.locator('tr').first().locator('th, td')).toHaveCount(1)
})

test('the table sheet inserts more than 20 rows and 8 columns', async ({ page }) => {
  await newBlankDocument(page)
  await page.getByTestId('editor-host').click()
  await selectToolbarPanel(page, 'insert')
  await page.getByTestId('toolbar-command-paragraph.table').click()

  for (let row = 3; row < 21; row++) {
    await page.getByTestId('table-rows-increment').click()
  }
  for (let column = 3; column < 9; column++) {
    await page.getByTestId('table-columns-increment').click()
  }
  await page.getByTestId('table-insert-button').click()
  const rows = page.getByTestId('editor-host').locator('figure.mu-table tr')
  await expect(rows).toHaveCount(21)
  await expect(rows.last().locator('td')).toHaveCount(9)
  await expect.poll(async () => (await getStoredDraftMarkdown(page)).trim().split('\n')).toHaveLength(22)
})

test('the table lands at the toolbar-cached selection, not a later moved caret', async ({
  page,
}) => {
  await newBlankDocument(page)

  await page.getByTestId('editor-host').click()
  await page.keyboard.type('First paragraph selected')
  await page.keyboard.press('Enter')
  await page.keyboard.type('Second paragraph fallback')

  // The toolbar caches this non-collapsed pre-tap selection...
  await selectTextInFirstParagraph(page, 'First paragraph selected')

  // ...then an Android toolbar interaction may move the LIVE caret before
  // the command handler runs — simulate it collapsing into the second
  // paragraph. A collapsed selection never overwrites the toolbar cache,
  // and the cached range must win over the moved live caret.
  await page.evaluate(() => {
    const second = Array.from(
      document.querySelectorAll('[data-testid="editor-host"] .mu-editor p'),
    ).find(node => node.textContent?.includes('Second paragraph fallback'))!
    const walker = document.createTreeWalker(second, NodeFilter.SHOW_TEXT)
    const text = walker.nextNode() as Text
    const range = document.createRange()
    range.setStart(text, text.length)
    range.collapse(true)
    const selection = document.getSelection()
    selection?.removeAllRanges()
    selection?.addRange(range)
  })

  await selectToolbarPanel(page, 'insert')
  await page.getByTestId('toolbar-command-paragraph.table').click()
  await expect(page.getByTestId('table-insert-sheet')).toBeVisible()
  await page.getByTestId('table-insert-button').click()

  // Document order: first paragraph, TABLE, second paragraph.
  await expect(page.getByTestId('editor-host').locator('figure.mu-table')).toHaveCount(1)
  await expect.poll(() => getStoredDraftMarkdown(page)).toMatch(
    /First paragraph selected[\s\S]*\|[\s\S]*Second paragraph fallback/,
  )
})

test('opening the link sheet closes the in-document search overlay', async ({ page }) => {
  await newBlankDocument(page)

  await page.getByTestId('editor-host').click()
  await page.keyboard.type('searchable content')
  await page.getByTestId('search-open-button').click()
  await expect(page.getByTestId('editor-search-bar')).toBeVisible()

  await selectToolbarPanel(page, 'insert')
  await page.getByTestId('toolbar-command-format.hyperlink').click()

  await expect(page.getByTestId('link-insert-sheet')).toBeVisible()
  await expect(page.getByTestId('editor-search-bar')).toBeHidden()
})

test('the link sheet contains keyboard focus and rescues it on cancel', async ({ page }) => {
  await newBlankDocument(page)

  await page.getByTestId('editor-host').click()
  await selectToolbarPanel(page, 'insert')
  await page.getByTestId('toolbar-command-format.hyperlink').click()
  await expect(page.getByTestId('link-insert-sheet')).toBeVisible()

  const backgroundSurfaces = [
    page.locator('header.top-bar'),
    page.locator('section.editor-pane'),
    page.getByTestId('mobile-editor-toolbar'),
  ]
  for (const surface of backgroundSurfaces) {
    await expect(surface).toHaveAttribute('aria-hidden', 'true')
  }
  await expect.poll(() =>
    page.getByTestId('link-insert-sheet').evaluate(element =>
      element.closest('[aria-hidden="true"]') === null,
    )).toBe(true)

  const activeTestId = () =>
    page.evaluate(
      () =>
        document.activeElement?.getAttribute('data-testid') ??
        document.activeElement?.tagName ??
        'none',
    )

  // Initial focus leads to the URL field; with it empty the Insert button is
  // disabled, so forward Tab reaches Cancel and WRAPS to the text field
  // instead of escaping through the scrim into the app chrome.
  await expect.poll(activeTestId).toBe('link-url-input')
  await page.keyboard.press('Tab')
  await expect.poll(activeTestId).toBe('link-cancel-button')
  await page.keyboard.press('Tab')
  await expect.poll(activeTestId).toBe('link-text-input')

  // Shift+Tab from the first control wraps back to the last.
  await page.keyboard.press('Shift+Tab')
  await expect.poll(activeTestId).toBe('link-cancel-button')

  // Closing without inserting must not leave focus dangling on <body>.
  await page.getByTestId('link-cancel-button').click()
  await expect(page.getByTestId('link-insert-sheet')).toBeHidden()
  for (const surface of backgroundSurfaces) {
    await expect(surface).not.toHaveAttribute('aria-hidden', 'true')
  }
  await expect.poll(activeTestId).toBe('toolbar-expand-button')
})

test('opening the table sheet closes the in-document search overlay', async ({ page }) => {
  await newBlankDocument(page)

  await page.getByTestId('editor-host').click()
  await page.keyboard.type('searchable content')
  await page.getByTestId('search-open-button').click()
  await expect(page.getByTestId('editor-search-bar')).toBeVisible()

  // The bottom toolbar stays reachable under the search overlay; the modal
  // sheet must not silently stack on top of an active search session.
  await selectToolbarPanel(page, 'insert')
  await page.getByTestId('toolbar-command-paragraph.table').click()

  await expect(page.getByTestId('table-insert-sheet')).toBeVisible()
  await expect(page.getByTestId('editor-search-bar')).toBeHidden()
})

test('the table sheet contains keyboard focus and rescues it on cancel', async ({ page }) => {
  await newBlankDocument(page)

  await page.getByTestId('editor-host').click()
  await selectToolbarPanel(page, 'insert')
  await page.getByTestId('toolbar-command-paragraph.table').click()
  await expect(page.getByTestId('table-insert-sheet')).toBeVisible()

  const activeTestId = () =>
    page.evaluate(
      () =>
        document.activeElement?.getAttribute('data-testid') ??
        document.activeElement?.tagName ??
        'none',
    )

  // Initial focus leads to the ready-to-confirm Insert action.
  await expect.poll(activeTestId).toBe('table-insert-button')

  // Forward Tab reaches Cancel, then WRAPS to the first stepper control
  // instead of escaping through the scrim into the app chrome.
  await page.keyboard.press('Tab')
  await expect.poll(activeTestId).toBe('table-cancel-button')
  await page.keyboard.press('Tab')
  await expect.poll(activeTestId).toBe('table-rows-decrement')

  // Shift+Tab from the first control wraps back to the last.
  await page.keyboard.press('Shift+Tab')
  await expect.poll(activeTestId).toBe('table-cancel-button')

  // Closing without inserting must not leave focus dangling on <body>.
  await page.getByTestId('table-cancel-button').click()
  await expect(page.getByTestId('table-insert-sheet')).toBeHidden()
  await expect.poll(activeTestId).toBe('toolbar-expand-button')
})

test('cancelling the table sheet inserts nothing and keeps the document intact', async ({
  page,
}) => {
  await newBlankDocument(page)

  await page.getByTestId('editor-host').click()
  await page.keyboard.type('untouched paragraph')
  await selectToolbarPanel(page, 'insert')
  await page.getByTestId('toolbar-command-paragraph.table').click()
  await expect(page.getByTestId('table-insert-sheet')).toBeVisible()

  await page.getByTestId('table-cancel-button').click()

  await expect(page.getByTestId('table-insert-sheet')).toBeHidden()
  await expect(page.getByTestId('editor-host').locator('figure.mu-table')).toHaveCount(0)
  await expect(page.getByTestId('editor-host')).toContainText('untouched paragraph')
  await expect.poll(() => getStoredDraftMarkdown(page)).not.toContain('|')
})

test('inserts a horizontal rule from the insert panel', async ({ page }) => {
  await newBlankDocument(page)

  await page.getByTestId('editor-host').click()
  await page.keyboard.type('above the rule')
  await selectToolbarPanel(page, 'insert')
  await page.getByTestId('toolbar-command-paragraph.horizontal-line').scrollIntoViewIfNeeded()
  await page.getByTestId('toolbar-command-paragraph.horizontal-line').click()

  await expect(page.getByTestId('editor-host').locator('.mu-thematic-break')).toHaveCount(1)
  await expect.poll(() => getDraftStorage(page)).toContain('above the rule\\n\\n---')
})

test('leaves dollar math literal and hides dollar insertion commands when disabled', async ({ page }) => {
  await openLocalDraft(page, {
    id: 'literal-dollars',
    title: /Literal dollars/,
    markdown: '# Literal dollars\n\nUse $x$.\n\n$$\ny\n$$\n',
    settings: { texMathDollars: false },
  })
  const editor = page.getByTestId('editor-host')
  await expect(editor).toContainText('Use $x$.')
  await expect(editor.locator('.mu-math-block, .katex')).toHaveCount(0)
  await editor.locator('p').first().click()
  await selectToolbarPanel(page, 'markdown')
  await expect(page.getByTestId('toolbar-command-format.superscript')).toBeAttached()
  await expect(page.getByTestId('toolbar-command-format.inline-math')).toHaveCount(0)
  await expect(page.getByTestId('toolbar-command-paragraph.math-formula')).toHaveCount(0)
})

test('inserts a math block from the markdown panel', async ({ page }) => {
  await newBlankDocument(page)

  await page.getByTestId('editor-host').click()
  await page.keyboard.type('lead paragraph')
  await selectToolbarPanel(page, 'markdown')

  await page.getByTestId('toolbar-command-paragraph.math-formula').scrollIntoViewIfNeeded()
  await page.getByTestId('toolbar-command-paragraph.math-formula').click()

  await expect(page.getByTestId('editor-host').locator('.mu-math-block')).toHaveCount(1)
  await expect.poll(() => getDraftStorage(page)).toContain('$$\\n\\n$$')
})

test('inserts an HTML block from the markdown panel', async ({ page }) => {
  await newBlankDocument(page)

  await page.getByTestId('editor-host').click()
  await page.keyboard.type('lead paragraph')
  await selectToolbarPanel(page, 'markdown')

  await page.getByTestId('toolbar-command-paragraph.html-block').scrollIntoViewIfNeeded()
  await page.getByTestId('toolbar-command-paragraph.html-block').click()

  await expect(page.getByTestId('editor-host').locator('.mu-html-block')).toHaveCount(1)
  await expect.poll(() => getDraftStorage(page)).toContain('<div>\\n\\n</div>')
})

test('prepends a single front matter block from the markdown panel', async ({ page }) => {
  await newBlankDocument(page)

  await page.getByTestId('editor-host').click()
  await page.keyboard.type('lead paragraph')
  await selectToolbarPanel(page, 'markdown')

  const editor = page.getByTestId('editor-host')
  await page.getByTestId('toolbar-command-paragraph.front-matter').scrollIntoViewIfNeeded()
  await page.getByTestId('toolbar-command-paragraph.front-matter').click()

  // Front matter always prepends at the document start...
  await expect(editor.locator('pre.mu-frontmatter')).toHaveCount(1)
  await expect.poll(() => getStoredDraftMarkdown(page)).toMatch(/^---\n/)
  await expect.poll(() => getStoredDraftMarkdown(page)).toContain('lead paragraph')

  // ...and stays a single block when invoked again (idempotent).
  await page.getByTestId('toolbar-command-paragraph.front-matter').click()
  await expect(editor.locator('pre.mu-frontmatter')).toHaveCount(1)
})

test('renders the toolbar visual system: icons, letterforms, accessible names', async ({
  page,
}) => {
  await newBlankDocument(page)

  // Collapsed quick strip: undo, the two lists, and Italic are icons (a
  // sans-serif italic "I" reads as a slash, so Italic gets a drawn glyph);
  // B/U stay letterforms that demonstrate their own effect.
  const quick = page.getByTestId('mobile-editor-toolbar')
  await expect(quick.locator('button[data-command-id="edit.undo"] svg')).toHaveCount(1)
  await expect(quick.locator('button[data-command-id="paragraph.bullet-list"] svg')).toHaveCount(1)
  await expect(quick.locator('button[data-command-id="paragraph.order-list"] svg')).toHaveCount(1)
  await expect(quick.locator('button[data-command-id="format.strong"]')).toHaveText('B')
  await expect(quick.locator('button[data-command-id="format.emphasis"] svg')).toHaveCount(1)

  // Insert panel: former abbreviations ([], Img, HR) are now icons, each
  // keeping its accessible name.
  await selectToolbarPanel(page, 'insert')
  for (const [commandId, name] of [
    ['format.hyperlink', 'Link'],
    ['format.image', 'Image'],
    ['paragraph.table', 'Table'],
    ['paragraph.horizontal-line', 'Horizontal rule'],
  ] as const) {
    const button = page.getByTestId(`toolbar-command-${commandId}`)
    await expect(button.locator('svg')).toHaveCount(1)
    await expect(button).toHaveAttribute('aria-label', name)
  }

  // Markdown panel: the script commands stay typographic, COMPOSED from
  // primary-font glyphs (base x + scaled mark) instead of Unicode ²/₂ whose
  // Android font fallback breaks baseline alignment; the math pair uses
  // icons whose only difference is composition (inline within a text line
  // versus a block on its own line), not a math operation.
  await selectToolbarPanel(page, 'markdown')
  await expect(page.getByTestId('toolbar-command-format.inline-math').locator('svg')).toHaveCount(1)
  await expect(page.getByTestId('toolbar-command-format.superscript')).toHaveText('x2')
  await expect(
    page.getByTestId('toolbar-command-format.superscript').locator('.toolbar-script-mark.is-super'),
  ).toHaveCount(1)
  await expect(
    page.getByTestId('toolbar-command-format.subscript').locator('.toolbar-script-mark.is-sub'),
  ).toHaveCount(1)
  await expect(
    page.getByTestId('toolbar-command-paragraph.math-formula').locator('svg'),
  ).toHaveCount(1)
  await expect(
    page.getByTestId('toolbar-command-paragraph.front-matter').locator('svg'),
  ).toHaveCount(1)

  // Every visible toolbar button exposes an accessible name — an explicit
  // aria-label for icon buttons, or visible text (the panel switcher).
  const unnamed = await page.evaluate(() =>
    Array.from(
      document.querySelectorAll('[data-testid="mobile-editor-toolbar"] button'),
    ).filter(button => {
      const ariaLabel = (button.getAttribute('aria-label') ?? '').trim()
      const text = (button.textContent ?? '').trim()
      return !ariaLabel && !text
    }).length,
  )
  expect(unnamed).toBe(0)
})

test('the settings quick bar preview renders the same command visuals', async ({ page }) => {
  await openToolbarSettings(page)
  await page.getByTestId('settings-editing-quickbar-content-option-custom').click()
  await expect(page.getByTestId('settings-editing-quickbar-custom')).toBeVisible()

  // Icon commands preview as icons; letterform commands as letterforms —
  // rendered by the same shared component as the live toolbar.
  await expect(
    page.getByTestId('settings-quickbar-slot-fixed').locator('svg'),
  ).toHaveCount(1)
  await expect(page.getByTestId('settings-quickbar-slot-0')).toHaveText('B')
  await expect(
    page
      .getByTestId('settings-quickbar-preview')
      .locator('[data-command-id="paragraph.bullet-list"] button svg'),
  ).toHaveCount(1)
})

test('exposes mobile syntax sections without collapsing everything into paragraph', async ({
  page,
}) => {
  await newBlankDocument(page)

  await page.getByTestId('toolbar-expand-button').click()
  await page.getByTestId('toolbar-group-switcher').click()
  await expect(page.getByTestId('toolbar-section-option-format')).toBeVisible()
  await expect(page.getByTestId('toolbar-section-option-paragraph')).toBeVisible()
  await expect(page.getByTestId('toolbar-section-option-insert')).toBeVisible()
  await expect(page.getByTestId('toolbar-section-option-markdown')).toBeVisible()
})

test('applies toolbar display and panel settings without changing Markdown', async ({ page }) => {
  await newBlankDocument(page, {
    toolbarDefaultPanel: 'paragraph',
    toolbarRememberPanel: false,
    toolbarCompact: true,
  })

  await page.getByTestId('editor-host').click()
  await page.keyboard.type('Toolbar settings stay inert')
  await expect.poll(() => getDraftStorage(page)).toContain('Toolbar settings stay inert')
  const storedDraft = await getDraftStorage(page)

  await page.getByTestId('toolbar-expand-button').click()
  await expect(page.getByTestId('toolbar-group-switcher')).toContainText('Paragraph')
  await selectToolbarPanel(page, 'insert')
  await page.getByTestId('toolbar-expand-button').click()
  await page.getByTestId('toolbar-expand-button').click()
  await expect(page.getByTestId('toolbar-group-switcher')).toContainText('Paragraph')
  await expect(page.getByTestId('mobile-editor-toolbar')).toHaveClass(/is-compact/)

  await expect.poll(() => getDraftStorage(page)).toBe(storedDraft)

  await newBlankDocument(page, { toolbarDisplayMode: 'hidden' })
  await expect(page.getByTestId('mobile-editor-toolbar')).toHaveCount(0)
})

test('customizes the collapsed quick toolbar from Settings', async ({ page }) => {
  await openToolbarSettings(page)

  await page.getByTestId('settings-editing-quickbar-content-option-custom').click()
  await expect(page.getByTestId('settings-editing-quickbar-custom')).toBeVisible()
  await expect(page.getByTestId('settings-quickbar-slot-fixed')).toHaveAttribute(
    'aria-label',
    'Undo, fixed',
  )
  await expect(page.getByTestId('settings-quickbar-slot-0')).toContainText('B')
  await expect(page.getByTestId('settings-quickbar-slot-1').locator('svg')).toHaveCount(1)

  await page.getByTestId('settings-quickbar-command-paragraph-heading-1').click()
  await expect(page.getByTestId('settings-quickbar-slot-5')).toContainText('H1')

  await page.getByTestId('settings-quickbar-button-format-strong').dispatchEvent('pointerdown', {
    pointerId: 1,
    pointerType: 'touch',
    clientX: 120,
    clientY: 700,
  })
  await expect(page.getByTestId('settings-quickbar-done')).toBeVisible({ timeout: 1700 })
  await page.getByTestId('settings-quickbar-preview').dispatchEvent('pointerup', {
    pointerId: 1,
    pointerType: 'touch',
    clientX: 120,
    clientY: 700,
  })

  await expect.poll(() =>
    page
      .getByTestId('settings-quickbar-button-format-strong')
      .evaluate(element => getComputedStyle(element).touchAction),
  ).toBe('pan-x')

  const remove = page.getByTestId('settings-quickbar-remove-format-strong')
  await expect(remove).toBeVisible()
  const removeBox = (await remove.boundingBox())!
  expect(Math.min(removeBox.width, removeBox.height)).toBeGreaterThanOrEqual(48)

  const boldButtonBox = await page
    .getByTestId('settings-quickbar-button-format-strong')
    .boundingBox()
  expect(removeBox.y).toBeGreaterThanOrEqual(boldButtonBox!.y + boldButtonBox!.height)
  const headingSlotBox = await page.getByTestId('settings-quickbar-slot-5').boundingBox()
  expect(boldButtonBox).not.toBeNull()
  expect(headingSlotBox).not.toBeNull()

  await page.mouse.move(
    boldButtonBox!.x + boldButtonBox!.width / 2,
    boldButtonBox!.y + boldButtonBox!.height / 2,
  )
  await page.mouse.down()
  await page.mouse.move(
    headingSlotBox!.x + headingSlotBox!.width + 8,
    headingSlotBox!.y + headingSlotBox!.height / 2,
    { steps: 8 },
  )
  await page.mouse.up()

  const movedBoldButtonBox = await page
    .getByTestId('settings-quickbar-button-format-strong')
    .boundingBox()
  const firstEditableSlotBox = await page.getByTestId('settings-quickbar-slot-0').boundingBox()
  expect(movedBoldButtonBox).not.toBeNull()
  expect(firstEditableSlotBox).not.toBeNull()

  await page.mouse.move(
    movedBoldButtonBox!.x + movedBoldButtonBox!.width / 2,
    movedBoldButtonBox!.y + movedBoldButtonBox!.height / 2,
  )
  await page.mouse.down()
  await page.mouse.move(
    firstEditableSlotBox!.x + 2,
    firstEditableSlotBox!.y + firstEditableSlotBox!.height / 2,
    { steps: 8 },
  )
  await page.mouse.up()

  await page.getByTestId('settings-quickbar-done').click()
  await expect(page.getByTestId('settings-quickbar-done')).toHaveCount(0)

  await expect.poll(() =>
    page.evaluate(settingsKey => {
      const settings = JSON.parse(localStorage.getItem(settingsKey) ?? '{}') as Record<
        string,
        unknown
      >
      return settings
    }, SETTINGS_STORAGE_KEY),
  ).toMatchObject({
    toolbarQuickBarMode: 'custom',
    toolbarCustomQuickCommands:
      'format.strong,format.emphasis,format.underline,paragraph.bullet-list,paragraph.order-list,paragraph.heading-1',
  })

  await page.getByTestId('settings-detail-back').click()
  await page.getByTestId('bottom-nav-documents').click()
  await page.getByTestId('new-document-button').click()
  await expectEditorReady(page)

  await page.getByTestId('editor-host').click()
  await page.keyboard.type('Custom quick heading')
  await page.getByTestId('toolbar-command-paragraph.heading-1').click()

  await expect.poll(() => getDraftStorage(page)).toContain('# Custom quick heading')
  await expect(page.getByTestId('toolbar-command-format.strike')).toHaveCount(0)
})

test('applies expanded heading and block commands from their mobile sections', async ({ page }) => {
  await newBlankDocument(page)

  await page.getByTestId('editor-host').click()
  await page.keyboard.type('Mobile subheading')
  await selectToolbarPanel(page, 'paragraph')
  await page.getByTestId('toolbar-command-paragraph.heading-4').click()

  await expect.poll(() => getDraftStorage(page)).toContain('#### Mobile subheading')

  await page.keyboard.press('End')
  await page.keyboard.press('Enter')
  await page.keyboard.type('Quoted from toolbar')
  await selectToolbarPanel(page, 'paragraph')
  await page.getByTestId('toolbar-command-paragraph.quote-block').click()

  await expect.poll(() => getDraftStorage(page)).toContain('> Quoted from toolbar')
})

test('keeps a Roman outline marker in the draft while typing on mobile', async ({ page }) => {
  await newBlankDocument(page, { fancyLists: true })
  const editor = page.getByTestId('editor-host')
  await editor.click()
  await page.keyboard.type('I.  Overview')
  await expect(editor.locator('ol[data-style="upper-roman"]')).toBeVisible()
  await expect.poll(() => getStoredDraftMarkdown(page)).toContain('I.  Overview')
})

test('creates, changes and unwraps an alert from the paragraph strip', async ({ page }) => {
  await newBlankDocument(page, { githubAlerts: true })
  const editor = page.getByTestId('editor-host')
  await editor.click()
  await page.keyboard.type('Alert body')
  await selectToolbarPanel(page, 'paragraph')
  const note = page.getByTestId('toolbar-command-paragraph.alert-note')
  await expect(note.locator('svg path')).toHaveCount(1)
  await note.click()
  await expect(editor.locator('.mu-github-alert')).toHaveAttribute('data-alert-type', 'note')
  await expect.poll(() => getStoredDraftMarkdown(page)).toContain('> [!NOTE]\n> Alert body')

  await page.getByTestId('toolbar-command-paragraph.alert-warning').click()
  await expect(editor.locator('.mu-alert-title svg')).toBeVisible()
  await expect.poll(() => getStoredDraftMarkdown(page)).toContain('> [!WARNING]\n> Alert body')

  await page.getByTestId('toolbar-command-paragraph.paragraph').click()
  await expect(editor.locator('.mu-github-alert')).toHaveCount(0)
  await expect.poll(async () => (await getStoredDraftMarkdown(page)).trim()).toBe('Alert body')
})

test('inserts a link from selected editor text through the mobile link sheet', async ({ page }) => {
  await newBlankDocument(page)

  await page.getByTestId('editor-host').click()
  await page.keyboard.type('MarkText for Android')
  await page.keyboard.press('Control+A')
  await selectToolbarPanel(page, 'insert')
  await page.getByTestId('toolbar-command-format.hyperlink').click()

  await expect(page.getByTestId('link-insert-sheet')).toBeVisible()
  await expect(page.getByTestId('link-text-input')).toHaveValue('MarkText for Android')
  await page.getByTestId('link-url-input').fill('https://github.com/Renakoni/marktext-android')
  await page.evaluate(() => {
    const state = window as typeof window & {
      __linkHiddenFocusViolation?: boolean
      __linkHiddenFocusListener?: (event: FocusEvent) => void
    }
    state.__linkHiddenFocusViolation = false
    state.__linkHiddenFocusListener = event => {
      if (
        event.target instanceof Element
        && event.target.closest('[aria-hidden="true"]')
      ) {
        state.__linkHiddenFocusViolation = true
      }
    }
    document.addEventListener('focusin', state.__linkHiddenFocusListener)
  })
  await page.getByTestId('link-insert-button').click()

  await expect(page.getByTestId('link-insert-sheet')).toBeHidden()
  expect(await page.evaluate(() => {
    const state = window as typeof window & {
      __linkHiddenFocusViolation?: boolean
      __linkHiddenFocusListener?: (event: FocusEvent) => void
    }
    if (state.__linkHiddenFocusListener) {
      document.removeEventListener('focusin', state.__linkHiddenFocusListener)
    }
    return state.__linkHiddenFocusViolation
  })).toBe(false)
  await expect.poll(() => getDraftStorage(page)).toContain(
    '[MarkText for Android](https://github.com/Renakoni/marktext-android)',
  )
})

test('inserts a link at a collapsed cursor through the mobile link sheet', async ({ page }) => {
  await newBlankDocument(page)

  await page.getByTestId('editor-host').click()
  await selectToolbarPanel(page, 'insert')
  await page.getByTestId('toolbar-command-format.hyperlink').click()

  await expect(page.getByTestId('link-insert-sheet')).toBeVisible()
  await expect(page.getByTestId('link-text-input')).toHaveValue('')
  await page.getByTestId('link-text-input').fill('Project repo')
  await page.getByTestId('link-url-input').fill('example.com')
  await page.getByTestId('link-insert-button').click()

  await expect(page.getByTestId('link-insert-sheet')).toBeHidden()
  await expect.poll(() => getDraftStorage(page)).toContain('[Project repo](example.com)')
})

test('inserts an Android-picked image from selected text through the insert section', async ({ page }) => {
  await installAndroidImagePickerMock(page)
  await newBlankDocument(page)

  await page.getByTestId('editor-host').click()
  await page.keyboard.type('Picked icon')
  await page.keyboard.press('Control+A')
  await selectToolbarPanel(page, 'insert')
  await page.getByTestId('toolbar-command-format.image').scrollIntoViewIfNeeded()
  await page.getByTestId('toolbar-command-format.image').click()

  await expect.poll(() => getDraftStorage(page)).toContain(
    '![Picked icon](marktext-image://local/favicon.svg)',
  )

  const editor = page.getByTestId('editor-host')
  await expect(editor.locator('.mu-inline-image img[alt="Picked icon"]')).toHaveCount(1)
  await expect.poll(() => editor.locator('.mu-inline-image.mu-image-success').count()).toBeGreaterThan(0)
  await expect.poll(() =>
    page.evaluate(() => {
      const win = window as unknown as MockCapacitorWindow
      return win.__lastAndroidImagePickOptions?.copyImage
    }),
  ).toBe(true)
})

async function startPendingImagePick(page: Page) {
  await installAndroidImagePickerMock(page, true)
  await openLocalDraft(page, { id: 'old-image-target', markdown: '# First draft\n', title: /First draft/ })
  await page.getByTestId('editor-host').click()
  await selectToolbarPanel(page, 'insert')
  await page.getByTestId('toolbar-command-format.image').click()
  await page.waitForFunction(() => Boolean((window as unknown as ImagePickerMockCapacitorWindow).__finishImagePick))
}

test('an edit in the same frame as the picker response invalidates the old image range', async ({ page }) => {
  await startPendingImagePick(page)
  const editor = page.getByTestId('editor-host')
  await editor.locator('h1').click()
  await page.keyboard.press('End')
  const inserted = await page.evaluate(async () => {
    const changed = document.execCommand('insertText', false, ' updated')
    const win = window as unknown as ImagePickerMockCapacitorWindow
    win.__finishImagePick!()
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    return changed
  })
  expect(inserted).toBe(true)
  await expect.poll(() => getDraftStorage(page)).toContain('updated')
  await expect(editor.locator('.mu-inline-image')).toHaveCount(0)
  expect(await getDraftStorage(page)).not.toContain('marktext-image://')
})

test('a pending Android image pick cannot insert into a replacement draft', async ({ page }) => {
  await startPendingImagePick(page)
  await page.getByTestId('back-button').click()
  await page.getByTestId('new-document-button').click()
  await expectEditorReady(page)
  const editor = page.getByTestId('editor-host')
  await editor.click()
  await page.keyboard.type('Second draft')
  await page.evaluate(async () => {
    const win = window as unknown as ImagePickerMockCapacitorWindow
    win.__finishImagePick!()
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
  })
  await expect(editor.locator('.mu-inline-image')).toHaveCount(0)
  await expect(editor).toContainText('Second draft')
  await expect.poll(() => getDraftStorage(page)).toContain('Second draft')
  expect(await getDraftStorage(page)).not.toContain('marktext-image://')
})

test('passes the copy images setting to the Android image picker', async ({ page }) => {
  await installAndroidImagePickerMock(page)
  await newBlankDocument(page, { imageCopyImages: false })

  await selectToolbarPanel(page, 'insert')
  await page.getByTestId('toolbar-command-format.image').scrollIntoViewIfNeeded()
  await page.getByTestId('toolbar-command-format.image').click()

  await expect.poll(() =>
    page.evaluate(() => {
      const win = window as unknown as MockCapacitorWindow
      return win.__lastAndroidImagePickOptions?.copyImage
    }),
  ).toBe(false)
})

test('switches toolbar sections and applies paragraph commands to the current paragraph', async ({
  page,
}) => {
  await newBlankDocument(page)

  await page.getByTestId('editor-host').click()
  await page.keyboard.type('Toolbar heading')

  await selectToolbarPanel(page, 'paragraph')
  await page.getByTestId('toolbar-command-paragraph.heading-1').click()

  await expect.poll(() => getDraftStorage(page)).toContain('# Toolbar heading')

  await page.keyboard.press('End')
  await page.keyboard.press('Enter')
  await page.keyboard.type('next action')
  await selectToolbarPanel(page, 'paragraph')
  await page.getByTestId('toolbar-command-paragraph.task-list').click()

  await expect.poll(() => getDraftStorage(page)).toContain('- [ ] next action')
})

test('counts content lines only and appends the selection word count (#199)', async ({
  page,
}) => {
  await newBlankDocument(page)
  await page.getByTestId('editor-host').click()
  await page.keyboard.type('# Stats note')
  await page.keyboard.press('Enter')
  await page.keyboard.type('alpha beta gamma')

  // Serialized markdown carries a blank separator line and a trailing
  // newline; only the two content lines may count (#199 line bug).
  await page.getByTestId('toolbar-expand-button').click()
  const stats = page.getByTestId('toolbar-document-stats')
  await expect(stats).toContainText('5 words')
  await expect(stats).toContainText('2 lines')
  await expect(stats).not.toContainText('selected')

  await selectTextInFirstParagraph(page, 'alpha beta')
  await expect(stats).toContainText('2 selected')

  // Collapsing the selection clears the tally from the stats line.
  await page.evaluate(() => {
    document.getSelection()?.removeAllRanges()
    document.dispatchEvent(new Event('selectionchange'))
  })
  await expect(stats).not.toContainText('selected')
})

test('moving with the keyboard clears the old selection before opening the link sheet', async ({ page }) => {
  await newBlankDocument(page)
  await page.getByTestId('editor-host').click()
  await page.keyboard.type('one two')
  await selectTextInFirstParagraph(page, 'one')
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('End')
  await selectToolbarPanel(page, 'insert')
  await page.getByTestId('toolbar-command-format.hyperlink').click()
  await expect(page.getByTestId('link-text-input')).toHaveValue('')
  await page.getByTestId('link-text-input').fill('three')
  await page.getByTestId('link-url-input').fill('https://example.org')
  await page.getByTestId('link-insert-button').tap()
  await expect.poll(() => getStoredDraftMarkdown(page)).toContain('one two[three](https://example.org)')
})

test('a detached link confirmation cannot edit an incoming Android document', async ({ page }) => {
  await installAndroidAppMock(page)
  await newBlankDocument(page)
  const editor = page.getByTestId('editor-host')
  await editor.click()
  await page.keyboard.insertText('First draft')
  await selectToolbarPanel(page, 'insert')
  await page.getByTestId('toolbar-command-format.hyperlink').click()
  await page.getByTestId('link-text-input').fill('Old link')
  await page.getByTestId('link-url-input').fill('https://old.test')
  const oldConfirm = await page.getByTestId('link-insert-button').elementHandle()
  await page.evaluate(() => {
    const win = window as MockCapacitorWindow
    win.__emitAndroidOpenWithDocument!({
      document: {
        sourceUri: 'content://test/incoming', displayName: 'Incoming.md',
        markdown: 'Second document', canWrite: true, persisted: true,
      },
    })
  })
  await expect(editor).toContainText('Second document')
  await expect(page.getByTestId('link-insert-sheet')).toBeHidden()
  await oldConfirm!.evaluate(button => button.click())
  await expect(editor.locator('.mu-link')).toHaveCount(0)
  await expect(editor).toContainText('Second document')
})

for (const kind of ['link', 'table']) {
  test('a same-frame edit invalidates a pending ' + kind + ' insertion', async ({ page }) => {
    await newBlankDocument(page)
    const host = page.getByTestId('editor-host')
    await host.click()
    await page.keyboard.type('Unchanged')
    await host.locator('.mu-editor p').dispatchEvent('compositionstart', { bubbles: true })
    await selectToolbarPanel(page, 'insert')
    const command = kind === 'link' ? 'format.hyperlink' : 'paragraph.table'
    await page.getByTestId('toolbar-command-' + command).click()
    const sheet = page.getByTestId(kind + '-insert-sheet')
    await expect(sheet).toBeVisible()
    if (kind === 'link') {
      await page.getByTestId('link-text-input').fill('old')
      await page.getByTestId('link-url-input').fill('https://example.org')
    }
    // Android can deliver the final composition after focus moves to the sheet.
    await page.getByTestId(kind + '-insert-button').evaluate(button => {
      const paragraph = document.querySelector<HTMLElement>('.mu-editor p')!
      const text = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT).nextNode() as Text
      text.appendData(' updated')
      paragraph.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: ' updated' }))
      button.click()
    })
    await expect(sheet).toBeHidden()
    await expect.poll(() => getStoredDraftMarkdown(page)).toMatch(/^Unchanged updated\s*$/)
    await expect(host.locator('.mu-link, figure.mu-table')).toHaveCount(0)
  })
}

test('an open group menu fits the resized editor and takes precedence over a link', async ({ page }) => {
  await openLocalDraft(page, {
    id: 'group-link', title: /Menu probe/,
    markdown: '# Menu probe\n\n[Guide](https://example.org)\n',
  })
  const host = page.getByTestId('editor-host')
  await host.locator('.mu-link').click()
  const overlay = page.getByTestId('link-action-overlay')
  await expect(overlay).toBeVisible()
  await page.getByTestId('toolbar-expand-button').click()
  await page.getByTestId('toolbar-group-switcher').click()
  const menu = page.getByTestId('mobile-editor-toolbar-panel')
  await expect(menu).toBeVisible()
  await expect(overlay).toBeHidden()
  await page.setViewportSize({ width: 620, height: 320 })
  await expect.poll(() => menu.evaluate(element => {
    const shell = document.querySelector('[data-testid="editor-host"]')!.getBoundingClientRect()
    const menu = element.getBoundingClientRect()
    return menu.top >= shell.top && menu.bottom <= shell.bottom
  })).toBe(true)
  await page.getByTestId('toolbar-section-option-markdown').tap()
  await expect(menu).toBeHidden()
  await expect(page.getByTestId('toolbar-group-switcher')).toHaveText(/Markdown/)
})
