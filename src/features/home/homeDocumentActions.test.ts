import { afterEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { createHomeDocumentActions } from './homeDocumentActions'
import { useDocumentSelection } from './useDocumentSelection'
import { getAndroidDocumentUserMessage, AndroidDocumentError } from '../../lib/androidDocuments'
import * as cloudDocuments from '../../lib/cloudDocuments'
import { createUntitledDocument } from '../../lib/documentState'
import {
  toRecentDocumentListItems,
  parseRecentDocuments,
  serializeRecentDocuments,
} from '../../lib/recentDocuments'
import type { LocalDraftRecord } from '../../lib/localDrafts'
import type { DraftChange } from '../local-drafts/draftCommitQueue'
import { prunePinnedDocuments, type PinnedDocumentRecord } from '../../lib/pinnedDocuments'
import type { RecentDocumentRecord } from '../../lib/recentDocuments'
import type { ImageSharingSettings } from '../android-documents/imageSharingSettings'
import { DEFAULT_MARKDOWN_SAVE_SETTINGS } from '../settings/advancedSettings'

const noopLogger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() }

const draftRecord: LocalDraftRecord = {
  id: 'draft-1',
  markdown: '# Draft one\n\nbody',
  createdAt: '2026-07-09T00:00:00.000Z',
  updatedAt: '2026-07-09T00:01:00.000Z',
  lastSavedAt: '2026-07-09T00:01:00.000Z',
}

const androidRecord: RecentDocumentRecord = {
  id: 'android-document:content://test/notes.md',
  kind: 'android-document',
  displayName: 'notes.md',
  title: 'notes',
  sourceUri: 'content://test/notes.md',
  providerName: 'Documents',
  pathHint: 'notes.md',
  markdownPreview: null,
  createdAt: '2026-07-09T00:00:00.000Z',
  updatedAt: '2026-07-09T00:00:00.000Z',
  lastOpenedAt: '2026-07-09T00:00:00.000Z',
  lastSavedAt: null,
  autosaveState: 'clean',
  canWrite: true,
}

const draftListRecord: RecentDocumentRecord = {
  ...androidRecord,
  id: 'draft-1',
  kind: 'local-draft',
  displayName: 'Draft one',
  title: 'Draft one',
  sourceUri: null,
  providerName: 'Local draft',
  pathHint: null,
  markdownPreview: draftRecord.markdown,
}

function createActions(overrides: {
  drafts?: LocalDraftRecord[]
  androidDocuments?: RecentDocumentRecord[]
  pins?: PinnedDocumentRecord[]
  selectedIds?: string[]
  documentState?: ReturnType<typeof createUntitledDocument>
} = {}) {
  const localDrafts = ref(overrides.drafts ?? [draftRecord])
  const androidRecentDocuments = ref(overrides.androidDocuments ?? [androidRecord])
  const pinnedDocuments = ref(overrides.pins ?? [])
  const documentItems = ref(
    toRecentDocumentListItems([draftListRecord, ...androidRecentDocuments.value]),
  )
  const selection = useDocumentSelection()
  const session = Symbol()
  for (const id of overrides.selectedIds ?? []) {
    selection.toggle(id)
  }

  const options = {
    documentItems,
    selection,
    getSessionId: vi.fn(() => session),
    canChangeDocumentIndexes: vi.fn(() => true),
    homeNotice: ref<string | null>('stale notice'),
    localDrafts,
    persistLocalDrafts: vi.fn((change: DraftChange) => {
      localDrafts.value = change(localDrafts.value)
    }),
    androidRecentDocuments,
    persistAndroidRecentDocuments: vi.fn((records: RecentDocumentRecord[]) => {
      androidRecentDocuments.value = records
    }),
    pinnedDocuments,
    persistPinnedDocuments: vi.fn((records: PinnedDocumentRecord[]) => {
      pinnedDocuments.value = records
    }),
    documentState: ref(
      overrides.documentState ?? createUntitledDocument({ autosaveTarget: 'local-draft' }),
    ),
    currentAndroidDocumentCanWrite: ref(true),
    readAndroidMarkdownDocument: vi.fn().mockResolvedValue({ markdown: '# notes' }),
    shareAndroidMarkdownDocument: vi.fn().mockResolvedValue({
      displayName: 'x.md',
      mimeType: 'text/markdown',
      bytes: 1,
      imageCount: 0,
      sharedFileCount: 1,
    }),
    shareAndroidMarkdownDocuments: vi.fn().mockResolvedValue({
      displayName: 'x.md',
      mimeType: 'text/markdown',
      bytes: 2,
      imageCount: 0,
      sharedFileCount: 2,
    }),
    renameAndroidMarkdownDocument: vi.fn().mockResolvedValue({
      sourceUri: 'content://test/renamed.md',
      displayName: 'renamed.md',
      providerName: 'Documents',
      pathHint: 'renamed.md',
      canWrite: true,
      persisted: true,
    }),
    getAndroidDocumentUserMessage,
    imageSharingSettings: ref<ImageSharingSettings>({
      shareImages: 'attach',
      shareLinkedImages: false,
      imageCopyImages: true,
    }),
    markdownSaveSettings: ref(DEFAULT_MARKDOWN_SAVE_SETTINGS),
    renameTemporaryAccessMessage: 'temporary access notice',
    appLogger: noopLogger,
    documentLogger: noopLogger,
  }

  return { actions: createHomeDocumentActions(options), options, selection }
}

describe('cloud rename from the home list', () => {
  const record = {
    ...androidRecord, id: 'android-document:cloud:onedrive:note',
    sourceUri: 'cloud:onedrive:note', providerName: 'OneDrive',
  }
  const target = {
    provider: 'onedrive' as const, fileId: 'note', displayName: 'notes.md',
    eTag: 'A', accountSession: 'login-a',
  }

  function prepare() {
    const actions = createActions({
      selectedIds: [record.id], androidDocuments: [record],
      pins: [{ id: record.id, pinnedAt: record.createdAt }],
      documentState: {
        ...createUntitledDocument(), id: record.id, sourceUri: record.sourceUri,
        markdown: 'edited text', title: record.title, displayName: record.displayName,
      },
    })
    actions.options.readAndroidMarkdownDocument.mockResolvedValue({
      markdown: '# notes', sourceUri: record.sourceUri, canWrite: true,
      cloudAccountSession: target.accountSession, cloudETag: target.eTag,
    })
    const rename = vi.spyOn(cloudDocuments, 'renameCloudDocument')
      .mockResolvedValue({ ...target, displayName: 'trip.md', eTag: 'B' })
    return { ...actions, rename }
  }

  afterEach(() => vi.restoreAllMocks())

  it('keeps pins and recovery keys, and derives list and editor titles from their own text', async () => {
    const { actions, options, rename } = prepare()
    await actions.renameSelectedDocument(record.id, 'trip', target)
    expect(options.readAndroidMarkdownDocument).toHaveBeenCalledWith(record.sourceUri, 'login-a')
    expect(rename).toHaveBeenCalledWith(target, 'trip')
    expect(options.renameAndroidMarkdownDocument).not.toHaveBeenCalled()
    expect(options.androidRecentDocuments.value[0]).toMatchObject({
      ...record, displayName: 'trip.md', pathHint: 'trip.md', title: 'notes',
    })
    expect(options.documentState.value).toMatchObject({
      id: record.id, sourceUri: record.sourceUri, displayName: 'trip.md', title: 'trip', markdown: 'edited text',
    })
    expect(options.persistPinnedDocuments).not.toHaveBeenCalled()
    expect(options.persistLocalDrafts).not.toHaveBeenCalled()
  })

  it('cannot send an unverified cloud item to SAF or to another cloud file', async () => {
    const { actions, options, rename } = prepare()
    await actions.renameSelectedDocument(record.id, 'trip')
    await actions.renameSelectedDocument(record.id, 'trip', { ...target, fileId: 'other' })
    expect(rename).not.toHaveBeenCalled()
    expect(options.renameAndroidMarkdownDocument).not.toHaveBeenCalled()
    expect(options.persistAndroidRecentDocuments).not.toHaveBeenCalled()
  })

  it('stops before dispatch when the selection was replaced during the read', async () => {
    const { actions, options, selection, rename } = prepare()
    const pending = actions.renameSelectedDocument(record.id, 'trip', target)
    selection.clear()
    selection.beginWith(record.id)
    await pending
    expect(rename).not.toHaveBeenCalled()
    expect(options.persistAndroidRecentDocuments).not.toHaveBeenCalled()
    expect(selection.isSelected(record.id)).toBe(true)
  })

  it('sends only one metadata update while a cloud rename is pending', async () => {
    const { actions, rename } = prepare()
    await Promise.all([
      actions.renameSelectedDocument(record.id, 'trip', target),
      actions.renameSelectedDocument(record.id, 'second', target),
    ])
    expect(rename).toHaveBeenCalledTimes(1)
    expect(rename).toHaveBeenCalledWith(target, 'trip')
  })

  it('leaves a newer session and its recent entry untouched when the rename finishes late', async () => {
    const { actions, options, selection, rename } = prepare()
    rename.mockImplementationOnce(async () => {
      options.getSessionId.mockReturnValue(Symbol())
      return { ...target, displayName: 'late.md', eTag: 'B' }
    })
    await actions.renameSelectedDocument(record.id, 'trip', target)
    expect(rename).toHaveBeenCalled()
    expect(options.persistAndroidRecentDocuments).not.toHaveBeenCalled()
    expect(options.documentState.value.displayName).toBe(record.displayName)
    expect(options.homeNotice.value).toBe('stale notice')
    expect(selection.isSelected(record.id)).toBe(true)
  })

  it('preserves the original entry and offers a retry on a name collision', async () => {
    const { actions, options, selection, rename } = prepare()
    rename.mockRejectedValueOnce(new AndroidDocumentError('CLOUD_NAME_EXISTS', 'collision'))
    await actions.renameSelectedDocument(record.id, 'trip', target)
    expect(options.persistAndroidRecentDocuments).not.toHaveBeenCalled()
    expect(options.documentState.value.displayName).toBe(record.displayName)
    expect(options.homeNotice.value).toContain('Choose another name')
    expect(selection.isSelected(record.id)).toBe(true)
  })
})

describe('homeDocumentActions', () => {
  it('blocks mixed deletion, pin changes and native rename before touching an incomplete index', async () => {
    const { actions, options } = createActions({ selectedIds: ['draft-1', androidRecord.id] })
    options.canChangeDocumentIndexes.mockReturnValue(false)
    actions.pinSelectedDocuments()
    await actions.deleteSelectedDocuments()
    await actions.renameSelectedDocument(androidRecord.id, 'Renamed')
    expect(options.renameAndroidMarkdownDocument).not.toHaveBeenCalled()
    expect(options.persistLocalDrafts).not.toHaveBeenCalled()
    expect(options.persistAndroidRecentDocuments).not.toHaveBeenCalled()
    expect(options.persistPinnedDocuments).not.toHaveBeenCalled()
  })

  it('toggles pins for the selection and exits selection without touching notices', () => {
    const { actions, options, selection } = createActions({ selectedIds: ['draft-1'] })

    actions.pinSelectedDocuments()

    expect(options.pinnedDocuments.value.map(pin => pin.id)).toEqual(['draft-1'])
    // Pinning is unrelated to whatever the home notice is currently showing.
    expect(options.homeNotice.value).toBe('stale notice')
    expect(selection.isActive.value).toBe(false)
  })

  it('keeps a file reopened while a mixed deletion waits for draft storage', async () => {
    const { actions, options, selection } = createActions({ selectedIds: ['draft-1', androidRecord.id] })
    const deletion = actions.deleteSelectedDocuments()
    options.getSessionId.mockReturnValue(Symbol())
    options.documentState.value = { ...createUntitledDocument({ markdown: 'new edits' }), id: androidRecord.id }
    selection.clear()
    selection.beginWith(androidRecord.id)
    await deletion
    expect(options.documentState.value.markdown).toBe('new edits')
    expect(options.androidRecentDocuments.value).toEqual([androidRecord])
    expect(selection.isSelected(androidRecord.id)).toBe(true)
  })

  it('deletes drafts permanently, removes device files from the list, and prunes pins', async () => {
    const { actions, options, selection } = createActions({
      selectedIds: ['draft-1', androidRecord.id],
      pins: [
        { id: 'draft-1', pinnedAt: '2026-07-09T00:00:00.000Z' },
        { id: androidRecord.id, pinnedAt: '2026-07-09T00:00:00.000Z' },
      ],
    })

    await actions.deleteSelectedDocuments()

    expect(options.localDrafts.value).toEqual([])
    expect(options.androidRecentDocuments.value).toEqual([])
    expect(options.pinnedDocuments.value).toEqual([])
    // Deleting must not dismiss an unrelated notice the user may be reading.
    expect(options.homeNotice.value).toBe('stale notice')
    expect(selection.isActive.value).toBe(false)
  })

  it('does not unpin inaccessible drafts when removing an unrelated Android record', async () => {
    const pin = { id: 'inaccessible', pinnedAt: '2026-07-09T00:00:00.000Z' }
    const { actions, options } = createActions({
      selectedIds: [androidRecord.id],
      drafts: [],
      pins: [pin],
    })
    await actions.deleteSelectedDocuments()
    expect(options.pinnedDocuments.value).toEqual([pin])
    expect(options.persistPinnedDocuments).not.toHaveBeenCalled()
  })

  it('keeps the selected entries and reports a draft write failure', async () => {
    const { actions, options, selection } = createActions({ selectedIds: ['draft-1', androidRecord.id] })
    options.persistLocalDrafts.mockImplementation(() => Promise.reject(new Error('disk full')))
    await actions.renameSelectedDocument('draft-1', 'Trip plan')
    expect(options.homeNotice.value).toBe('Autosave failed')
    await actions.deleteSelectedDocuments()
    expect(options.localDrafts.value).toEqual([draftRecord])
    expect(options.persistAndroidRecentDocuments).not.toHaveBeenCalled()
    expect(options.persistPinnedDocuments).not.toHaveBeenCalled()
    expect(selection.isActive.value).toBe(true)
  })

  it('resets the open editor session when its document is deleted', async () => {
    const openDraftState = {
      ...createUntitledDocument({ markdown: '# Draft one', autosaveTarget: 'local-draft' }),
      id: 'draft-1',
    }
    const { actions, options } = createActions({
      selectedIds: ['draft-1'],
      documentState: openDraftState,
    })

    await actions.deleteSelectedDocuments()

    expect(options.documentState.value.id).not.toBe('draft-1')
    expect(options.documentState.value.markdown).toBe('')
    expect(options.currentAndroidDocumentCanWrite.value).toBe(false)
  })

  it('keeps the selection and surfaces the message when sharing fails', async () => {
    const { actions, options, selection } = createActions({ selectedIds: [androidRecord.id] })
    options.readAndroidMarkdownDocument.mockRejectedValue(
      new AndroidDocumentError('DOCUMENT_NOT_FOUND', 'gone'),
    )

    await actions.shareSelectedDocuments()

    expect(options.homeNotice.value).toBe(
      'This file was moved or deleted. Open it again from Android.',
    )
    expect(selection.isActive.value).toBe(true)
  })

  it('clears the selection and notice after a successful share', async () => {
    const { actions, options, selection } = createActions({
      selectedIds: ['draft-1', androidRecord.id],
    })

    await actions.shareSelectedDocuments()

    expect(options.shareAndroidMarkdownDocuments).toHaveBeenCalledTimes(1)
    expect(options.homeNotice.value).toBeNull()
    expect(selection.isActive.value).toBe(false)
  })

  it('keeps the incomplete attachment notice after clearing a shared selection', async () => {
    const { actions, options, selection } = createActions({ selectedIds: ['draft-1', androidRecord.id] })
    options.shareAndroidMarkdownDocuments.mockResolvedValueOnce({
      displayName: 'Documents.zip', mimeType: 'application/zip',
      bytes: 180, sharedFileCount: 1, imageCount: 0, hasMissingImages: true,
    })
    await actions.shareSelectedDocuments()
    expect(options.homeNotice.value).toBe('Some images were left as links')
    expect(selection.isActive.value).toBe(false)
  })

  it('renames a draft and patches an open editor session for that draft', async () => {
    const openDraftState = {
      ...createUntitledDocument({ markdown: '# Draft one', autosaveTarget: 'local-draft' }),
      id: 'draft-1',
    }
    const { actions, options, selection } = createActions({
      selectedIds: ['draft-1'],
      documentState: openDraftState,
    })

    await actions.renameSelectedDocument('draft-1', '  Trip plan  ')

    expect(options.localDrafts.value[0].displayName).toBe('Trip plan')
    expect(options.documentState.value.displayName).toBe('Trip plan')
    expect(options.homeNotice.value).toBeNull()
    expect(selection.isActive.value).toBe(false)
  })

  it('migrates the record, pin, and recovery draft when a rename changes the URI', async () => {
    const recoveryDraft: LocalDraftRecord = {
      ...draftRecord,
      id: 'android-recovery:content://test/notes.md',
      markdown: '# Unsaved edits',
    }
    const { actions, options } = createActions({
      selectedIds: [androidRecord.id],
      drafts: [draftRecord, recoveryDraft],
      pins: [androidRecord, recoveryDraft].map(({ id }) => ({ id, pinnedAt: draftRecord.createdAt })),
    })

    await actions.renameSelectedDocument(androidRecord.id, 'renamed')

    expect(options.androidRecentDocuments.value[0]).toMatchObject({
      id: 'android-document:content://test/renamed.md',
      sourceUri: 'content://test/renamed.md',
      displayName: 'renamed.md',
    })
    expect(options.pinnedDocuments.value.map(pin => pin.id)).toEqual([
      'android-document:content://test/renamed.md',
      'android-recovery:content://test/renamed.md',
    ])
    expect(
      options.localDrafts.value.some(
        draft => draft.id === 'android-recovery:content://test/renamed.md',
      ),
    ).toBe(true)
    expect(options.homeNotice.value).toBeNull()
  })

  it('keeps the renamed document and its pin beyond the first page', async () => {
    const pinnedOldest = {
      ...androidRecord,
      updatedAt: '2026-07-01T00:00:00.000Z',
      lastOpenedAt: '2026-07-01T00:00:00.000Z',
    }
    const base = Date.parse('2026-07-09T00:00:00.000Z')
    const newerRecords = Array.from({ length: 100 }, (_, index) => ({
      ...androidRecord,
      id: `android-document:content://test/doc-${index}.md`,
      sourceUri: `content://test/doc-${index}.md`,
      updatedAt: new Date(base + (index + 1) * 60_000).toISOString(),
      lastOpenedAt: new Date(base + (index + 1) * 60_000).toISOString(),
    }))
    const { actions, options } = createActions({
      selectedIds: [pinnedOldest.id],
      androidDocuments: [pinnedOldest, ...newerRecords],
      pins: [{ id: pinnedOldest.id, pinnedAt: '2026-07-09T00:00:00.000Z' }],
    })
    options.persistAndroidRecentDocuments.mockImplementation(
      (records: RecentDocumentRecord[]) => {
        options.androidRecentDocuments.value = parseRecentDocuments(
          serializeRecentDocuments(
            records.filter(record => record.kind === 'android-document'),
          ),
        )
      },
    )

    await actions.renameSelectedDocument(pinnedOldest.id, 'renamed')

    const renamedId = 'android-document:content://test/renamed.md'
    const storedIds = options.androidRecentDocuments.value.map(record => record.id)
    expect(storedIds).toHaveLength(101)
    expect(storedIds).toContain(renamedId)
    expect(storedIds).not.toContain(pinnedOldest.id)
    expect(options.pinnedDocuments.value.map(pin => pin.id)).toEqual([renamedId])

    const prunedPins = prunePinnedDocuments(options.pinnedDocuments.value, storedIds)
    expect(prunedPins.map(pin => pin.id)).toEqual([renamedId])
  })

  it('drops the entry and its pins when a rename keeps only temporary access', async () => {
    const { actions, options } = createActions({
      selectedIds: [androidRecord.id],
      pins: [{ id: androidRecord.id, pinnedAt: '2026-07-09T00:00:00.000Z' }],
    })
    options.renameAndroidMarkdownDocument.mockResolvedValue({
      sourceUri: 'content://test/renamed.md',
      displayName: 'renamed.md',
      providerName: 'Documents',
      pathHint: 'renamed.md',
      canWrite: true,
      persisted: false,
    })

    await actions.renameSelectedDocument(androidRecord.id, 'renamed')

    expect(options.androidRecentDocuments.value).toEqual([])
    expect(options.pinnedDocuments.value).toEqual([])
    expect(options.homeNotice.value).toBe('temporary access notice')
  })

  it('does not rename a device file if the selection was replaced during the read', async () => {
    const { actions, options, selection } = createActions({ selectedIds: [androidRecord.id] })
    const pending = actions.renameSelectedDocument(androidRecord.id, 'renamed')
    selection.clear()
    await pending
    expect(options.renameAndroidMarkdownDocument).not.toHaveBeenCalled()
  })

  it('retains both recovery copies if the new URI already has one', async () => {
    const drafts = ['notes', 'renamed'].map(name => ({
      ...draftRecord, id: 'android-recovery:content://test/' + name + '.md', markdown: name,
    }))
    const { actions, options } = createActions({ selectedIds: [androidRecord.id], drafts })

    await actions.renameSelectedDocument(androidRecord.id, 'renamed')
    expect(options.localDrafts.value).toEqual(drafts)
    expect(options.persistLocalDrafts).not.toHaveBeenCalled()
  })
})
