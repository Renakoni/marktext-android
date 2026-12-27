import type { Ref } from 'vue'
import { copyTextToClipboard } from '../../lib/clipboard'
import type { MuyaEditor } from './editorRuntime'
import { captureSelectionWithin, resolveEditorDomNode } from './editorInlineInsert'
import { caretRangeAtPoint, type SelectionToolbarCommandId } from './selectionToolbar'
import {
  addAndroidSelectionContextListener,
  addAndroidSelectionTapListener,
  finishAndroidEditorSelectionActionMode,
  isAndroidSelectionControlAvailable,
  performAndroidNativeSelectAll,
  setAndroidEditorSelectionMenuSuppressed,
  writeAndroidClipboardText,
  type AndroidSelectionTapEvent,
} from '../../lib/androidSelection'

interface SelectionLogger {
  debug(message: string, context?: unknown): void
  warn(message: string, context?: unknown): void
}

export interface EditorSelectionLifecycleOptions {
  currentScreen: Ref<string>
  editorReady: Ref<boolean>
  androidInputDiagnosticsEnabled: Ref<boolean>
  getEditor: () => MuyaEditor | null
  getEditorElement: () => HTMLElement | null
  describeEditorInputState: () => Record<string, unknown>
  /**
   * The suppressed native floating ActionMode started — the moment Android
   * would have shown its own clipboard menu (long-press selection,
   * double-tap word select, insertion-caret menu).
   */
  onSelectionContextRequest?: () => void
  onCopyResult?: (written: boolean) => void
  logger: SelectionLogger
}

export interface EditorSelectionLifecycle {
  captureEditorSelection(): Range | null
  restoreEditorSelectionRange(activeEditor: MuyaEditor, restoreRange: Range | null): boolean
  restoreEditorInsertionCaret(activeEditor: MuyaEditor, range: Range | null): boolean
  finishSelectionToolbarOutsideTap(caretRange: Range | null): void
  runSelectionToolbarCommand(
    commandId: SelectionToolbarCommandId,
    restoreRange: Range | null,
  ): Promise<void>
  setEditorSelectionMenuSuppression(suppressed: boolean, reason: string): Promise<void>
  installNativeSelectionTapListener(): Promise<void>
  uninstallNativeSelectionTapListener(): Promise<void>
}

/**
 * Owns the editor selection lifecycle on Android: DOM range capture/restore
 * kept in sync with Muya's selection model, the selection-toolbar command
 * sequencing (clipboard bridging, caret placement, ActionMode dismissal), the
 * ActionMode menu suppression bridge, and the native selection-tap listener
 * used to dismiss the selection toolbar. Muya internals and the toolbar UI
 * are untouched.
 */
export function createEditorSelectionLifecycle(
  options: EditorSelectionLifecycleOptions,
): EditorSelectionLifecycle {
  const nativeCleanups: Array<() => Promise<void>> = []
  let listenerGeneration = 0
  let gestureGeneration = 0
  let stopWatchingSelection: (() => void) | null = null

  function currentEditor() {
    if (options.currentScreen.value !== 'editor' || !options.editorReady.value) return null
    const editor = options.getEditor()
    // Source mode keeps Muya mounted behind a hidden shell.
    return editor?.domNode.checkVisibility?.() === false ? null : editor
  }

  function ownsRange(editor: MuyaEditor, range: Range) {
    return editor === currentEditor() && editor.domNode.contains(range.commonAncestorContainer)
  }

  function beginGesture() {
    stopWatchingSelection?.()
    return ++gestureGeneration
  }

  function captureEditorSelection() {
    return captureSelectionWithin(
      resolveEditorDomNode(options.getEditor(), options.getEditorElement()),
    )
  }

  // The Android tap that presses a toolbar button can collapse the selection
  // before the command handler runs; put the captured selection back so the
  // clipboard commands still have a range to operate on.
  function restoreEditorSelectionIfCollapsed(restoreRange: Range | null) {
    if (!restoreRange || restoreRange.collapsed) {
      return
    }

    const selection = document.getSelection()
    if (!selection || (selection.rangeCount > 0 && !selection.isCollapsed)) {
      return
    }

    try {
      selection.removeAllRanges()
      selection.addRange(restoreRange)
    } catch (error) {
      options.logger.debug('selection restore skipped', { error })
    }
  }

  function restoreEditorSelectionRange(activeEditor: MuyaEditor, restoreRange: Range | null) {
    if (!restoreRange || restoreRange.collapsed || !ownsRange(activeEditor, restoreRange)) {
      return false
    }

    const selection = document.getSelection()
    if (!selection) {
      return false
    }

    try {
      if (!liveSelectionMatchesRange(restoreRange)) {
        selection.removeAllRanges()
        selection.addRange(restoreRange.cloneRange())
      }
      syncMuyaSelectionFromDom(activeEditor)
      return true
    } catch (error) {
      options.logger.debug('selection range restore skipped', { error })
      return false
    }
  }

  function getCurrentSelectionRangeClone() {
    const selection = document.getSelection()
    if (!selection || selection.rangeCount === 0) {
      return null
    }

    try {
      return selection.getRangeAt(0).cloneRange()
    } catch {
      return null
    }
  }

  function liveSelectionMatchesRange(expected: Range) {
    const selection = document.getSelection()
    if (!selection || selection.rangeCount !== 1) {
      return false
    }

    try {
      const live = selection.getRangeAt(0)
      return (
        live.startContainer === expected.startContainer &&
        live.startOffset === expected.startOffset &&
        live.endContainer === expected.endContainer &&
        live.endOffset === expected.endOffset
      )
    } catch {
      return false
    }
  }

  function waitForSelectionGestureToSettle() {
    return new Promise<void>(resolve => window.requestAnimationFrame(() => resolve()))
  }

  function focusEditorDomNode(activeEditor: MuyaEditor) {
    try {
      activeEditor.domNode.focus({ preventScroll: true })
    } catch {
      activeEditor.domNode.focus()
    }
  }

  function syncMuyaSelectionFromDom(activeEditor: MuyaEditor) {
    const selectionController = activeEditor.editor.selection
    const liveSelection = selectionController.getSelection()
    if (!liveSelection) {
      return false
    }

    // Replacing an identical native range drops Chromium's selection handles.
    selectionController.adoptSelection(liveSelection.anchor, liveSelection.focus, 'user-pointer')
    activeEditor.editor.activeContentBlock = liveSelection.focus.block
    return true
  }

  function restoreCollapsedEditorRange(activeEditor: MuyaEditor, range: Range | null) {
    if (!range || !range.collapsed || !ownsRange(activeEditor, range)) {
      return false
    }

    const selection = document.getSelection()
    if (!selection) {
      return false
    }

    try {
      selection.removeAllRanges()
      selection.addRange(range.cloneRange())
      focusEditorDomNode(activeEditor)
      syncMuyaSelectionFromDom(activeEditor)
      return true
    } catch (error) {
      options.logger.debug('collapsed selection restore skipped', { error })
      return false
    }
  }

  function collapseEditorSelectionToRangeEdge(
    activeEditor: MuyaEditor,
    range: Range | null,
    edge: 'start' | 'end',
  ) {
    if (!range || !ownsRange(activeEditor, range)) {
      return false
    }

    const selection = document.getSelection()
    if (!selection) {
      return false
    }

    try {
      const collapsedRange = range.cloneRange()
      collapsedRange.collapse(edge === 'start')
      selection.removeAllRanges()
      selection.addRange(collapsedRange)
      focusEditorDomNode(activeEditor)
      syncMuyaSelectionFromDom(activeEditor)
      return true
    } catch (error) {
      options.logger.debug('selection collapse skipped', { edge, error })
      return false
    }
  }

  // Restore the insertion point captured before a sheet took the focus: a
  // caret restores in place; an expanded selection collapses to its end so a
  // block insert lands after the selected content instead of replacing it.
  function restoreEditorInsertionCaret(activeEditor: MuyaEditor, range: Range | null) {
    if (!range) {
      return false
    }

    return range.collapsed
      ? restoreCollapsedEditorRange(activeEditor, range)
      : collapseEditorSelectionToRangeEdge(activeEditor, range, 'end')
  }

  function clearEditorSelectionIfStillExpanded(activeEditor: MuyaEditor) {
    const selection = document.getSelection()
    if (selection && selection.rangeCount > 0 && !selection.isCollapsed) {
      selection.removeAllRanges()
      activeEditor.editor.selection.clear()
    }
  }

  async function finishEditorSelectionActionMode(reason: string) {
    const finished = await finishAndroidEditorSelectionActionMode(reason)
    if (finished) {
      options.logger.debug('Android editor selection action mode finished', { reason })
    }
    return finished
  }

  async function finishEditorSelectionActionModeAndRestoreCaret(
    reason: string,
    activeEditor: MuyaEditor,
    caret: Range | null,
    generation: number,
  ) {
    if (generation !== gestureGeneration || activeEditor !== currentEditor()) return
    if (!caret || !caret.collapsed || !ownsRange(activeEditor, caret)) {
      await finishEditorSelectionActionMode(reason)
      return
    }

    // A native finish can clear the DOM selection on the following frame.
    // A different caret or range at any point belongs to a newer interaction,
    // even when Blink then clears it too (#205).
    const initialFocus = document.activeElement
    let superseded = false
    const watch = () => {
      if (document.getSelection()?.rangeCount && !liveSelectionMatchesRange(caret)) {
        superseded = true
      }
    }
    const stop = () => {
      document.removeEventListener('selectionchange', watch)
      if (stopWatchingSelection === stop) stopWatchingSelection = null
    }
    document.addEventListener('selectionchange', watch)
    stopWatchingSelection = stop
    try {
      if (!(await finishEditorSelectionActionMode(reason))) return
      watch()
      await waitForSelectionGestureToSettle()
      watch()
      if (
        !superseded && generation === gestureGeneration &&
        !document.getSelection()?.rangeCount && !activeEditor.editor.isComposing &&
        (document.activeElement === initialFocus || document.activeElement === document.body)
      ) {
        restoreCollapsedEditorRange(activeEditor, caret)
      }
    } finally {
      stop()
    }
  }

  function finishSelectionToolbarOutsideTap(caretRange: Range | null) {
    const activeEditor = currentEditor()
    if (!activeEditor) return
    const generation = beginGesture()
    if (!caretRange || !restoreCollapsedEditorRange(activeEditor, caretRange)) {
      void finishEditorSelectionActionMode('selection-toolbar-outside-tap')
      return
    }

    // Let Blink upgrade a quick third tap to a paragraph selection first.
    void waitForSelectionGestureToSettle().then(() => {
      if (liveSelectionMatchesRange(caretRange)) {
        return finishEditorSelectionActionModeAndRestoreCaret(
          'selection-toolbar-outside-tap', activeEditor, caretRange, generation,
        )
      }
    })
  }

  function getSelectionTextFallback(range: Range | null) {
    const rangeText = range?.toString() ?? ''
    if (rangeText.length > 0) {
      return rangeText
    }

    return document.getSelection()?.toString() ?? ''
  }

  async function runSelectionToolbarCommand(
    commandId: SelectionToolbarCommandId,
    restoreRange: Range | null,
  ) {
    const activeEditor = currentEditor()
    const mutating = commandId === 'cut' || commandId === 'paste'
    if (!activeEditor || (mutating && activeEditor.isReadOnly)) return
    const generation = beginGesture()
    const isCurrent = () =>
      generation === gestureGeneration && activeEditor === currentEditor() &&
      !(mutating && activeEditor.isReadOnly)

    try {
      const rangeBeforeCommand = restoreRange?.cloneRange() ?? getCurrentSelectionRangeClone()
      if (
        rangeBeforeCommand && !ownsRange(activeEditor, rangeBeforeCommand) &&
        (restoreRange || !activeEditor.editor.selection.image)
      ) return
      if (options.androidInputDiagnosticsEnabled.value) {
        options.logger.debug('selection command state', {
          commandId,
          phase: 'before',
          rangeCollapsed: rangeBeforeCommand?.collapsed ?? null,
          ...options.describeEditorInputState(),
        })
      }
      if (commandId === 'copy' || commandId === 'cut') {
        const reportCopy = (written: boolean) => {
          if (commandId === 'copy' && isCurrent()) options.onCopyResult?.(written)
        }
        // Image selection lives in Muya, without a corresponding DOM text range.
        // Restoring the old caret first would clear the selected image.
        const { selection, clipboard } = activeEditor.editor
        const image = selection.image
        if (image && !restoreRange) {
          const { block, token } = image
          const imageIsCurrent = () =>
            selection.image === image &&
            !!block.domNode &&
            activeEditor.domNode.contains(block.domNode) &&
            block.text.slice(token.range.start, token.range.end) === token.raw
          if (!imageIsCurrent() || !token.raw) return
          const payload = clipboard.getClipboardData()
          const written = isAndroidSelectionControlAvailable()
            ? await writeAndroidClipboardText(payload.text, token.attrs.src)
            : await copyTextToClipboard(payload.text)
          if (!isCurrent() || !imageIsCurrent()) return
          reportCopy(written)
          if (written) {
            if (commandId === 'cut') clipboard.cutSelectionToClipboardData(payload)
            else selection.clearImage()
          }
          return
        }

        const restoredRange = restoreEditorSelectionRange(activeEditor, rangeBeforeCommand)
        if (!restoredRange) {
          restoreEditorSelectionIfCollapsed(restoreRange)
        }

        if (isAndroidSelectionControlAvailable()) {
          // Deterministic Android path: serialize the selection with Muya's own
          // clipboard pipeline and write it through the native clipboard bridge.
          // This avoids depending on execCommand + ClipboardEvent behavior in
          // OEM WebViews, which cannot be debugged remotely.
          const fallbackSelectionText = getSelectionTextFallback(rangeBeforeCommand)
          const payload = activeEditor.editor.clipboard.getClipboardData()
          const clipboardText = payload.text || fallbackSelectionText
          if (!clipboardText) {
            reportCopy(false)
            options.logger.warn('selection clipboard payload empty, command skipped', {
              commandId,
              hadRestoreRange: Boolean(rangeBeforeCommand),
            })
            return
          }

          const written = await writeAndroidClipboardText(clipboardText)
          reportCopy(written)
          if (!written) {
            options.logger.warn('android clipboard write failed', { commandId })
            return
          }
          // The bridge is asynchronous. A live Range can also change its text
          // while retaining the same endpoints.
          if (
            !isCurrent() ||
            !rangeBeforeCommand ||
            !liveSelectionMatchesRange(rangeBeforeCommand) ||
            rangeBeforeCommand.toString() !== fallbackSelectionText
          ) {
            return
          }
          if (commandId === 'cut') {
            activeEditor.editor.clipboard.cutSelectionToClipboardData(payload)
          }
        } else {
          // Web path: execCommand routes through Muya's document-level copy/cut
          // handlers, which own Markdown serialization and history-safe deletion.
          const executed = document.execCommand(commandId)
          if (executed) {
            reportCopy(true)
          } else {
            const selectionText = document.getSelection()?.toString() ?? ''
            const written
              = selectionText.length > 0 && (await writeAndroidClipboardText(selectionText))
            if (!isCurrent() || !rangeBeforeCommand || !liveSelectionMatchesRange(rangeBeforeCommand)) return
            reportCopy(written)
            if (commandId === 'cut' && written) {
              activeEditor.editor.clipboard.cutHandler()
            }
            options.logger.warn('selection execCommand rejected, used clipboard fallback', {
              commandId,
              written,
            })
          }
        }

        if (commandId === 'copy') {
          collapseEditorSelectionToRangeEdge(activeEditor, rangeBeforeCommand, 'end')
        } else if (!document.getSelection()?.isCollapsed) {
          const collapsed = collapseEditorSelectionToRangeEdge(
            activeEditor,
            rangeBeforeCommand,
            'start',
          )
          if (!collapsed) {
            clearEditorSelectionIfStillExpanded(activeEditor)
          }
        }
        await finishEditorSelectionActionModeAndRestoreCaret(
          `selection-toolbar-${commandId}`,
          activeEditor,
          getCurrentSelectionRangeClone(),
          generation,
        )
      } else if (commandId === 'paste') {
        const restored = restoreEditorSelectionRange(activeEditor, restoreRange)
        if (!restored) {
          // Long-press caret paste: no expanded range to restore. Adopt the
          // live collapsed DOM caret into Muya's selection model so the
          // paste lands at the long-pressed position instead of a stale
          // cached selection.
          syncMuyaSelectionFromDom(activeEditor)
        }
        await activeEditor.editor.clipboard.pasteFromClipboard()
        if (!isCurrent()) return
        await finishEditorSelectionActionModeAndRestoreCaret(
          'selection-toolbar-paste',
          activeEditor,
          getCurrentSelectionRangeClone(),
          generation,
        )
      } else {
        // Prefer the native select-all: it keeps Chromium's touch-selection
        // session (and its drag handles) alive. Muya's JS select-all replaces
        // the range programmatically, which never shows handles on Android.
        const nativeSelectAll
          = isAndroidSelectionControlAvailable()
            && (await performAndroidNativeSelectAll('selection-toolbar'))
        if (!nativeSelectAll && isCurrent()) {
          activeEditor.selectAll()
        }
      }

      options.logger.debug('selection toolbar command handled', { commandId })
    } catch (error) {
      options.logger.warn('selection toolbar command failed', { commandId, error })
    }
  }

  async function setEditorSelectionMenuSuppression(suppressed: boolean, reason: string) {
    try {
      const state = await setAndroidEditorSelectionMenuSuppressed(suppressed, reason)
      if (state.native) {
        options.logger.debug('Android editor selection menu suppression updated', state)
      }
    } catch (error) {
      options.logger.warn('Android editor selection menu suppression update failed', error)
    }
  }

  function handleNativeSelectionTap(event: AndroidSelectionTapEvent) {
    const editor = currentEditor()
    if (!editor) return
    const range = captureSelectionWithin(editor.domNode)
    if (!range || range.collapsed) return

    const hitElement = document.elementFromPoint(event.x, event.y)
    if (hitElement?.closest('[data-testid="mobile-selection-toolbar"]')) {
      return
    }

    const caret = caretRangeAtPoint(event.x, event.y)
    options.logger.debug('native selection tap dismissal', {
      x: Math.round(event.x),
      y: Math.round(event.y),
      hasCaret: Boolean(caret),
    })
    finishSelectionToolbarOutsideTap(caret)
  }

  function handleNativeSelectionContextRequest() {
    if (!currentEditor()) return
    if (options.androidInputDiagnosticsEnabled.value) {
      options.logger.debug('editor selection menu requested', options.describeEditorInputState())
    }
    options.onSelectionContextRequest?.()
  }

  async function removeNativeListener(cleanup: () => Promise<void>) {
    try {
      await cleanup()
    } catch (error) {
      options.logger.debug('native selection listener cleanup failed', { error })
    }
  }

  async function installNativeSelectionTapListener() {
    const previous = uninstallNativeSelectionTapListener()
    const generation = listenerGeneration
    const editor = options.getEditor()
    const isCurrent = () => generation === listenerGeneration && options.getEditor() === editor
    await previous
    if (!editor || !isCurrent()) return

    // Capacitor may deliver an event before registration resolves, or queue
    // one after remove(). Bind both callbacks and handles to this install.
    async function retain(registration: Promise<(() => Promise<void>) | null>) {
      const cleanup = await registration
      if (!cleanup) return
      if (isCurrent()) nativeCleanups.push(cleanup)
      else await removeNativeListener(cleanup)
    }
    await Promise.all([
      retain(addAndroidSelectionTapListener(event => {
        if (isCurrent()) handleNativeSelectionTap(event)
      })),
      options.onSelectionContextRequest && retain(addAndroidSelectionContextListener(() => {
        if (isCurrent()) handleNativeSelectionContextRequest()
      })),
    ])
  }

  async function uninstallNativeSelectionTapListener() {
    listenerGeneration += 1
    beginGesture()
    await Promise.all(nativeCleanups.splice(0).map(removeNativeListener))
  }

  return {
    captureEditorSelection,
    restoreEditorSelectionRange,
    restoreEditorInsertionCaret,
    finishSelectionToolbarOutsideTap,
    runSelectionToolbarCommand,
    setEditorSelectionMenuSuppression,
    installNativeSelectionTapListener,
    uninstallNativeSelectionTapListener,
  }
}
