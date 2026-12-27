import { describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { editorMarkdown } from '../../../tests/fixtures/editorMarkdown'
import { createCurrentDocumentPersistence } from './currentDocumentPersistence'
import type { AppScreen } from '../../lib/appExitDecisions'
import type { OpenedAndroidDocument } from '../../lib/androidDocuments'
import {
  createUntitledDocument,
  updateDocumentMarkdown,
  type MarkdownDocumentState,
} from '../../lib/documentState'
import type { LocalDraftRecord } from '../../lib/localDrafts'
import type { RecentDocumentRecord } from '../../lib/recentDocuments'
import type { ImageSharingSettings } from '../android-documents/imageSharingSettings'
import { DEFAULT_MARKDOWN_SAVE_SETTINGS } from '../settings/advancedSettings'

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
    getEditorMarkdownSnapshot: vi.fn(
      () => overrides.markdownSnapshot ?? documentState.value.markdown,
    ),
    syncDocumentFromEditor: vi.fn(() => documentState.value),
    closeEditorMenu: vi.fn(),
    closeEditorToHome: vi.fn(),
    isLocalDraftDocument: () => documentState.value.autosaveTarget === 'local-draft',
    canSaveAndroidDocumentCopy: () => true,
    canShareCurrentDocument: () => true,
    canPersistLocalDrafts: () => overrides.canPersistLocalDrafts ?? true,
    canPersistAndroidRecoveryDrafts: () => overrides.canPersistRecoveryDrafts ?? true,
    getTransientAndroidSaveMessage: () => 'transient message',
    getAndroidEditorStatus: () => 'Saved',
    getDraftLogStats: () => ({ characters: 0, words: 0, lines: 0 }),
    persistLocalDrafts: vi.fn((drafts: LocalDraftRecord[]) => {
      localDrafts.value = drafts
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
    markdownSaveSettings: ref(DEFAULT_MARKDOWN_SAVE_SETTINGS),
    imageSharingSettings: ref<ImageSharingSettings>({
      shareImages: 'attach',
      shareLinkedImages: false,
      imageCopyImages: true,
    }),
    androidSaveRecoveryMessage: 'Save failed. A local recovery draft was kept.',
    appLogger: noopLogger,
    documentLogger: noopLogger,
    draftLogger: noopLogger,
  }

  return { persistence: createCurrentDocumentPersistence(options), options, renderPdfExportHtml }
}

describe('currentDocumentPersistence', () => {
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
      await createPersistence({ canPersistLocalDrafts: false, markdownSnapshot: '   ' })
        .persistence.saveDraft(),
    ).toBe(true)

    // Content that cannot be persisted (drafts disabled, or a storage failure) is not.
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
    const { persistence, options } = createPersistence()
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
    expect(enabled.options.getEditorMarkdownSnapshot).not.toHaveBeenCalled()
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
    // The workflow prefixes the user-facing failure before the recovery note.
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
  })

  it('defers recovery persistence when the caller needs the latest editor snapshot', async () => {
    const { persistence, options } = createPersistence({
      documentState: dirtyAndroidDocumentState(),
      androidDocuments: [androidRecentRecord()],
    })
    options.writeAndroidMarkdownDocument.mockRejectedValue(new Error('disk full'))

    const saved = await persistence.saveAndroidDocument({ persistRecoveryDraftOnFailure: false })

    expect(saved).toBe(false)
    expect(options.persistLocalDrafts).not.toHaveBeenCalled()
    expect(options.status.value).toBe('user message: disk full')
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
    const second = await persistence.saveAndroidDocument()
    expect(second).toBe(false)
    expect(options.writeAndroidMarkdownDocument).toHaveBeenCalledTimes(1)

    // Keep the document dirty for the rescheduling check on completion.
    options.documentState.value = dirtyAndroidDocumentState('# even newer')
    releaseWrite()
    await first

    expect(options.scheduleAndroidDocumentSave).toHaveBeenCalledTimes(1)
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
    const guarded = persistence.saveAndroidDocument({ waitForPendingSave: true })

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

  it('does not close a newer edit when a device save is finishing', async () => {
    const { persistence, options } = createPersistence({
      documentState: createUntitledDocument({ markdown: 'before', autosaveTarget: 'local-draft' }),
    })
    options.persistLocalDrafts.mockImplementation(async drafts => {
      options.localDrafts.value = drafts
      if (!drafts.length)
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

  it('keeps a completed device save when removing the draft fails', async () => {
    const { persistence, options } = createPersistence({
      documentState: createUntitledDocument({ markdown: '# Saved', autosaveTarget: 'local-draft' }),
    })
    options.persistLocalDrafts.mockImplementation(drafts => {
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

  it('saves a copy, clears the exit prompt, and removes the original recovery draft', async () => {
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
    expect(options.localDrafts.value).toEqual([])
  })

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
      const { persistence, options } = createPersistence({
        documentState: createUntitledDocument({ markdown: 'share once', autosaveTarget: 'local-draft' }),
      })
      const first = persistence[action]()
      expect(await persistence[action]()).toBe(false)
      expect(await first).toBe(true)
      expect(options.persistLocalDrafts).toHaveBeenCalledOnce()
    },
  )

  it('uses the same text and share settings even if they change while saving', async () => {
    const { persistence, options } = createPersistence({
      documentState: createUntitledDocument({ markdown: editorMarkdown }),
    })
    const sharing = persistence.shareCurrentMarkdownDocument()
    options.imageSharingSettings.value.shareImages = 'link-only'
    expect(await sharing).toBe(true)
    expect(options.getEditorMarkdownSnapshot).not.toHaveBeenCalled()
    expect(options.localDrafts.value[0]?.markdown).toBe(editorMarkdown)
    expect(options.shareAndroidMarkdownDocument).toHaveBeenCalledWith(
      editorMarkdown, expect.any(String), expect.objectContaining({ attachImages: true }),
    )
  })

  it('shares the current document and restores the busy flag', async () => {
    const { persistence, options } = createPersistence({
      documentState: dirtyAndroidDocumentState(),
    })

    const shared = await persistence.shareCurrentMarkdownDocument()

    expect(shared).toBe(true)
    expect(options.status.value).toBe('Share sheet opened')
    expect(options.sharingCurrentDocument.value).toBe(false)
  })

  it('refuses to share while a share is already in flight', async () => {
    const { persistence, options } = createPersistence({
      documentState: dirtyAndroidDocumentState(),
    })
    options.sharingCurrentDocument.value = true

    const shared = await persistence.shareCurrentMarkdownDocument()

    expect(shared).toBe(false)
    expect(options.shareAndroidMarkdownDocument).not.toHaveBeenCalled()
  })

  it('exports the current document as a PDF and restores the busy flag', async () => {
    const { persistence, options, renderPdfExportHtml } = createPersistence({
      documentState: dirtyAndroidDocumentState(),
    })

    const exported = await persistence.exportCurrentDocumentPdf()

    expect(exported).toBe(true)
    expect(options.closeEditorMenu).toHaveBeenCalled()
    expect(options.syncDocumentFromEditor).toHaveBeenCalledWith(true, true)
    expect(renderPdfExportHtml).toHaveBeenCalledWith(
      expect.objectContaining({ textDirection: 'ltr' }),
    )
    expect(options.exportAndroidMarkdownPdf).toHaveBeenCalled()
    expect(options.status.value).toBe('Share sheet opened')
    expect(options.exportingPdfDocument.value).toBe(false)
  })

  it('autosaves a local draft before exporting it as a PDF', async () => {
    const dirtyDraft = updateDocumentMarkdown(
      createUntitledDocument({ markdown: '', autosaveTarget: 'local-draft' }),
      '# Draft body',
      { markDirty: true },
    )
    const { persistence, options } = createPersistence({ documentState: dirtyDraft })

    const pending = persistence.exportCurrentDocumentPdf()
    expect(options.capturePdfRenderer).toHaveBeenCalledOnce()
    expect(options.getEditorMarkdownSnapshot).not.toHaveBeenCalled()
    expect(await pending).toBe(true)
    expect(options.localDrafts.value[0]?.markdown).toBe('# Draft body')
    expect(options.exportAndroidMarkdownPdf).toHaveBeenCalled()
  })

  it('surfaces PDF export failures as status text and clears the busy flag', async () => {
    const { persistence, options } = createPersistence({
      documentState: dirtyAndroidDocumentState(),
    })
    options.exportAndroidMarkdownPdf.mockRejectedValue(new Error('print failed'))

    const exported = await persistence.exportCurrentDocumentPdf()

    expect(exported).toBe(false)
    expect(options.status.value).toBe('user message: print failed')
    expect(options.exportingPdfDocument.value).toBe(false)
  })

  it('refuses to export while a PDF export is already in flight', async () => {
    const { persistence, options } = createPersistence({
      documentState: dirtyAndroidDocumentState(),
    })
    options.exportingPdfDocument.value = true

    const exported = await persistence.exportCurrentDocumentPdf()

    expect(exported).toBe(false)
    expect(options.capturePdfRenderer).not.toHaveBeenCalled()
  })
})
