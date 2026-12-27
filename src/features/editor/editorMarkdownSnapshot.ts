// Pair the editor generation with the document session when scheduling I/O.
// A normal flush commits queued model edits without forcing the IME to finish.
export interface EditorContentSnapshot {
  readonly editorGeneration: number
  readonly revision: number
  readonly surface: 'editing' | 'reading' | 'source'
  readonly markdown: string
  readonly pendingComposition: boolean
}

export interface EditorMarkdownSnapshotSource {
  flush?: () => void
  getMarkdown: () => string
}

interface ReadEditorMarkdownSnapshotOptions {
  flushPending?: boolean
  normalizeMarkdown?: (markdown: string) => string
}

export function readEditorMarkdownSnapshot(
  editor: EditorMarkdownSnapshotSource,
  options: ReadEditorMarkdownSnapshotOptions = {},
) {
  if (options.flushPending) {
    editor.flush?.()
  }

  const markdown = editor.getMarkdown()
  return options.normalizeMarkdown ? options.normalizeMarkdown(markdown) : markdown
}
