import { getEditorViewport } from './editorViewport'

// Keeps the caret visible after Muya-driven edits (Enter, undo/redo, toolbar
// commands). The WebView scrolls the caret into view on its own only for
// native contenteditable input; structural edits rebuild DOM and re-apply the
// selection programmatically, which never triggers that native follow, so a
// caret at the bottom edge silently leaves the viewport. Muya deliberately
// leaves scroll-follow to its shell — its `selection-change` event carries a
// viewport-relative caret rect (`cursorCoords`) for exactly this purpose, and
// desktop MarkText implements the same follow there (upstream #628/#3329).
//
// Android constraints this module adds over the desktop handler:
// - container-relative math (the scroll container sits below the app header);
// - collapsed carets only, so native selection-handle drags are untouched;
// - only while the editor owns focus, so editor init and resume-position
//   restores never fight over scrollTop;
// - pointer-placed carets move only when actually clipped, while structural
//   edits keep the desktop comfort band;
// - margins clamped for short viewports (landscape plus soft keyboard).

interface CaretFollowEditor {
  domNode: HTMLElement
  isReadOnly?: boolean
  editor?: { isComposing: boolean }
  getCaretRect?(): DOMRect | null
}

interface CaretFollowLogger {
  debug(message: string, context?: Record<string, unknown>): void
}

export interface CreateCaretFollowOptions {
  getEditor: () => CaretFollowEditor | null
  logger?: CaretFollowLogger
}

// Desktop keeps the caret at least 100px clear of the container edges.
const CARET_FOLLOW_MARGIN_PX = 100
const POINTER_CARET_MARGIN_PX = 16

export interface CaretFollowInput {
  caretTop: number
  caretBottom: number
  containerTop: number
  containerHeight: number
  margin?: number
  activationMargin?: number
}

/**
 * How far the container must scroll (positive = down) so the caret sits inside
 * the comfortable band. Zero when the caret is already within it.
 */
export function computeCaretFollowScrollDelta({
  caretTop,
  caretBottom,
  containerTop,
  containerHeight,
  margin: requestedMargin = CARET_FOLLOW_MARGIN_PX,
  activationMargin: requestedActivationMargin = requestedMargin,
}: CaretFollowInput): number {
  if (containerHeight <= 0) {
    return 0
  }

  // On a short visible area (landscape with the soft keyboard up) the fixed
  // desktop margins would overlap; keep the band at least half the viewport.
  const margin = Math.min(requestedMargin, Math.floor(containerHeight / 4))
  const activationMargin = Math.min(
    requestedActivationMargin,
    Math.floor(containerHeight / 4),
  )
  const top = caretTop - containerTop
  const bottom = caretBottom - containerTop

  if (bottom > containerHeight - activationMargin) {
    return bottom - (containerHeight - margin)
  }

  if (top < activationMargin) {
    return top - margin
  }

  return 0
}

interface SelectionChangePayload {
  source?: 'programmatic' | 'user-pointer'
  isCollapsed?: boolean
  cursorCoords?: { top: number; bottom: number } | null
}

function followCaret(
  editor: CaretFollowEditor,
  payload: SelectionChangePayload,
  logger?: CaretFollowLogger,
  beforeResize?: ReturnType<typeof getEditorViewport>,
) {
  const container = editor.domNode.parentElement
  if (!container || editor.isReadOnly || editor.editor?.isComposing || !payload.isCollapsed) return
  const active = document.activeElement
  if (!(active instanceof HTMLElement) || !editor.domNode.contains(active)) return
  // A task toggle can leave the last text selection far outside the viewport.
  if (active instanceof HTMLInputElement && active.type === 'checkbox') return

  const selection = document.getSelection()
  if (selection?.rangeCount && (!selection.isCollapsed || !editor.domNode.contains(selection.anchorNode))) return

  const rect = payload.cursorCoords ?? editor.getCaretRect?.()
  if (!rect) return
  // A caret already outside the old viewport means the user scrolled away.
  // Only a fresh edit or pointer placement can resume following it.
  if (beforeResize && (
    rect.bottom <= beforeResize.top || rect.top >= beforeResize.top + beforeResize.height
  )) return

  const viewport = getEditorViewport(container)
  const pointerPlaced = payload.source === 'user-pointer'
  const revealOnly = pointerPlaced || beforeResize
  const delta = computeCaretFollowScrollDelta({
    caretTop: rect.top,
    caretBottom: rect.bottom,
    containerTop: viewport.top,
    containerHeight: viewport.height,
    margin: revealOnly ? POINTER_CARET_MARGIN_PX : CARET_FOLLOW_MARGIN_PX,
    activationMargin: revealOnly ? 0 : CARET_FOLLOW_MARGIN_PX,
  })
  if (!delta) return

  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
  if (pointerPlaced && !reducedMotion) {
    container.scrollBy({ top: delta, behavior: 'smooth' })
  } else {
    container.scrollTop += delta
  }
  logger?.debug('caret follow scrolled', {
    delta,
    source: beforeResize ? 'resize' : payload.source ?? 'programmatic',
  })
}

export function createCaretFollow(options: CreateCaretFollowOptions) {
  function onEditorSelectionChange(...args: unknown[]) {
    const editor = options.getEditor()
    const payload = args[0] as SelectionChangePayload | undefined
    if (editor && payload) followCaret(editor, payload, options.logger)
  }

  return { onEditorSelectionChange }
}

// A toolbar or the IME can cover the caret without changing the selection.
// Observe size only. Ordinary scrolling and viewport growth never recenter it.
export function observeEditorViewport(editor: CaretFollowEditor, logger: CaretFollowLogger) {
  const container = editor.domNode.parentElement
  if (!container) return
  let previous = getEditorViewport(container)
  const onResize = () => {
    const next = getEditorViewport(container)
    // The IME and the toolbar can resize in separate frames during rotation.
    // Keep the last usable viewport for the manual-scroll check.
    if (!next.height) return
    if (next.height < previous.height) {
      followCaret(editor, { isCollapsed: true }, logger, previous)
    }
    previous = next
  }
  const observer = new ResizeObserver(onResize)
  observer.observe(container)
  const visual = window.visualViewport
  visual?.addEventListener('resize', onResize)
  return () => {
    observer.disconnect()
    visual?.removeEventListener('resize', onResize)
  }
}
