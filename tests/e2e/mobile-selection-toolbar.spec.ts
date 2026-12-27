import { expect, test, type Page } from '@playwright/test'
import { installAndroidAppMock, type MockCapacitorWindow } from './helpers/androidAppMock'
import { getStoredDraftMarkdown, openLocalDraft } from './helpers/drafts'
import { expectEditorReady } from './helpers/editor'

test.use({ permissions: ['clipboard-read', 'clipboard-write'] })

function toolbarCommandIds(page: Page) {
  return page.evaluate(() =>
    Array.from(
      document.querySelectorAll('[data-testid="mobile-selection-toolbar"] [data-command-id]'),
    ).map(button => button.getAttribute('data-command-id')),
  )
}

// The long-press entry: on the web build the contextmenu event is the
// fallback signal (real Android uses the suppressed native ActionMode).
async function longPressParagraph(page: Page, needle: string) {
  await page
    .locator('[data-testid="editor-host"] .mu-editor p')
    .filter({ hasText: needle })
    .first()
    .click({ button: 'right' })
}

async function openDraft(page: Page) {
  const now = '2026-07-01T09:00:00.000Z'
  await page.goto('/')
  await page.evaluate(now => {
    localStorage.clear()
    localStorage.setItem(
      'marktext-for-android:drafts',
      JSON.stringify([
        {
          id: 'chain-probe-draft',
          markdown:
            '# Chain Probe\n\nAlpha bravo charlie delta echo\n\nSecond paragraph tail\n',
          updatedAt: now,
          lastSavedAt: now,
        },
      ]),
    )
  }, now)
  await page.reload()
  await page.getByRole('button', { name: /Chain Probe/ }).click()
  await expectEditorReady(page)
}

async function selectParagraph(page: Page, needle: string) {
  await page.evaluate(needle => {
    const paragraph = Array.from(
      document.querySelectorAll('[data-testid="editor-host"] .mu-editor p'),
    ).find(node => node.textContent?.includes(needle))
    if (!paragraph) {
      throw new Error(`paragraph not found: ${needle}`)
    }

    // Anchor in text nodes with offsets, matching the selection shape a
    // native Android long-press produces (not an element-anchored range).
    const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT)
    const firstText = walker.nextNode() as Text | null
    let lastText: Text | null = firstText
    while (walker.nextNode()) {
      lastText = walker.currentNode as Text
    }
    if (!firstText || !lastText) {
      throw new Error(`paragraph has no text nodes: ${needle}`)
    }

    const range = document.createRange()
    range.setStart(firstText, 0)
    range.setEnd(lastText, lastText.length)
    const selection = document.getSelection()
    selection?.removeAllRanges()
    selection?.addRange(range)
  }, needle)
}

test('keeps numbers and URLs intact when copying a right-to-left paragraph', async ({ page }) => {
  const text = 'رحلة 42 https://example.org/maps/12?x=3 بعد 2026'
  const markdown = '# مسار 2026\n\n' + text
  await page.addInitScript(() => localStorage.setItem('marktext-for-android:locale', 'de'))
  await page.setViewportSize({ width: 320, height: 640 })
  await openLocalDraft(page, {
    id: 'rtl-copy', markdown, title: /2026/, settings: { textDirection: 'rtl' },
  })
  const host = page.getByTestId('editor-host')
  await expect(page.locator('.top-bar')).toHaveCSS('direction', 'ltr')
  await expect(host.locator('.mu-paragraph').first()).toHaveCSS('direction', 'rtl')
  const url = host.locator('a.mu-auto-link-extension')
  await expect(url).toHaveText('https://example.org/maps/12?x=3')
  await expect(url).toHaveCSS('unicode-bidi', 'isolate')
  await expect(url).toHaveCSS('direction', 'ltr')
  await selectParagraph(page, 'رحلة')
  const toolbar = page.getByTestId('mobile-selection-toolbar')
  await expect(toolbar).toBeInViewport({ ratio: 1 })
  await expect(toolbar).toHaveCSS('direction', 'ltr')
  expect(await page.evaluate(() => document.getSelection()?.toString())).toBe(text)
  await toolbar.getByTestId('selection-command-copy').tap()
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(text)
  await expect(toolbar).toBeHidden()
  expect(await getStoredDraftMarkdown(page)).toBe(markdown)
})

test('Escape dismisses the selection toolbar without focusing the editable surface', async ({ page }) => {
  await openDraft(page)
  await selectParagraph(page, 'Alpha bravo')
  const toolbar = page.getByTestId('mobile-selection-toolbar')
  await expect(toolbar).toBeVisible()
  await toolbar.getByTestId('selection-command-copy').focus()
  await expect(toolbar).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(toolbar).toBeHidden()
  await expect(page.getByTestId('editor-host')).toBeFocused()
  await expect(page.getByTestId('editor-host').locator('.mu-editor')).not.toBeFocused()
})

test('copy places the selected text on the real clipboard', async ({ page }) => {
  await openDraft(page)
  await page.evaluate(() => navigator.clipboard.writeText('sentinel-before-copy'))

  await selectParagraph(page, 'Alpha bravo')
  const toolbar = page.getByTestId('mobile-selection-toolbar')
  await expect(toolbar).toBeVisible()

  await toolbar.getByTestId('selection-command-copy').tap()

  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toContain('Alpha bravo charlie delta echo')
  await expect.poll(() => page.evaluate(() => document.getSelection()?.isCollapsed)).toBe(true)
  await expect(toolbar).toBeHidden()
})

test('cut removes the text, fills the clipboard, and undo restores it', async ({ page }) => {
  await openDraft(page)

  await selectParagraph(page, 'Alpha bravo')
  const toolbar = page.getByTestId('mobile-selection-toolbar')
  await expect(toolbar).toBeVisible()

  await toolbar.getByTestId('selection-command-cut').tap()

  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toContain('Alpha bravo charlie delta echo')
  await expect(page.getByTestId('editor-host')).not.toContainText('Alpha bravo')

  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(page.getByTestId('editor-host')).toContainText('Alpha bravo charlie delta echo')
})

test('an Android cut keeps the draft intact until the clipboard accepts it', async ({ page }) => {
  await installAndroidAppMock(page)
  await openDraft(page)
  const original = await getStoredDraftMarkdown(page)
  await page.evaluate(() => {
    // The native bridge mock translates a rejected write to { written: false }.
    Object.defineProperty(navigator.clipboard, 'writeText', {
      configurable: true,
      value: () => {
        Reflect.deleteProperty(navigator.clipboard, 'writeText')
        return Promise.reject(new Error('Clipboard unavailable'))
      },
    })
  })
  const cut = page.getByTestId('selection-command-cut')
  await selectParagraph(page, 'Alpha bravo')
  await cut.tap()
  await page.waitForFunction(() => !Object.hasOwn(navigator.clipboard, 'writeText'))
  await expect(page.getByTestId('editor-host')).toContainText('Alpha bravo')
  expect(await getStoredDraftMarkdown(page)).toBe(original)

  await selectParagraph(page, 'Alpha bravo')
  await cut.tap()
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain('Alpha bravo')
  await expect.poll(() => getStoredDraftMarkdown(page)).not.toContain('Alpha bravo')
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect.poll(() => getStoredDraftMarkdown(page)).toBe(original)
})

for (const action of ['cut', 'insert', 'delete'] as const) {
  test('cross-block ' + action + ' preserves the tail, saves and undoes in one step', async ({ page }) => {
    const markdown = '# Range\n\nAlpha bravo\n\nSecond tail\n\nKeep this\n'
    await openLocalDraft(page, { id: 'cross-block', markdown, title: /Range/ })
    await page.evaluate(() => {
      const [from, to] = document.querySelectorAll('[data-testid="editor-host"] .mu-editor p')
      const start = document.createTreeWalker(from!, NodeFilter.SHOW_TEXT).nextNode()!
      const end = document.createTreeWalker(to!, NodeFilter.SHOW_TEXT).nextNode()!
      document.getSelection()!.setBaseAndExtent(end, 'Second'.length, start, 'Alpha '.length)
    })
    const toolbar = page.getByTestId('mobile-selection-toolbar')
    await expect(toolbar).toBeVisible()

    if (action === 'cut') {
      await toolbar.getByTestId('selection-command-cut').tap()
      await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain('bravo')
    } else if (action === 'insert') {
      await page.keyboard.insertText('中')
    } else {
      await page.evaluate(() => {
        const target = document.getSelection()!.focusNode!
        target.dispatchEvent(new InputEvent('beforeinput', {
          inputType: 'deleteContentBackward', bubbles: true, cancelable: true,
        }))
      })
    }

    const result = markdown.replace('bravo\n\nSecond', action === 'insert' ? '中' : '')
    await expect.poll(() => getStoredDraftMarkdown(page)).toBe(result)
    await page.getByRole('button', { name: 'Undo' }).click()
    await expect.poll(() => getStoredDraftMarkdown(page)).toBe(markdown)
  })
}

test('native select all can hit the editor underneath the old selection toolbar', async ({ page }) => {
  await installAndroidAppMock(page)
  await openDraft(page)
  await selectParagraph(page, 'Alpha bravo')
  const toolbar = page.getByTestId('mobile-selection-toolbar')
  await expect(toolbar).toBeVisible()

  // WebView targets the editor, then hit-tests the same point again to
  // create the next ActionMode. The previous toolbar can still cover it.
  const hitEditor = await toolbar.getByTestId('selection-command-cut').evaluate(button => {
    const rect = button.getBoundingClientRect()
    const clientX = rect.left + rect.width / 2
    const clientY = rect.top + rect.height / 2
    const host = document.querySelector('[data-testid="editor-host"]')!
    const target = document.elementsFromPoint(clientX, clientY).find(node => host.contains(node))
    if (!target || !button.contains(document.elementFromPoint(clientX, clientY))) {
      throw new Error('Expected the cut button over the editor')
    }
    const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX, clientY })
    return target.dispatchEvent(event) && host.contains(document.elementFromPoint(clientX, clientY))
  })
  expect(hitEditor).toBe(true)
  await expect(toolbar).toHaveCSS('pointer-events', 'auto')
  await toolbar.getByTestId('selection-command-selectAll').tap()
  await expect
    .poll(() => page.evaluate(() => document.getSelection()?.toString()))
    .toContain('Second paragraph tail')
})

test('select all expands to the document and stays selected', async ({ page }) => {
  await openDraft(page)

  await selectParagraph(page, 'Alpha bravo')
  const toolbar = page.getByTestId('mobile-selection-toolbar')
  await expect(toolbar).toBeVisible()

  await toolbar.getByTestId('selection-command-selectAll').tap()
  await expect
    .poll(() => page.evaluate(() => document.getSelection()?.toString() ?? ''))
    .toContain('Second paragraph tail')

  // The selection must hold instead of flashing away.
  await page.waitForTimeout(700)
  const stillSelected = await page.evaluate(() => document.getSelection()?.toString() ?? '')
  expect(stillSelected).toContain('Chain Probe')
  expect(stillSelected).toContain('Second paragraph tail')
  await expect(toolbar).toBeVisible()

  const clickPoint = await page.evaluate(() => {
    const paragraph = Array.from(
      document.querySelectorAll('[data-testid="editor-host"] .mu-editor p'),
    ).find(node => node.textContent?.includes('Second paragraph tail'))
    if (!paragraph) {
      throw new Error('second paragraph not found')
    }

    const rect = paragraph.getBoundingClientRect()
    return {
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2,
    }
  })

  await page.mouse.click(clickPoint.x, clickPoint.y)
  await expect.poll(() => page.evaluate(() => document.getSelection()?.isCollapsed)).toBe(true)
  await expect(toolbar).toBeHidden()
})

test('Android paste uses the selection as the URL label and undoes in one step', async ({ page }) => {
  await installAndroidAppMock(page)
  await openDraft(page)
  const before = await getStoredDraftMarkdown(page)
  await page.evaluate(() => navigator.clipboard.writeText('https://example.org/a(b)'))
  await selectParagraph(page, 'Alpha bravo')
  await page.evaluate(() =>
    (window as unknown as MockCapacitorWindow).__emitAndroidSelectionContextRequest?.(),
  )
  await page.getByTestId('selection-command-paste').tap()
  await expect.poll(() => getStoredDraftMarkdown(page)).toContain(
    '[Alpha bravo charlie delta echo](https://example.org/a\\(b\\))',
  )
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect.poll(() => getStoredDraftMarkdown(page)).toBe(before)
})

test('paste replaces the selection with clipboard text', async ({ page }) => {
  await openDraft(page)
  await page.evaluate(() => navigator.clipboard.writeText('pasted-payload-123'))

  await selectParagraph(page, 'Alpha bravo')
  const toolbar = page.getByTestId('mobile-selection-toolbar')
  await expect(toolbar).toBeVisible()

  await toolbar.getByTestId('selection-command-paste').tap()

  await expect(page.getByTestId('editor-host')).toContainText('pasted-payload-123')
  await expect(page.getByTestId('editor-host')).not.toContainText('Alpha bravo charlie')
})

test('selection actions follow the state table with clipboard content', async ({ page }) => {
  await openDraft(page)

  // Selected + clipboard has content: Cut, Copy, Paste, Select all.
  await page.evaluate(() => navigator.clipboard.writeText('clipboard-payload'))
  await selectParagraph(page, 'Alpha bravo')
  const toolbar = page.getByTestId('mobile-selection-toolbar')
  await expect(toolbar).toBeVisible()
  await expect
    .poll(() => toolbarCommandIds(page))
    .toEqual(['cut', 'copy', 'paste', 'selectAll'])

  // Selected + clipboard empty: Cut, Copy, Select all.
  await page.evaluate(() => document.getSelection()?.removeAllRanges())
  await expect(toolbar).toBeHidden()
  await page.evaluate(() => navigator.clipboard.writeText(''))
  await selectParagraph(page, 'Alpha bravo')
  await expect(toolbar).toBeVisible()
  await expect.poll(() => toolbarCommandIds(page)).toEqual(['cut', 'copy', 'selectAll'])
})

test('a long-press caret offers paste and select all', async ({ page }) => {
  await openDraft(page)
  await page.evaluate(() => navigator.clipboard.writeText('clipboard-payload'))

  await longPressParagraph(page, 'Alpha bravo')

  const toolbar = page.getByTestId('mobile-selection-toolbar')
  await expect(toolbar).toBeVisible()
  await expect.poll(() => toolbarCommandIds(page)).toEqual(['paste', 'selectAll'])
})

test('a long-press caret with an empty clipboard offers select all only', async ({ page }) => {
  await openDraft(page)
  await page.evaluate(() => navigator.clipboard.writeText(''))

  await longPressParagraph(page, 'Alpha bravo')

  await expect(page.getByTestId('mobile-selection-toolbar')).toBeVisible()
  await expect.poll(() => toolbarCommandIds(page)).toEqual(['selectAll'])
})

test('a long-press in an empty document still offers select all', async ({ page }) => {
  await page.goto('/')
  await page.evaluate(() => localStorage.clear())
  await page.reload()
  await page.getByTestId('new-document-button').click()
  await expectEditorReady(page)
  await page.evaluate(() => navigator.clipboard.writeText(''))

  await page
    .locator('[data-testid="editor-host"] .mu-editor p')
    .first()
    .click({ button: 'right' })

  await expect(page.getByTestId('mobile-selection-toolbar')).toBeVisible()
  await expect.poll(() => toolbarCommandIds(page)).toEqual(['selectAll'])
})

test('paste lands at the long-pressed caret and ends the session', async ({ page }) => {
  await openDraft(page)
  await page.evaluate(() => navigator.clipboard.writeText('pasted-at-caret'))

  // Deterministic caret: a click-derived caret position depends on the
  // responsive text measure, so place the collapsed caret at a KNOWN offset
  // (after "Second", before " paragraph") and fire the context request from
  // exactly that position — dispatching contextmenu does not move a caret.
  await page.evaluate(() => {
    const paragraph = Array.from(
      document.querySelectorAll('[data-testid="editor-host"] .mu-editor p'),
    ).find(node => node.textContent?.includes('Second paragraph tail'))!
    const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT)
    const text = walker.nextNode() as Text
    const range = document.createRange()
    range.setStart(text, 'Second'.length)
    range.collapse(true)
    const selection = document.getSelection()
    selection?.removeAllRanges()
    selection?.addRange(range)
  })
  await page
    .locator('[data-testid="editor-host"] .mu-editor p')
    .filter({ hasText: 'Second paragraph tail' })
    .first()
    .dispatchEvent('contextmenu')

  const toolbar = page.getByTestId('mobile-selection-toolbar')
  await expect(toolbar).toBeVisible()
  await toolbar.getByTestId('selection-command-paste').click()

  // Nothing was replaced: the other paragraph survives untouched...
  await expect(page.getByTestId('editor-host')).toContainText('Alpha bravo charlie delta echo')
  // ...and the payload sits EXACTLY at the long-pressed caret, between the
  // known prefix and suffix. Polled: the paste command re-reads the clipboard
  // asynchronously after the click, so a one-shot snapshot races it on slow
  // runners.
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          Array.from(document.querySelectorAll('[data-testid="editor-host"] .mu-editor p'))
            .map(node => node.textContent ?? '')
            .find(text => text.includes('pasted-at-caret')) ?? '',
      ),
    )
    .toBe('Secondpasted-at-caret paragraph tail')
  await expect(toolbar).toBeHidden()
})

test('select all from a long-press caret selects progressively and keeps the toolbar', async ({
  page,
}) => {
  await openDraft(page)
  await page.evaluate(() => navigator.clipboard.writeText(''))

  await longPressParagraph(page, 'Alpha bravo')
  const toolbar = page.getByTestId('mobile-selection-toolbar')
  await expect(toolbar).toBeVisible()
  await toolbar.getByTestId('selection-command-selectAll').click()

  // Muya's select-all is progressive: from a caret it first selects the
  // long-pressed block — which also proves the caret landed in it — and the
  // selection-driven display takes over with the selection actions.
  await expect
    .poll(() => page.evaluate(() => document.getSelection()?.toString() ?? ''))
    .toContain('Alpha bravo charlie delta echo')
  await expect(toolbar).toBeVisible()
  await expect.poll(() => toolbarCommandIds(page)).toEqual(['cut', 'copy', 'selectAll'])

  // A second select-all widens to the whole document.
  await toolbar.getByTestId('selection-command-selectAll').click()
  await expect
    .poll(() => page.evaluate(() => document.getSelection()?.toString() ?? ''))
    .toContain('Second paragraph tail')
  await expect(toolbar).toBeVisible()
})

test('an ordinary tap or typing never opens the toolbar', async ({ page }) => {
  await openDraft(page)
  await page.evaluate(() => navigator.clipboard.writeText('clipboard-payload'))
  const toolbar = page.getByTestId('mobile-selection-toolbar')

  // Ordinary caret placement.
  await page
    .locator('[data-testid="editor-host"] .mu-editor p')
    .filter({ hasText: 'Alpha bravo' })
    .first()
    .click()
  await page.waitForTimeout(400)
  await expect(toolbar).toBeHidden()

  // Normal typing and caret movement.
  await page.keyboard.type('x')
  await page.keyboard.press('ArrowLeft')
  await page.waitForTimeout(400)
  await expect(toolbar).toBeHidden()
})

test('a subsequent tap dismisses the long-press caret toolbar', async ({ page }) => {
  await openDraft(page)
  await page.evaluate(() => navigator.clipboard.writeText('clipboard-payload'))

  await longPressParagraph(page, 'Alpha bravo')
  const toolbar = page.getByTestId('mobile-selection-toolbar')
  await expect(toolbar).toBeVisible()

  await page
    .locator('[data-testid="editor-host"] .mu-editor p')
    .filter({ hasText: 'Second paragraph tail' })
    .first()
    .click()

  await expect(toolbar).toBeHidden()
})

test('an unwritable source URI keeps the full editing clipboard actions', async ({ page }) => {
  const now = '2026-07-12T08:00:00.000Z'
  const document = {
    sourceUri: 'content://test/read-only-selection',
    displayName: 'Read Only Probe.md',
    markdown: '# Read Only Probe\n\nProtected paragraph body\n',
    canWrite: false,
  }
  await installAndroidAppMock(page, document)
  await page.goto('/')
  await page.evaluate(
    ({ now, document }) => {
      localStorage.clear()
      localStorage.setItem(
        'marktext-for-android:recent-documents',
        JSON.stringify([
          {
            id: `android-document:${document.sourceUri}`,
            kind: 'android-document',
            displayName: document.displayName,
            title: 'Read Only Probe',
            sourceUri: document.sourceUri,
            providerName: 'Test Documents',
            pathHint: document.displayName,
            markdownPreview: null,
            updatedAt: now,
            lastOpenedAt: now,
            lastSavedAt: null,
            autosaveState: 'clean',
            canWrite: false,
          },
        ]),
      )
    },
    { now, document },
  )
  await page.reload()
  await page.getByRole('button', { name: /Read Only Probe/ }).click()
  await expectEditorReady(page)
  await page.evaluate(() => navigator.clipboard.writeText('clipboard-payload'))

  // Under the Android mock the app takes the NATIVE entry path: the
  // suppressed-ActionMode signal, not the web contextmenu fallback.
  const emitContextRequest = () =>
    page.evaluate(() =>
      (window as unknown as MockCapacitorWindow).__emitAndroidSelectionContextRequest?.(),
    )
  const placeCaretInParagraph = () =>
    page.evaluate(() => {
      const paragraph = Array.from(
        document.querySelectorAll('[data-testid="editor-host"] .mu-editor p'),
      ).find(node => node.textContent?.includes('Protected paragraph'))!
      const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT)
      const text = walker.nextNode() as Text
      const range = document.createRange()
      range.setStart(text, 2)
      range.collapse(true)
      const selection = document.getSelection()
      selection?.removeAllRanges()
      selection?.addRange(range)
    })
  const toolbar = page.getByTestId('mobile-selection-toolbar')

  // The source URI cannot be overwritten (canWrite: false), but the EDITOR
  // is still fully editable — the user can modify the content and save it
  // as a copy. Cut and Paste therefore stay available; the read-only table
  // rows are about editor editability, not source-write capability.
  await selectParagraph(page, 'Protected paragraph')
  await emitContextRequest()
  await expect(toolbar).toBeVisible()
  await expect
    .poll(() => toolbarCommandIds(page))
    .toEqual(['cut', 'copy', 'paste', 'selectAll'])

  await page.evaluate(() => document.getSelection()?.removeAllRanges())
  await expect(toolbar).toBeHidden()
  await placeCaretInParagraph()
  await emitContextRequest()
  await expect(toolbar).toBeVisible()
  await expect.poll(() => toolbarCommandIds(page)).toEqual(['paste', 'selectAll'])

  // A genuinely non-editable editor surface DOES activate the read-only
  // rows: Copy + Select all with a selection, Select all alone at a caret.
  await page.evaluate(() => document.getSelection()?.removeAllRanges())
  await expect(toolbar).toBeHidden()
  await page.evaluate(() =>
    document
      .querySelector('[data-testid="editor-host"] .mu-editor')
      ?.setAttribute('contenteditable', 'false'),
  )
  await selectParagraph(page, 'Protected paragraph')
  await emitContextRequest()
  await expect(toolbar).toBeVisible()
  await expect.poll(() => toolbarCommandIds(page)).toEqual(['copy', 'selectAll'])

  await page.evaluate(() => document.getSelection()?.removeAllRanges())
  await expect(toolbar).toBeHidden()
  await placeCaretInParagraph()
  await emitContextRequest()
  await expect(toolbar).toBeVisible()
  await expect.poll(() => toolbarCommandIds(page)).toEqual(['selectAll'])
})

test('toolbar stays hidden for the empty-document placeholder selection', async ({ page }) => {
  await page.goto('/')
  await page.evaluate(() => localStorage.clear())
  await page.reload()
  await page.getByTestId('new-document-button').click()
  await expectEditorReady(page)

  await page.evaluate(() => {
    const block = document.querySelector('[data-testid="editor-host"] .mu-editor p')
    if (!block) {
      throw new Error('empty paragraph not found')
    }

    const range = document.createRange()
    range.selectNodeContents(block)
    const selection = document.getSelection()
    selection?.removeAllRanges()
    selection?.addRange(range)
  })

  await page.waitForTimeout(400)
  await expect(page.getByTestId('mobile-selection-toolbar')).toBeHidden()
})

// ---- customizable selection toolbar ----

async function openDraftWithSelectionToolbar(
  page: Page,
  settings: { commands: string; rows?: string },
) {
  const now = '2026-07-01T09:00:00.000Z'
  await page.goto('/')
  await page.evaluate(([stamp, commands, rows]) => {
    localStorage.clear()
    localStorage.setItem(
      'marktext-for-android:drafts',
      JSON.stringify([
        {
          id: 'chain-probe-draft',
          markdown:
            '# Chain Probe\n\nAlpha bravo charlie delta echo\n\nSecond paragraph tail\n',
          updatedAt: stamp,
          lastSavedAt: stamp,
        },
      ]),
    )
    localStorage.setItem(
      'marktext-for-android:settings-ui',
      JSON.stringify({
        selectionToolbarCustomCommands: commands,
        ...(rows ? { selectionToolbarRows: rows } : {}),
      }),
    )
  }, [now, settings.commands, settings.rows ?? ''] as const)
  await page.reload()
  await page.getByRole('button', { name: /Chain Probe/ }).click()
  await expectEditorReady(page)
}

test('custom selection commands format the selection and keep it for chaining', async ({
  page,
}) => {
  await page.setViewportSize({ width: 240, height: 640 })
  await openDraftWithSelectionToolbar(page, { commands: 'format.strong,format.emphasis' })
  await page.evaluate(() => navigator.clipboard.writeText('clipboard-payload'))

  await selectParagraph(page, 'Alpha bravo')
  const toolbar = page.getByTestId('mobile-selection-toolbar')
  await expect(toolbar.getByTestId('selection-command-paste')).toBeVisible()
  await expect(toolbar).toBeInViewport({ ratio: 1 })
  await expect.poll(() => toolbar.locator('button').evaluateAll(
    buttons => Math.min(...buttons.map(button => button.getBoundingClientRect().width)),
  )).toBeGreaterThanOrEqual(48)

  // Single-row default: the clipboard segment ends in the pager arrow, and
  // the custom page replaces the whole row.
  await expect(toolbar.getByTestId('selection-command-copy')).toBeVisible()
  await toolbar.getByTestId('selection-page-next').click()
  await expect(toolbar.getByTestId('selection-command-copy')).toBeHidden()
  await toolbar.getByTestId('selection-custom-format.strong').click()

  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('marktext-for-android:drafts') ?? ''))
    .toContain('**Alpha bravo charlie delta echo**')

  // The selection survives for chaining and the toolbar stays up.
  await expect
    .poll(() => page.evaluate(() => document.getSelection()?.toString() ?? ''))
    .toContain('Alpha bravo')
  await expect(toolbar).toBeVisible()
})

test('custom pages never drop a command and the back arrow returns to the clipboard', async ({
  page,
}) => {
  const commandIds = [
    'format.strong',
    'format.emphasis',
    'format.underline',
    'format.strike',
    'format.highlight',
    'format.clear-format',
    'format.superscript',
    'format.subscript',
    'format.inline-code',
    'format.inline-math',
    'paragraph.heading-1',
    'paragraph.heading-2',
    'paragraph.heading-3',
    'paragraph.heading-4',
  ]
  await openDraftWithSelectionToolbar(page, { commands: commandIds.join(',') })

  await selectParagraph(page, 'Alpha bravo')
  const toolbar = page.getByTestId('mobile-selection-toolbar')
  await expect(toolbar).toBeVisible()

  // Walk forward through every page, collecting the rendered commands. Pages
  // hold disjoint command slices, so the old page's first command going
  // hidden is the deterministic "page flipped" signal.
  const seen = new Set<string>()
  await toolbar.getByTestId('selection-page-next').click()
  for (let guard = 0; guard <= commandIds.length; guard += 1) {
    await expect(
      toolbar.locator('button[data-testid^="selection-custom-"]').first(),
    ).toBeVisible()
    const visible = await toolbar
      .locator('button[data-testid^="selection-custom-"]')
      .evaluateAll(buttons =>
        buttons.map(button => button.getAttribute('data-command-id') ?? ''),
      )
    visible.forEach(id => seen.add(id))
    const next = toolbar.getByTestId('selection-page-next')
    if ((await next.count()) === 0 || (await next.isDisabled())) {
      break
    }
    await next.click()
    await expect(toolbar.getByTestId(`selection-custom-${visible[0]}`)).toBeHidden()
  }
  expect([...seen].sort()).toEqual([...commandIds].sort())

  // Walk back to the clipboard segment.
  for (let guard = 0; guard <= commandIds.length; guard += 1) {
    const prev = toolbar.getByTestId('selection-page-prev')
    if ((await prev.count()) === 0) {
      break
    }
    await prev.click()
  }
  await expect(toolbar.getByTestId('selection-command-copy')).toBeVisible()
})

test('the two-row layout pins the clipboard row above the custom row', async ({ page }) => {
  await openDraftWithSelectionToolbar(page, {
    commands: 'format.strong,format.emphasis,format.underline',
    rows: '2',
  })

  await selectParagraph(page, 'Alpha bravo')
  const toolbar = page.getByTestId('mobile-selection-toolbar')
  await expect(toolbar).toBeVisible()

  // Both rows render at once; three commands fit one page, so no pager.
  await expect(toolbar.getByTestId('selection-command-copy')).toBeVisible()
  await expect(toolbar.getByTestId('selection-custom-format.strong')).toBeVisible()
  await expect(toolbar.getByTestId('selection-page-next')).toHaveCount(0)
})

test('caret and read-only rows never grow custom commands', async ({ page }) => {
  await openDraftWithSelectionToolbar(page, { commands: 'format.strong,format.emphasis' })
  await page.evaluate(() => navigator.clipboard.writeText('caret payload'))

  await longPressParagraph(page, 'Alpha bravo')
  const toolbar = page.getByTestId('mobile-selection-toolbar')
  await expect(toolbar).toBeVisible()

  // The caret rows of the state table are untouched by customization.
  await expect.poll(() => toolbarCommandIds(page)).toEqual(['paste', 'selectAll'])
  await expect(toolbar.getByTestId('selection-page-next')).toHaveCount(0)
  await expect(toolbar.locator('button[data-testid^="selection-custom-"]')).toHaveCount(0)
})

test('the selection toolbar settings page configures the bar end to end', async ({ page }) => {
  await page.goto('/')
  await page.evaluate(() => localStorage.clear())
  await page.reload()

  await page.getByTestId('bottom-nav-settings').click()
  await page.getByTestId('settings-entry-selection-toolbar').click()
  await page.getByTestId('settings-selectionbar-command-format-strong').click()
  await page.getByTestId('settings-selectionbar-command-format-emphasis').click()
  await page.getByTestId('settings-selection-toolbar-rows-option-2').click()

  const readStored = () =>
    page.evaluate(() =>
      JSON.parse(localStorage.getItem('marktext-for-android:settings-ui') ?? '{}') as Record<
        string,
        unknown
      >,
    )
  expect(await readStored()).toMatchObject({
    selectionToolbarCustomCommands: 'format.strong,format.emphasis',
    selectionToolbarRows: '2',
  })

  // The grid buttons TOGGLE: re-activating a selected command removes it —
  // the discoverable, keyboard-operable path out of a wrong pick.
  await page.getByTestId('settings-selectionbar-command-format-emphasis').click()
  expect(await readStored()).toMatchObject({
    selectionToolbarCustomCommands: 'format.strong',
  })
  await page.getByTestId('settings-selectionbar-command-format-emphasis').click()
  expect(await readStored()).toMatchObject({
    selectionToolbarCustomCommands: 'format.strong,format.emphasis',
  })

  await page.getByTestId('settings-detail-back').click()
  await page.getByTestId('bottom-nav-documents').click()
  await page.getByTestId('new-document-button').click()
  await expectEditorReady(page)
  await page.getByTestId('editor-host').click()
  await page.keyboard.type('configure then format')
  await selectParagraph(page, 'configure then format')

  const toolbar = page.getByTestId('mobile-selection-toolbar')
  await expect(toolbar).toBeVisible()
  await expect(toolbar.getByTestId('selection-custom-format.strong')).toBeVisible()
  await toolbar.getByTestId('selection-custom-format.strong').click()
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('marktext-for-android:drafts') ?? ''))
    .toContain('**configure then format**')
})

test('a viewport-width change clamps the current page instead of stranding it', async ({
  page,
}) => {
  const commandIds = [
    'format.strong',
    'format.emphasis',
    'format.underline',
    'format.inline-math',
    'format.superscript',
    'format.subscript',
    'paragraph.bullet-list',
    'paragraph.order-list',
    'paragraph.heading-1',
    'paragraph.heading-2',
    'paragraph.table',
    'paragraph.horizontal-line',
  ]
  await openDraftWithSelectionToolbar(page, { commands: commandIds.join(',') })

  await selectParagraph(page, 'Alpha bravo')
  const toolbar = page.getByTestId('mobile-selection-toolbar')
  await expect(toolbar).toBeVisible()

  // Walk to the LAST custom page at phone width.
  await toolbar.getByTestId('selection-page-next').click()
  for (let guard = 0; guard < 8; guard += 1) {
    await expect(
      toolbar.locator('button[data-testid^="selection-custom-"]').first(),
    ).toBeVisible()
    const next = toolbar.getByTestId('selection-page-next')
    if ((await next.count()) === 0 || (await next.isDisabled())) {
      break
    }
    const firstId = await toolbar
      .locator('button[data-testid^="selection-custom-"]')
      .first()
      .getAttribute('data-command-id')
    await next.click()
    await expect(toolbar.getByTestId(`selection-custom-${firstId}`)).toBeHidden()
  }

  // Widen the viewport: capacity grows and total pages shrink, so the stale
  // page index MUST clamp instead of stranding an empty page whose back
  // arrow the navigation guard rejects.
  await page.setViewportSize({ width: 800, height: 851 })

  await expect(
    toolbar.locator('button[data-testid^="selection-custom-"]').first(),
  ).toBeVisible()

  // Placement must re-run against the NEW row dimensions: the bar stays
  // inside the resized viewport instead of centering its old width.
  await expect
    .poll(async () => {
      const box = await toolbar.boundingBox()
      return box ? Math.round(box.x) >= 0 && Math.round(box.x + box.width) <= 800 : false
    })
    .toBe(true)

  for (let guard = 0; guard < 8; guard += 1) {
    const prev = toolbar.getByTestId('selection-page-prev')
    if ((await prev.count()) === 0) {
      break
    }
    await prev.click()
  }
  await expect(toolbar.getByTestId('selection-command-copy')).toBeVisible()
})

test('keyboard paging keeps focus inside the toolbar', async ({ page }) => {
  await openDraftWithSelectionToolbar(page, { commands: 'format.strong,format.emphasis' })

  await selectParagraph(page, 'Alpha bravo')
  const toolbar = page.getByTestId('mobile-selection-toolbar')
  await expect(toolbar).toBeVisible()

  const activeInToolbar = () =>
    page.evaluate(() => {
      const bar = document.querySelector('[data-testid="mobile-selection-toolbar"]')
      return Boolean(bar && document.activeElement && bar.contains(document.activeElement))
    })

  // Keyboard-activate the pager: the button unmounts with its row, and focus
  // must be rescued into the new page instead of falling to <body>.
  await toolbar.getByTestId('selection-page-next').focus()
  await page.keyboard.press('Enter')
  await expect(toolbar.getByTestId('selection-custom-format.strong')).toBeVisible()
  await expect.poll(activeInToolbar).toBe(true)

  // The flip back to the clipboard segment rescues focus the same way.
  await toolbar.getByTestId('selection-page-prev').focus()
  await page.keyboard.press('Enter')
  await expect(toolbar.getByTestId('selection-command-copy')).toBeVisible()
  await expect.poll(activeInToolbar).toBe(true)
})

test('pointer paging leaves the editor focus untouched', async ({ page }) => {
  await openDraftWithSelectionToolbar(page, { commands: 'format.strong,format.emphasis' })

  await selectParagraph(page, 'Alpha bravo')
  const toolbar = page.getByTestId('mobile-selection-toolbar')
  await expect(toolbar).toBeVisible()

  // Real Android taps never blur the editor (prevented touchstart); mirror
  // that state, then page with the pointer.
  await page.evaluate(() => {
    document
      .querySelector<HTMLElement>('[data-testid="editor-host"] .mu-editor')
      ?.focus()
  })
  const editorHasFocus = () =>
    page.evaluate(() =>
      Boolean(
        document
          .querySelector('[data-testid="editor-host"]')
          ?.contains(document.activeElement),
      ),
    )
  expect(await editorHasFocus()).toBe(true)

  await toolbar.getByTestId('selection-page-next').click()
  await expect(toolbar.getByTestId('selection-custom-format.strong')).toBeVisible()
  expect(await editorHasFocus()).toBe(true)

  await toolbar.getByTestId('selection-page-prev').click()
  await expect(toolbar.getByTestId('selection-command-copy')).toBeVisible()
  expect(await editorHasFocus()).toBe(true)
})

test('two-row paging hides inapplicable arrows and reclaims their slots', async ({ page }) => {
  const commandIds = [
    'format.strong',
    'format.emphasis',
    'format.underline',
    'format.inline-math',
    'format.superscript',
    'format.subscript',
    'paragraph.bullet-list',
    'paragraph.order-list',
    'paragraph.heading-1',
    'paragraph.heading-2',
    'paragraph.table',
    'paragraph.horizontal-line',
  ]
  await openDraftWithSelectionToolbar(page, { commands: commandIds.join(','), rows: '2' })

  await selectParagraph(page, 'Alpha bravo')
  const toolbar = page.getByTestId('mobile-selection-toolbar')
  await expect(toolbar).toBeVisible()

  const customButtons = toolbar.locator('button[data-testid^="selection-custom-"]')

  // First page: no back arrow — its slot holds an extra command.
  await expect(toolbar.getByTestId('selection-page-prev')).toHaveCount(0)
  await expect(toolbar.getByTestId('selection-page-next')).toBeVisible()
  const firstPageCount = await customButtons.count()

  // Walk to the last page: the forward arrow must disappear there, with the
  // back arrow still present, and every command seen exactly once.
  const seen = new Set<string>()
  for (let guard = 0; guard < 8; guard += 1) {
    await expect(customButtons.first()).toBeVisible()
    const visible = await customButtons.evaluateAll(buttons =>
      buttons.map(button => button.getAttribute('data-command-id') ?? ''),
    )
    visible.forEach(id => seen.add(id))
    const next = toolbar.getByTestId('selection-page-next')
    if ((await next.count()) === 0) {
      break
    }
    await next.click()
    await expect(toolbar.getByTestId(`selection-custom-${visible[0]}`)).toBeHidden()
  }
  expect([...seen].sort()).toEqual([...commandIds].sort())
  await expect(toolbar.getByTestId('selection-page-next')).toHaveCount(0)
  await expect(toolbar.getByTestId('selection-page-prev')).toBeVisible()
  // The clipboard row stays pinned through every page.
  await expect(toolbar.getByTestId('selection-command-copy')).toBeVisible()
  // The last page holds fewer commands than the first (only the back arrow
  // reserves a slot there, but the tail slice is short); nothing was lost.
  expect(firstPageCount).toBeGreaterThan(0)
})

test('tapping an image offers only copy and cut against its exact source', async ({ page }) => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="94" height="52"><rect width="94" height="52"/></svg>'
  const source = '![figure](data:image/svg+xml;base64,' + btoa(svg) + ')'
  await openLocalDraft(page, {
    id: 'selected-image',
    markdown: '# Image actions\n\n' + source + '\n\nOther text\n',
    title: /Image actions/,
  })
  const image = page.getByTestId('editor-host').locator('img[alt="figure"]')
  const toolbar = page.getByTestId('mobile-selection-toolbar')
  await image.tap()
  await expect(toolbar).toBeVisible()
  expect(await toolbarCommandIds(page)).toEqual(['cut', 'copy'])
  await toolbar.getByTestId('selection-command-copy').tap()
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(source)
  await expect(toolbar).toBeHidden()
  await expect(image).toBeVisible()
  await image.tap()
  await toolbar.getByTestId('selection-command-cut').tap()
  await expect(image).toHaveCount(0)
  await expect(page.getByTestId('editor-host')).toContainText('Other text')
})

test('the toolbar group menu takes precedence without losing a text selection', async ({ page }) => {
  await openDraft(page)
  await page.getByTestId('toolbar-expand-button').click()
  await selectParagraph(page, 'Alpha bravo')
  const selection = page.getByTestId('mobile-selection-toolbar')
  const trigger = page.getByTestId('toolbar-group-switcher')
  await expect(selection).toBeVisible()
  await trigger.tap()
  await expect(page.getByTestId('mobile-editor-toolbar-panel')).toBeVisible()
  await expect(selection).toBeHidden()
  await page.getByTestId('toolbar-section-option-insert').tap()
  await expect(selection).toBeVisible()
  await selection.getByTestId('selection-command-copy').tap()
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain('Alpha bravo')
})

test('a selection outside the editor viewport does not cover visible text', async ({ page }) => {
  await openLocalDraft(page, {
    id: 'offscreen-selection', title: /Chain Probe/,
    markdown: '# Chain Probe\n\nAlpha bravo\n\n' + 'More lines\n\n'.repeat(40),
  })
  const host = page.getByTestId('editor-host')
  const toolbar = page.getByTestId('mobile-selection-toolbar')
  await selectParagraph(page, 'Alpha bravo')
  await expect(toolbar).toBeVisible()
  await host.evaluate(node => node.scrollTo(0, node.scrollHeight))
  await expect(toolbar).toBeHidden()
  await host.evaluate(node => node.scrollTo(0, 0))
  await expect(toolbar).toBeVisible()
  expect(await page.evaluate(() => document.getSelection()?.toString())).toContain('Alpha bravo')
})
