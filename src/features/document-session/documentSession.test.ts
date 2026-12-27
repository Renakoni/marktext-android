import { describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { createUntitledDocument } from '../../lib/documentState'
import { createDocumentSession, saveBeforeLeaving } from './documentSession'

function setup() {
  const options = {
    documentState: ref(createUntitledDocument()),
    currentAndroidDocumentCanWrite: ref(false),
    promptLocalDraftSaveOnExit: ref(false),
    homeNotice: ref<string | null>(null),
    status: ref('Ready'),
    editorReady: ref(true),
    rememberAndroidDocument: vi.fn(),
    resetWorkspace: vi.fn(),
    openEditor: vi.fn().mockResolvedValue(undefined),
    onEditorReady: vi.fn(),
  }
  return { session: createDocumentSession(options), options }
}

const candidate = {
  documentState: createUntitledDocument({ markdown: 'first' }),
  currentAndroidDocumentCanWrite: true,
  promptLocalDraftSaveOnExit: false,
  statusAfterOpen: 'Saved',
}

describe('document session', () => {
  it('abandons a pick on departure, including after re-entry', async () => {
    const { session, options } = setup()
    const request = session.beginOpen()
    expect(request.isCurrent()).toBe(true)
    session.invalidate()
    expect(request.isCurrent()).toBe(false)
    await request.accept(candidate)
    expect(options.openEditor).not.toHaveBeenCalled()
    expect(options.currentAndroidDocumentCanWrite.value).toBe(false)
    const next = session.beginOpen()
    expect(next.isCurrent()).toBe(true)
    expect(request.isCurrent()).toBe(false)
  })

  it('accepts only the last choice, once, even without leaving the page', async () => {
    const { session, options } = setup()
    const first = session.beginOpen()
    const last = session.beginOpen()
    await first.accept(candidate)
    expect(session.id).toBeNull()
    await last.accept(candidate)
    const id = session.id
    await last.accept(candidate)
    expect(session.id).toBe(id)
    expect(options.resetWorkspace).toHaveBeenCalledOnce()
    expect(options.openEditor).toHaveBeenCalledOnce()
  })

  it('does not restore focus, status or a pending exit after a same-file reopen', async () => {
    const { session, options } = setup()
    let finish!: () => void
    options.openEditor.mockReturnValueOnce(new Promise<void>(resolve => { finish = resolve }))
    const first = session.beginOpen().accept(candidate)
    const firstSession = session.id
    const canExit = session.beginExit()
    await session.beginOpen().accept({ ...candidate, statusAfterOpen: 'Read only' })
    expect(session.id).not.toBe(firstSession)
    expect(canExit()).toBe(false)
    finish()
    await first
    expect(options.status.value).toBe('Read only')
    expect(options.onEditorReady).toHaveBeenCalledOnce()
  })

  it('preserves initialization failure and cancels pending work on close', async () => {
    const { session, options } = setup()
    options.editorReady.value = false
    options.status.value = 'Editor failed'
    await session.beginOpen().accept(candidate)
    expect(options.status.value).toBe('Editor failed')
    expect(options.onEditorReady).not.toHaveBeenCalled()
    const pending = session.beginOpen()
    session.close()
    await pending.accept(candidate)
    expect(session.id).toBeNull()
    expect(options.openEditor).toHaveBeenCalledOnce()
  })

  it.each(['first', 'latest'])('saves the latest revision before exit, even after undo to %s', async markdown => {
    const { session } = setup()
    let snapshot = {
      document: createUntitledDocument({ markdown: 'first' }), session: Symbol(),
      revision: 7, editorGeneration: 1, pendingComposition: false,
    }
    const save = vi.fn(async () => true)
    const leaving = saveBeforeLeaving(session.beginExit(), () => snapshot, save)
    snapshot = { ...snapshot, revision: 9, document: { ...snapshot.document, markdown } }
    expect(await leaving).toEqual({ saved: true, snapshot })
    expect(save).toHaveBeenCalledTimes(2)
  })

  it('does not read or close a newer document after a delayed save', async () => {
    const { session } = setup()
    const read = vi.fn(() => ({
      document: createUntitledDocument(), session: Symbol(),
      revision: 7, editorGeneration: 1, pendingComposition: false,
    }))
    const leaving = saveBeforeLeaving(session.beginExit(), read, async () => true)
    await session.beginOpen().accept(candidate)
    expect(await leaving).toBeNull()
    expect(read).toHaveBeenCalledOnce()
  })
})
