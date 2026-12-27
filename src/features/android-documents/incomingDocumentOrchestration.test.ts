import { describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { createDocumentSession } from '../document-session/documentSession'
import type { DocumentSnapshot } from '../document-session/documentSnapshot'
import type { DocumentSaveResult } from '../document-session/currentDocumentPersistence'
import { createIncomingDocumentOrchestration } from './incomingDocumentOrchestration'
import { installAndroidDocumentIntentListeners } from './androidDocumentIntentListeners'
import { getAndroidDocumentUserMessage, AndroidDocumentError } from '../../lib/androidDocuments'
import { createUntitledDocument } from '../../lib/documentState'
import type { AppScreen } from '../../lib/appExitDecisions'
import type { LocalDraftRecord } from '../../lib/localDrafts'

vi.mock('./androidDocumentIntentListeners', () => ({
  installAndroidDocumentIntentListeners: vi.fn(() => ({ remove: vi.fn() })),
}))

const noopLogger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() }

const incomingDocument = {
  canceled: false as const,
  sourceUri: 'content://test/incoming.md',
  displayName: 'incoming.md',
  providerName: 'Documents',
  pathHint: 'incoming.md',
  mimeType: 'text/markdown',
  markdown: '# Incoming',
  canWrite: true,
  persisted: true,
}

const sharedTextDocument = {
  canceled: false as const,
  sourceUri: null,
  displayName: 'Shared text',
  providerName: null,
  pathHint: null,
  mimeType: 'text/plain',
  markdown: '# Shared note',
  canWrite: false,
  persisted: false,
  shareKind: 'text' as const,
}

function createOrchestration(overrides: {
  currentScreen?: AppScreen
  documentState?: ReturnType<typeof createUntitledDocument>
  saveResult?: boolean
  draftSaved?: boolean
  recoveryKept?: boolean
  canPersistDrafts?: boolean
  localDrafts?: LocalDraftRecord[]
} = {}) {
  const documentState = ref(overrides.documentState ?? createUntitledDocument())
  const id = Symbol()
  const revision = ref(7)
  const options = {
    currentScreen: ref<AppScreen>(overrides.currentScreen ?? 'home'),
    documentState,
    localDrafts: ref<LocalDraftRecord[]>(overrides.localDrafts ?? []),
    homeNotice: ref<string | null>(null),
    status: ref('Ready'),
    draftExitPromptOpen: ref(true),
    androidExitPromptOpen: ref(true),
    promptLocalDraftSaveOnExit: ref(false),
    currentAndroidDocumentCanWrite: ref(true),
    sharedTextImportedMessage: 'Imported shared text as a local draft.',
    incomingFileImportedMessage: 'Imported this file as a local draft.',
    openWithTemporaryAccessMessage: 'open-with temporary access',
    shareTemporaryAccessMessage: 'share temporary access',
    hasDocument: () => overrides.currentScreen === 'editor',
    isChoosingDestination: vi.fn(() => false),
    editorReady: ref(true),
    onEditorReady: vi.fn(),
    openEditor: vi.fn().mockResolvedValue(undefined),
    closeEditorMenu: vi.fn(),
    closeEditorToolbar: vi.fn(),
    rememberAndroidDocument: vi.fn(),
    protectIncomingDocumentImages: vi.fn(),
    readExitSnapshot: vi.fn(() => overrides.currentScreen === 'editor' ? {
      session: id, document: { ...documentState.value }, revision: revision.value,
      editorGeneration: 1, pendingComposition: false,
    } : null),
    saveSnapshot: vi.fn(async (snapshot: DocumentSnapshot): Promise<DocumentSaveResult> => {
      const local = snapshot.document.autosaveTarget === 'local-draft'
      if ((local ? overrides.draftSaved : overrides.saveResult) !== false) return { snapshot, kind: 'saved' }
      return { snapshot, kind: 'failed', recovered: !local && (overrides.recoveryKept ?? true) }
    }),
    canPersistLocalDrafts: () => overrides.canPersistDrafts ?? true,
    persistLocalDrafts: vi.fn(),
    confirmIncomingOpenAfterBlockedPreserve: vi.fn(),
    getAndroidDocumentUserMessage,
    appLogger: noopLogger,
    documentLogger: noopLogger,
  }

  const session = createDocumentSession({
    ...options,
    resetWorkspace() {
      options.androidExitPromptOpen.value = false
      options.draftExitPromptOpen.value = false
      options.closeEditorMenu()
      options.closeEditorToolbar()
    },
  })
  const orchestration = createIncomingDocumentOrchestration({ ...options, beginOpen: session.beginOpen })
  return { orchestration, options, session, revision }
}

describe('incomingDocumentOrchestration', () => {
  it('surfaces rejected open-with events without opening anything', async () => {
    const { orchestration, options } = createOrchestration()
    const error = new AndroidDocumentError(
      'UNSUPPORTED_OPEN_WITH_DOCUMENT',
      'Open a Markdown document',
    )

    await orchestration.handleOpenWithDocumentEvent({ document: null, error })

    expect(options.homeNotice.value).toBe('Open a Markdown file.')
    expect(options.status.value).toBe('Open a Markdown file.')
    expect(options.rememberAndroidDocument).not.toHaveBeenCalled()
    expect(options.saveSnapshot).not.toHaveBeenCalled()
  })

  it('opens an open-with document from home without preserving anything', async () => {
    const { orchestration, options } = createOrchestration({ currentScreen: 'home' })

    await orchestration.handleOpenWithDocumentEvent({ document: incomingDocument, error: null })

    expect(options.saveSnapshot).not.toHaveBeenCalled()
    expect(options.draftExitPromptOpen.value).toBe(false)
    expect(options.androidExitPromptOpen.value).toBe(false)
    expect(options.closeEditorMenu).toHaveBeenCalled()
    expect(options.closeEditorToolbar).toHaveBeenCalled()
    expect(options.rememberAndroidDocument).toHaveBeenCalledWith(incomingDocument)
  })

  it('keeps edits saved after Android read the same URI for an open-with intent', async () => {
    const { orchestration, options } = createOrchestration({
      currentScreen: 'editor',
      documentState: {
        ...createUntitledDocument({
          sourceUri: incomingDocument.sourceUri, autosaveTarget: 'android-document', markdown: 'newer',
        }),
        isDirty: true,
      },
    })

    await orchestration.handleOpenWithDocumentEvent({ document: incomingDocument, error: null })

    expect(options.saveSnapshot).toHaveBeenCalledOnce()
    expect(options.openEditor).not.toHaveBeenCalled()
    expect(options.documentState.value.markdown).toBe('newer')

    options.documentState.value.isDirty = false
    await orchestration.handleOpenWithDocumentEvent({ document: incomingDocument, error: null })
    expect(options.documentState.value.markdown).toBe(incomingDocument.markdown)
  })

  it('preserves an open local draft before an incoming open', async () => {
    const { orchestration, options } = createOrchestration({
      currentScreen: 'editor',
      documentState: createUntitledDocument({ markdown: '# Draft', autosaveTarget: 'local-draft' }),
    })

    await orchestration.handleOpenWithDocumentEvent({ document: incomingDocument, error: null })

    expect(options.saveSnapshot.mock.calls[0]?.[0].document.markdown).toBe('# Draft')
  })

  it('keeps a recovery draft when preserving an Android document fails to save', async () => {
    const documentState = {
      ...createUntitledDocument({
        markdown: '# Device doc',
        autosaveTarget: 'android-document',
        sourceUri: 'content://test/current.md',
      }),
      isDirty: true,
    }
    const { orchestration, options } = createOrchestration({
      currentScreen: 'editor',
      documentState,
      saveResult: false,
    })

    await orchestration.handleOpenWithDocumentEvent({ document: incomingDocument, error: null })

    expect(options.saveSnapshot).toHaveBeenCalledOnce()
    expect(options.saveSnapshot.mock.calls[0]?.[0].document).toMatchObject({
      sourceUri: 'content://test/current.md', markdown: '# Device doc',
    })
    // A durable recovery write counts as preserved, so the incoming doc opens.
    expect(options.confirmIncomingOpenAfterBlockedPreserve).not.toHaveBeenCalled()
    expect(options.rememberAndroidDocument).toHaveBeenCalled()
  })

  it('blocks the incoming open when a failed Android save cannot be recovered', async () => {
    const documentState = {
      ...createUntitledDocument({
        markdown: '# Device doc',
        autosaveTarget: 'android-document',
        sourceUri: 'content://test/current.md',
      }),
      isDirty: true,
    }
    const { orchestration, options } = createOrchestration({
      currentScreen: 'editor',
      documentState,
      saveResult: false,
      recoveryKept: false,
    })

    await orchestration.handleOpenWithDocumentEvent({ document: incomingDocument, error: null })

    expect(options.confirmIncomingOpenAfterBlockedPreserve).toHaveBeenCalledTimes(1)
    const [request] = options.confirmIncomingOpenAfterBlockedPreserve.mock.calls[0]
    expect(request.incomingName).toBe('incoming.md')
    expect(typeof request.proceed).toBe('function')
    // The editor is not replaced and its chrome stays mounted.
    expect(options.rememberAndroidDocument).not.toHaveBeenCalled()
    expect(options.closeEditorMenu).not.toHaveBeenCalled()
  })

  it('blocks when a failed save leaves a dirty Android document blank', async () => {
    const documentState = {
      ...createUntitledDocument({
        markdown: '',
        autosaveTarget: 'android-document',
        sourceUri: 'content://test/current.md',
      }),
      isDirty: true,
    }
    const { orchestration, options } = createOrchestration({
      currentScreen: 'editor',
      documentState,
      saveResult: false,
      recoveryKept: false,
    })

    await orchestration.handleOpenWithDocumentEvent({ document: incomingDocument, error: null })

    expect(options.confirmIncomingOpenAfterBlockedPreserve).toHaveBeenCalledTimes(1)
    expect(options.saveSnapshot.mock.calls[0]?.[0].document.markdown).toBe('')
    expect(options.rememberAndroidDocument).not.toHaveBeenCalled()
  })

  it('blocks the incoming open when an unsaved local draft cannot be kept', async () => {
    const { orchestration, options } = createOrchestration({
      currentScreen: 'editor',
      documentState: createUntitledDocument({ markdown: '# Draft', autosaveTarget: 'local-draft' }),
      draftSaved: false,
    })

    await orchestration.handleShareDocumentEvent({ document: sharedTextDocument, error: null })

    expect(options.saveSnapshot).toHaveBeenCalled()
    expect(options.confirmIncomingOpenAfterBlockedPreserve).toHaveBeenCalledTimes(1)
    expect(options.confirmIncomingOpenAfterBlockedPreserve.mock.calls[0][0].incomingName).toBe(
      'Shared text',
    )
    // The shared text is not imported and the editor is not replaced.
    expect(options.openEditor).not.toHaveBeenCalled()
    expect(options.persistLocalDrafts).not.toHaveBeenCalled()
  })

  it('opens the incoming document when the user discards after a blocked preserve', async () => {
    const documentState = {
      ...createUntitledDocument({
        markdown: '# Device doc',
        autosaveTarget: 'android-document',
        sourceUri: 'content://test/current.md',
      }),
      isDirty: true,
    }
    const { orchestration, options } = createOrchestration({
      currentScreen: 'editor',
      documentState,
      saveResult: false,
      recoveryKept: false,
    })

    await orchestration.handleOpenWithDocumentEvent({ document: incomingDocument, error: null })
    expect(options.rememberAndroidDocument).not.toHaveBeenCalled()

    // Running the deferred proceed is the user's "Discard & open" choice.
    const [request] = options.confirmIncomingOpenAfterBlockedPreserve.mock.calls[0]
    await request.proceed()

    expect(options.closeEditorMenu).toHaveBeenCalled()
    expect(options.rememberAndroidDocument).toHaveBeenCalledWith(incomingDocument)
  })

  it('recovers the latest content after the awaited save, not the pre-save snapshot', async () => {
    const documentState = {
      ...createUntitledDocument({
        markdown: '# Before save',
        autosaveTarget: 'android-document',
        sourceUri: 'content://test/current.md',
      }),
      isDirty: true,
    }
    const { orchestration, options } = createOrchestration({
      currentScreen: 'editor',
      documentState,
    })
    // The provider write is still pending while the user keeps typing: the save
    // reports changed-during-save (false) and the editor now holds newer text.
    options.saveSnapshot.mockImplementationOnce(async snapshot => {
      options.documentState.value = {
        ...options.documentState.value,
        markdown: '# Edited during save',
      }
      return { snapshot, kind: 'superseded' }
    })

    await orchestration.handleOpenWithDocumentEvent({ document: incomingDocument, error: null })

    expect(options.saveSnapshot).toHaveBeenCalledTimes(2)
    expect(options.saveSnapshot.mock.calls[1][0].document.markdown).toBe('# Edited during save')
  })

  it('holds a second incoming open while a blocked prompt is still pending', async () => {
    const documentState = {
      ...createUntitledDocument({
        markdown: '# Device doc',
        autosaveTarget: 'android-document',
        sourceUri: 'content://test/current.md',
      }),
      isDirty: true,
    }
    const { orchestration, options } = createOrchestration({
      currentScreen: 'editor',
      documentState,
      saveResult: false,
      recoveryKept: false,
    })

    // First intent blocks and shows the prompt.
    await orchestration.handleOpenWithDocumentEvent({ document: incomingDocument, error: null })
    expect(options.confirmIncomingOpenAfterBlockedPreserve).toHaveBeenCalledTimes(1)
    expect(options.saveSnapshot).toHaveBeenCalledTimes(1)

    // A second intent arrives while the decision is pending. It must neither open
    // behind the prompt nor even run its own preservation yet (serialized).
    const secondDocument = {
      ...incomingDocument,
      sourceUri: 'content://test/second.md',
      displayName: 'second.md',
    }
    await orchestration.handleOpenWithDocumentEvent({ document: secondDocument, error: null })
    expect(options.rememberAndroidDocument).not.toHaveBeenCalled()
    expect(options.saveSnapshot).toHaveBeenCalledTimes(1)

    // Resolving the first decision drains the queued second intent, which then
    // preserves the current editor (still blocked) and prompts for the new doc.
    await orchestration.resolveIncomingDecision()
    expect(options.saveSnapshot).toHaveBeenCalledTimes(2)
    expect(options.confirmIncomingOpenAfterBlockedPreserve).toHaveBeenCalledTimes(2)
    expect(options.confirmIncomingOpenAfterBlockedPreserve.mock.calls[1][0].incomingName).toBe(
      'second.md',
    )
    expect(options.rememberAndroidDocument).not.toHaveBeenCalled()
  })

  it('continues with a queued incoming open after the active transaction fails', async () => {
    const { orchestration, options } = createOrchestration({ currentScreen: 'home' })
    let rejectFirst!: (error: Error) => void
    const firstOpen = new Promise<void>((_resolve, reject) => {
      rejectFirst = reject
    })
    options.openEditor
      .mockImplementationOnce(() => firstOpen)
      .mockResolvedValue(undefined)

    const first = orchestration.handleOpenWithDocumentEvent({
      document: incomingDocument,
      error: null,
    })
    await vi.waitFor(() => expect(options.rememberAndroidDocument).toHaveBeenCalledTimes(1))

    const secondDocument = {
      ...incomingDocument,
      sourceUri: 'content://test/second.md',
      displayName: 'second.md',
    }
    await orchestration.handleOpenWithDocumentEvent({ document: secondDocument, error: null })

    rejectFirst(new Error('open failed'))
    await first

    expect(options.rememberAndroidDocument).toHaveBeenCalledTimes(2)
    expect(options.rememberAndroidDocument).toHaveBeenLastCalledWith(secondDocument)
  })

  it('opens a persisted shared Markdown file through the durable open path', async () => {
    const { orchestration, options } = createOrchestration()

    await orchestration.handleShareDocumentEvent({
      document: {
        ...sharedTextDocument,
        sourceUri: 'content://test/shared.md',
        shareKind: 'stream',
        encoding: 'utf16le',
        hasEncodingBom: true,
        persisted: true,
      },
      error: null,
    })

    expect(options.documentState.value).toMatchObject({
      sourceUri: 'content://test/shared.md', encoding: 'utf16le', hasEncodingBom: true,
    })
    expect(options.persistLocalDrafts).not.toHaveBeenCalled()
  })

  it('imports a non-persistable shared Markdown file as a named local draft', async () => {
    const { orchestration, options } = createOrchestration()

    await orchestration.handleShareDocumentEvent({
      document: {
        ...sharedTextDocument,
        sourceUri: 'content://test/shared.md',
        displayName: 'Shared Stream.md',
        shareKind: 'stream',
      },
      error: null,
    })

    expect(options.rememberAndroidDocument).not.toHaveBeenCalled()
    expect(options.persistLocalDrafts).toHaveBeenCalledTimes(1)
    const drafts = options.persistLocalDrafts.mock.calls[0][0]([])
    expect(drafts[0]).toMatchObject({
      markdown: '# Shared note',
      displayName: 'Shared Stream.md',
    })
    expect(options.documentState.value.autosaveTarget).toBe('local-draft')
    expect(options.promptLocalDraftSaveOnExit.value).toBe(true)
    expect(options.openEditor).toHaveBeenCalledWith('# Shared note', undefined)
    expect(options.status.value).toBe('Imported this file as a local draft.')
  })

  it('imports a non-persistable open-with document as a named local draft', async () => {
    const { orchestration, options } = createOrchestration({ currentScreen: 'home' })
    const temporaryDocument = { ...incomingDocument, persisted: false, canWrite: false }

    await orchestration.handleOpenWithDocumentEvent({ document: temporaryDocument, error: null })

    expect(options.rememberAndroidDocument).not.toHaveBeenCalled()
    expect(options.persistLocalDrafts).toHaveBeenCalledTimes(1)
    const drafts = options.persistLocalDrafts.mock.calls[0][0]([])
    expect(drafts[0]).toMatchObject({
      markdown: '# Incoming',
      displayName: 'incoming.md',
    })
    expect(options.currentAndroidDocumentCanWrite.value).toBe(false)
    expect(options.openEditor).toHaveBeenCalledWith('# Incoming', undefined)
    expect(options.status.value).toBe('Imported this file as a local draft.')
  })

  it('keeps the temporary-access notice for open-with when local drafts are disabled', async () => {
    const { orchestration, options } = createOrchestration({ canPersistDrafts: false })
    const temporaryDocument = { ...incomingDocument, persisted: false, canWrite: false }

    await orchestration.handleOpenWithDocumentEvent({ document: temporaryDocument, error: null })

    expect(options.persistLocalDrafts).not.toHaveBeenCalled()
    expect(options.openEditor).toHaveBeenCalledWith('# Incoming', undefined)
    expect(options.homeNotice.value).toBe('open-with temporary access')
    expect(options.status.value).toBe('Opened temporarily')
  })

  it('never adopts a stored draft id while local drafts are disabled', async () => {
    // Stored drafts stay loaded in memory when persistence is off; adopting
    // one's id would let this session's Discard delete it from storage.
    const storedDraft = {
      id: 'stored-draft',
      markdown: '# Incoming',
      createdAt: '2026-07-01T00:00:00.000Z',
      updatedAt: '2026-07-01T00:00:00.000Z',
      lastSavedAt: '2026-07-01T00:00:00.000Z',
      displayName: 'incoming.md',
    }
    const { orchestration, options } = createOrchestration({
      canPersistDrafts: false,
      localDrafts: [storedDraft],
    })
    const temporaryDocument = { ...incomingDocument, persisted: false, canWrite: false }

    await orchestration.handleOpenWithDocumentEvent({ document: temporaryDocument, error: null })

    expect(options.documentState.value.id).not.toBe('stored-draft')
    expect(options.persistLocalDrafts).not.toHaveBeenCalled()
  })

  it('protects imported images referenced by non-persistable incoming documents', async () => {
    const { orchestration, options } = createOrchestration()
    const temporaryDocument = { ...incomingDocument, persisted: false, canWrite: false }

    await orchestration.handleOpenWithDocumentEvent({ document: temporaryDocument, error: null })
    expect(options.protectIncomingDocumentImages).toHaveBeenCalledWith(temporaryDocument)

    await orchestration.handleShareDocumentEvent({
      document: {
        ...sharedTextDocument,
        sourceUri: 'content://test/shared.md',
        displayName: 'Shared Stream.md',
        shareKind: 'stream',
      },
      error: null,
    })
    expect(options.protectIncomingDocumentImages).toHaveBeenCalledTimes(2)
  })

  it('opens an empty incoming file without persisting or claiming an import', async () => {
    const { orchestration, options } = createOrchestration()
    const emptyDocument = {
      ...incomingDocument,
      persisted: false,
      canWrite: false,
      markdown: '',
    }

    await orchestration.handleOpenWithDocumentEvent({ document: emptyDocument, error: null })

    expect(options.persistLocalDrafts).not.toHaveBeenCalled()
    expect(options.status.value).toBe('Ready')
    expect(options.documentState.value.displayName).toBe('incoming.md')
    expect(options.openEditor).toHaveBeenCalled()
  })

  it('imports shared text as a local draft and opens it', async () => {
    const { orchestration, options } = createOrchestration()

    await orchestration.handleShareDocumentEvent({ document: sharedTextDocument, error: null })

    expect(options.persistLocalDrafts).toHaveBeenCalledTimes(1)
    const drafts = options.persistLocalDrafts.mock.calls[0][0]([])
    expect(drafts[0].markdown).toBe('# Shared note')
    expect(options.documentState.value.autosaveTarget).toBe('local-draft')
    expect(options.promptLocalDraftSaveOnExit.value).toBe(true)
    expect(options.openEditor).toHaveBeenCalledWith('# Shared note', undefined)
    expect(options.status.value).toBe('Imported shared text as a local draft.')
  })

  it('still opens shared text when local drafts are disabled', async () => {
    const { orchestration, options } = createOrchestration({ canPersistDrafts: false })

    await orchestration.handleShareDocumentEvent({ document: sharedTextDocument, error: null })

    expect(options.persistLocalDrafts).not.toHaveBeenCalled()
    expect(options.openEditor).toHaveBeenCalledWith('# Shared note', undefined)
  })

  it('defers replacement while a save destination covers the current document', async () => {
    const { options, orchestration } = createOrchestration({ currentScreen: 'editor', draftSaved: false })
    options.isChoosingDestination.mockReturnValue(true)
    await orchestration.handleOpenWithDocumentEvent({ document: incomingDocument, error: null })
    expect(options.saveSnapshot).not.toHaveBeenCalled()
    options.isChoosingDestination.mockReturnValue(false)
    await orchestration.resumeAfterSaveAs()
    expect(options.confirmIncomingOpenAfterBlockedPreserve).toHaveBeenCalledOnce()
    expect(options.openEditor).not.toHaveBeenCalled()
  })

  it.each(['typed during import', ''])('rechecks edits and undo to %j during import', async markdown => {
    const { options, orchestration, revision } = createOrchestration({
      currentScreen: 'editor', draftSaved: false,
    })
    options.persistLocalDrafts.mockImplementationOnce(() => {
      options.documentState.value.markdown = markdown
      revision.value += 2
    })
    options.saveSnapshot.mockImplementationOnce(async snapshot => ({ snapshot, kind: 'saved' }))
    await orchestration.handleShareDocumentEvent({ document: sharedTextDocument, error: null })
    expect(options.confirmIncomingOpenAfterBlockedPreserve).toHaveBeenCalledOnce()
    expect(options.documentState.value.markdown).toBe(markdown)
    expect(options.saveSnapshot.mock.calls[1][0].revision).toBe(9)
    expect(options.openEditor).not.toHaveBeenCalled()
  })

  it('drops a stale import failure after a newer choice', async () => {
    const { options, orchestration, session } = createOrchestration()
    options.persistLocalDrafts.mockImplementationOnce(() => {
      session.beginOpen()
      throw new Error('stale import')
    })
    await orchestration.handleShareDocumentEvent({ document: sharedTextDocument, error: null })
    expect(options.status.value).toBe('Ready')
    expect(options.homeNotice.value).toBeNull()
    expect(options.openEditor).not.toHaveBeenCalled()
  })

  it('installs intent listeners once and can reinstall after removal', () => {
    const installMock = vi.mocked(installAndroidDocumentIntentListeners)
    installMock.mockClear()
    const { orchestration } = createOrchestration()

    orchestration.installListeners()
    orchestration.installListeners()
    expect(installMock).toHaveBeenCalledTimes(1)

    const handle = installMock.mock.results[0].value
    orchestration.removeListeners()
    expect(handle.remove).toHaveBeenCalledTimes(1)

    orchestration.installListeners()
    expect(installMock).toHaveBeenCalledTimes(2)
  })
})
