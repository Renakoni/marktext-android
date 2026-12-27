import { ref, type Ref } from 'vue'
import type { IHistorySelection } from '@muyajs/core/selection/types.ts'
import type { MuyaEditor } from './editorRuntime'

// Source code mode (#180): the WYSIWYG editor steps aside for a plain
// monospace textarea holding the raw Markdown. See editorHandoff.test.ts.
//
//   enter:  markdown snapshot (pending ops flushed) + the live selection +
//           the caret as a source {line, ch} offset
//   exit:   restore the entry range directly if untouched. Otherwise use
//           replaceContent(text, entrySelection) — ONE undo boundary that
//           restores the entry document and caret — then setCursorByOffset
//           to land the WYSIWYG caret where the textarea caret ended
//
// Audit ground truths this module is built around:
// - getSelection()/getCursorOffset() read the LIVE DOM selection only; both
//   return null once the ranges are cleared, so entry state is captured at
//   toggle time and every capture tolerates null with deterministic
//   fallbacks (caret at document start, explicit null recordSelection).
// - The exit hand-back re-serializes to Muya's CANONICAL markdown (table
//   columns padded, etc.) exactly as if the same content had been typed in
//   WYSIWYG — semantic fidelity, not byte fidelity to keystrokes.

/** One end of a source selection in CodeMirror-style {line, ch} coordinates. */
export interface SourceIndexPosition {
  line: number
  ch: number
}

export interface SourceModeEditor extends Pick<MuyaEditor,
  'finishEditing' | 'getCursorOffset' | 'setCursor' | 'setCursorByOffset'
> {
  getSelection(): IHistorySelection | null
  replaceContent(content: string, recordSelection?: IHistorySelection | null): boolean
}

export interface SourceCaretRange {
  start: number
  end: number
}

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max)
}

/** Absolute string offset for a {line, ch} position, clamped into the text. */
export function indexPositionToOffset(text: string, position: SourceIndexPosition): number {
  const lines = text.split('\n')
  const line = clamp(Math.trunc(position.line) || 0, 0, lines.length - 1)

  let offset = 0
  for (let index = 0; index < line; index++) {
    offset += lines[index].length + 1
  }

  return offset + clamp(Math.trunc(position.ch) || 0, 0, lines[line].length)
}

/** {line, ch} position for an absolute string offset, clamped into the text. */
export function offsetToIndexPosition(text: string, offset: number): SourceIndexPosition {
  const clamped = clamp(Math.trunc(offset) || 0, 0, text.length)

  let line = 0
  let lineStart = 0
  for (let index = 0; index < clamped; index++) {
    if (text[index] === '\n') {
      line++
      lineStart = index + 1
    }
  }

  return { line, ch: clamped - lineStart }
}

interface SourceModeControllerOptions {
  getEditor: () => SourceModeEditor | null
  /** Read after finishEditing commits the DOM and flushes batched ops. */
  getMarkdownSnapshot: (flushPending?: boolean) => string
  /**
   * Ran after every content change the mode owns (textarea input, and the
   * exit hand-back when it changed the document) — the same pipeline WYSIWYG
   * edits drive: document-state sync, status, autosave scheduling.
   */
  onDocumentEdited: () => void
  logger: {
    info(message: string, context?: unknown): void
    warn(message: string, context?: unknown): void
  }
}

export interface SourceModeController {
  active: Ref<boolean>
  text: Ref<string>
  /** Textarea caret offset to apply when the view mounts (entry hand-off). */
  entryCaretOffset: Ref<number>
  enter(): boolean
  /** Hand the text back to Muya. `caret` null falls back to the last known caret. */
  exit(caret: SourceCaretRange | null): void
  /** Textarea input: keep the text and last caret, drive the edit pipeline. */
  updateText(next: string, caret: SourceCaretRange | null): void
  /** Drop the mode without a hand-back (editor teardown; state already synced). */
  reset(): void
  /** Snapshot override while active: the textarea IS the document. */
  activeText(): string | null
}

export function createSourceModeController(
  options: SourceModeControllerOptions,
): SourceModeController {
  const active = ref(false)
  const text = ref('')
  const entryCaretOffset = ref(0)

  let owner: SourceModeEditor | null = null
  let entryText: string | null = null
  let entrySelection: IHistorySelection | null = null
  let lastCaret: SourceCaretRange | null = null

  function enter(): boolean {
    if (active.value) {
      return true
    }

    const editor = options.getEditor()
    if (!editor) {
      options.logger.warn('source mode entry refused: no editor')
      return false
    }

    // A normal autosave flush must leave an active IME alone. Here the
    // textarea is about to take over, possibly before compositionend.
    editor.finishEditing()
    const markdown = options.getMarkdownSnapshot()
    owner = editor
    entryText = markdown

    // Live-DOM-only APIs: both may be null (cleared ranges); fall back to a
    // caret at the document start and record no selection on the boundary.
    const selection = editor.getSelection()
    entrySelection = selection && {
      ...selection,
      anchor: { path: selection.anchor.path, offset: selection.anchor.offset },
      focus: { path: selection.focus.path, offset: selection.focus.offset },
    }
    const offsetCursor = editor.getCursorOffset()
    const focus = offsetCursor?.focus ?? offsetCursor?.anchor ?? null
    entryCaretOffset.value = focus ? indexPositionToOffset(markdown, focus) : 0

    text.value = markdown
    lastCaret = { start: entryCaretOffset.value, end: entryCaretOffset.value }
    active.value = true
    options.logger.info('source mode entered', {
      characters: markdown.length,
      caret: entryCaretOffset.value,
      hasSelection: entrySelection != null,
    })
    return true
  }

  function exit(caret: SourceCaretRange | null): void {
    if (!active.value) {
      return
    }

    const editor = options.getEditor()
    const nextText = text.value
    const exitCaret = caret ?? lastCaret

    if (!editor || editor !== owner) {
      // Teardown race: the document state was already synced from the
      // textarea on every input, so nothing is lost.
      options.logger.warn('source mode exit after editor teardown')
      active.value = false
      clearEntryState()
      return
    }

    // One undo boundary; the ENTRY selection is recorded explicitly because
    // the live DOM selection points at the (now unmounting) textarea.
    // Keep the textarea authoritative until Muya accepts the edit. Otherwise
    // an exception would expose the old tree to the next autosave.
    const changed = nextText !== entryText
    try {
      // Re-parsing an untouched serialization can change the block tree.
      // Restore the original range directly, without rebuilding or recording it.
      if (!changed && entrySelection) {
        const { anchor, focus } = entrySelection
        editor.setCursor({ anchor, focus, anchorPath: anchor.path, focusPath: focus.path })
      }
      if (changed) {
        editor.replaceContent(nextText, entrySelection)
      }
      if (changed && exitCaret) {
        // The caret coordinates are expressed against the RAW textarea text,
        // but the document is now the CANONICAL re-serialization — hand the
        // raw text along so the engine injects its position sentinels into
        // what the user actually saw (audited: both parse to the same state,
        // so the located block + offset are valid in the canonical tree).
        // The engine's own contract already snaps a syntax-boundary caret to
        // the nearest editable position at or before it; if even that fails,
        // the DETERMINISTIC fallback is the document start — never a silent
        // caret loss.
        const restored = editor.setCursorByOffset(
          {
            anchor: offsetToIndexPosition(nextText, exitCaret.start),
            focus: offsetToIndexPosition(nextText, exitCaret.end),
          },
          nextText,
        )
        if (!restored) {
          const snappedToStart = editor.setCursorByOffset(
            {
              anchor: { line: 0, ch: 0 },
              focus: { line: 0, ch: 0 },
            },
            nextText,
          )
          options.logger.warn('source mode exit caret snapped to document start', {
            exitCaret,
            snappedToStart,
          })
        }
      }
    } catch (error) {
      // The tree may already have accepted the replacement before a failed
      // caret restore. Even a retry with the original text must reconcile it.
      entryText = null
      options.logger.warn('source mode exit failed; keeping source text', { error })
      return
    }
    active.value = false

    if (changed) {
      options.onDocumentEdited()
    }

    options.logger.info('source mode exited', { changed })
    clearEntryState()
  }

  function updateText(next: string, caret: SourceCaretRange | null): void {
    if (!active.value || owner !== options.getEditor()) {
      return
    }

    text.value = next
    if (caret) {
      lastCaret = caret
    }
    options.onDocumentEdited()
  }

  function reset(): void {
    if (!active.value) {
      return
    }

    active.value = false
    clearEntryState()
    options.logger.info('source mode reset (editor teardown)')
  }

  function clearEntryState(): void {
    owner = null
    entryText = null
    entrySelection = null
    lastCaret = null
    entryCaretOffset.value = 0
  }

  function activeText(): string | null {
    return active.value && owner === options.getEditor() ? text.value : null
  }

  return { active, text, entryCaretOffset, enter, exit, updateText, reset, activeText }
}
