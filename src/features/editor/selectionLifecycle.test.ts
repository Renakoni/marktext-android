// @vitest-environment happy-dom

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { copyTextToClipboard } from '../../lib/clipboard'
import { createEditorSelectionLifecycle } from './selectionLifecycle'
import type { MuyaEditor } from './editorRuntime'
import {
  addAndroidSelectionContextListener,
  addAndroidSelectionTapListener,
  finishAndroidEditorSelectionActionMode,
  isAndroidSelectionControlAvailable,
  performAndroidNativeSelectAll,
  setAndroidEditorSelectionMenuSuppressed,
  writeAndroidClipboardText,
} from '../../lib/androidSelection'

vi.mock('../../lib/androidSelection', () => ({
  addAndroidSelectionContextListener: vi.fn(async () => vi.fn(async () => {})),
  addAndroidSelectionTapListener: vi.fn(async () => vi.fn(async () => {})),
  finishAndroidEditorSelectionActionMode: vi.fn(async () => true),
  isAndroidSelectionControlAvailable: vi.fn(() => false),
  performAndroidNativeSelectAll: vi.fn(async () => true),
  setAndroidEditorSelectionMenuSuppressed: vi.fn(async () => ({ native: true })),
  writeAndroidClipboardText: vi.fn(async () => true),
}))

vi.mock('../../lib/clipboard', () => ({ copyTextToClipboard: vi.fn() }))

vi.mock('./selectionToolbar', () => ({
  caretRangeAtPoint: vi.fn(() => null),
}))

const logger = { debug: vi.fn(), warn: vi.fn() }

function createFakeEditor(root: HTMLElement) {
  return {
    domNode: root,
    editor: {
      selection: {
        getSelection: vi.fn(() => ({
          anchor: { offset: 0 },
          focus: { offset: 1, block: { id: 'block-1' } },
        })),
        setSelection: vi.fn(),
        adoptSelection: vi.fn(),
        clear: vi.fn(),
        clearImage: vi.fn(),
      },
      activeContentBlock: null as unknown,
      clipboard: {
        getClipboardData: vi.fn(() => ({ text: 'copied text' })),
        cutSelectionToClipboardData: vi.fn(() => ({ text: 'cut text' })),
        pasteFromClipboard: vi.fn(async () => {}),
      },
    },
    selectAll: vi.fn(),
    getMarkdown: vi.fn(() => '# markdown'),
  } as unknown as MuyaEditor
}

function createHarness(overrides: { editorReady?: boolean, screen?: string, diagnostics?: boolean } = {}) {
  document.body.innerHTML = ''
  const root = document.createElement('div')
  root.textContent = 'selected words here'
  document.body.appendChild(root)
  const fakeEditor = createFakeEditor(root)
  const onSelectionContextRequest = vi.fn()
  const onCopyResult = vi.fn()

  const lifecycle = createEditorSelectionLifecycle({
    currentScreen: ref(overrides.screen ?? 'editor'),
    editorReady: ref(overrides.editorReady ?? true),
    androidInputDiagnosticsEnabled: ref(overrides.diagnostics ?? false),
    getEditor: () => fakeEditor,
    getEditorElement: () => root,
    onCopyResult,
    describeEditorInputState: () => ({}),
    onSelectionContextRequest,
    logger,
  })

  return { lifecycle, root, fakeEditor, onSelectionContextRequest, onCopyResult }
}

function selectAllOf(root: HTMLElement) {
  const range = document.createRange()
  range.selectNodeContents(root)
  const selection = document.getSelection()!
  selection.removeAllRanges()
  selection.addRange(range)
  return range.cloneRange()
}

function caretAt(root: HTMLElement, offset: number) {
  const range = document.createRange()
  range.setStart(root.firstChild!, offset)
  range.collapse(true)
  return range
}

async function flushSelectionGestureFrame() {
  await new Promise<void>(resolve => window.requestAnimationFrame(() => resolve()))
  await Promise.resolve()
}

async function flushOutsideTapDismissal() {
  await flushSelectionGestureFrame()
  await flushSelectionGestureFrame()
}

beforeEach(() => {
  vi.clearAllMocks()
  document.getSelection()?.removeAllRanges()
  vi.mocked(isAndroidSelectionControlAvailable).mockReturnValue(false)
  vi.mocked(finishAndroidEditorSelectionActionMode).mockResolvedValue(true)
  document.execCommand = vi.fn(() => true)
  document.elementFromPoint = vi.fn(() => null)
})

describe('selectionLifecycle', () => {
  it('keeps command diagnostics free of selected text and avoids serializing the document', async () => {
    const { lifecycle, root, fakeEditor } = createHarness({ diagnostics: true })
    await lifecycle.runSelectionToolbarCommand('copy', selectAllOf(root))
    expect(logger.debug).toHaveBeenCalledWith('selection command state', expect.objectContaining({
      commandId: 'copy',
      rangeCollapsed: false,
    }))
    expect(JSON.stringify(logger.debug.mock.calls)).not.toContain(root.textContent)
    expect(fakeEditor.getMarkdown).not.toHaveBeenCalled()
  })

  it('captures the current selection inside the editor root', () => {
    const { lifecycle, root } = createHarness()
    selectAllOf(root)

    const captured = lifecycle.captureEditorSelection()

    expect(captured?.toString()).toBe('selected words here')
  })

  it('restores an expanded range and syncs the Muya selection model', () => {
    const { lifecycle, root, fakeEditor } = createHarness()
    const range = selectAllOf(root)
    document.getSelection()!.removeAllRanges()

    const restored = lifecycle.restoreEditorSelectionRange(fakeEditor, range)

    expect(restored).toBe(true)
    expect(document.getSelection()!.toString()).toBe('selected words here')
    expect(fakeEditor.editor.selection.adoptSelection).toHaveBeenCalled()
    expect(fakeEditor.editor.selection.setSelection).not.toHaveBeenCalled()
    expect(fakeEditor.editor.activeContentBlock).toEqual({ id: 'block-1' })
  })

  it('copies through execCommand on the web path and dismisses the action mode', async () => {
    const { lifecycle, root, onCopyResult } = createHarness()
    const range = selectAllOf(root)

    await lifecycle.runSelectionToolbarCommand('copy', range)

    expect(document.execCommand).toHaveBeenCalledWith('copy')
    expect(onCopyResult).toHaveBeenCalledWith(true)
    expect(finishAndroidEditorSelectionActionMode).toHaveBeenCalledWith('selection-toolbar-copy')
    expect(document.getSelection()!.isCollapsed).toBe(true)
  })

  it('reports a denied native copy without clearing the selection', async () => {
    vi.mocked(isAndroidSelectionControlAvailable).mockReturnValue(true)
    vi.mocked(writeAndroidClipboardText).mockResolvedValueOnce(false)
    const { lifecycle, root, onCopyResult } = createHarness()
    await lifecycle.runSelectionToolbarCommand('copy', selectAllOf(root))
    expect(onCopyResult).toHaveBeenCalledWith(false)
    expect(document.getSelection()?.toString()).toBe('selected words here')
  })

  function selectImage() {
    vi.mocked(isAndroidSelectionControlAvailable).mockReturnValue(true)
    const harness = createHarness()
    const src = 'marktext-image://local/figure.png'
    const raw = '![alt](' + src + ')'
    const token = { raw, attrs: { src }, range: { start: 0, end: raw.length } }
    const block = { domNode: harness.root, text: raw }
    const { selection, clipboard } = harness.fakeEditor.editor
    Object.assign(selection, { image: { token, block } })
    vi.mocked(clipboard.getClipboardData).mockReturnValue({ text: raw, html: '' })
    return { ...harness, block, selection, clipboard, raw, src }
  }

  it('writes both the selected image source and original Markdown without a DOM range', async () => {
    const { lifecycle, clipboard, raw, src } = selectImage()
    await lifecycle.runSelectionToolbarCommand('copy', null)
    expect(writeAndroidClipboardText).toHaveBeenCalledWith(raw, src)
    expect(clipboard.cutSelectionToClipboardData).not.toHaveBeenCalled()
  })

  it('cuts a live image only after a successful write', async () => {
    const { lifecycle, clipboard } = selectImage()
    vi.mocked(writeAndroidClipboardText).mockResolvedValueOnce(false)
    await lifecycle.runSelectionToolbarCommand('cut', null)
    expect(clipboard.cutSelectionToClipboardData).not.toHaveBeenCalled()
    await lifecycle.runSelectionToolbarCommand('cut', null)
    expect(clipboard.cutSelectionToClipboardData).toHaveBeenCalledTimes(1)
  })

  it('does not cut the old image after uninstall invalidates its pending write', async () => {
    const { lifecycle, clipboard } = selectImage()
    const pending = lifecycle.runSelectionToolbarCommand('cut', null)
    await lifecycle.uninstallNativeSelectionTapListener()
    await pending
    expect(clipboard.cutSelectionToClipboardData).not.toHaveBeenCalled()
  })

  it.each(['text', 'selection', 'node'])('does not remove an image after its %s changes', async change => {
    const { lifecycle, clipboard, block, selection } = selectImage()
    const pending = lifecycle.runSelectionToolbarCommand('cut', null)
    if (change === 'text') block.text = 'changed'
    if (change === 'selection') Object.assign(selection, { image: null })
    if (change === 'node') block.domNode = document.createElement('div')
    await pending
    expect(clipboard.cutSelectionToClipboardData).not.toHaveBeenCalled()
  })

  it('cuts through the native clipboard bridge when Android selection control exists', async () => {
    vi.mocked(isAndroidSelectionControlAvailable).mockReturnValue(true)
    const { lifecycle, root, fakeEditor } = createHarness()
    const range = selectAllOf(root)

    await lifecycle.runSelectionToolbarCommand('cut', range)

    expect(fakeEditor.editor.clipboard.cutSelectionToClipboardData).toHaveBeenCalledWith({ text: 'copied text' })
    expect(writeAndroidClipboardText).toHaveBeenCalledWith('copied text')
    expect(writeAndroidClipboardText).toHaveBeenCalledBefore(
      vi.mocked(fakeEditor.editor.clipboard.cutSelectionToClipboardData),
    )
    expect(document.execCommand).not.toHaveBeenCalled()
  })

  it('leaves the selection intact if the Android clipboard rejects a cut', async () => {
    vi.mocked(isAndroidSelectionControlAvailable).mockReturnValue(true)
    vi.mocked(writeAndroidClipboardText).mockResolvedValueOnce(false)
    const { lifecycle, root, fakeEditor } = createHarness()
    await lifecycle.runSelectionToolbarCommand('cut', selectAllOf(root))
    expect(fakeEditor.editor.clipboard.cutSelectionToClipboardData).not.toHaveBeenCalled()
    expect(document.getSelection()?.toString()).toBe('selected words here')
  })

  it('does not cut a different selection while the Android clipboard write is pending', async () => {
    vi.mocked(isAndroidSelectionControlAvailable).mockReturnValue(true)
    const { lifecycle, root, fakeEditor } = createHarness()
    const pending = lifecycle.runSelectionToolbarCommand('cut', selectAllOf(root))
    const next = document.createRange()
    next.setStart(root.firstChild!, 9)
    next.setEnd(root.firstChild!, 14)
    document.getSelection()!.removeAllRanges()
    document.getSelection()!.addRange(next)
    await pending
    expect(fakeEditor.editor.clipboard.cutSelectionToClipboardData).not.toHaveBeenCalled()
    expect(document.getSelection()?.toString()).toBe('words')
  })

  it('does not delete text changed while the native clipboard write is pending', async () => {
    vi.mocked(isAndroidSelectionControlAvailable).mockReturnValue(true)
    const { lifecycle, root, fakeEditor } = createHarness()
    const pending = lifecycle.runSelectionToolbarCommand('cut', selectAllOf(root))
    root.firstChild!.textContent = 'a newer selection'
    await pending
    expect(fakeEditor.editor.clipboard.cutSelectionToClipboardData).not.toHaveBeenCalled()
  })

  it('cuts the selected text on the web only after the clipboard fallback succeeds', async () => {
    const { lifecycle, root, fakeEditor } = createHarness()
    vi.mocked(document.execCommand).mockReturnValue(false)
    vi.mocked(fakeEditor.editor.clipboard.getClipboardData).mockReturnValue({ html: '', text: '' })
    vi.mocked(copyTextToClipboard).mockResolvedValueOnce(false).mockResolvedValueOnce(true)
    const range = selectAllOf(root)
    await lifecycle.runSelectionToolbarCommand('cut', range)
    expect(document.getSelection()?.toString()).toBe('selected words here')
    expect(fakeEditor.editor.clipboard.cutSelectionToClipboardData).not.toHaveBeenCalled()

    await lifecycle.runSelectionToolbarCommand('cut', range)
    expect(copyTextToClipboard).toHaveBeenCalledWith('selected words here')
    expect(fakeEditor.editor.clipboard.cutSelectionToClipboardData)
      .toHaveBeenCalledWith({ html: '', text: 'selected words here' })
  })

  it('pastes as plain text after restoring the target range', async () => {
    const { lifecycle, root, fakeEditor } = createHarness()
    const range = selectAllOf(root)

    await lifecycle.runSelectionToolbarCommand('paste', range)

    expect(fakeEditor.editor.clipboard.pasteFromClipboard).toHaveBeenCalled()
    expect(finishAndroidEditorSelectionActionMode).toHaveBeenCalledWith('selection-toolbar-paste')
  })

  it('prefers the native select-all and falls back to Muya select-all', async () => {
    vi.mocked(isAndroidSelectionControlAvailable).mockReturnValue(true)
    const native = createHarness()
    await native.lifecycle.runSelectionToolbarCommand('selectAll', null)
    expect(performAndroidNativeSelectAll).toHaveBeenCalledWith('selection-toolbar')
    expect(native.fakeEditor.selectAll).not.toHaveBeenCalled()

    vi.mocked(performAndroidNativeSelectAll).mockResolvedValue(false)
    const fallback = createHarness()
    await fallback.lifecycle.runSelectionToolbarCommand('selectAll', null)
    expect(fallback.fakeEditor.selectAll).toHaveBeenCalled()
  })

  it('reports but never throws when menu suppression fails', async () => {
    const { lifecycle } = createHarness()
    vi.mocked(setAndroidEditorSelectionMenuSuppressed).mockRejectedValue(new Error('bridge gone'))

    await expect(
      lifecycle.setEditorSelectionMenuSuppression(true, 'test'),
    ).resolves.toBeUndefined()

    expect(logger.warn).toHaveBeenCalledWith(
      'Android editor selection menu suppression update failed',
      expect.any(Error),
    )
  })

  it('reinstalls the native tap listener idempotently and cleans up on uninstall', async () => {
    const firstCleanup = vi.fn(async () => {})
    const secondCleanup = vi.fn(async () => {})
    vi.mocked(addAndroidSelectionTapListener)
      .mockResolvedValueOnce(firstCleanup)
      .mockResolvedValueOnce(secondCleanup)
    const { lifecycle } = createHarness()

    await lifecycle.installNativeSelectionTapListener()
    await lifecycle.installNativeSelectionTapListener()
    expect(firstCleanup).toHaveBeenCalledTimes(1)

    await lifecycle.uninstallNativeSelectionTapListener()
    expect(secondCleanup).toHaveBeenCalledTimes(1)
  })

  it.each(['tap', 'context'])('removes a late %s registration without displacing the replacement', async phase => {
    const { lifecycle, root, onSelectionContextRequest } = createHarness()
    let complete!: (cleanup: () => Promise<void>) => void
    const pending = new Promise<() => Promise<void>>(resolve => { complete = resolve })
    const register = phase === 'tap' ? addAndroidSelectionTapListener : addAndroidSelectionContextListener
    const staleCleanup = vi.fn(async () => {})
    const currentCleanup = vi.fn(async () => {})
    vi.mocked(register).mockReturnValueOnce(pending).mockResolvedValueOnce(currentCleanup)
    const first = lifecycle.installNativeSelectionTapListener()
    await vi.waitFor(() => expect(register).toHaveBeenCalledTimes(1))
    await lifecycle.uninstallNativeSelectionTapListener()
    await lifecycle.installNativeSelectionTapListener()

    selectAllOf(root)
    vi.mocked(addAndroidSelectionTapListener).mock.calls[0][0]({ x: 5, y: 8 })
    if (phase === 'context') vi.mocked(addAndroidSelectionContextListener).mock.calls[0][0]()
    complete(staleCleanup)
    await first
    expect(staleCleanup).toHaveBeenCalledTimes(1)
    expect(finishAndroidEditorSelectionActionMode).not.toHaveBeenCalled()
    expect(onSelectionContextRequest).not.toHaveBeenCalled()
    vi.mocked(addAndroidSelectionContextListener).mock.calls.at(-1)![0]()
    expect(onSelectionContextRequest).toHaveBeenCalledTimes(1)
    await lifecycle.uninstallNativeSelectionTapListener()
    expect(currentCleanup).toHaveBeenCalledTimes(1)
  })

  it('does not select all or dismiss a new ActionMode after the original editor closes', async () => {
    vi.mocked(isAndroidSelectionControlAvailable).mockReturnValue(true)
    vi.mocked(performAndroidNativeSelectAll).mockResolvedValueOnce(false)
    const { lifecycle, fakeEditor } = createHarness()
    const select = lifecycle.runSelectionToolbarCommand('selectAll', null)
    await lifecycle.uninstallNativeSelectionTapListener()
    await select
    expect(fakeEditor.selectAll).not.toHaveBeenCalled()
    const paste = lifecycle.runSelectionToolbarCommand('paste', null)
    await lifecycle.uninstallNativeSelectionTapListener()
    await paste
    expect(finishAndroidEditorSelectionActionMode).not.toHaveBeenCalled()
  })

  it('keeps a newer selection when a copy finishes dismissing Android ActionMode', async () => {
    const { lifecycle, root } = createHarness()
    const pending = lifecycle.runSelectionToolbarCommand('copy', selectAllOf(root))
    expect(finishAndroidEditorSelectionActionMode).toHaveBeenCalledOnce()
    selectAllOf(root)
    await pending
    expect(document.getSelection()?.toString()).toBe(root.textContent)
  })

  it('does not steal focus from a new editing surface after Android clears the old selection', async () => {
    const { lifecycle, root } = createHarness()
    const pending = lifecycle.runSelectionToolbarCommand('copy', selectAllOf(root))
    const other = document.createElement('textarea')
    document.body.append(other)
    other.focus()
    document.getSelection()?.removeAllRanges()
    await pending
    expect(document.activeElement).toBe(other)
    expect(document.getSelection()?.rangeCount).toBe(0)
  })

  it('does not rewrite a surviving caret when the native menu closes', async () => {
    const { lifecycle, root, fakeEditor } = createHarness()
    lifecycle.finishSelectionToolbarOutsideTap(caretAt(root, 2))
    await flushOutsideTapDismissal()
    expect(fakeEditor.editor.selection.adoptSelection).toHaveBeenCalledTimes(1)
  })

  it('rejects stale ranges from outside the active editor', async () => {
    const { lifecycle, fakeEditor } = createHarness()
    const other = document.createElement('div')
    other.textContent = 'other document'
    document.body.append(other)
    const range = selectAllOf(other)
    await lifecycle.runSelectionToolbarCommand('cut', range)
    expect(document.execCommand).not.toHaveBeenCalled()
    expect(lifecycle.restoreEditorInsertionCaret(fakeEditor, range)).toBe(false)
    expect(document.getSelection()?.toString()).toBe(other.textContent)
  })

  it('dismisses the toolbar only for expanded selections outside it', async () => {
    const { lifecycle, root } = createHarness()
    await lifecycle.installNativeSelectionTapListener()
    const tapHandler = vi.mocked(addAndroidSelectionTapListener).mock.calls[0][0]

    // Collapsed selection: nothing to dismiss.
    document.getSelection()!.removeAllRanges()
    tapHandler({ x: 10, y: 10 })
    expect(finishAndroidEditorSelectionActionMode).not.toHaveBeenCalled()

    // Expanded selection + qualified outside tap: dismiss after the gesture
    // frame confirms that Blink did not upgrade it to a newer selection.
    selectAllOf(root)
    const caret = caretAt(root, 2)
    lifecycle.finishSelectionToolbarOutsideTap(caret)
    await flushOutsideTapDismissal()
    expect(finishAndroidEditorSelectionActionMode).toHaveBeenCalledWith(
      'selection-toolbar-outside-tap',
    )
    expect(document.getSelection()!.isCollapsed).toBe(true)
    expect(document.getSelection()!.anchorOffset).toBe(2)
  })

  it('keeps a paragraph selection that replaces the dismissal caret before finish', async () => {
    const { lifecycle, root } = createHarness()
    selectAllOf(root)

    lifecycle.finishSelectionToolbarOutsideTap(caretAt(root, 2))
    // Blink's synthetic triple-click selection lands later in the same
    // gesture, after touchend requested dismissal but before the next frame.
    selectAllOf(root)
    await flushSelectionGestureFrame()

    expect(finishAndroidEditorSelectionActionMode).not.toHaveBeenCalled()
    expect(document.getSelection()!.toString()).toBe('selected words here')
  })

  it('does not restore the old caret when ownership changes while native finish is pending', async () => {
    let resolveFinish!: (finished: boolean) => void
    vi.mocked(finishAndroidEditorSelectionActionMode).mockImplementation(
      () => new Promise(resolve => {
        resolveFinish = resolve
      }),
    )
    const { lifecycle, root } = createHarness()
    lifecycle.finishSelectionToolbarOutsideTap(caretAt(root, 2))
    await flushSelectionGestureFrame()

    selectAllOf(root)
    document.dispatchEvent(new Event('selectionchange'))
    document.getSelection()!.removeAllRanges()
    document.dispatchEvent(new Event('selectionchange'))
    resolveFinish(true)
    await flushSelectionGestureFrame()

    expect(document.getSelection()!.rangeCount).toBe(0)
  })

  it('keeps ownership watching through the frame after native finish resolves', async () => {
    let resolveFinish!: (finished: boolean) => void
    vi.mocked(finishAndroidEditorSelectionActionMode).mockImplementation(
      () => new Promise(resolve => {
        resolveFinish = resolve
      }),
    )
    const { lifecycle, root } = createHarness()
    lifecycle.finishSelectionToolbarOutsideTap(caretAt(root, 2))
    await flushSelectionGestureFrame()

    resolveFinish(true)
    await Promise.resolve()
    selectAllOf(root)
    document.dispatchEvent(new Event('selectionchange'))
    await flushSelectionGestureFrame()

    expect(document.getSelection()!.toString()).toBe('selected words here')
  })

  it('lets only the latest outside-tap dismissal finish', async () => {
    const { lifecycle, root } = createHarness()
    lifecycle.finishSelectionToolbarOutsideTap(caretAt(root, 2))
    lifecycle.finishSelectionToolbarOutsideTap(caretAt(root, 5))
    await flushOutsideTapDismissal()

    expect(finishAndroidEditorSelectionActionMode).toHaveBeenCalledTimes(1)
    expect(document.getSelection()!.anchorOffset).toBe(5)
  })

  it('keeps the selection when the tap lands on a selection-toolbar button', async () => {
    const { lifecycle, root } = createHarness()
    const toolbar = document.createElement('div')
    toolbar.dataset.testid = 'mobile-selection-toolbar'
    const button = document.createElement('button')
    toolbar.appendChild(button)
    document.body.appendChild(toolbar)
    document.elementFromPoint = vi.fn(() => button)

    await lifecycle.installNativeSelectionTapListener()
    const tapHandler = vi.mocked(addAndroidSelectionTapListener).mock.calls[0][0]
    selectAllOf(root)

    tapHandler({ x: 10, y: 10 })
    await Promise.resolve()

    // Tapping Copy/Cut/Paste/Select-All must not tear down the selection the
    // command is about to operate on.
    expect(finishAndroidEditorSelectionActionMode).not.toHaveBeenCalled()
    expect(document.getSelection()!.isCollapsed).toBe(false)
  })

  it('ignores taps while the editor screen is not active', async () => {
    const { lifecycle, root } = createHarness({ screen: 'home' })
    await lifecycle.installNativeSelectionTapListener()
    const tapHandler = vi.mocked(addAndroidSelectionTapListener).mock.calls[0][0]
    selectAllOf(root)

    tapHandler({ x: 10, y: 10 })

    expect(finishAndroidEditorSelectionActionMode).not.toHaveBeenCalled()
  })
})
