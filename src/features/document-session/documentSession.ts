import type { Ref } from 'vue'
import type { OpenedAndroidDocument } from '../../lib/androidDocuments'
import type { MarkdownDocumentState } from '../../lib/documentState'
import { sameRevision, sameTarget, type DocumentSnapshot } from './documentSnapshot'

export interface DocumentCandidate {
  documentState: MarkdownDocumentState
  currentAndroidDocumentCanWrite: boolean
  promptLocalDraftSaveOnExit: boolean
  homeNotice?: string | null
  rememberDocument?: OpenedAndroidDocument
  statusAfterOpen?: string
  focus?: boolean
}

export interface DocumentOpenRequest {
  isCurrent(): boolean
  accept(candidate: DocumentCandidate): Promise<void>
}

interface DocumentSessionOptions {
  documentState: Ref<MarkdownDocumentState>
  currentAndroidDocumentCanWrite: Ref<boolean>
  promptLocalDraftSaveOnExit: Ref<boolean>
  homeNotice: Ref<string | null>
  status: Ref<string>
  editorReady: Ref<boolean>
  rememberAndroidDocument(document: OpenedAndroidDocument): void
  resetWorkspace(): void
  openEditor(markdown: string, focus?: boolean): Promise<void>
  onEditorReady(): void
}

// An edit followed by undo can produce identical text at a different revision.
export async function saveBeforeLeaving(
  isCurrent: () => boolean,
  readSnapshot: () => DocumentSnapshot | null,
  save: (snapshot: DocumentSnapshot) => Promise<boolean>,
) {
  let snapshot = isCurrent() ? readSnapshot() : null
  while (snapshot && isCurrent()) {
    const saved = await save(snapshot)
    if (!isCurrent()) return null
    const current = readSnapshot()
    if (!current || current.pendingComposition) return null
    if (sameRevision(snapshot, current)) return { saved, snapshot }
    if (!sameTarget(snapshot, current)) return null
    snapshot = current
  }
  return null
}

// A pending choice can be abandoned without ending the active session.
// Document ids stay stable across opens for Recents, folds and resume positions.
export function createDocumentSession(options: DocumentSessionOptions) {
  let pending: symbol | null = null
  let id: symbol | null = null

  function invalidate() {
    pending = null
  }

  function beginTransition() {
    const token = Symbol()
    pending = token
    return () => pending === token
  }

  function beginOpen(): DocumentOpenRequest {
    const isCurrent = beginTransition()
    return {
      isCurrent,
      async accept(candidate) {
        if (!isCurrent()) return
        invalidate()
        const opened = Symbol()
        id = opened
        options.resetWorkspace()
        options.homeNotice.value = candidate.homeNotice ?? null
        options.promptLocalDraftSaveOnExit.value = candidate.promptLocalDraftSaveOnExit
        options.currentAndroidDocumentCanWrite.value = candidate.currentAndroidDocumentCanWrite
        options.documentState.value = candidate.documentState
        if (candidate.rememberDocument) options.rememberAndroidDocument(candidate.rememberDocument)

        await options.openEditor(candidate.documentState.markdown, candidate.focus)
        if (opened !== id || !options.editorReady.value) return
        if (candidate.statusAfterOpen) options.status.value = candidate.statusAfterOpen
        options.onEditorReady()
      },
    }
  }

  function close() {
    invalidate()
    id = null
    options.resetWorkspace()
  }

  return { beginOpen, beginExit: beginTransition, invalidate, close, get id() { return id } }
}
