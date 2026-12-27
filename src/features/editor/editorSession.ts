import { nextTick, ref, type Ref } from 'vue'
import type { AppScreen } from '../../lib/appExitDecisions'
import { addAndroidImeVisibilityListener } from '../../lib/androidSelection'
import { installAndroidSelectionDiagnostics } from '../../lib/androidSelectionDiagnostics'
import {
  updateDocumentMarkdown,
  type MarkdownDocumentState,
} from '../../lib/documentState'
import type { AppearanceTextSettings } from '../settings/appearanceSettings'
import type { EditingSettings } from '../settings/editingSettings'
import { readEditorMarkdownSnapshot, type EditorContentSnapshot } from './editorMarkdownSnapshot'
import { resolveEditorDomNode } from './editorInlineInsert'
import { observeEditorViewport } from './caretFollow'
import type { CreateMuyaEditorOptions, MuyaEditor } from './editorRuntime'

const ENABLE_ANDROID_SELECTION_ACTION_MODE_SUPPRESSION = true
// Heavy per-event selection checkpoints are a debugging tool, not a product
// behavior: leave off unless actively diagnosing selection lifecycle issues.
const ENABLE_ANDROID_SELECTION_DIAGNOSTICS = false

const DIAGNOSTIC_INPUT_TYPES = new Set([
  'insertText', 'insertCompositionText', 'insertReplacementText', 'insertFromPaste',
  'insertParagraph', 'insertLineBreak', 'deleteContentBackward', 'deleteContentForward',
  'deleteByCut', 'historyUndo', 'historyRedo',
])

// Editor init can fail on a transient hiccup (a WebView stall, memory pressure).
// Retry once transparently before surfacing the failure UI. What a same-page
// retry can actually clear is a throw AFTER Muya's core import resolved
// (new Muya()/init): that import is cached on SUCCESS and re-runs cleanly. A
// rejected dynamic import, by contrast, is cached on FAILURE and will not
// re-resolve in this page, so it survives every in-page retry — the recovery
// panel escalates that class to a full page reload (App.vue
// retryEditorFromRecovery), never an endless in-page Retry.
const MAX_INIT_ATTEMPTS = 2
const INIT_RETRY_DELAY_MS = 250

interface EditorSessionLogger {
  debug(message: string, context?: unknown): void
  info(message: string, context?: unknown): void
  warn(message: string, context?: unknown): void
  error(message: string, context?: unknown): void
}

export interface EditorSessionOptions {
  // App-owned state the session reads and writes.
  currentScreen: Ref<AppScreen>
  documentState: Ref<MarkdownDocumentState>
  status: Ref<string>
  // Settings snapshots the editor is created with; live updates stay with the
  // App watchers that call the editorRuntime apply helpers.
  locale: Ref<string>
  appearanceTextSettings: Ref<AppearanceTextSettings>
  editingSettings: Ref<EditingSettings>
  androidInputDiagnosticsEnabled: Ref<boolean>
  // Muya runtime.
  createMuyaEditor: (options: CreateMuyaEditorOptions) => Promise<MuyaEditor | null>
  destroyMuyaEditor: (editor: MuyaEditor | null) => void
  // Editor-content handlers owned by App (status + autosave coordination).
  syncMarkdown: (nextStatus?: unknown) => void
  /**
   * While source code mode is active the textarea IS the document: every
   * snapshot consumer (autosave, share, export, lifecycle flushes) must read
   * it instead of the stale Muya tree. Returning a string overrides the
   * snapshot at this single choke point; null defers to Muya.
   */
  getMarkdownOverride?: () => string | null
  onEditorSelectionChange?: (...args: unknown[]) => void
  onEditorFocus: () => void
  onEditorBlur: () => void
  // Collaborators owned by App or sibling factories.
  ensureAndroidImageResolver: () => Promise<unknown>
  getClipboardText: () => (() => Promise<string>) | undefined
  setEditorSelectionMenuSuppression: (suppressed: boolean, reason: string) => Promise<void>
  installNativeSelectionTapListener: () => Promise<void>
  uninstallNativeSelectionTapListener: () => Promise<void>
  clearDraftSaveTimer: () => void
  clearAndroidDocumentSaveTimer: () => void
  closeEditorToolbar: () => void
  logger: EditorSessionLogger
}

export interface EditorSession {
  editorReady: Ref<boolean>
  editorFailed: Ref<boolean>
  selectedImage: Ref<HTMLElement | null>
  setEditorElement(element: HTMLElement | null): void
  getEditorElement(): HTMLElement | null
  getEditor(): MuyaEditor | null
  hasEditor(): boolean
  captureEditorSnapshot(flushPending?: boolean): EditorContentSnapshot | null
  getEditorMarkdownSnapshot(flushPending?: boolean): string
  syncDocumentFromEditor(markDirty?: boolean, flushPending?: boolean): MarkdownDocumentState
  openEditor(markdown: string, focus?: boolean): Promise<void>
  retryEditor(): Promise<void>
  destroyEditor(options?: { updateSelectionMenuSuppression?: boolean }): void
  installEditorInputDiagnostics(): void
  uninstallEditorInputDiagnostics(): void
  describeEditorInputState(): Record<string, unknown>
}

// Muya reports an empty document as a single newline; treat that as empty for
// titles, autosave, and change detection.
export function normalizeEditorMarkdown(markdown: string) {
  return markdown === '\n' ? '' : markdown
}

/**
 * Owns the Muya editor instance and its runtime lifecycle: initialization with
 * stale-init token protection, the destroy/remount cycle behind opening a
 * document, Markdown snapshots and document-state sync,
 * and the input/selection diagnostic hooks. Status text, autosave
 * scheduling, toolbar behavior, and navigation policy stay with App and are
 * reached only through the injected collaborators.
 */
export function createEditorSession(options: EditorSessionOptions): EditorSession {
  const editorElement = ref<HTMLElement | null>(null)
  const editorReady = ref(false)
  const editorFailed = ref(false)
  const selectedImage = ref<HTMLElement | null>(null)
  let lastOpenedMarkdown = ''
  let lastSnapshot: EditorContentSnapshot | null = null
  let collapsedWhitespace = ''

  let editor: MuyaEditor | null = null
  let editorInitToken = 0
  // Bumped per openEditor() call so a superseded open (or its retry loop) bails
  // instead of racing a newer one — a coarser guard than editorInitToken that
  // also survives the destroy/remount each attempt performs.
  let openGeneration = 0
  let editorSelectionDiagnosticCleanup: (() => void) | null = null
  let editorInputDiagnosticCleanup: (() => void) | null = null
  let inputSequence = 0
  let stopObservingViewport: (() => void) | undefined

  function setEditorElement(element: HTMLElement | null) {
    editorElement.value = element
  }

  function getEditorElement() {
    return editorElement.value
  }

  function getEditor() {
    return editor
  }

  function hasEditor() {
    return Boolean(editor)
  }

  function captureEditorSnapshot(flushPending = true): EditorContentSnapshot | null {
    const current = editor
    if (!current) return null

    const source = options.getMarkdownOverride?.()
    let markdown = source ?? readEditorMarkdownSnapshot(current, {
      flushPending, normalizeMarkdown: normalizeEditorMarkdown,
    })
    // A synchronous flush can dispatch changes and trigger teardown.
    if (current !== editor) return null

    // Muya can parse a whitespace-only import as one empty paragraph. Keep the
    // original text across reads, never after an edit that adds and clears text.
    if (source == null) {
      if (markdown) collapsedWhitespace = ''
      else if (!lastSnapshot || lastSnapshot.surface === 'source') {
        const input = lastSnapshot?.markdown ?? lastOpenedMarkdown
        collapsedWhitespace = input.trim() ? '' : input
      }
      markdown ||= collapsedWhitespace
    }

    let revision = lastSnapshot?.revision ?? 0
    if (lastSnapshot && markdown !== lastSnapshot.markdown) revision++
    lastSnapshot = Object.freeze({
      editorGeneration: editorInitToken,
      revision,
      surface: source != null ? 'source' : current.isReadOnly ? 'reading' : 'editing',
      markdown,
      pendingComposition: source == null && current.isComposing,
    })
    return lastSnapshot
  }

  function getEditorMarkdownSnapshot(flushPending = false) {
    return captureEditorSnapshot(flushPending)?.markdown ?? ''
  }

  function syncDocumentFromEditor(markDirty = false, flushPending = false) {
    const snapshot = captureEditorSnapshot(flushPending)
    if (!snapshot) return options.documentState.value

    options.documentState.value = updateDocumentMarkdown(options.documentState.value, snapshot.markdown, {
      markDirty,
    })
    return options.documentState.value
  }

  // One initialization attempt against the CURRENT host. Muya destructively
  // replaces the element it is handed (getContainer -> replaceWith), so a
  // failed attempt leaves that element detached — it must never be retried
  // against; openEditor remounts a fresh host between attempts. Returns whether
  // the editor came up, plainly failed, or was superseded by a newer open.
  async function initEditorAttempt(
    initialMarkdown: string,
    attempt: number,
    focus: boolean,
  ): Promise<'ready' | 'failed' | 'superseded'> {
    const element = editorElement.value
    if (!element) {
      return 'failed'
    }

    const token = ++editorInitToken
    try {
      try {
        await options.ensureAndroidImageResolver()
      } catch (error) {
        options.logger.warn('Android image resolver unavailable during editor init', error)
      }
      if (token !== editorInitToken) return 'superseded'
      const nextEditor = await options.createMuyaEditor({
        element,
        markdown: initialMarkdown,
        focus,
        onContentChange: status => {
          if (token === editorInitToken) options.syncMarkdown(status)
        },
        onJsonChange: status => {
          if (token === editorInitToken) options.syncMarkdown(status)
        },
        onSelectionChange: (...args) => {
          if (token === editorInitToken) options.onEditorSelectionChange?.(...args)
        },
        onImageSelectionChange: element => {
          if (token === editorInitToken) selectedImage.value = element
        },
        onFocus: () => {
          if (token === editorInitToken) options.onEditorFocus()
        },
        onBlur: () => {
          if (token === editorInitToken) options.onEditorBlur()
        },
        appLocale: options.locale.value,
        appearanceTextSettings: options.appearanceTextSettings.value,
        editingSettings: options.editingSettings.value,
        clipboardText: options.getClipboardText(),
        isStale: () => token !== editorInitToken || !editorElement.value,
        logger: options.logger,
      })
      if (token !== editorInitToken) {
        if (nextEditor) options.destroyMuyaEditor(nextEditor)
        return 'superseded'
      }
      if (!nextEditor) {
        await options.setEditorSelectionMenuSuppression(false, 'editor-init-stale')
        return 'superseded'
      }

      editor = nextEditor
      inputSequence = 0
      stopObservingViewport = observeEditorViewport(editor, options.logger)
      installEditorSelectionDiagnostics()
      installEditorInputDiagnostics()
      void options.installNativeSelectionTapListener()
      await options.setEditorSelectionMenuSuppression(
        ENABLE_ANDROID_SELECTION_ACTION_MODE_SUPPRESSION,
        ENABLE_ANDROID_SELECTION_ACTION_MODE_SUPPRESSION
          ? 'editor-init'
          : 'editor-init-baseline-disabled',
      )
      // The suppression call crosses the async native bridge; a destroy or a
      // newer open can invalidate this attempt while it is in flight. Re-check
      // before any ready-state side effect so a superseded or destroyed attempt
      // never announces itself ready — openEditor returns immediately on
      // 'ready', so the outer generation guard cannot catch this one.
      if (token !== editorInitToken) {
        return 'superseded'
      }
      options.syncMarkdown('Ready')
      editorFailed.value = false
      editorReady.value = true
      options.logger.info('Muya init complete', {
        characters: options.documentState.value.stats.characters,
        words: options.documentState.value.stats.words,
        lines: options.documentState.value.stats.lines,
      })
      return 'ready'
    } catch (error) {
      // A newer open or destroy superseded this attempt: leave its state alone.
      if (token !== editorInitToken) {
        return 'superseded'
      }
      options.logger.error('Muya init failed', { attempt, error })
      await options.setEditorSelectionMenuSuppression(false, 'editor-init-failed')
      return 'failed'
    }
  }

  // Mount a fresh, document-connected editor host. Because Muya replaces the
  // element it is given, every attempt — including the transparent retry — must
  // init against a newly mounted host, never the detached leftover of a failed
  // attempt. The home bounce forces EditorScreen to remount its host; the two
  // screen writes are batched within a frame, so no home flash is painted.
  async function remountEditorHost(generation: number) {
    const wasEditorOpen = options.currentScreen.value === 'editor'
    // The remount between attempts must NOT cancel its own open loop.
    destroyEditor({ updateSelectionMenuSuppression: !wasEditorOpen, preserveOpenGeneration: true })
    if (wasEditorOpen) {
      options.currentScreen.value = 'home'
      await nextTick()
      if (generation !== openGeneration) return
    }
    options.currentScreen.value = 'editor'
    await nextTick()
  }

  async function openEditor(markdown: string, focus = false) {
    const generation = ++openGeneration
    lastOpenedMarkdown = markdown
    editorFailed.value = false
    editorReady.value = false
    options.closeEditorToolbar()

    for (let attempt = 1; attempt <= MAX_INIT_ATTEMPTS; attempt++) {
      await remountEditorHost(generation)
      if (generation !== openGeneration) {
        return
      }

      const result = await initEditorAttempt(markdown, attempt, focus)
      if (result === 'ready' || result === 'superseded') {
        return
      }
      if (generation !== openGeneration) {
        return
      }

      // Transparent auto-retry once: the user only sees the loading state, and
      // the next attempt gets a fresh host from the remount above. A persistent
      // failure surfaces the recovery panel.
      if (attempt < MAX_INIT_ATTEMPTS) {
        await new Promise<void>(resolve => setTimeout(resolve, INIT_RETRY_DELAY_MS))
        if (generation !== openGeneration) {
          return
        }
      } else {
        options.status.value = 'Editor failed'
        editorFailed.value = true
      }
    }
  }

  // Re-open the document that failed to initialize. The full open() loop gives
  // the retry a freshly mounted, connected host plus its own transparent retry.
  async function retryEditor() {
    await openEditor(lastOpenedMarkdown)
  }

  function destroyEditor(
    destroyOptions: { updateSelectionMenuSuppression?: boolean; preserveOpenGeneration?: boolean } = {},
  ) {
    // External teardown (Back to home, app unmount) cancels any in-flight open
    // or transparent-retry loop, so a pending retry can never remount the editor
    // behind the user after they left. Only the internal remount between retry
    // attempts sets preserveOpenGeneration to keep its own loop alive.
    if (!destroyOptions.preserveOpenGeneration) {
      openGeneration += 1
    }
    editorInitToken += 1
    editorReady.value = false
    selectedImage.value = null
    options.clearDraftSaveTimer()
    options.clearAndroidDocumentSaveTimer()
    stopObservingViewport?.()
    stopObservingViewport = undefined
    uninstallEditorSelectionDiagnostics()
    uninstallEditorInputDiagnostics()
    void options.uninstallNativeSelectionTapListener()
    options.destroyMuyaEditor(editor)
    editor = null
    lastSnapshot = null
    collapsedWhitespace = ''
    if (destroyOptions.updateSelectionMenuSuppression !== false) {
      void options.setEditorSelectionMenuSuppression(false, 'editor-destroy')
    }
  }

  function installEditorSelectionDiagnostics() {
    uninstallEditorSelectionDiagnostics()

    if (!ENABLE_ANDROID_SELECTION_DIAGNOSTICS) {
      return
    }

    const root = resolveEditorDomNode(editor, editorElement.value)
    if (!root) {
      return
    }

    editorSelectionDiagnosticCleanup = installAndroidSelectionDiagnostics({
      root,
      getFallbackRoot: () => editorElement.value,
      logger: options.logger,
    })
  }

  function uninstallEditorSelectionDiagnostics() {
    editorSelectionDiagnosticCleanup?.()
    editorSelectionDiagnosticCleanup = null
  }

  function describeEditorInputState() {
    const selection = document.getSelection()
    const anchorNode = selection?.anchorNode ?? null
    const inside = editor?.domNode.contains(anchorNode)
    const muyaSelection = inside ? editor?.editor.selection.getSelection() : null

    return {
      generation: editorInitToken,
      sequence: ++inputSequence,
      composing: editor?.editor.isComposing ?? false,
      anchorOffset: inside ? selection?.anchorOffset : null,
      collapsed: inside ? selection?.isCollapsed : null,
      muyaSelection: muyaSelection
        ? {
            sameBlock: muyaSelection.isSelectionInSameBlock,
            anchorOffset: muyaSelection.anchor.offset,
            focusOffset: muyaSelection.focus.offset,
          }
        : null,
      hasActiveBlock: Boolean(editor?.editor.activeContentBlock),
      characters: options.documentState.value.stats.characters,
    }
  }

  function installEditorInputDiagnostics() {
    uninstallEditorInputDiagnostics()
    if (!options.androidInputDiagnosticsEnabled.value || !editor) return

    const activeEditor = editor
    const root = activeEditor.domNode
    const shell = root.parentElement
    const state = describeEditorInputState
    const { logger } = options
    // Fixed event names survive the privacy filter. Do not read key values,
    // candidate text, clipboard data or the full document to describe a step.
    const inputState = (event: Event) => {
      const { inputType } = event as InputEvent
      return {
        ...state(),
        inputType: DIAGNOSTIC_INPUT_TYPES.has(inputType) ? inputType : 'other',
        cancelable: event.cancelable,
      }
    }
    const events: Record<string, EventListener> = {
      keydown: () => logger.debug('editor keydown', state()),
      keyup: () => logger.debug('editor keyup', state()),
      beforeinput: event => logger.debug('editor beforeinput', inputState(event)),
      input: event => logger.debug('editor input', inputState(event)),
      compositionstart: () => logger.debug('editor compositionstart', state()),
      compositionupdate: () => logger.debug('editor compositionupdate', state()),
      compositionend: () => logger.debug('editor compositionend', state()),
      focusin: () => logger.debug('editor focusin', state()),
      focusout: () => logger.debug('editor focusout', state()),
    }
    const modelEvents = {
      'selection-change': () => logger.debug('editor selection changed', state()),
      'content-change': () => logger.debug('editor content changed', state()),
      'json-change': () => logger.debug('editor JSON changed', state()),
    }
    const onScroll = () => logger.debug('editor scrolled', { ...state(), scrollTop: shell?.scrollTop })
    for (const [name, listener] of Object.entries(events)) root.addEventListener(name, listener, true)
    for (const [name, listener] of Object.entries(modelEvents)) activeEditor.on(name, listener)
    shell?.addEventListener('scroll', onScroll)
    let active = true
    const ime = addAndroidImeVisibilityListener(({ visible }) => {
      if (!active) return
      if (visible) logger.debug('editor IME shown', state())
      else logger.debug('editor IME hidden', state())
    })

    editorInputDiagnosticCleanup = () => {
      active = false
      for (const [name, listener] of Object.entries(events)) root.removeEventListener(name, listener, true)
      for (const [name, listener] of Object.entries(modelEvents)) activeEditor.off(name, listener)
      shell?.removeEventListener('scroll', onScroll)
      void ime.then(remove => remove?.()).catch(() => logger.debug('IME diagnostics cleanup failed'))
    }
  }

  function uninstallEditorInputDiagnostics() {
    editorInputDiagnosticCleanup?.()
    editorInputDiagnosticCleanup = null
  }

  return {
    editorReady,
    editorFailed,
    selectedImage,
    retryEditor,
    setEditorElement,
    getEditorElement,
    getEditor,
    hasEditor,
    captureEditorSnapshot,
    getEditorMarkdownSnapshot,
    syncDocumentFromEditor,
    openEditor,
    destroyEditor,
    installEditorInputDiagnostics,
    uninstallEditorInputDiagnostics,
    describeEditorInputState,
  }
}
