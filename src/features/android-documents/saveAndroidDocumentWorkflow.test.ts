import { describe, expect, it, vi } from 'vitest'
import { createUntitledDocument, updateDocumentMarkdown } from '../../lib/documentState'
import {
  createSaveAndroidDocumentWorkflowStart,
  saveAndroidDocumentWorkflow,
  type SaveAndroidDocumentWorkflowRequest,
} from './saveAndroidDocumentWorkflow'

function createAndroidDocumentState(markdown = '# Android\n\nbody') {
  return createUntitledDocument({
    markdown,
    displayName: 'Android.md',
    sourceUri: 'content://provider/android.md',
    autosaveTarget: 'android-document',
    now: '2026-07-02T00:00:00.000Z',
  })
}

function createDirtyAndroidDocumentState(markdown = '# Android\n\nbody\n\nchanged') {
  return updateDocumentMarkdown(createAndroidDocumentState(), markdown, {
    markDirty: true,
    now: '2026-07-02T00:01:00.000Z',
  })
}

function createWorkflowRequest(
  documentState = createDirtyAndroidDocumentState(),
): SaveAndroidDocumentWorkflowRequest {
  const start = createSaveAndroidDocumentWorkflowStart({
    documentState,
    canWrite: true,
  })

  if (start.kind !== 'ready') {
    throw new Error(`unexpected start result: ${start.kind}`)
  }

  return start.request
}

describe('saveAndroidDocumentWorkflow', () => {
  it('returns explicit preflight results for missing source, read-only, and clean documents', () => {
    const missingSource = createUntitledDocument({
      markdown: '# Missing source',
      autosaveTarget: 'android-document',
      sourceUri: null,
    })
    const readOnlyDirty = createDirtyAndroidDocumentState()
    const cleanDocument = createAndroidDocumentState()

    expect(createSaveAndroidDocumentWorkflowStart({
      documentState: missingSource,
      canWrite: true,
    })).toMatchObject({
      kind: 'missing-source',
    })

    expect(createSaveAndroidDocumentWorkflowStart({
      documentState: readOnlyDirty,
      canWrite: false,
    })).toMatchObject({
      kind: 'read-only',
    })

    expect(createSaveAndroidDocumentWorkflowStart({
      documentState: cleanDocument,
      canWrite: true,
    })).toEqual({
      kind: 'clean',
    })
  })

  it('creates a ready request with Markdown prepared for the current document line ending', () => {
    const documentState = updateDocumentMarkdown(
      createAndroidDocumentState('one\r\ntwo\r\n'),
      'one\ntwo\nthree\n',
    )

    const start = createSaveAndroidDocumentWorkflowStart({
      documentState,
      canWrite: true,
    })

    expect(start).toMatchObject({
      kind: 'ready',
      request: {
        sourceUri: 'content://provider/android.md',
        markdownForSave: 'one\r\ntwo\r\nthree\r\n',
        savingDocument: {
          autosaveState: 'saving',
        },
      },
    })
  })

  it('writes prepared Markdown and returns a saved document result', async () => {
    const documentState = updateDocumentMarkdown(
      createAndroidDocumentState('# Android\r\n\r\nbody\r\n'),
      '# Android\n\nbody\n\nchanged\n',
      { markDirty: true, now: '2026-07-02T00:01:00.000Z' },
    )
    const request = createWorkflowRequest(documentState)
    const writeAndroidMarkdownDocument = vi.fn().mockResolvedValue(undefined)

    const result = await saveAndroidDocumentWorkflow({
      request,
      writeAndroidMarkdownDocument,
      now: () => '2026-07-02T00:02:00.000Z',
    })

    expect(writeAndroidMarkdownDocument).toHaveBeenCalledWith(
      'content://provider/android.md',
      '# Android\r\n\r\nbody\r\n\r\nchanged\r\n',
      { encoding: 'utf8', writeBom: false },
    )
    expect(result).toMatchObject({
      kind: 'saved',
      savedAt: '2026-07-02T00:02:00.000Z',
      savedDocument: {
        isDirty: false,
        autosaveState: 'clean',
        lastSavedAt: '2026-07-02T00:02:00.000Z',
      },
    })
  })

  it('binds an acknowledgement to the requested target when the caller moves on', async () => {
    const request = createWorkflowRequest()
    const write = vi.fn().mockResolvedValue(undefined)
    const saving = saveAndroidDocumentWorkflow({ request, writeAndroidMarkdownDocument: write })
    const next = updateDocumentMarkdown(request.savingDocument, 'later edit')
    expect(await saving).toMatchObject({
      kind: 'saved',
      savedDocument: { markdown: request.savingDocument.markdown, sourceUri: request.sourceUri },
    })
    expect(next.isDirty).toBe(true)
    expect(next.markdown).toBe('later edit')
  })

  it('returns a failed document without claiming recovery', async () => {
    const request = createWorkflowRequest()

    const result = await saveAndroidDocumentWorkflow({
      request,
      writeAndroidMarkdownDocument: vi.fn().mockRejectedValue(new Error('permission lost')),
    })

    expect(result).toMatchObject({
      kind: 'failed',
      failedDocument: {
        isDirty: true,
        autosaveState: 'save-failed',
        lastSaveError: 'permission lost',
      },
      error: expect.any(Error),
    })
  })

  it('applies configured line ending, trailing newline, and encoding settings', () => {
    const documentState = createDirtyAndroidDocumentState('one\ntwo\n\n')

    const start = createSaveAndroidDocumentWorkflowStart({
      documentState,
      canWrite: true,
      markdownSaveSettings: {
        encoding: 'gbk',
        lineEnding: 'crlf',
        trimTrailingNewline: 1,
      },
    })

    expect(start).toMatchObject({
      kind: 'ready',
      request: {
        markdownForSave: 'one\r\ntwo\r\n',
        encoding: 'gbk',
        writeBom: false,
      },
    })
  })
})
