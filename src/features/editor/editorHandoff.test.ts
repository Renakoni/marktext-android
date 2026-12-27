// @vitest-environment happy-dom

import { Muya } from '@muyajs/core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { editorMarkdown } from '../../../tests/fixtures/editorMarkdown'
import { createUntitledDocument, prepareMarkdownForSave } from '../../lib/documentState'
import { DEFAULT_EDITING_SETTINGS, getMuyaEditingOptions } from '../settings/editingSettings'
import { readEditorMarkdownSnapshot } from './editorMarkdownSnapshot'
import { createSourceModeController } from './sourceMode'

const editors: Muya[] = []

function open(markdown: string) {
  const host = document.createElement('div')
  document.body.append(host)
  const editor = new Muya(host, {
    ...getMuyaEditingOptions({ ...DEFAULT_EDITING_SETTINGS, footnote: true }),
    markdown,
  })
  editors.push(editor)
  editor.init({ focus: false })
  const source = createSourceModeController({
    getEditor: () => editor,
    getMarkdownSnapshot: flushPending => readEditorMarkdownSnapshot(editor, { flushPending }),
    onDocumentEdited: vi.fn(),
    logger: { info: vi.fn(), warn: vi.fn() },
  })
  return { editor, source }
}

afterEach(() => {
  for (const editor of editors.splice(0)) {
    editor.destroy()
  }
})

describe('Android editor hand-off', () => {
  it('captures an IME commit even after the menu takes the selection', () => {
    const { editor, source } = open('draft')
    const block = editor.editor.scrollPage!.firstContentInDescendant()!
    block.setCursor(5, 5, true)
    block.domNode!.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
    block.domNode!.textContent = 'draft中文'
    document.getSelection()?.removeAllRanges()
    source.enter()
    expect(source.activeText()).toBe('draft中文\n')
    block.domNode!.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '中文' }))
    source.exit(null)
    expect(editor.getMarkdown()).toBe('draft中文\n')
    editor.undo()
    expect(editor.getMarkdown()).toBe('draft\n')
  })

  it('preserves a cross-block selection on untouched exit and after one undo', () => {
    const { editor, source } = open('alpha\n\nbravo\n')
    const range = { anchor: { line: 0, ch: 2 }, focus: { line: 2, ch: 3 } }
    expect(editor.setCursorByOffset(range)).toBe(true)
    expect(editor.getCursorOffset()).toEqual(range)
    source.enter()
    document.getSelection()?.removeAllRanges()
    source.exit(null)
    expect(editor.getCursorOffset()).toEqual(range)
    source.enter()
    document.getSelection()?.removeAllRanges()
    source.updateText('changed\n', { start: 3, end: 3 })
    source.exit(null)
    editor.undo()
    expect(editor.getMarkdown()).toBe('alpha\n\nbravo\n')
    expect(editor.getCursorOffset()).toEqual(range)
  })

  it('keeps the same Markdown through source, folded reading, copy and CRLF reopen', () => {
    const file = createUntitledDocument({ markdown: editorMarkdown.replaceAll('\n', '\r\n') })
    const { editor, source } = open(file.markdown)
    const canonical = editor.getMarkdown()
    expect(canonical).toBe(editorMarkdown.replace(
      '| A | B |\n| - | - |\n| 1 | 2 |',
      '| A   | B   |\n| --- | --- |\n| 1   | 2   |',
    ))
    const history = editor.getHistory()
    source.enter()
    expect(source.activeText()).toBe(canonical)
    source.exit(null)
    editor.setReadOnly(true)
    editor.selectAll()
    const copy = editor.editor.clipboard.getClipboardData()
    expect(copy.text.trim()).toBe(canonical.trim())
    expect(copy.html).toContain('<strong>记录时间：</strong>2026')
    editor.setHeadingFoldState([{ path: [0], end: editor.getState().length - 1 }])
    expect(editor.getHeadingFoldState()).toHaveLength(1)
    expect(editor.getMarkdown()).toBe(canonical)
    expect(editor.getHistory()).toEqual(history)
    const saved = prepareMarkdownForSave(editor.getMarkdown(), file)
    expect(saved).toBe(canonical.replaceAll('\n', '\r\n'))
    expect(open(createUntitledDocument({ markdown: saved }).markdown).editor.getMarkdown()).toBe(canonical)
  })
})
