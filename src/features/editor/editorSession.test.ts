// @vitest-environment happy-dom

import { describe, expect, it, vi } from 'vitest'
import { ref, watch } from 'vue'
import { createEditorSession, normalizeEditorMarkdown } from './editorSession'
import type { CreateMuyaEditorOptions, MuyaEditor } from './editorRuntime'
import type { AppScreen } from '../../lib/appExitDecisions'
import { createUntitledDocument } from '../../lib/documentState'
import type { AppearanceTextSettings } from '../settings/appearanceSettings'
import type { EditingSettings } from '../settings/editingSettings'

function createFakeMuyaEditor(markdown: string) {
  const domNode = document.createElement('div')
  const events = new EventTarget()
  document.body.appendChild(domNode)
  return {
    markdown,
    domNode,
    isComposing: false,
    flush: vi.fn(),
    focus: vi.fn(),
    events,
    on: events.addEventListener.bind(events),
    off: events.removeEventListener.bind(events),
    getMarkdown() {
      return this.markdown
    },
    editor: {
      selection: { getSelection: vi.fn(() => null) },
      activeContentBlock: null,
    },
  }
}

type FakeMuyaEditor = ReturnType<typeof createFakeMuyaEditor>

function createHarness(overrides: {
  screen?: AppScreen
  diagnosticsEnabled?: boolean
  createMuyaEditor?: (options: CreateMuyaEditorOptions) => Promise<MuyaEditor | null>
  remountHostOnOpen?: boolean
  getMarkdownOverride?: () => string | null
} = {}) {
  document.body.innerHTML = ''
  const currentScreen = ref<AppScreen>(overrides.screen ?? 'home')
  const documentState = ref(createUntitledDocument())
  const status = ref('Ready')
  const androidInputDiagnosticsEnabled = ref(overrides.diagnosticsEnabled ?? false)
  const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
  const createdEditors: FakeMuyaEditor[] = []
  const createCalls: CreateMuyaEditorOptions[] = []

  const createMuyaEditor = vi.fn(async (options: CreateMuyaEditorOptions) => {
    createCalls.push(options)
    if (overrides.createMuyaEditor) {
      return overrides.createMuyaEditor(options)
    }
    if (options.isStale?.()) {
      return null
    }
    const fake = createFakeMuyaEditor(options.markdown)
    createdEditors.push(fake)
    return fake as unknown as MuyaEditor
  })

  const destroyMuyaEditor = vi.fn()
  const syncMarkdown = vi.fn()
  const onEditorBlur = vi.fn()
  const setEditorSelectionMenuSuppression = vi.fn(async () => {})
  const installNativeSelectionTapListener = vi.fn(async () => {})
  const uninstallNativeSelectionTapListener = vi.fn(async () => {})
  const clearDraftSaveTimer = vi.fn()
  const clearAndroidDocumentSaveTimer = vi.fn()
  const closeEditorToolbar = vi.fn()

  const session = createEditorSession({
    currentScreen,
    documentState,
    status,
    locale: ref('en'),
    appearanceTextSettings: ref({} as AppearanceTextSettings),
    editingSettings: ref({} as EditingSettings),
    androidInputDiagnosticsEnabled,
    createMuyaEditor,
    destroyMuyaEditor,
    syncMarkdown,
    getMarkdownOverride: overrides.getMarkdownOverride,
    onEditorFocus: vi.fn(),
    onEditorBlur,
    ensureAndroidImageResolver: vi.fn(async () => true),
    getClipboardText: () => undefined,
    setEditorSelectionMenuSuppression,
    installNativeSelectionTapListener,
    uninstallNativeSelectionTapListener,
    clearDraftSaveTimer,
    clearAndroidDocumentSaveTimer,
    closeEditorToolbar,
    logger,
  })

  // A persistent shell holding the editor host — the containment root the real
  // EditorScreen provides.
  const shell = document.createElement('div')
  document.body.appendChild(shell)

  // Optionally mimic EditorScreen: mount a FRESH .muya-host inside the shell
  // whenever the screen shows the editor, so the session's per-attempt remount
  // gets a fresh, connected host exactly as the real UI supplies one.
  function mountFreshHost() {
    shell.replaceChildren()
    const freshHost = document.createElement('div')
    freshHost.className = 'muya-host'
    shell.appendChild(freshHost)
    session.setEditorElement(freshHost)
  }

  if (overrides.remountHostOnOpen) {
    watch(
      currentScreen,
      screen => {
        if (screen === 'editor') {
          mountFreshHost()
        }
      },
      { flush: 'sync' },
    )
  }

  const host = document.createElement('div')
  document.body.appendChild(host)
  session.setEditorElement(host)

  return {
    session,
    host,
    shell,
    currentScreen,
    documentState,
    status,
    androidInputDiagnosticsEnabled,
    logger,
    createdEditors,
    createCalls,
    createMuyaEditor,
    destroyMuyaEditor,
    syncMarkdown,
    onEditorBlur,
    setEditorSelectionMenuSuppression,
    installNativeSelectionTapListener,
    uninstallNativeSelectionTapListener,
    clearDraftSaveTimer,
    clearAndroidDocumentSaveTimer,
    closeEditorToolbar,
  }
}

describe('editorSession', () => {
  it('normalizes the single-newline empty document to an empty string', () => {
    expect(normalizeEditorMarkdown('\n')).toBe('')
    expect(normalizeEditorMarkdown('one\n')).toBe('one\n')
  })

  it('opens the editor, wires callbacks, and reports ready', async () => {
    const harness = createHarness()

    await harness.session.openEditor('# hello')

    expect(harness.currentScreen.value).toBe('editor')
    expect(harness.session.editorReady.value).toBe(true)
    expect(harness.session.hasEditor()).toBe(true)
    expect(harness.closeEditorToolbar).toHaveBeenCalled()
    expect(harness.createCalls[0].markdown).toBe('# hello')
    expect(harness.syncMarkdown).toHaveBeenCalledWith('Ready')
    expect(harness.installNativeSelectionTapListener).toHaveBeenCalled()
    expect(harness.setEditorSelectionMenuSuppression).toHaveBeenCalledWith(true, 'editor-init')
    expect(harness.logger.info).toHaveBeenCalledWith('Muya init complete', expect.any(Object))
  })

  it('does not create an editor without a host element', async () => {
    const harness = createHarness()
    harness.session.setEditorElement(null)

    await harness.session.openEditor('text')

    expect(harness.createMuyaEditor).not.toHaveBeenCalled()
    expect(harness.session.editorReady.value).toBe(false)
    expect(harness.session.hasEditor()).toBe(false)
  })

  it('abandons a stale initialization when a newer open supersedes it', async () => {
    let releaseFirst: () => void = () => {}
    const gate = new Promise<void>(resolve => {
      releaseFirst = resolve
    })
    let call = 0
    const editors: FakeMuyaEditor[] = []
    const harness = createHarness({
      createMuyaEditor: async options => {
        call += 1
        if (call === 1) {
          await gate
        }
        if (options.isStale?.()) {
          return null
        }
        const fake = createFakeMuyaEditor(options.markdown)
        editors.push(fake)
        return fake as unknown as MuyaEditor
      },
    })

    const firstOpen = harness.session.openEditor('first')
    await vi.waitFor(() => {
      expect(call).toBe(1)
    })
    await harness.session.openEditor('second')

    expect(harness.session.editorReady.value).toBe(true)
    expect(harness.session.getEditorMarkdownSnapshot()).toBe('second')

    releaseFirst()
    await firstOpen

    // The first init resolved after being superseded: it must not replace the
    // live editor or disable suppression on its behalf.
    expect(editors).toHaveLength(1)
    expect(harness.session.getEditorMarkdownSnapshot()).toBe('second')
    expect(harness.session.editorReady.value).toBe(true)
    expect(harness.setEditorSelectionMenuSuppression).toHaveBeenLastCalledWith(true, 'editor-init')
  })

  it('ignores callbacks from an earlier mount of the same file', async () => {
    const harness = createHarness()
    await harness.session.openEditor('same')
    const previous = harness.createCalls[0]
    await harness.session.openEditor('same')
    harness.syncMarkdown.mockClear()

    previous.onBlur()
    previous.onContentChange()
    previous.onJsonChange()
    expect(harness.onEditorBlur).not.toHaveBeenCalled()
    expect(harness.syncMarkdown).not.toHaveBeenCalled()
  })

  it('does not return from home after destruction during a remount', async () => {
    const harness = createHarness({ screen: 'editor' })
    const pending = harness.session.openEditor('retry')
    harness.session.destroyEditor()
    await pending
    expect(harness.currentScreen.value).toBe('home')
    expect(harness.createMuyaEditor).not.toHaveBeenCalled()
  })

  it('remounts through home when the editor screen is already open', async () => {
    const harness = createHarness()
    await harness.session.openEditor('first')
    const firstEditor = harness.createdEditors[0]
    harness.setEditorSelectionMenuSuppression.mockClear()

    const screens: string[] = []
    const unwatch = watch(harness.currentScreen, value => {
      screens.push(value)
    }, { flush: 'sync' })
    await harness.session.openEditor('second')
    unwatch()

    expect(screens).toEqual(['home', 'editor'])
    expect(harness.destroyMuyaEditor).toHaveBeenCalledWith(firstEditor)
    // Suppression stays untouched by the destroy half of a remount…
    expect(harness.setEditorSelectionMenuSuppression).not.toHaveBeenCalledWith(
      false,
      'editor-destroy',
    )
    // …and is re-established by the new initialization.
    expect(harness.session.getEditorMarkdownSnapshot()).toBe('second')
    expect(harness.session.editorReady.value).toBe(true)
  })

  it('versions text independently of the view and invalidates snapshots on reopen', async () => {
    let source: string | null = null
    const { session, createdEditors } = createHarness({ getMarkdownOverride: () => source })
    expect(session.captureEditorSnapshot()).toBeNull()
    await session.openEditor('draft')
    const first = session.captureEditorSnapshot()!
    expect(first).toMatchObject({ surface: 'editing', revision: 0, markdown: 'draft' })
    expect(Object.isFrozen(first)).toBe(true)
    createdEditors[0].isComposing = true
    expect(session.captureEditorSnapshot()).toMatchObject({ pendingComposition: true, revision: 0 })
    createdEditors[0].isComposing = false
    Object.assign(createdEditors[0], { isReadOnly: true })
    expect(session.captureEditorSnapshot()).toMatchObject({ surface: 'reading', revision: 0 })
    Object.assign(createdEditors[0], { isReadOnly: false })
    source = 'draft'
    expect(session.captureEditorSnapshot()).toMatchObject({ surface: 'source', revision: 0 })
    source = 'next'
    const second = session.captureEditorSnapshot()!
    expect(second).toMatchObject({ editorGeneration: first.editorGeneration, revision: 1, markdown: 'next' })
    expect(first.markdown).toBe('draft')
    source = ''
    expect(session.captureEditorSnapshot()).toMatchObject({ revision: 2, markdown: '' })
    source = null
    await session.openEditor('draft')
    const reopened = session.captureEditorSnapshot()!
    expect(reopened.editorGeneration).not.toBe(first.editorGeneration)
    expect(reopened.revision).toBe(0)
    session.destroyEditor()
    expect(session.captureEditorSnapshot()).toBeNull()
  })

  it('reads snapshots and syncs the document state from the editor', async () => {
    const harness = createHarness()

    // Without an editor the snapshot is empty and the state is untouched.
    expect(harness.session.getEditorMarkdownSnapshot()).toBe('')
    const initialState = harness.documentState.value
    expect(harness.session.syncDocumentFromEditor(true)).toBe(initialState)

    await harness.session.openEditor('draft')
    const fake = harness.createdEditors[0]

    fake.markdown = 'updated text'
    expect(harness.session.getEditorMarkdownSnapshot()).toBe('updated text')
    expect(fake.flush).not.toHaveBeenCalled()
    harness.session.getEditorMarkdownSnapshot(true)
    expect(fake.flush).toHaveBeenCalledTimes(1)

    fake.markdown = '\n'
    expect(harness.session.getEditorMarkdownSnapshot()).toBe('')

    fake.markdown = 'dirty change'
    const synced = harness.session.syncDocumentFromEditor(true)
    expect(synced.markdown).toBe('dirty change')
    expect(synced.isDirty).toBe(true)
    expect(harness.documentState.value).toBe(synced)
  })

  it('lets the markdown override stand in for the editor (source mode)', async () => {
    let override: string | null = null
    const harness = createHarness({ getMarkdownOverride: () => override })
    await harness.session.openEditor('# muya text')
    harness.createdEditors[0].markdown = '# muya text'

    // Inactive override defers to Muya.
    expect(harness.session.getEditorMarkdownSnapshot()).toBe('# muya text')

    // Active override IS the document for snapshots and document sync —
    // every consumer (autosave, share, export, flushes) reads this path.
    override = '# textarea text'
    expect(harness.session.getEditorMarkdownSnapshot()).toBe('# textarea text')
    const synced = harness.session.syncDocumentFromEditor(true)
    expect(synced.markdown).toBe('# textarea text')

    // A newline in a textarea is user input, not Muya's empty paragraph.
    override = '\n'
    expect(harness.session.getEditorMarkdownSnapshot()).toBe('\n')
  })

  it('preserves whitespace collapsed on import until the next real edit', async () => {
    let source: string | null = null
    const { session, createdEditors } = createHarness({ getMarkdownOverride: () => source })
    await session.openEditor('   ')
    const editor = createdEditors[0]
    editor.markdown = '\n'
    expect(session.getEditorMarkdownSnapshot()).toBe('   ')
    source = '\t\n'
    expect(session.getEditorMarkdownSnapshot()).toBe(source)
    source = null
    expect(session.getEditorMarkdownSnapshot()).toBe('\t\n')
    editor.markdown = 'body'
    expect(session.getEditorMarkdownSnapshot()).toBe('body')
    editor.markdown = '\n'
    expect(session.getEditorMarkdownSnapshot()).toBe('')
  })

  it('destroys the editor and tears the session down', async () => {
    const harness = createHarness()
    await harness.session.openEditor('content')
    const fake = harness.createdEditors[0]

    harness.session.destroyEditor()

    expect(harness.session.editorReady.value).toBe(false)
    expect(harness.session.hasEditor()).toBe(false)
    expect(harness.session.getEditor()).toBeNull()
    expect(harness.clearDraftSaveTimer).toHaveBeenCalled()
    expect(harness.clearAndroidDocumentSaveTimer).toHaveBeenCalled()
    expect(harness.uninstallNativeSelectionTapListener).toHaveBeenCalled()
    expect(harness.destroyMuyaEditor).toHaveBeenCalledWith(fake)
    expect(harness.setEditorSelectionMenuSuppression).toHaveBeenCalledWith(
      false,
      'editor-destroy',
    )
  })

  it('skips the suppression reset when destroy is part of a remount', async () => {
    const harness = createHarness()
    await harness.session.openEditor('content')
    harness.setEditorSelectionMenuSuppression.mockClear()

    harness.session.destroyEditor({ updateSelectionMenuSuppression: false })

    expect(harness.setEditorSelectionMenuSuppression).not.toHaveBeenCalled()
  })

  it('survives repeated open and close cycles', async () => {
    const harness = createHarness()

    await harness.session.openEditor('one')
    harness.session.destroyEditor()
    await harness.session.openEditor('two')

    expect(harness.createdEditors).toHaveLength(2)
    expect(harness.session.editorReady.value).toBe(true)
    expect(harness.session.getEditorMarkdownSnapshot()).toBe('two')
    expect(harness.destroyMuyaEditor).toHaveBeenCalledWith(harness.createdEditors[0])
  })

  it('surfaces a failed initialization only after the transparent retry is exhausted', async () => {
    const harness = createHarness({
      createMuyaEditor: async () => {
        throw new Error('muya exploded')
      },
    })

    await harness.session.openEditor('content')

    // The initial attempt plus one auto-retry both ran before giving up.
    expect(harness.createMuyaEditor).toHaveBeenCalledTimes(2)
    expect(harness.status.value).toBe('Editor failed')
    expect(harness.session.editorFailed.value).toBe(true)
    expect(harness.logger.error).toHaveBeenCalledWith(
      'Muya init failed',
      expect.objectContaining({ attempt: 2, error: expect.any(Error) }),
    )
    expect(harness.setEditorSelectionMenuSuppression).toHaveBeenCalledWith(
      false,
      'editor-init-failed',
    )
    expect(harness.session.editorReady.value).toBe(false)
    expect(harness.session.hasEditor()).toBe(false)
  })

  it('retries a transient init failure once and recovers without surfacing it', async () => {
    let attempts = 0
    const harness = createHarness({
      createMuyaEditor: async options => {
        attempts += 1
        if (attempts === 1) {
          throw new Error('transient')
        }
        return createFakeMuyaEditor(options.markdown) as unknown as MuyaEditor
      },
    })

    await harness.session.openEditor('# recover', true)

    expect(harness.createMuyaEditor.mock.calls.map(([options]) => options.focus)).toEqual([
      true,
      true,
    ])
    expect(attempts).toBe(2)
    expect(harness.session.editorReady.value).toBe(true)
    expect(harness.session.editorFailed.value).toBe(false)
    expect(harness.status.value).not.toBe('Editor failed')
    expect(harness.session.getEditorMarkdownSnapshot()).toBe('# recover')
  })

  it('reopens the failed document when retryEditor runs', async () => {
    let succeed = false
    const harness = createHarness({
      createMuyaEditor: async options => {
        if (!succeed) {
          throw new Error('still failing')
        }
        return createFakeMuyaEditor(options.markdown) as unknown as MuyaEditor
      },
    })

    await harness.session.openEditor('# retry me')
    expect(harness.session.editorFailed.value).toBe(true)
    expect(harness.session.editorReady.value).toBe(false)

    succeed = true
    await harness.session.retryEditor()

    expect(harness.session.editorFailed.value).toBe(false)
    expect(harness.session.editorReady.value).toBe(true)
    expect(harness.session.getEditorMarkdownSnapshot()).toBe('# retry me')
  })

  it('retries against a freshly mounted host after the first attempt replaced and abandoned the old one', async () => {
    let attempt = 0
    const harness = createHarness({
      remountHostOnOpen: true,
      createMuyaEditor: async options => {
        attempt += 1
        if (attempt === 1) {
          // Muya replaces the element it is handed (getContainer ->
          // replaceWith), then initialization throws — leaving the old host
          // detached from the document.
          const dead = document.createElement('div')
          dead.className = 'muya-dead-root'
          options.element.replaceWith(dead)
          throw new Error('init failed after replacing the host')
        }
        // Second attempt: succeed, mounting content inside the given element.
        const liveRoot = document.createElement('div')
        liveRoot.className = 'muya-live-root'
        options.element.appendChild(liveRoot)
        return createFakeMuyaEditor(options.markdown) as unknown as MuyaEditor
      },
    })

    await harness.session.openEditor('# recover')

    expect(attempt).toBe(2)
    expect(harness.session.editorReady.value).toBe(true)
    expect(harness.session.editorFailed.value).toBe(false)

    // The successful attempt's host is connected to the document AND contained
    // by the persistent shell — not the detached leftover of attempt 1.
    const liveHost = harness.session.getEditorElement()
    expect(liveHost).not.toBeNull()
    expect(document.contains(liveHost)).toBe(true)
    expect(harness.shell.contains(liveHost)).toBe(true)

    // The dead root from attempt 1 was cleared by the remount; exactly one live
    // editor root remains under the shell.
    expect(document.querySelectorAll('.muya-dead-root')).toHaveLength(0)
    expect(harness.shell.querySelectorAll('.muya-live-root')).toHaveLength(1)
  })

  it('cancels a pending transparent retry when the editor is destroyed during the delay', async () => {
    vi.useFakeTimers()
    try {
      let attempt = 0
      const harness = createHarness({
        createMuyaEditor: async () => {
          attempt += 1
          throw new Error('init failed')
        },
      })

      const openPromise = harness.session.openEditor('# doc')

      // Let attempt 1 run and fail; the loop is now parked in the retry delay.
      await vi.advanceTimersByTimeAsync(0)
      expect(attempt).toBe(1)
      expect(harness.currentScreen.value).toBe('editor')
      expect(harness.session.editorFailed.value).toBe(false)

      // The user leaves the editor mid-delay: an external destroy + Home.
      harness.session.destroyEditor()
      harness.currentScreen.value = 'home'

      // Fire the retry timer and settle the abandoned open.
      await vi.advanceTimersByTimeAsync(400)
      await openPromise

      // The pending retry was cancelled: no second attempt, no pull back into
      // the editor, and no failure surfaced behind the user.
      expect(attempt).toBe(1)
      expect(harness.currentScreen.value).toBe('home')
      expect(harness.session.editorFailed.value).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('does not announce ready when destroyed while the init suppression bridge is pending', async () => {
    const harness = createHarness()

    // Defer the 'editor-init' suppression call — it crosses the async native
    // bridge — so the editor can be destroyed while it is in flight.
    let releaseSuppression: () => void = () => {}
    harness.setEditorSelectionMenuSuppression.mockImplementation(
      async (_suppressed?: boolean, reason?: string) => {
        if (reason === 'editor-init') {
          await new Promise<void>(resolve => {
            releaseSuppression = resolve
          })
        }
      },
    )

    const openPromise = harness.session.openEditor('# doc')

    // The attempt built its editor and is now parked awaiting the native bridge.
    await vi.waitFor(() => {
      expect(harness.setEditorSelectionMenuSuppression).toHaveBeenCalledWith(true, 'editor-init')
    })
    expect(harness.session.editorReady.value).toBe(false)
    expect(harness.session.hasEditor()).toBe(true)

    // The user leaves (Back): destroy the editor while suppression is pending.
    harness.session.destroyEditor()
    expect(harness.session.hasEditor()).toBe(false)

    // The native bridge finally resolves the stale attempt.
    releaseSuppression()
    await openPromise

    // The superseded attempt never announced itself ready or ran the ready sync
    // against the destroyed editor.
    expect(harness.session.editorReady.value).toBe(false)
    expect(harness.syncMarkdown).not.toHaveBeenCalledWith('Ready')
  })

  it('keeps existing documents unfocused, even when the file is empty', async () => {
    const harness = createHarness()
    await harness.session.openEditor('# doc')
    await harness.session.openEditor('')

    expect(harness.createMuyaEditor.mock.calls.map(([options]) => options.focus)).toEqual([
      false,
      false,
    ])
    expect(harness.onEditorBlur).not.toHaveBeenCalled()
  })

  it('focuses a new draft on request and forwards subsequent user blurs', async () => {
    const harness = createHarness()
    await harness.session.openEditor('', true)

    const [options] = harness.createMuyaEditor.mock.calls[0]!
    expect(options.focus).toBe(true)
    options.onBlur()
    expect(harness.onEditorBlur).toHaveBeenCalledTimes(1)
    await harness.session.openEditor('# existing')
    expect(harness.createMuyaEditor.mock.calls[1]![0].focus).toBe(false)
  })

  it('installs input diagnostics when enabled and removes them on teardown', async () => {
    const harness = createHarness({ diagnosticsEnabled: true })
    await harness.session.openEditor('content')
    const fake = harness.createdEditors[0]

    fake.domNode.className = 'private-document-class'
    const deleteEvent = Object.assign(new Event('beforeinput'), {
      inputType: 'deleteContentBackward',
    })
    fake.domNode.dispatchEvent(deleteEvent)
    expect(JSON.stringify(harness.logger.debug.mock.calls)).not.toContain('private-document-class')
    expect(harness.logger.debug).toHaveBeenCalledWith(
      'editor beforeinput',
      expect.objectContaining({ inputType: 'deleteContentBackward' }),
    )

    // Event order matters, but never read the clipboard or serialize the document.
    harness.logger.debug.mockClear()
    const readClipboard = vi.fn(() => 'private clipboard')
    const serialize = vi.spyOn(fake, 'getMarkdown')
    fake.domNode.dispatchEvent(new KeyboardEvent('keydown', { key: 'private key' }))
    fake.domNode.dispatchEvent(new CompositionEvent('compositionstart'))
    fake.domNode.dispatchEvent(new CompositionEvent('compositionupdate', { data: 'private candidate' }))
    fake.domNode.dispatchEvent(Object.assign(new Event('beforeinput'), {
      inputType: 'insertFromPaste', dataTransfer: { getData: readClipboard },
    }))
    fake.domNode.dispatchEvent(new InputEvent('input', {
      data: 'https://private.example.com/data', inputType: 'private event',
    }))
    fake.domNode.dispatchEvent(new CompositionEvent('compositionend', { data: 'private commit' }))
    fake.events.dispatchEvent(new Event('selection-change'))
    fake.events.dispatchEvent(new Event('content-change'))
    fake.events.dispatchEvent(new Event('json-change'))
    fake.domNode.parentElement!.dispatchEvent(new Event('scroll'))
    expect(harness.logger.debug.mock.calls.map(([label]) => label)).toEqual([
      'editor keydown', 'editor compositionstart', 'editor compositionupdate', 'editor beforeinput',
      'editor input', 'editor compositionend', 'editor selection changed', 'editor content changed',
      'editor JSON changed', 'editor scrolled',
    ])
    const sequence = harness.logger.debug.mock.calls.map(([, event]) => event.sequence)
    expect(sequence).toEqual(Array.from({ length: 10 }, (_, i) => i + 2))
    expect(new Set(harness.logger.debug.mock.calls.map(([, event]) => event.generation)).size).toBe(1)
    expect(JSON.stringify(harness.logger.debug.mock.calls)).not.toContain('private')
    expect(readClipboard).not.toHaveBeenCalled()
    expect(serialize).not.toHaveBeenCalled()

    harness.session.uninstallEditorInputDiagnostics()
    harness.logger.debug.mockClear()
    fake.domNode.dispatchEvent(deleteEvent)
    fake.events.dispatchEvent(new Event('selection-change'))
    fake.domNode.parentElement!.dispatchEvent(new Event('scroll'))
    expect(harness.logger.debug).not.toHaveBeenCalled()
  })

  it('starts a fresh diagnostic sequence for a replacement and drops events from the old root', async () => {
    const harness = createHarness({ diagnosticsEnabled: true })
    await harness.session.openEditor('one')
    const first = harness.createdEditors[0]
    first.domNode.dispatchEvent(new Event('compositionstart'))
    await harness.session.openEditor('two')
    first.domNode.dispatchEvent(new Event('compositionend'))
    first.events.dispatchEvent(new Event('json-change'))
    harness.createdEditors[1].domNode.dispatchEvent(new Event('compositionstart'))
    const entries = harness.logger.debug.mock.calls.map(([, entry]) => entry)
    expect(entries.map(entry => entry.sequence)).toEqual([1, 1])
    expect(entries[1].generation).toBeGreaterThan(entries[0].generation)
  })

  it('does not install input diagnostics while disabled and supports late enabling', async () => {
    const harness = createHarness({ diagnosticsEnabled: false })
    await harness.session.openEditor('content')
    const fake = harness.createdEditors[0]

    const deleteEvent = Object.assign(new Event('beforeinput'), {
      inputType: 'deleteContentBackward',
    })
    fake.domNode.dispatchEvent(deleteEvent)
    expect(harness.logger.debug).not.toHaveBeenCalledWith(
      'editor beforeinput',
      expect.anything(),
    )

    // The App watcher calls install after flipping the setting on.
    harness.androidInputDiagnosticsEnabled.value = true
    harness.session.installEditorInputDiagnostics()
    fake.domNode.dispatchEvent(deleteEvent)
    expect(harness.logger.debug).toHaveBeenCalledWith(
      'editor beforeinput',
      expect.objectContaining({ inputType: 'deleteContentBackward' }),
    )
  })

  it('describes the editor input state for diagnostics collaborators', async () => {
    const harness = createHarness()

    expect(harness.session.describeEditorInputState()).toMatchObject({
      anchorOffset: null,
      hasActiveBlock: false,
      characters: 0,
    })

    await harness.session.openEditor('content')
    expect(harness.session.describeEditorInputState()).toMatchObject({
      hasActiveBlock: false,
      characters: harness.documentState.value.stats.characters,
    })
  })
})
