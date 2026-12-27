import type { Ref } from 'vue'
import type { EditorContentSnapshot } from '../editor/editorMarkdownSnapshot'
import { updateDocumentMarkdown, type MarkdownDocumentState } from '../../lib/documentState'

export interface DocumentSnapshot {
  readonly session: symbol
  readonly document: MarkdownDocumentState
  readonly editorGeneration: number | null
  readonly revision: number
  readonly pendingComposition: boolean
}

export interface DocumentSnapshotSource {
  documentState: Ref<MarkdownDocumentState>
  getSessionId(): symbol | null
  captureEditorSnapshot(flushPending?: boolean): EditorContentSnapshot | null
}

export function sameTarget(a: DocumentSnapshot, b: DocumentSnapshot) {
  return a.session === b.session && a.document.id === b.document.id
    && a.document.autosaveTarget === b.document.autosaveTarget
    && a.document.sourceUri === b.document.sourceUri
}

export function sameRevision(a: DocumentSnapshot, b: DocumentSnapshot) {
  return sameTarget(a, b) && a.editorGeneration === b.editorGeneration
    && a.revision === b.revision && a.document.markdown === b.document.markdown
}

// Flushing the editor may synchronously publish an edit or tear down a session.
// An unmounted editor can still own an in-memory import that must be protected.
export function captureDocument(source: DocumentSnapshotSource): DocumentSnapshot | null {
  const session = source.getSessionId()
  if (!session) return null
  const editor = source.captureEditorSnapshot(true)
  if (source.getSessionId() !== session) return null
  if (editor && editor.markdown !== source.documentState.value.markdown) {
    source.documentState.value = updateDocumentMarkdown(source.documentState.value, editor.markdown)
  }
  return {
    session,
    document: { ...source.documentState.value },
    editorGeneration: editor?.editorGeneration ?? null,
    revision: editor?.revision ?? 0,
    pendingComposition: editor?.pendingComposition ?? false,
  }
}

export function isCurrentRevision(source: DocumentSnapshotSource, snapshot: DocumentSnapshot) {
  const current = source.documentState.value
  if (source.getSessionId() !== snapshot.session || current.id !== snapshot.document.id
    || current.autosaveTarget !== snapshot.document.autosaveTarget
    || current.sourceUri !== snapshot.document.sourceUri
    || current.markdown !== snapshot.document.markdown) return false

  const editor = source.captureEditorSnapshot(false)
  return editor
    ? editor.editorGeneration === snapshot.editorGeneration && editor.revision === snapshot.revision
      && editor.markdown === current.markdown
    : snapshot.editorGeneration === null
}
