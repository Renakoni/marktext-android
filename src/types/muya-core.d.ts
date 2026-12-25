declare module '@muyajs/core' {
  export type TLogLevel = 'error' | 'warn' | 'log' | 'info'
  export type TLogSink = (level: TLogLevel, ...args: unknown[]) => void
  export const logger: { setSink(sink?: TLogSink): void }

  export interface ILocale {
    name: string
    resource: Record<string, string>
  }

  export const de: ILocale
  export const en: ILocale
  export const es: ILocale
  export const fr: ILocale
  export const ja: ILocale
  export const ko: ILocale
  export const pt: ILocale
  export const tr: ILocale
  export const zhCN: ILocale
  export const zhTW: ILocale

  export interface ITocItem {
    content: string
    lvl: number
    slug: string
    githubSlug: string
    /**
     * Top-level state index of the heading. During a progressive mount the
     * heading's DOM may not exist yet; pass this to
     * `muya.ensureMountedThrough(index)` before resolving the element.
     */
    index: number
  }

  export interface IMuyaClipboard {
    getClipboardData(): { html: string; text: string }
    cutSelectionToClipboardData(payload?: { html: string; text: string }): { html: string; text: string }
    pasteFromClipboard(): Promise<void>
    copyAsMarkdown(): void
    copyAsHtml(): void
    cutHandler(): void
  }

  export interface IMuyaSelectionEndpoint {
    offset: number
    block: unknown
    path: (string | number)[]
  }

  export interface IMuyaSelectionSnapshot {
    anchor: IMuyaSelectionEndpoint
    focus: IMuyaSelectionEndpoint
    isCollapsed: boolean
    isSelectionInSameBlock: boolean
  }

  export interface IMuyaSelection {
    clear(): void
    getSelection(): IMuyaSelectionSnapshot | null
    setSelection(anchor: IMuyaSelectionEndpoint, focus: IMuyaSelectionEndpoint): void
  }

  export interface IMuyaSearchOptions {
    isCaseSensitive?: boolean
    isWholeWord?: boolean
    isRegexp?: boolean
    selectHighlight?: boolean
    highlightIndex?: number
  }

  export interface IMuyaSearchState {
    matches: unknown[]
    index: number
  }

  export class Muya {
    static plugins: { plugin: unknown; options?: Record<string, unknown> }[]
    static use(plugin: unknown, options?: Record<string, unknown>): void
    domNode: HTMLElement
    editor: {
      activeContentBlock: unknown
      clipboard: IMuyaClipboard
      selection: IMuyaSelection
      searchModule: { readonly value: string; refresh(): void }
      /**
       * The complete logical document. `rawState` is the live state root
       * (no clone) — read-only consumers only, e.g. bounds checks against
       * the top-level block count during a progressive mount. `flush()`
       * drains the rAF-deferred op batch synchronously so the history can
       * be boundary-cut deterministically around a replace.
       */
      jsonState: { readonly rawState: readonly unknown[]; readonly revision: number; flush(): void }
      /**
       * `cutoff()` breaks the history's time-window undo coalescing so the
       * next recorded operation starts its own undo entry;
       * `primeRecordSelection()` stamps the next entry with the CURRENT
       * selection so its undo restores the true before-command caret.
       */
      history: { cutoff(): void; primeRecordSelection(): void }
      /**
       * The live block-tree root. Kept opaque here — callers narrow it to
       * the members they use (e.g. the table commands' empty-page recovery).
       */
      scrollPage: unknown
    }
    constructor(element: HTMLElement, options?: Record<string, unknown>)
    init(): void
    on(event: string, listener: (...args: unknown[]) => void): void
    off(event: string, listener: (...args: unknown[]) => void): void
    getMarkdown(): string
    flush(): void
    getTOC(): ITocItem[]
    getHistory(): unknown
    setHistory(history: unknown): void
    clearHistory(): void
    setOptions(options: Record<string, unknown>, forceRender?: boolean): void
    setListIndentation(listIndentation: number | string): void
    locale(locale: ILocale): void
    undo(): void
    redo(): void
    setContent(content: unknown[] | string, autoFocus?: boolean): void
    replaceContent(content: unknown[] | string, recordSelection?: unknown): boolean
    /**
     * Source-mode hand-off surface (#180). All three read/write the LIVE
     * DOM selection only — after the ranges are cleared they return null,
     * so callers capture entry state at toggle time and fall back
     * deterministically (pinned by the engine's sourceModeHandoff spec).
     */
    getSelection(): unknown
    getCursorOffset(): {
      anchor: { line: number; ch: number } | null
      focus: { line: number; ch: number } | null
    } | null
    setCursorByOffset(
      cursor: {
        anchor: { line: number; ch: number }
        focus: { line: number; ch: number }
      },
      /**
       * The serialization the cursor coordinates are expressed against,
       * when it differs from getMarkdown() — the source-mode exit passes
       * the raw textarea text so the caret survives canonicalization.
       */
      sourceMarkdown?: string,
    ): boolean
    format(type: string): void
    updateParagraph(type: string): void
    createTable(
      dimensions: { rows: number; columns: number },
      options?: { replace?: boolean },
    ): void
    focus(): void
    selectAll(): void
    search(value: string, opts?: IMuyaSearchOptions): IMuyaSearchState
    find(action: 'previous' | 'next'): IMuyaSearchState
    replace(
      replaceValue: string,
      opt?: IMuyaSearchOptions & { isSingle?: boolean },
    ): IMuyaSearchState
    /**
     * Materialize blocks through the given top-level state index (progressive
     * mount, marktext#4887). No-op when the index is already mounted.
     */
    ensureMountedThrough(index: number): void
    destroy(): void
  }

  export const CodeBlockLanguageSelector: unknown
  export const EmojiSelector: unknown
  export const FootnoteTool: unknown
  export const ImageEditTool: unknown
  export const ImagePathPicker: unknown
  export const ImageResizeBar: unknown
  export const ImageToolBar: unknown
  export const InlineFormatToolbar: unknown
  export const LinkTools: unknown
  export const ParagraphFrontButton: unknown
  export const ParagraphFrontMenu: unknown
  export const ParagraphQuickInsertMenu: unknown
  export const PreviewToolBar: unknown
  export const TableChessboard: unknown
  export const TableColumnToolbar: unknown
  export const TableDragBar: unknown
  export const TableRowColumMenu: unknown

  export class MarkdownToHtml {
    markdown: string
    constructor(markdown: string, muya?: unknown)
    getHeadingId(index: number): string | null
    renderHtml(): Promise<string>
    generate(options?: {
      title?: string
      extraCSS?: string
      resolveImageSource?: (source: string) => string | null
      inlineStyles?: boolean
      dir?: string
    }): Promise<string>
  }

  export function renderToStaticHTML(...args: unknown[]): unknown
  export function escapeHTML(str: string): string
  export function unescapeHTML(str: string): string
  export function sanitize(html: string, config?: unknown, isInline?: boolean): string
  export function generateGithubSlug(text: string): string
  export function getImageInfo(src: string): { isUnknownType: boolean; src: string; [key: string]: unknown }
  export function wordCount(markdown: string): {
    word: number
    paragraph: number
    character: number
    all: number
  }
}
