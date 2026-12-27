import { describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { editorMarkdown } from '../../../tests/fixtures/editorMarkdown'
import { createDocumentDelivery } from './documentDelivery'
import { createDocumentStateFromLocalDraft } from './documentSessionState'
import { createAndroidRecoveryDraft } from '../android-documents/androidRecoveryDrafts'
import { createCurrentDocumentPersistence } from './currentDocumentPersistence'
import type { AppScreen } from '../../lib/appExitDecisions'
import type { OpenedAndroidDocument } from '../../lib/androidDocuments'
import {
  createUntitledDocument,
  updateDocumentMarkdown,
  type MarkdownDocumentState,
} from '../../lib/documentState'
import type { LocalDraftRecord } from '../../lib/localDrafts'
import type { DraftChange } from '../local-drafts/draftCommitQueue'
import type { RecentDocumentRecord } from '../../lib/recentDocuments'
import type { ImageSharingSettings } from '../android-documents/imageSharingSettings'
import { DEFAULT_MARKDOWN_SAVE_SETTINGS, type MarkdownSaveSettings } from '../settings/advancedSettings'

const noopLogger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }

const ANDROID_URI = 'content://provider/original.md'

function dirtyAndroidDocumentState(markdown = '# Original\n\nchanged') {
  return updateDocumentMarkdown(
    createUntitledDocument({
      markdown: '# Original',
      displayName: 'Original.md',
      sourceUri: ANDROID_URI,
      autosaveTarget: 'android-document',
      now: '2026-07-10T00:00:00.000Z',
    }),
    markdown,
    { markDirty: true, now: '2026-07-10T00:01:00.000Z' },
  )
}

function androidRecentRecord(): RecentDocumentRecord {
  return {
    id: `android-document:${ANDROID_URI}`,
    kind: 'android-document',
    displayName: 'Original.md',
    title: 'Original',
    sourceUri: ANDROID_URI,
    providerName: 'Documents',
    pathHint: 'Original.md',
    markdownPreview: null,
    createdAt: '2026-07-10T00:00:00.000Z',
    updatedAt: '2026-07-10T00:00:00.000Z',
    lastOpenedAt: '2026-07-10T00:00:00.000Z',
    lastSavedAt: null,
    autosaveState: 'clean',
    canWrite: true,
  }
}

const createdDocument: OpenedAndroidDocument = {
  canceled: false,
  sourceUri: 'content://provider/created.md',
  displayName: 'created.md',
  providerName: 'Documents',
  pathHint: 'created.md',
  mimeType: 'text/markdown',
  markdown: '# Draft',
  canWrite: true,
  persisted: true,
}

function createPersistence(overrides: {
  documentState?: MarkdownDocumentState
  drafts?: LocalDraftRecord[]
  androidDocuments?: RecentDocumentRecord[]
  hasEditor?: boolean
  currentScreen?: AppScreen
  canPersistLocalDrafts?: boolean
  canPersistRecoveryDrafts?: boolean
  markdownSnapshot?: string
} = {}) {
  const localDrafts = ref(overrides.drafts ?? [])
  const androidRecentDocuments = ref(overrides.androidDocuments ?? [])
  const documentState = ref(
    overrides.documentState ?? createUntitledDocument({ autosaveTarget: 'local-draft' }),
  )
  const revision = ref(7)
  const pendingComposition = ref(false)

  const renderPdfExportHtml = vi.fn().mockResolvedValue('<!DOCTYPE html><html></html>')
  const options = {
    currentScreen: ref<AppScreen>(overrides.currentScreen ?? 'editor'),
    documentState,
    status: ref('Ready'),
    homeNotice: ref<string | null>(null),
    localDrafts,
    androidRecentDocuments,
    currentAndroidDocumentCanWrite: ref(true),
    promptLocalDraftSaveOnExit: ref(true),
    draftExitPromptOpen: ref(false),
    androidExitPromptOpen: ref(false),
    savingLocalDraftToAndroid: ref(false),
    savingAndroidDocumentCopy: ref(false),
    sharingCurrentDocument: ref(false),
    exportingPdfDocument: ref(false),
    hasEditor: () => overrides.hasEditor ?? true,
    getSessionId: vi.fn<() => symbol | null>().mockReturnValue(Symbol()),
    captureEditorSnapshot: vi.fn(() => overrides.hasEditor === false ? null : {
      editorGeneration: 1,
      revision: revision.value,
      surface: 'editing' as const,
      markdown: overrides.markdownSnapshot ?? documentState.value.markdown,
      pendingComposition: pendingComposition.value,
    }),
    getCommittedDrafts: vi.fn<() => LocalDraftRecord[] | null>(() => localDrafts.value),
    reportIndexFailure: vi.fn(),
    closeEditorMenu: vi.fn(),
    closeEditorToHome: vi.fn(),
    isLocalDraftDocument: () => documentState.value.autosaveTarget === 'local-draft',
    canSaveAndroidDocumentCopy: () => true,
    canShareCurrentDocument: () => true,
    onFileSaveIssue: vi.fn(),
    onSaveAsStatus: vi.fn(),
    deliveryStatus: ref(''),
    canPersistLocalDrafts: () => overrides.canPersistLocalDrafts ?? true,
    canPersistAndroidRecoveryDrafts: () => overrides.canPersistRecoveryDrafts ?? true,
    getTransientAndroidSaveMessage: (kept: boolean) => kept ? 'saved with draft' : 'transient only',
    getAndroidEditorStatus: () => 'Saved',
    getDraftLogStats: () => ({ characters: 0, words: 0, lines: 0 }),
    persistLocalDrafts: vi.fn((change: DraftChange) => {
      localDrafts.value = change(localDrafts.value)
    }),
    persistAndroidRecentDocuments: vi.fn((records: RecentDocumentRecord[]) => {
      androidRecentDocuments.value = records
    }),
    rememberAndroidDocument: vi.fn(),
    clearDraftSaveTimer: vi.fn(),
    clearAndroidDocumentSaveTimer: vi.fn(),
    scheduleAndroidDocumentSave: vi.fn(),
    writeAndroidMarkdownDocument: vi.fn().mockResolvedValue(undefined),
    createAndroidMarkdownDocument: vi.fn().mockResolvedValue(createdDocument),
    shareAndroidMarkdownDocument: vi.fn().mockResolvedValue({
      displayName: 'x.md',
      mimeType: 'text/markdown',
      bytes: 1,
      imageCount: 0,
      sharedFileCount: 1,
    }),
    capturePdfRenderer: vi.fn(() => renderPdfExportHtml),
    exportAndroidMarkdownPdf: vi.fn().mockResolvedValue({
      displayName: 'x.pdf',
      mimeType: 'application/pdf',
      bytes: 1,
    }),
    getPdfTextDirection: () => 'ltr' as const,
    getAndroidDocumentUserMessage: (error: unknown) =>
      `user message: ${(error as Error)?.message ?? 'unknown'}`,
    markdownSaveSettings: ref<MarkdownSaveSettings>({ ...DEFAULT_MARKDOWN_SAVE_SETTINGS }),
    imageSharingSettings: ref<ImageSharingSettings>({
      shareImages: 'attach',
      shareLinkedImages: false,
      imageCopyImages: true,
    }),
    getAndroidSaveFailureMessage: (error: unknown, recovered: boolean) =>
      `user message: ${(error as Error)?.message ?? 'unknown'}${recovered ? ' Save failed. A local recovery draft was kept.' : ''}`,
    appLogger: noopLogger,
    documentLogger: noopLogger,
    draftLogger: noopLogger,
  }

  const persistence = createCurrentDocumentPersistence(options)
  const delivery = createDocumentDelivery({ ...options, ...persistence })
  return { persistence, delivery, options, renderPdfExportHtml, revision, pendingComposition }
}

describe('currentDocumentPersistence', () => {
  it('joins background and exit writes for revision 7 even on failure, then allows retry', async () => {
    const { persistence, options } = createPersistence({ documentState: dirtyAndroidDocumentState() })
    let reject!: (error: Error) => void
    options.writeAndroidMarkdownDocument.mockImplementationOnce(() =>
      new Promise<void>((_, fail) => { reject = fail }))

    const background = persistence.flushCurrentDocument('app pause')
    const exit = persistence.saveAndroidDocument()
    reject(new Error('provider offline'))
    await background
    expect(await exit).toBe(false)
    expect(options.writeAndroidMarkdownDocument).toHaveBeenCalledOnce()
    expect(options.persistLocalDrafts).toHaveBeenCalledOnce()
    expect(options.documentState.value.isDirty).toBe(true)
    expect(await persistence.saveAndroidDocument()).toBe(true)
    expect(options.writeAndroidMarkdownDocument).toHaveBeenCalledTimes(2)
  })

  it('does not confirm an undo with the same text but a newer revision', async () => {
    const { persistence, options, revision } = createPersistence({
      documentState: dirtyAndroidDocumentState(),
    })
    const first = persistence.saveAndroidDocument()
    revision.value += 2
    options.status.value = 'Edited'
    expect(await first).toBe(false)
    expect(options.documentState.value.isDirty).toBe(true)
    expect(options.status.value).toBe('Edited')
    expect(await persistence.saveAndroidDocument()).toBe(true)
    expect(options.writeAndroidMarkdownDocument).toHaveBeenCalledTimes(2)
  })

  it('retains a recovery version created while the original write was pending', async () => {
    const { persistence, options } = createPersistence({
      documentState: dirtyAndroidDocumentState(),
      androidDocuments: [androidRecentRecord()],
    })
    await persistence.persistAndroidRecoveryDraft(ANDROID_URI, 'previous')
    let finish!: () => void
    options.writeAndroidMarkdownDocument.mockImplementationOnce(() =>
      new Promise<void>(resolve => { finish = resolve }))
    const save = persistence.saveAndroidDocument()
    await persistence.persistAndroidRecoveryDraft(ANDROID_URI, 'newer')
    finish()
    expect(await save).toBe(true)
    expect(options.localDrafts.value[0]?.markdown).toBe('newer')
  })

  it.each(['saveAndroidDocument', 'saveAndroidDocumentCopy'] as const)(
    'does not overwrite a newer queued recovery when %s fails', async save => {
      const { persistence, options } = createPersistence({ documentState: dirtyAndroidDocumentState() })
      options.writeAndroidMarkdownDocument.mockRejectedValueOnce(new Error('write failed'))
      options.createAndroidMarkdownDocument.mockRejectedValueOnce(new Error('create failed'))
      const result = persistence[save]()
      options.localDrafts.value = [createAndroidRecoveryDraft(ANDROID_URI, 'newer', new Date().toISOString())]
      options.getCommittedDrafts.mockReturnValue(null)
      expect(await result).toBe(false)
      expect(options.persistLocalDrafts).not.toHaveBeenCalled()
      expect(options.localDrafts.value[0]?.markdown).toBe('newer')
    },
  )

  it('separates successful body writes from missing or failed recent metadata', async () => {
    for (const androidDocuments of [[], [androidRecentRecord()]]) {
      const { persistence, options } = createPersistence({
        documentState: dirtyAndroidDocumentState(), androidDocuments,
      })
      await persistence.persistAndroidRecoveryDraft(ANDROID_URI, 'previous')
      options.persistAndroidRecentDocuments.mockImplementationOnce(() => { throw new Error('quota') })
      expect(await persistence.saveAndroidDocument()).toBe(true)
      expect(options.localDrafts.value).toEqual([])
      expect(options.documentState.value.isDirty).toBe(false)
      expect(options.status.value).toBe('Saved')
      expect(options.reportIndexFailure).toHaveBeenCalledTimes(androidDocuments.length)
    }
  })

  it('shares draft transactions and skips only a confirmed, unmodified version', async () => {
    const { persistence, options } = createPersistence({ markdownSnapshot: 'local' })
    const background = persistence.flushCurrentDocument('app pause')
    const leaving = persistence.saveDraft()
    await background
    expect(await leaving).toBe(true)
    expect(await persistence.saveDraft()).toBe(true)
    expect(options.persistLocalDrafts).toHaveBeenCalledOnce()
    options.getCommittedDrafts.mockReturnValue(null)
    options.persistLocalDrafts.mockImplementationOnce(() => { throw new Error('quota') })
    expect(await persistence.saveDraft()).toBe(false)
    expect(options.documentState.value.isDirty).toBe(true)
    options.getCommittedDrafts.mockReturnValue(options.localDrafts.value)
    expect(await persistence.saveDraft()).toBe(true)
    expect(options.persistLocalDrafts).toHaveBeenCalledTimes(3)
  })

  it('ignores an untouched blank, and keeps whitespace and deliberate clearing', async () => {
    const { persistence, options } = createPersistence()
    expect(await persistence.saveDraft()).toBe(true)
    expect(options.persistLocalDrafts).not.toHaveBeenCalled()
    for (const markdown of ['   ', 'some text', '']) {
      options.documentState.value = updateDocumentMarkdown(options.documentState.value, markdown)
      expect(await persistence.saveDraft()).toBe(true)
      expect(options.localDrafts.value[0]?.markdown).toBe(markdown)
    }
  })

  it('autosaves a dirty local draft and reports the saved status', async () => {
    const dirtyDraft = updateDocumentMarkdown(
      createUntitledDocument({ markdown: '', autosaveTarget: 'local-draft' }),
      '# Draft body',
      { markDirty: true },
    )
    const { persistence, options } = createPersistence({ documentState: dirtyDraft })

    await persistence.saveDraft()

    expect(options.clearDraftSaveTimer).toHaveBeenCalled()
    expect(options.localDrafts.value[0]?.markdown).toBe('# Draft body')
    expect(options.documentState.value.autosaveState).toBe('clean')
    expect(options.status.value).toBe('Autosaved locally')
  })

  it('skips draft autosave for Android documents and when drafts are disabled', async () => {
    const android = createPersistence({ documentState: dirtyAndroidDocumentState() })
    await android.persistence.saveDraft()
    expect(android.options.persistLocalDrafts).not.toHaveBeenCalled()

    const disabled = createPersistence({ canPersistLocalDrafts: false })
    await disabled.persistence.saveDraft()
    expect(disabled.options.persistLocalDrafts).not.toHaveBeenCalled()
  })

  it('reports whether the local draft is durably safe for the incoming-open guard', async () => {
    const dirty = updateDocumentMarkdown(
      createUntitledDocument({ markdown: '', autosaveTarget: 'local-draft' }),
      '# Draft body',
      { markDirty: true },
    )

    // Persisted content, or nothing to keep, is durable.
    expect(await createPersistence({ documentState: dirty }).persistence.saveDraft()).toBe(true)
    expect(
      await createPersistence({ canPersistLocalDrafts: false, markdownSnapshot: '' })
        .persistence.saveDraft(),
    ).toBe(true)

    // Content that cannot be persisted (drafts disabled, or a storage failure) is not.
    expect(
      await createPersistence({ canPersistLocalDrafts: false, markdownSnapshot: '   ' })
        .persistence.saveDraft(),
    ).toBe(false)
    expect(
      await createPersistence({ canPersistLocalDrafts: false, markdownSnapshot: '# unsaved' })
        .persistence.saveDraft(),
    ).toBe(false)

    const failing = createPersistence({ documentState: dirty })
    failing.options.persistLocalDrafts.mockImplementation(() => {
      throw new Error('quota exceeded')
    })
    expect(await failing.persistence.saveDraft()).toBe(false)
    expect(failing.options.status.value).toBe('Autosave failed')
  })

  it('does not clear newer edits when a draft save completes late', async () => {
    const { persistence, options } = createPersistence({
      documentState: createUntitledDocument({ markdown: 'first' }),
    })
    let finish!: () => void
    options.persistLocalDrafts.mockImplementation(() => new Promise<void>(resolve => {
      finish = resolve
    }))
    const pending = persistence.saveDraft()
    options.documentState.value = updateDocumentMarkdown(
      options.documentState.value, '# New edit', { markDirty: true },
    )
    finish()
    expect(await pending).toBe(false)
    expect(options.documentState.value.markdown).toBe('# New edit')
    expect(options.documentState.value.isDirty).toBe(true)
  })

  it('reports whether an Android recovery draft was durably written', async () => {
    const kept = createPersistence()
    expect(await kept.persistence.persistAndroidRecoveryDraft(ANDROID_URI, '# edits')).toBe(true)
    expect(
      kept.options.localDrafts.value.some(draft => draft.id === `android-recovery:${ANDROID_URI}`),
    ).toBe(true)

    const disabled = createPersistence({ canPersistRecoveryDrafts: false })
    expect(await disabled.persistence.persistAndroidRecoveryDraft(ANDROID_URI, '# edits')).toBe(false)
    expect(disabled.options.persistLocalDrafts).not.toHaveBeenCalled()

    const failing = createPersistence()
    failing.options.persistLocalDrafts.mockImplementation(() => {
      throw new Error('quota exceeded')
    })
    expect(await failing.persistence.persistAndroidRecoveryDraft(ANDROID_URI, '# edits')).toBe(false)
  })

  it('saves a dirty Android document, updates recents, and drops its recovery draft', async () => {
    const recoveryDraft: LocalDraftRecord = {
      id: `android-recovery:${ANDROID_URI}`,
      markdown: '# stale recovery',
      createdAt: '2026-07-10T00:00:00.000Z',
      updatedAt: '2026-07-10T00:00:00.000Z',
      lastSavedAt: null,
    }
    const { persistence, options } = createPersistence({
      documentState: dirtyAndroidDocumentState(),
      drafts: [recoveryDraft],
      androidDocuments: [androidRecentRecord()],
    })

    const saved = await persistence.saveAndroidDocument()

    expect(saved).toBe(true)
    expect(options.writeAndroidMarkdownDocument).toHaveBeenCalledTimes(1)
    expect(options.documentState.value.isDirty).toBe(false)
    expect(options.androidRecentDocuments.value[0].lastSavedAt).not.toBeNull()
    expect(options.localDrafts.value).toEqual([])
  })

  it('keeps later edits dirty if the user types while removing the old recovery', async () => {
    const { persistence, options } = createPersistence({
      documentState: dirtyAndroidDocumentState(),
      drafts: [{ id: `android-recovery:${ANDROID_URI}`, markdown: 'old', createdAt: '', updatedAt: '', lastSavedAt: null }],
      androidDocuments: [androidRecentRecord()],
    })
    options.persistLocalDrafts.mockImplementation(async () => {
      options.documentState.value = dirtyAndroidDocumentState('latest')
      options.status.value = 'Edited'
    })
    expect(await persistence.saveAndroidDocument()).toBe(false)
    expect(options.status.value).toBe('Edited')
    expect(options.scheduleAndroidDocumentSave).toHaveBeenCalledOnce()
  })

  it('does not mark a new document failed when an old Android write rejects', async () => {
    const { persistence, options } = createPersistence({ documentState: dirtyAndroidDocumentState() })
    const next = createUntitledDocument({ markdown: 'new document', autosaveTarget: 'local-draft' })
    options.writeAndroidMarkdownDocument.mockImplementation(async () => {
      options.documentState.value = next
      throw new Error('old file failed')
    })
    expect(await persistence.saveAndroidDocument()).toBe(false)
    expect(options.documentState.value).toEqual(next)
    expect(options.persistLocalDrafts).not.toHaveBeenCalled()
  })

  it.each(['saved', 'rejected'])('ignores a late %s write on an identical reopened URI', async outcome => {
    const { options, persistence } = createPersistence({
      documentState: dirtyAndroidDocumentState(), androidDocuments: [androidRecentRecord()],
    })
    options.writeAndroidMarkdownDocument.mockImplementation(async () => {
      options.getSessionId.mockReturnValue(Symbol())
      options.documentState.value = dirtyAndroidDocumentState()
      options.status.value = 'Editing'
      if (outcome === 'rejected') throw new Error('old write failed')
    })

    expect(await persistence.saveAndroidDocument()).toBe(false)
    expect(options.documentState.value.isDirty).toBe(true)
    expect(options.status.value).toBe('Editing')
    expect(options.persistAndroidRecentDocuments).not.toHaveBeenCalled()
    expect(options.persistLocalDrafts).not.toHaveBeenCalled()
    expect(options.scheduleAndroidDocumentSave).not.toHaveBeenCalled()
  })

  it('does not close a new session when the old copy picker completes', async () => {
    const { options, persistence } = createPersistence({ documentState: dirtyAndroidDocumentState() })
    options.createAndroidMarkdownDocument.mockImplementation(async () => {
      options.getSessionId.mockReturnValue(Symbol())
      options.documentState.value = dirtyAndroidDocumentState()
      return createdDocument
    })
    expect(await persistence.saveAndroidDocumentCopy({ returnHomeAfterSave: true })).toBe(false)
    expect(options.closeEditorToHome).not.toHaveBeenCalled()
    expect(options.rememberAndroidDocument).not.toHaveBeenCalled()
  })

  it('protects an in-memory temporary file after editor initialization failed', async () => {
    const documentState = createUntitledDocument({ markdown: 'temporary', autosaveTarget: 'local-draft' })
    const disabled = createPersistence({ documentState, hasEditor: false, canPersistLocalDrafts: false })
    expect(await disabled.persistence.saveDraft()).toBe(false)
    const enabled = createPersistence({ documentState, hasEditor: false })
    expect(await enabled.persistence.saveDraft()).toBe(true)
    expect(enabled.options.localDrafts.value[0].markdown).toBe('temporary')
    expect(enabled.options.captureEditorSnapshot).toHaveReturnedWith(null)
  })

  it('keeps a recovery draft and the recovery status when the Android save fails', async () => {
    const { persistence, options } = createPersistence({
      documentState: dirtyAndroidDocumentState(),
      androidDocuments: [androidRecentRecord()],
    })
    options.writeAndroidMarkdownDocument.mockRejectedValue(new Error('disk full'))

    const saved = await persistence.saveAndroidDocument()

    expect(saved).toBe(false)
    expect(
      options.localDrafts.value.some(draft => draft.id === `android-recovery:${ANDROID_URI}`),
    ).toBe(true)
    // The recovery note is added only after the transaction succeeds.
    expect(options.onFileSaveIssue).toHaveBeenCalledWith({
      kind: 'failed', recovered: true, reason: 'user message: disk full',
    })
    expect(options.status.value).toBe(
      'user message: disk full Save failed. A local recovery draft was kept.',
    )
  })

  it('falls back to the user message when recovery drafts are disabled', async () => {
    const { persistence, options } = createPersistence({
      documentState: dirtyAndroidDocumentState(),
      androidDocuments: [androidRecentRecord()],
      canPersistRecoveryDrafts: false,
    })
    options.writeAndroidMarkdownDocument.mockRejectedValue(new Error('disk full'))

    await persistence.saveAndroidDocument()

    expect(options.localDrafts.value).toEqual([])
    expect(options.status.value).toBe('user message: disk full')
    expect(options.onFileSaveIssue).toHaveBeenCalledWith(expect.objectContaining({ recovered: false }))
  })

  it('does not recover or announce a stale failure after new input', async () => {
    const { persistence, options } = createPersistence({
      documentState: dirtyAndroidDocumentState(),
      androidDocuments: [androidRecentRecord()],
    })
    options.writeAndroidMarkdownDocument.mockRejectedValue(new Error('disk full'))

    const saving = persistence.saveAndroidDocument()
    options.documentState.value = updateDocumentMarkdown(options.documentState.value, 'latest')
    options.status.value = 'Edited'

    expect(await saving).toBe(false)
    expect(options.persistLocalDrafts).not.toHaveBeenCalled()
    expect(options.onFileSaveIssue).not.toHaveBeenCalled()
    expect(options.status.value).toBe('Edited')
  })

  it('does not report a recovery draft that storage failed to persist', async () => {
    const { persistence, options } = createPersistence({
      documentState: dirtyAndroidDocumentState(),
      androidDocuments: [androidRecentRecord()],
    })
    options.writeAndroidMarkdownDocument.mockRejectedValue(new Error('disk full'))
    options.persistLocalDrafts.mockImplementation(() => {
      throw new Error('quota exceeded')
    })

    await persistence.saveAndroidDocument()

    expect(options.status.value).toBe('user message: disk full')
  })

  it('coalesces overlapping Android saves and reschedules once the first completes', async () => {
    const { persistence, options } = createPersistence({
      documentState: dirtyAndroidDocumentState(),
      androidDocuments: [androidRecentRecord()],
    })
    let releaseWrite!: () => void
    options.writeAndroidMarkdownDocument.mockImplementation(
      () => new Promise<void>(resolve => (releaseWrite = () => resolve())),
    )

    const first = persistence.saveAndroidDocument()
    const second = persistence.saveAndroidDocument()
    expect(options.writeAndroidMarkdownDocument).toHaveBeenCalledTimes(1)

    // Keep the document dirty for the rescheduling check on completion.
    options.documentState.value = dirtyAndroidDocumentState('# even newer')
    releaseWrite()
    expect(await Promise.all([first, second])).toEqual([false, false])

    expect(options.scheduleAndroidDocumentSave).toHaveBeenCalledTimes(1)
  })

  it('ignores a stale snapshot submitted after another document was opened', async () => {
    const { options, persistence } = createPersistence({ documentState: dirtyAndroidDocumentState() })
    const snapshot = persistence.captureCurrentDocument()!
    options.getSessionId.mockReturnValue(Symbol())
    options.documentState.value = createUntitledDocument({ markdown: 'new document' })
    expect((await persistence.saveSnapshot(snapshot)).kind).toBe('superseded')
    expect(options.writeAndroidMarkdownDocument).not.toHaveBeenCalled()
    expect(options.documentState.value.markdown).toBe('new document')
  })

  it('never rewrites the same confirmed snapshot given to two callers in succession', async () => {
    const { persistence, options } = createPersistence({ documentState: dirtyAndroidDocumentState() })
    const snapshot = persistence.captureCurrentDocument()!
    expect((await persistence.saveSnapshot(snapshot)).kind).toBe('saved')
    expect((await persistence.saveSnapshot(snapshot)).kind).toBe('saved')
    expect(options.writeAndroidMarkdownDocument).toHaveBeenCalledOnce()
  })

  it('protects input arriving during the last background write without a second lifecycle event', async () => {
    const { persistence, options, revision } = createPersistence({ documentState: dirtyAndroidDocumentState('seven') })
    const pause = persistence.flushCurrentDocument('app pause')
    revision.value++
    options.documentState.value = updateDocumentMarkdown(options.documentState.value, 'eight')
    await pause
    expect(options.writeAndroidMarkdownDocument.mock.calls.map(call => call[1])).toEqual(['seven', 'eight'])
    expect(options.documentState.value.isDirty).toBe(false)
  })

  it.each(['resolve', 'reject'])('ignores a late original write after save-as (%s)', async outcome => {
    const { persistence, options } = createPersistence({ documentState: dirtyAndroidDocumentState() })
    let finish!: () => void
    options.writeAndroidMarkdownDocument.mockImplementationOnce(() => new Promise<void>((resolve, reject) => {
      finish = () => outcome === 'resolve' ? resolve() : reject(new Error('old target'))
    }))
    const writing = persistence.saveAndroidDocument()
    expect(await persistence.saveAndroidDocumentCopy()).toBe(true)
    options.status.value = 'Editing'
    finish()
    expect(await writing).toBe(false)
    expect(options.documentState.value.sourceUri).toBe(createdDocument.sourceUri)
    expect(options.status.value).toBe('Editing')
    expect(options.persistLocalDrafts).not.toHaveBeenCalled()
    expect(options.scheduleAndroidDocumentSave).not.toHaveBeenCalled()
  })

  it('skips queued intermediate edits and serializes the latest revision on the same target', async () => {
    const { options, persistence, revision } = createPersistence({
      documentState: dirtyAndroidDocumentState('seven'),
    })
    let finish!: () => void
    options.writeAndroidMarkdownDocument.mockImplementationOnce(() =>
      new Promise<void>(resolve => { finish = resolve }))
    const seven = persistence.saveAndroidDocument()
    revision.value++
    options.documentState.value = updateDocumentMarkdown(options.documentState.value, 'eight')
    const eight = persistence.saveAndroidDocument()
    revision.value++
    options.documentState.value = updateDocumentMarkdown(options.documentState.value, 'nine')
    const nine = persistence.saveAndroidDocument()
    const background = persistence.flushCurrentDocument('app pause')
    expect(options.writeAndroidMarkdownDocument).toHaveBeenCalledOnce()
    finish()
    expect(await Promise.all([seven, eight, nine])).toEqual([false, false, true])
    await background
    expect(options.writeAndroidMarkdownDocument.mock.calls.map(call => call[1])).toEqual(['seven', 'nine'])
    expect(options.documentState.value.isDirty).toBe(false)
  })

  it('treats a cloud conflict as recoverable only once the local commit finishes', async () => {
    const { options, persistence } = createPersistence({ documentState: dirtyAndroidDocumentState() })
    options.writeAndroidMarkdownDocument.mockRejectedValue({ code: 'CLOUD_DOCUMENT_CONFLICT' })
    let finish!: () => void
    options.persistLocalDrafts.mockImplementationOnce(() =>
      new Promise<void>(resolve => { finish = resolve }))
    const snapshot = persistence.captureCurrentDocument()!
    const result = persistence.saveSnapshot(snapshot)
    await vi.waitFor(() => expect(options.persistLocalDrafts).toHaveBeenCalledOnce())
    expect(options.status.value).not.toContain('kept')
    finish()
    expect(await result).toMatchObject({ snapshot, kind: 'conflict', recovered: true })
    expect(options.documentState.value.isDirty).toBe(true)
    expect(options.persistAndroidRecentDocuments).not.toHaveBeenCalled()
  })

  it.each(['', '   '])('recovers a dirty read-only file containing %j without confirming a write', async markdown => {
    const { options, persistence } = createPersistence({ documentState: dirtyAndroidDocumentState(markdown) })
    options.currentAndroidDocumentCanWrite.value = false
    const result = await persistence.saveSnapshot(persistence.captureCurrentDocument()!)
    expect(result).toMatchObject({ kind: 'read-only', recovered: true })
    expect(options.onFileSaveIssue).toHaveBeenCalledWith(expect.objectContaining({ kind: 'read-only', recovered: true }))
    expect(options.localDrafts.value[0]?.markdown).toBe(markdown)
    expect(options.documentState.value.isDirty).toBe(true)
    expect(options.writeAndroidMarkdownDocument).not.toHaveBeenCalled()
  })

  it('waits for an active Android save and then persists the latest editor snapshot', async () => {
    const { persistence, options } = createPersistence({
      documentState: dirtyAndroidDocumentState(),
      androidDocuments: [androidRecentRecord()],
    })
    let releaseFirstWrite!: () => void
    options.writeAndroidMarkdownDocument
      .mockImplementationOnce(() => new Promise<void>(resolve => (releaseFirstWrite = resolve)))
      .mockResolvedValueOnce(undefined)

    const first = persistence.saveAndroidDocument()
    options.documentState.value = dirtyAndroidDocumentState('# latest edits')
    const guarded = persistence.saveAndroidDocument()

    await Promise.resolve()
    expect(options.writeAndroidMarkdownDocument).toHaveBeenCalledTimes(1)

    releaseFirstWrite()
    await expect(first).resolves.toBe(false)
    await expect(guarded).resolves.toBe(true)
    expect(options.writeAndroidMarkdownDocument).toHaveBeenCalledTimes(2)
    expect(options.writeAndroidMarkdownDocument.mock.calls[1][1]).toBe('# latest edits')
  })

  it('flushes to the save path matching the current autosave target', async () => {
    const android = createPersistence({ documentState: dirtyAndroidDocumentState() })
    await android.persistence.flushCurrentDocument('test')
    expect(android.options.writeAndroidMarkdownDocument).toHaveBeenCalled()

    const home = createPersistence({ currentScreen: 'home' })
    await home.persistence.flushCurrentDocument('test')
    expect(home.options.clearDraftSaveTimer).not.toHaveBeenCalled()
  })

  it('waits for an active Android save during a lifecycle flush', async () => {
    const { persistence, options } = createPersistence({
      documentState: dirtyAndroidDocumentState(),
      androidDocuments: [androidRecentRecord()],
    })
    let releaseFirstWrite!: () => void
    options.writeAndroidMarkdownDocument
      .mockImplementationOnce(() => new Promise<void>(resolve => (releaseFirstWrite = resolve)))
      .mockResolvedValueOnce(undefined)

    const first = persistence.saveAndroidDocument()
    options.documentState.value = dirtyAndroidDocumentState('# edits before backgrounding')
    const flush = persistence.flushCurrentDocument('app pause')

    await Promise.resolve()
    expect(options.writeAndroidMarkdownDocument).toHaveBeenCalledTimes(1)

    releaseFirstWrite()
    await expect(first).resolves.toBe(false)
    await flush
    expect(options.writeAndroidMarkdownDocument).toHaveBeenCalledTimes(2)
    expect(options.writeAndroidMarkdownDocument.mock.calls[1][1]).toBe(
      '# edits before backgrounding',
    )
  })

  it('flushes a temporary import even while the editor is unavailable', async () => {
    const { persistence, options } = createPersistence({
      documentState: createUntitledDocument({ markdown: 'in memory' }), hasEditor: false,
    })
    await persistence.flushCurrentDocument('page hide')
    expect(options.localDrafts.value[0]?.markdown).toBe('in memory')
  })

  it('saves a local draft to the device and cleans up the draft copy', async () => {
    const dirtyDraft = updateDocumentMarkdown(
      createUntitledDocument({ markdown: '', autosaveTarget: 'local-draft' }),
      '# Draft body',
      { markDirty: true },
    )
    const { persistence, options } = createPersistence({ documentState: dirtyDraft })

    const saved = await persistence.saveLocalDraftToAndroidDocument({ returnHomeAfterSave: true })

    expect(saved).toBe(true)
    expect(options.rememberAndroidDocument).toHaveBeenCalledWith(
      expect.objectContaining({ sourceUri: 'content://provider/created.md' }),
    )
    expect(options.localDrafts.value).toEqual([])
    expect(options.promptLocalDraftSaveOnExit.value).toBe(false)
    expect(options.documentState.value.autosaveTarget).toBe('android-document')
    expect(options.closeEditorToHome).toHaveBeenCalled()
    expect(options.savingLocalDraftToAndroid.value).toBe(false)
  })

  it('allows saving an intentionally cleared draft to the device after autosave', async () => {
    const { persistence, options } = createPersistence()
    expect(await persistence.saveLocalDraftToAndroidDocument()).toBe(false)
    expect(options.createAndroidMarkdownDocument).not.toHaveBeenCalled()
    for (const markdown of ['first body', '']) {
      options.documentState.value = updateDocumentMarkdown(options.documentState.value, markdown)
      expect(await persistence.saveDraft()).toBe(true)
    }
    expect(await persistence.saveLocalDraftToAndroidDocument()).toBe(true)
    expect(options.createAndroidMarkdownDocument).toHaveBeenCalledWith('', expect.any(String), expect.any(Object))
  })

  it('does not close a newer edit when a device save is finishing', async () => {
    const { persistence, options } = createPersistence({
      documentState: createUntitledDocument({ markdown: 'before', autosaveTarget: 'local-draft' }),
    })
    options.persistLocalDrafts.mockImplementation(async change => {
      options.localDrafts.value = change(options.localDrafts.value)
      if (!options.localDrafts.value.length)
        options.documentState.value = updateDocumentMarkdown(options.documentState.value, 'latest', { markDirty: true })
    })
    expect(await persistence.saveLocalDraftToAndroidDocument({ returnHomeAfterSave: true })).toBe(false)
    expect(options.documentState.value.markdown).toBe('latest')
    expect(options.documentState.value.isDirty).toBe(true)
    expect(options.closeEditorToHome).not.toHaveBeenCalled()
  })

  it('does not save another document when the original draft changes during storage I/O', async () => {
    const { persistence, options } = createPersistence({
      documentState: createUntitledDocument({ markdown: 'before', autosaveTarget: 'local-draft' }),
    })
    options.persistLocalDrafts.mockImplementation(async () => {
      options.documentState.value = dirtyAndroidDocumentState()
    })
    expect(await persistence.saveLocalDraftToAndroidDocument()).toBe(false)
    expect(options.createAndroidMarkdownDocument).not.toHaveBeenCalled()
    expect(options.savingLocalDraftToAndroid.value).toBe(false)
  })

  it('does not claim a failed local save succeeded after the device picker is canceled', async () => {
    const { persistence, options } = createPersistence({
      documentState: createUntitledDocument({ markdown: 'before', autosaveTarget: 'local-draft' }),
    })
    options.persistLocalDrafts.mockImplementation(async () => { throw new Error('quota') })
    options.createAndroidMarkdownDocument.mockResolvedValue({ canceled: true })
    expect(await persistence.saveLocalDraftToAndroidDocument()).toBe(false)
    expect(options.status.value).toBe('Autosave failed')
  })

  it('keeps the confirmed local revision when the destination write fails', async () => {
    const { options, persistence } = createPersistence({ markdownSnapshot: 'draft' })
    options.createAndroidMarkdownDocument.mockRejectedValueOnce(new Error('permission'))
    expect(await persistence.saveLocalDraftToAndroidDocument()).toBe(false)
    expect(options.status.value).toBe('user message: permission')
    expect(options.documentState.value).toMatchObject({
      autosaveTarget: 'local-draft', isDirty: false, autosaveState: 'clean',
    })
    expect(options.localDrafts.value[0]?.markdown).toBe('draft')
  })

  it('never claims a local copy or closes on temporary access after a quota error', async () => {
    const { options, persistence } = createPersistence({ markdownSnapshot: 'temporary' })
    options.persistLocalDrafts.mockImplementationOnce(() => { throw new Error('quota') })
    options.createAndroidMarkdownDocument.mockResolvedValueOnce({ ...createdDocument, persisted: false })
    expect(await persistence.saveLocalDraftToAndroidDocument({ returnHomeAfterSave: true })).toBe(false)
    expect(options.status.value).toBe('transient only')
    expect(options.closeEditorToHome).not.toHaveBeenCalled()
    expect(options.documentState.value.isDirty).toBe(true)
  })

  it('keeps a clean original clean when saving a copy fails', async () => {
    const documentState = createUntitledDocument({
      sourceUri: ANDROID_URI, autosaveTarget: 'android-document', markdown: 'original',
    })
    const { options, persistence } = createPersistence({ documentState })
    options.createAndroidMarkdownDocument.mockRejectedValueOnce(new Error('permission'))
    expect(await persistence.saveAndroidDocumentCopy()).toBe(false)
    expect(options.documentState.value).toEqual(documentState)
    expect(options.onSaveAsStatus).toHaveBeenLastCalledWith('user message: permission')
    expect(await persistence.saveAndroidDocument()).toBe(true)
    expect(options.writeAndroidMarkdownDocument).not.toHaveBeenCalled()
  })

  it('keeps the original line endings and BOM after adopting a copy', async () => {
    const documentState = createUntitledDocument({
      sourceUri: ANDROID_URI, autosaveTarget: 'android-document', markdown: 'original\r\n',
      encoding: 'utf16le', hasEncodingBom: true,
    })
    const { options, persistence } = createPersistence({ documentState })
    options.markdownSaveSettings.value = { ...DEFAULT_MARKDOWN_SAVE_SETTINGS, encoding: 'utf16le' }
    expect(await persistence.saveAndroidDocumentCopy()).toBe(true)
    expect(options.onSaveAsStatus).toHaveBeenLastCalledWith('Editing the saved copy')
    expect(options.createAndroidMarkdownDocument).toHaveBeenCalledWith(
      'original\r\n', expect.any(String), { encoding: 'utf16le', writeBom: true },
    )
    options.documentState.value = updateDocumentMarkdown(options.documentState.value, 'next\nline\n')
    expect(await persistence.saveAndroidDocument()).toBe(true)
    expect(options.writeAndroidMarkdownDocument).toHaveBeenCalledWith(
      createdDocument.sourceUri, 'next\r\nline\r\n', { encoding: 'utf16le', writeBom: true },
    )
  })

  it('keeps a completed device save when removing the draft fails', async () => {
    const { persistence, options } = createPersistence({
      documentState: createUntitledDocument({ markdown: '# Saved', autosaveTarget: 'local-draft' }),
    })
    options.persistLocalDrafts.mockImplementation(change => {
      const drafts = change(options.localDrafts.value)
      if (!drafts.length) return Promise.reject(new Error('database unavailable'))
      options.localDrafts.value = drafts
    })

    await expect(persistence.saveLocalDraftToAndroidDocument()).resolves.toBe(true)
    expect(options.documentState.value.autosaveTarget).toBe('android-document')
    expect(options.status.value).toBe('Saved')
    expect(options.homeNotice.value).toBe('Could not remove the local draft.')
    expect(options.localDrafts.value[0].markdown).toBe('# Saved')
  })

  it('saves to the device without overwriting unavailable draft storage', async () => {
    const { persistence, options } = createPersistence({
      documentState: createUntitledDocument({ markdown: '# Draft body', autosaveTarget: 'local-draft' }),
      canPersistLocalDrafts: false,
    })
    await expect(persistence.saveLocalDraftToAndroidDocument()).resolves.toBe(true)
    expect(options.persistLocalDrafts).not.toHaveBeenCalled()
  })

  it('reopens the exit prompt when a return-home draft save is canceled', async () => {
    const dirtyDraft = updateDocumentMarkdown(
      createUntitledDocument({ markdown: '', autosaveTarget: 'local-draft' }),
      '# Draft body',
      { markDirty: true },
    )
    const { persistence, options } = createPersistence({ documentState: dirtyDraft })
    options.draftExitPromptOpen.value = true
    options.createAndroidMarkdownDocument.mockResolvedValue({ canceled: true })

    const saved = await persistence.saveLocalDraftToAndroidDocument({ returnHomeAfterSave: true })

    expect(saved).toBe(false)
    expect(options.draftExitPromptOpen.value).toBe(true)
  })

  it('saves a copy and clears the prompt without claiming the original was saved', async () => {
    const recoveryDraft: LocalDraftRecord = {
      id: `android-recovery:${ANDROID_URI}`,
      markdown: '# stale recovery',
      createdAt: '2026-07-10T00:00:00.000Z',
      updatedAt: '2026-07-10T00:00:00.000Z',
      lastSavedAt: null,
    }
    const { persistence, options } = createPersistence({
      documentState: dirtyAndroidDocumentState(),
      drafts: [recoveryDraft],
      androidDocuments: [androidRecentRecord()],
    })
    options.androidExitPromptOpen.value = true

    const saved = await persistence.saveAndroidDocumentCopy()

    expect(saved).toBe(true)
    expect(options.rememberAndroidDocument).toHaveBeenCalledWith(
      expect.objectContaining({ sourceUri: 'content://provider/created.md' }),
    )
    expect(options.androidExitPromptOpen.value).toBe(false)
    expect(options.localDrafts.value).toEqual([recoveryDraft])
  })

  it('does not adopt a saved copy or close if the picker returns after an undo', async () => {
    const { persistence, options, revision } = createPersistence({ documentState: dirtyAndroidDocumentState() })
    options.createAndroidMarkdownDocument.mockImplementation(async () => {
      revision.value += 2
      return createdDocument
    })
    expect(await persistence.saveAndroidDocumentCopy({ returnHomeAfterSave: true })).toBe(false)
    expect(options.documentState.value.sourceUri).toBe(ANDROID_URI)
    expect(options.closeEditorToHome).not.toHaveBeenCalled()
  })

  it.each(['saveAndroidDocumentCopy', 'saveLocalDraftToAndroidDocument'] as const)(
    'does not switch targets if composition starts while %s is pending', async save => {
      const documentState = save === 'saveAndroidDocumentCopy'
        ? dirtyAndroidDocumentState() : createUntitledDocument({ markdown: 'draft' })
      const { persistence, options, pendingComposition } = createPersistence({ documentState })
      options.createAndroidMarkdownDocument.mockImplementation(async () => {
        pendingComposition.value = true
        return createdDocument
      })
      expect(await persistence[save]({ returnHomeAfterSave: true })).toBe(false)
      expect(options.documentState.value.id).toBe(documentState.id)
      expect(options.closeEditorToHome).not.toHaveBeenCalled()
      expect(options.rememberAndroidDocument).not.toHaveBeenCalled()
    },
  )

  it('keeps the current edit when returning from a stale Save a copy request', async () => {
    const { persistence, options } = createPersistence({ documentState: dirtyAndroidDocumentState() })
    options.createAndroidMarkdownDocument.mockImplementation(async () => {
      options.documentState.value = dirtyAndroidDocumentState('latest')
      return createdDocument
    })
    expect(await persistence.saveAndroidDocumentCopy({ returnHomeAfterSave: true })).toBe(false)
    expect(options.documentState.value.markdown).toBe('latest')
    expect(options.closeEditorToHome).not.toHaveBeenCalled()
  })

  it.each(['shareCurrentMarkdownDocument', 'exportCurrentDocumentPdf'] as const)(
    'starts only one %s while saving the draft',
    async action => {
      const { delivery, options } = createPersistence({
        documentState: createUntitledDocument({ markdown: 'share once', autosaveTarget: 'local-draft' }),
      })
      const first = delivery[action]()
      expect(await delivery[action]()).toBeNull()
      expect(await first).toMatchObject({ status: 'Share sheet opened' })
      expect(options.persistLocalDrafts).toHaveBeenCalledOnce()
    },
  )

  it('uses the same text and share settings even if they change while saving', async () => {
    const { delivery, options } = createPersistence({
      documentState: createUntitledDocument({ markdown: editorMarkdown }),
    })
    const sharing = delivery.shareCurrentMarkdownDocument()
    options.imageSharingSettings.value.shareImages = 'link-only'
    expect(await sharing).toMatchObject({ kind: 'shared' })
    expect(options.captureEditorSnapshot).toHaveBeenCalledWith(true)
    expect(options.localDrafts.value[0]?.markdown).toBe(editorMarkdown)
    expect(options.shareAndroidMarkdownDocument).toHaveBeenCalledWith(
      editorMarkdown, expect.any(String), expect.objectContaining({ attachImages: true }),
    )
  })

  it.each(['shareCurrentMarkdownDocument', 'exportCurrentDocumentPdf'] as const)(
    'keeps the unedited table source through %s and saves the first real edit', async action => {
      const now = '2026-07-10T00:00:00.000Z'
      const stored = { id: 'table', markdown: '| A | B |\n| - | - |\n| x | y |\n', createdAt: now, updatedAt: now, lastSavedAt: now }
      const normalized = '| A   | B   |\n| --- | --- |\n| x   | y   |\n'
      const { delivery, options, persistence, revision } = createPersistence({
        documentState: updateDocumentMarkdown(createDocumentStateFromLocalDraft(stored), normalized, { markDirty: false }),
        drafts: [stored],
      })
      revision.value = 0
      await delivery[action]()
      await persistence.saveDraft() // the chooser also backgrounds the editor
      expect(options.persistLocalDrafts).not.toHaveBeenCalled()
      expect(options.localDrafts.value[0]?.markdown).toBe(stored.markdown)
      options.documentState.value = updateDocumentMarkdown(options.documentState.value, normalized + 'new text')
      await delivery[action]()
      expect(options.persistLocalDrafts).toHaveBeenCalledOnce()
      expect(options.localDrafts.value[0]?.markdown).toBe(normalized + 'new text')
    },
  )

  it.each(['shareCurrentMarkdownDocument', 'exportCurrentDocumentPdf'] as const)(
    'keeps the draft failure visible after a successful %s', async action => {
      const { delivery, options } = createPersistence({ markdownSnapshot: 'only in memory' })
      options.persistLocalDrafts.mockImplementationOnce(() => { throw new Error('quota') })
      const delivered = await delivery[action]()
      expect(delivered).toMatchObject({ status: 'Share sheet opened' })
      expect(options.deliveryStatus.value).toBe(action === 'exportCurrentDocumentPdf' ? 'PDF share sheet opened' : 'Share sheet opened')
      expect(options.status.value).toBe('Autosave failed')
      expect(options.documentState.value.isDirty).toBe(true)
    },
  )

  it('keeps a write failure that arrives while the share sheet is opening', async () => {
    const { delivery, persistence, options } = createPersistence({ documentState: dirtyAndroidDocumentState() })
    options.writeAndroidMarkdownDocument.mockRejectedValueOnce(new Error('provider offline'))
    options.shareAndroidMarkdownDocument.mockImplementationOnce(async () => {
      await persistence.saveAndroidDocument()
      return { displayName: 'x.md', sharedFileCount: 1 }
    })
    expect(await delivery.shareCurrentMarkdownDocument()).toMatchObject({ kind: 'shared' })
    expect(options.status.value).toContain('provider offline')
  })

  it('shares the current document and restores the busy flag', async () => {
    const { delivery, options } = createPersistence({
      documentState: dirtyAndroidDocumentState(),
    })

    const shared = await delivery.shareCurrentMarkdownDocument()

    expect(shared?.kind).toBe('shared')
    expect(options.deliveryStatus.value).toBe('Share sheet opened')
    expect(options.sharingCurrentDocument.value).toBe(false)
  })

  it('refuses to share while a share is already in flight', async () => {
    const { delivery, options } = createPersistence({
      documentState: dirtyAndroidDocumentState(),
    })
    options.sharingCurrentDocument.value = true

    const shared = await delivery.shareCurrentMarkdownDocument()

    expect(shared).toBeNull()
    expect(options.shareAndroidMarkdownDocument).not.toHaveBeenCalled()
  })

  it('exports the current document as a PDF and restores the busy flag', async () => {
    const { delivery, options, renderPdfExportHtml } = createPersistence({
      documentState: dirtyAndroidDocumentState(),
    })

    const exported = await delivery.exportCurrentDocumentPdf()

    expect(exported?.kind).toBe('exported')
    expect(options.closeEditorMenu).toHaveBeenCalled()
    expect(options.captureEditorSnapshot).toHaveBeenCalledWith(true)
    expect(renderPdfExportHtml).toHaveBeenCalledWith(
      expect.objectContaining({ textDirection: 'ltr' }),
    )
    expect(options.exportAndroidMarkdownPdf).toHaveBeenCalled()
    expect(options.deliveryStatus.value).toBe('PDF share sheet opened')
    expect(options.exportingPdfDocument.value).toBe(false)
  })

  it('autosaves a local draft before exporting it as a PDF', async () => {
    const dirtyDraft = updateDocumentMarkdown(
      createUntitledDocument({ markdown: '', autosaveTarget: 'local-draft' }),
      '# Draft body',
      { markDirty: true },
    )
    const { delivery, options } = createPersistence({ documentState: dirtyDraft })

    const pending = delivery.exportCurrentDocumentPdf()
    expect(options.capturePdfRenderer).toHaveBeenCalledOnce()
    expect(options.captureEditorSnapshot).toHaveBeenCalledWith(true)
    expect(await pending).toMatchObject({ kind: 'exported' })
    expect(options.localDrafts.value[0]?.markdown).toBe('# Draft body')
    expect(options.exportAndroidMarkdownPdf).toHaveBeenCalled()
  })

  it('surfaces PDF export failures as status text and clears the busy flag', async () => {
    const { delivery, options } = createPersistence({
      documentState: dirtyAndroidDocumentState(),
    })
    options.exportAndroidMarkdownPdf.mockRejectedValue(new Error('print failed'))

    const exported = await delivery.exportCurrentDocumentPdf()

    expect(exported?.kind).toBe('failed')
    expect(options.deliveryStatus.value).toBe('user message: print failed')
    expect(options.exportingPdfDocument.value).toBe(false)
  })

  it('refuses to export while a PDF export is already in flight', async () => {
    const { delivery, options } = createPersistence({
      documentState: dirtyAndroidDocumentState(),
    })
    options.exportingPdfDocument.value = true

    const exported = await delivery.exportCurrentDocumentPdf()

    expect(exported).toBeNull()
    expect(options.capturePdfRenderer).not.toHaveBeenCalled()
  })

  it('cancels a rendering PDF before it can open the native share sheet', async () => {
    const { delivery, options, renderPdfExportHtml } = createPersistence({ documentState: dirtyAndroidDocumentState() })
    renderPdfExportHtml.mockImplementationOnce(async () => {
      delivery.cancelCurrentPdfExport()
      return '<p>cancelled</p>'
    })
    expect(await delivery.exportCurrentDocumentPdf()).toMatchObject({ kind: 'cancelled' })
    expect(options.exportAndroidMarkdownPdf).not.toHaveBeenCalled()
    expect(options.exportingPdfDocument.value).toBe(false)
    expect(options.deliveryStatus.value).toBe('PDF export cancelled')
    expect(options.documentState.value.isDirty).toBe(true)
  })

  it('keeps printing the chosen revision while edits continue without leaving a stale busy message', async () => {
    const { delivery, options, renderPdfExportHtml } = createPersistence({ documentState: dirtyAndroidDocumentState('first') })
    renderPdfExportHtml.mockImplementationOnce(async ({ markdown }: { markdown: string }) => {
      options.documentState.value = dirtyAndroidDocumentState('next')
      return '<p>' + markdown + '</p>'
    })
    await delivery.exportCurrentDocumentPdf()
    expect(options.exportAndroidMarkdownPdf.mock.calls[0]?.[0]).toBe('<p>first</p>')
    expect(options.deliveryStatus.value).toBe('PDF share sheet opened')
    expect(options.documentState.value.markdown).toBe('next')
  })

  it('ignores a late print failure after switching documents and starting a new export', async () => {
    const { delivery, options } = createPersistence({ documentState: dirtyAndroidDocumentState() })
    let fail!: () => void
    options.exportAndroidMarkdownPdf.mockImplementationOnce((_html, _name, signal) =>
      new Promise((_, reject) => {
        fail = () => {
          expect(signal.aborted).toBe(true)
          reject(new Error('old adapter closed'))
        }
      }))
    const old = delivery.exportCurrentDocumentPdf()
    await vi.waitFor(() => expect(options.exportAndroidMarkdownPdf).toHaveBeenCalledOnce())
    delivery.cancelCurrentPdfExport()
    options.getSessionId.mockReturnValue(Symbol())
    options.documentState.value = dirtyAndroidDocumentState('new file')
    options.exportAndroidMarkdownPdf.mockResolvedValueOnce({ hasMissingImages: true })
    await delivery.exportCurrentDocumentPdf()
    fail()
    expect(await old).toMatchObject({ kind: 'cancelled' })
    expect(options.deliveryStatus.value).toBe('PDF created with missing images')
    expect(options.exportingPdfDocument.value).toBe(false)
  })
})
