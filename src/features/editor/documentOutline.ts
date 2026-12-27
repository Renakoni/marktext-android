import { ref, shallowRef, type Ref } from 'vue'
import type { MuyaEditor } from './editorRuntime'

interface DocumentOutlineLogger {
  debug(message: string, context?: Record<string, unknown>): void
}

/** One row of the outline sheet, projected from Muya's TOC. */
export interface OutlineItem {
  /** Muya's stable per-block slug — the navigation key. */
  slug: string
  /** Rendered plain heading text (inline markdown already stripped by Muya). */
  text: string
  runs?: MuyaTocItem['runs']
  /** Original heading level (1-6). */
  level: number
  current?: boolean
  /** Only headings with child sections have a disclosure control. */
  collapsed?: boolean
  /** Heading depth relative to the shallowest heading in the document. */
  indent: number
}

type MuyaTocItem = Pick<ReturnType<MuyaEditor['getTOC']>[number], 'content' | 'lvl' | 'slug' | 'index' | 'runs'>

export function projectOutlineItems(toc: readonly MuyaTocItem[]): OutlineItem[] {
  if (toc.length === 0) {
    return []
  }

  const minLevel = toc.reduce((level, item) => Math.min(level, item.lvl), 6)

  return toc.map((item, index) => ({
    slug: item.slug,
    text: item.content,
    runs: item.runs,
    level: item.lvl,
    collapsed: toc[index + 1]?.lvl > item.lvl ? false : undefined,
    indent: item.lvl - minLevel,
  }))
}

export function visibleOutlineItems(items: readonly OutlineItem[]): OutlineItem[] {
  const visible: OutlineItem[] = []
  let hiddenUnder: OutlineItem | undefined
  for (const item of items) {
    if (hiddenUnder && item.level > hiddenUnder.level) {
      if (item.current) visible[visible.length - 1] = { ...hiddenUnder, current: true }
      continue
    }
    hiddenUnder = item.collapsed ? item : undefined
    visible.push(item)
  }
  return visible
}

/**
 * Muya's TOC slug is NOT stamped onto the heading DOM. getTOC() walks only
 * the top-level JSON-state nodes, and those blocks render as the DIRECT
 * children of the scrollPage root (`.mu-container`), so the flat TOC index
 * maps 1:1 onto this ordered element set (once the target is mounted —
 * selectHeading materializes it first). Headings inside blockquotes,
 * lists, or raw HTML are NOT direct `.mu-container` children and must stay
 * out of the query, or every later index would shift.
 */
export const TOP_LEVEL_HEADING_SELECTOR = ':scope > .mu-container > :is(h1, h2, h3, h4, h5, h6)'
export const OUTLINE_TARGET_INSET = 24

// The outline is a modal snapshot. Read only mounted headings, once on open,
// and use a binary search rather than forcing layout for every row on scroll.
export function currentOutlineIndex(root: HTMLElement, caret: HTMLElement | null): number {
  const shell = root.parentElement
  if (!shell) return -1
  const headings = root.querySelectorAll(TOP_LEVEL_HEADING_SELECTOR)
  // A folded heading has a zero layout box. Keep the original TOC indices
  // while searching only headings with a visible position.
  const visible: number[] = []
  headings.forEach((heading, index) => {
    if (!heading.classList.contains('mu-folded-content')) visible.push(index)
  })
  if (!visible.length) return -1
  const viewport = shell.getBoundingClientRect()
  const cursor = caret && root.contains(caret) ? caret.getBoundingClientRect() : null
  const inView = cursor && cursor.top >= viewport.top && cursor.top < viewport.bottom
  if (!inView && shell.scrollTop > 0 && shell.scrollTop + shell.clientHeight >= shell.scrollHeight - 1) {
    return visible[visible.length - 1]!
  }

  const top = inView ? cursor.top : viewport.top + OUTLINE_TARGET_INSET + 1
  let low = 0
  let high = visible.length
  while (low < high) {
    const mid = Math.floor((low + high) / 2)
    if (headings[visible[mid]!].getBoundingClientRect().top <= top) low = mid + 1
    else high = mid
  }
  return visible[low - 1] ?? -1
}

/**
 * Resolve an outline slug to its live heading element by TOC-index mapping.
 * Returns null when the slug or the index mapping is stale (e.g. the
 * document changed since the TOC snapshot) — callers must fail safe.
 */
export function resolveOutlineHeadingElement(
  root: ParentNode,
  toc: readonly { slug: string }[],
  slug: string,
): Element | null {
  const index = toc.findIndex(item => item.slug === slug)
  if (index < 0) {
    return null
  }

  const headings = root.querySelectorAll(TOP_LEVEL_HEADING_SELECTOR)
  return headings[index] ?? null
}

interface SettleViewport {
  addEventListener(type: 'resize', listener: () => void): void
  removeEventListener(type: 'resize', listener: () => void): void
}

export interface WaitForViewportSettleOptions {
  /** Resolve after this long with no resize events (one quiet window). */
  quietMs?: number
  /** Hard upper bound so a jittery viewport can never stall the sheet. */
  maxMs?: number
  viewport?: SettleViewport | null
}

/**
 * Wait until the visual viewport stops resizing (keyboard dismissal animates
 * the WebView viewport/insets). Event-driven with a bounded fallback: when no
 * keyboard was open there are no resize events and the first quiet window
 * resolves immediately-ish; a viewport that never goes quiet resolves at maxMs.
 */
export function waitForViewportSettle({
  quietMs = 90,
  maxMs = 450,
  viewport = typeof window !== 'undefined' ? window.visualViewport : null,
}: WaitForViewportSettleOptions = {}): Promise<void> {
  if (!viewport) {
    return Promise.resolve()
  }

  return new Promise(resolve => {
    let quietTimer: ReturnType<typeof setTimeout>

    const finish = () => {
      clearTimeout(quietTimer)
      clearTimeout(maxTimer)
      viewport.removeEventListener('resize', onResize)
      resolve()
    }

    const onResize = () => {
      clearTimeout(quietTimer)
      quietTimer = setTimeout(finish, quietMs)
    }

    const maxTimer = setTimeout(finish, maxMs)
    quietTimer = setTimeout(finish, quietMs)
    viewport.addEventListener('resize', onResize)
  })
}

export interface CreateDocumentOutlineOptions {
  getEditor: () => MuyaEditor | null
  /** Dismiss the soft keyboard without touching Muya's cached selection. */
  dismissKeyboard: () => void
  /** Wait for the WebView viewport/insets to settle after keyboard dismissal. */
  settleViewport: () => Promise<void>
  /** Scroll the live editor container so the heading is visible in context. */
  scrollToHeading: (heading: Element) => void
  logger?: DocumentOutlineLogger
}

export interface DocumentOutline {
  outlineOpen: Ref<boolean>
  outlineItems: Ref<OutlineItem[]>
  openOutline(): Promise<void>
  closeOutline(): void
  /** Navigate to a heading; closes the sheet, fails safe on stale slugs. */
  selectHeading(slug: string): void
  setCollapsed(slug: string | null, collapsed: boolean): void
  /** Drop all outline state without touching the (gone) editor instance. */
  resetForNewDocument(): void
}

/**
 * Session controller for the mobile document outline sheet. A fresh TOC is
 * snapshotted from the live Muya instance on every open — the editor is
 * non-interactive behind the sheet, so the snapshot cannot go stale while
 * the sheet is visible except through explicit document replacement, which
 * resets the sheet entirely.
 */
export function createDocumentOutline({
  getEditor,
  dismissKeyboard,
  settleViewport,
  scrollToHeading,
  logger,
}: CreateDocumentOutlineOptions): DocumentOutline {
  const outlineOpen = ref(false)
  // The modal owns a snapshot. Only disclosure changes replace its rows.
  const outlineItems = shallowRef<OutlineItem[]>([])

  let tocSnapshot: MuyaTocItem[] = []
  let owner: MuyaEditor | null = null
  const collapsedHeadings = new Set<string>()
  let revision = -1
  // The open sequence is asynchronous (viewport settling). The generation
  // token cancels an unfinished open whenever a competing surface closes or
  // resets the outline; the pending flag rejects duplicate concurrent opens.
  let openGeneration = 0
  let openPending = false

  function cancelPendingOpen() {
    openGeneration += 1
  }

  async function openOutline() {
    const editor = getEditor()
    if (!editor || outlineOpen.value || openPending) {
      return
    }

    openPending = true
    const generation = ++openGeneration

    try {
      dismissKeyboard()
      await settleViewport()

      // The request may have been cancelled (close/reset/competing surface)
      // or the editor replaced/destroyed while the viewport settled. Only a
      // still-current request against the SAME editor instance may open.
      if (generation !== openGeneration) {
        logger?.debug('document outline open cancelled')
        return
      }

      const liveEditor = getEditor()
      if (!liveEditor || liveEditor !== editor) {
        logger?.debug('document outline open aborted: editor replaced')
        return
      }

      // Commit any queued change before pairing indices with this revision.
      liveEditor.flush()
      if (generation !== openGeneration || liveEditor !== getEditor()) return
      owner = liveEditor
      revision = liveEditor.editor.jsonState.revision
      tocSnapshot = liveEditor.getTOC()
      const items = projectOutlineItems(tocSnapshot)
      for (const item of items) {
        if (item.collapsed !== undefined) item.collapsed = collapsedHeadings.has(item.slug)
      }
      const caret = liveEditor.editor.selection.focusBlock?.domNode ?? null
      const current = items[currentOutlineIndex(liveEditor.domNode, caret)]
      if (current) current.current = true
      outlineItems.value = items
      outlineOpen.value = true
      logger?.debug('document outline opened', { headings: tocSnapshot.length })
    } finally {
      openPending = false
    }
  }

  function setCollapsed(slug: string | null, collapsed: boolean) {
    outlineItems.value = outlineItems.value.map(item =>
      item.collapsed !== undefined && (slug === null || item.slug === slug)
        ? { ...item, collapsed }
        : item,
    )
  }

  function closeOutline() {
    cancelPendingOpen()

    if (!outlineOpen.value) {
      return
    }

    collapsedHeadings.clear()
    for (const item of outlineItems.value) {
      if (item.collapsed) collapsedHeadings.add(item.slug)
    }
    outlineOpen.value = false
    outlineItems.value = []
    tocSnapshot = []
    owner = null
    logger?.debug('document outline closed')
  }

  function selectHeading(slug: string) {
    if (!outlineOpen.value) {
      return
    }

    const editor = getEditor()
    if (editor && editor === owner) editor.flush()
    if (!editor || editor !== owner || editor !== getEditor() || editor.editor.jsonState.revision !== revision) {
      closeOutline()
      return
    }
    // With a progressive mount in flight the heading's DOM may not exist yet
    // even though the TOC (collected from the JSON state) lists it —
    // materialize blocks through the heading before resolving its element.
    const target = tocSnapshot.find(item => item.slug === slug)
    if (target) {
      editor.ensureMountedThrough(target.index)
    }
    const heading = resolveOutlineHeadingElement(editor.domNode, tocSnapshot, slug)

    if (heading) {
      scrollToHeading(heading)
      logger?.debug('document outline navigated', { slug })
    } else {
      logger?.debug('document outline target stale, closing without scroll', { slug })
    }

    closeOutline()
  }

  function resetForNewDocument() {
    cancelPendingOpen()
    collapsedHeadings.clear()

    if (!outlineOpen.value && outlineItems.value.length === 0) {
      return
    }

    outlineOpen.value = false
    outlineItems.value = []
    tocSnapshot = []
    owner = null
    logger?.debug('document outline reset for new document')
  }

  return {
    outlineOpen,
    outlineItems,
    openOutline,
    closeOutline,
    setCollapsed,
    selectHeading,
    resetForNewDocument,
  }
}
