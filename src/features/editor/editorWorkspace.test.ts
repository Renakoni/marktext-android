import { describe, expect, it } from 'vitest'
import { createUntitledDocument } from '../../lib/documentState'
import { getAndroidRecoveryDraftId } from '../android-documents/androidRecoveryDrafts'
import { getEditorWorkspace } from './editorWorkspace'

const draft = createUntitledDocument({ markdown: 'Text' })
const file = createUntitledDocument({
  sourceUri: 'content://test/routes', displayName: 'Routes.md', autosaveTarget: 'android-document',
})
const base = {
  mode: 'editing', document: draft, pendingComposition: false, status: 'Ready', fileIssue: null,
  canWriteOriginal: true, canKeepDraft: true, canKeepRecovery: true, canDeliver: true,
} as const

describe('editor workspace', () => {
  it('keeps intermediate edits quiet and defers successful saves', () => {
    for (const status of ['Editing', 'Edited', 'Waiting to save', 'Saving', 'Autosaving locally']) {
      expect(getEditorWorkspace({ ...base, status }).announcement, status).toBe('off')
    }
    for (const status of ['Saved', 'Autosaved locally']) {
      expect(getEditorWorkspace({ ...base, status }).announcement, status).toBe('idle')
      expect(getEditorWorkspace({ ...base, status, pendingComposition: true })).toMatchObject({
        status: 'Editing', announcement: 'off',
      })
    }
    expect(getEditorWorkspace({ ...base, status: 'Opened temporarily' }).announcement).toBe('now')
  })

  it('derives the destination and menu from the session without exposing a URI or placeholder filename', () => {
    expect(getEditorWorkspace(base)).toMatchObject({
      location: 'Local draft', fileName: undefined, saveAction: 'save-to-device',
    })
    const recovery = { ...draft, id: getAndroidRecoveryDraftId('content://test/routes') }
    expect(getEditorWorkspace({ ...base, document: recovery })).toMatchObject({ location: 'Recovery draft' })
    const browser = getEditorWorkspace({ ...base, document: file, canDeliver: false })
    expect(browser).toMatchObject({ location: 'Original file', fileName: 'Routes.md', saveAction: null })
    expect(JSON.stringify(browser)).not.toContain('content://')
  })

  it('does not present an in-memory draft as stored when local persistence is unavailable', () => {
    const input = { ...base, canKeepDraft: false, document: { ...draft, isDirty: true } }
    expect(getEditorWorkspace(input)).toMatchObject({
      location: 'Temporary', protection: 'Changes only in this window', canKeep: false,
    })
  })

  it('allows source edits in a read-only file and waits for confirmation before claiming recovery', () => {
    const input = {
      ...base, mode: 'source', canWriteOriginal: false, document: { ...file, isDirty: true },
    } as const
    expect(getEditorWorkspace(input)).toMatchObject({
      mode: 'source', status: 'Read only', saveAction: 'save-copy', protection: 'Changes only in this window',
    })
    const fileIssue = { kind: 'read-only', recovered: true, reason: 'This file is read-only.' } as const
    expect(getEditorWorkspace({ ...input, fileIssue }).protection).toBe('Recovery draft saved')
  })

  it('preserves the cloud conflict across focus changes and drops it after a successful write', () => {
    const document = {
      ...file, sourceUri: 'cloud:onedrive:note', isDirty: true, autosaveState: 'save-failed',
      lastSaveError: 'private provider error',
    } as const
    const fileIssue = { kind: 'conflict', recovered: false, reason: 'Cloud version changed' } as const
    const input = { ...base, document, fileIssue, status: 'Editing' }
    const failed = getEditorWorkspace(input)
    expect(failed).toMatchObject({
      status: 'Version conflict', reason: 'Cloud version changed', location: 'Cloud file', announcement: 'off',
      protection: 'Changes only in this window',
    })
    expect(JSON.stringify(failed)).not.toContain(document.lastSaveError)
    const saved = { ...document, isDirty: false, autosaveState: 'clean' } as const
    expect(getEditorWorkspace({ ...input, document: saved, status: 'Saved' })).toMatchObject({
      reason: '', status: 'Saved', protection: '',
    })
  })
})
