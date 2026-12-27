import { atxHeadingBody } from '@muyajs/core/state/headings.ts'

export type LineEnding = 'lf' | 'crlf'
export type AutosaveTarget = 'local-draft' | 'android-document'
export type AutosaveState = 'clean' | 'dirty' | 'saving' | 'save-failed'
export type MarkdownDocumentEncoding = string

export interface DocumentStats {
  words: number
  characters: number
  lines: number
}

export interface NormalizedMarkdown {
  markdown: string
  lineEnding: LineEnding
  isMixedLineEndings: boolean
  adjustLineEndingOnSave: boolean
  trimTrailingNewline: number
}

export interface MarkdownDocumentState {
  id: string
  markdown: string
  displayName: string
  title: string
  sourceUri: string | null
  isDirty: boolean
  lineEnding: LineEnding
  isMixedLineEndings: boolean
  adjustLineEndingOnSave: boolean
  trimTrailingNewline: number
  encoding: MarkdownDocumentEncoding
  hasEncodingBom: boolean
  autosaveTarget: AutosaveTarget
  autosaveState: AutosaveState
  lastSavedAt: string | null
  lastSaveError: string | null
  createdAt: string
  updatedAt: string
  stats: DocumentStats
}

interface CreateDocumentOptions {
  markdown?: string
  displayName?: string
  sourceUri?: string | null
  autosaveTarget?: AutosaveTarget
  preferredLineEnding?: LineEnding
  encoding?: MarkdownDocumentEncoding
  hasEncodingBom?: boolean
  createdAt?: string
  now?: string
}

interface UpdateDocumentOptions {
  markDirty?: boolean
  now?: string
}

interface SaveDocumentOptions {
  autosaveTarget?: AutosaveTarget
  now?: string
}

export interface MarkdownSaveOptions {
  lineEnding?: 'default' | LineEnding
  trimTrailingNewline?: number
}

const DEFAULT_UNTITLED_NAME = 'Untitled-1'
const MARKDOWN_EXTENSION_REGEXP = /\.(markdown|mdown|mkdn|mkd|md)$/i
const MARKDOWN_COPY_SUFFIX_REGEXP = /\s+copy(?:\s+(\d+))?$/
const INVALID_FILENAME_CHARS_REGEXP = /[\\/:*?"<>|\r\n]+/g
const LINE_ENDING_REGEXP = /\r\n|\r|\n/g

function createDocumentId() {
  const random = Math.random().toString(36).slice(2, 8)
  return `doc-${Date.now().toString(36)}-${random}`
}

function currentTimestamp() {
  return new Date().toISOString()
}

function countLineEndingKinds(markdown: string) {
  const crlf = markdown.match(/\r\n/g)?.length ?? 0
  const withoutCrlf = markdown.replace(/\r\n/g, '')
  const lf = withoutCrlf.match(/\n/g)?.length ?? 0
  const cr = withoutCrlf.match(/\r/g)?.length ?? 0

  return { crlf, lf, cr }
}

function detectTrailingNewline(markdown: string) {
  if (!markdown) {
    return 3
  }

  if (/\n\n$/.test(markdown)) {
    return 2
  }

  if (/\n$/.test(markdown)) {
    return 1
  }

  return 0
}

function trimTrailingNewlines(markdown: string) {
  return markdown.replace(/\n+$/, '')
}

function adjustTrailingNewlines(markdown: string, mode: number) {
  if (!markdown) {
    return ''
  }

  if (mode === 0) {
    return trimTrailingNewlines(markdown)
  }

  if (mode === 1) {
    const trimmed = trimTrailingNewlines(markdown)
    return trimmed ? `${trimmed}\n` : ''
  }

  return markdown
}

export function stripMarkdownExtension(displayName: string) {
  return displayName.replace(MARKDOWN_EXTENSION_REGEXP, '')
}

const UNTITLED_NAME_REGEXP = /^Untitled-\d+$/
const FRONTMATTER_DELIMITER_REGEXP = /^---\s*$/
const THEMATIC_BREAK_REGEXP = /^\s*([-*_])(\s*\1){2,}\s*$/
const TITLE_MAX_LENGTH = 48

// Matches inline HTML tags the way CommonMark treats raw HTML: a letter-led
// tag name (hyphenated custom elements included), attributes whose quoted
// values may contain '>', optional self-close. Autolinks like
// <https://example.com> and <user@example.com> do not match because ':' and
// '@' follow the leading letters directly.
const INLINE_HTML_TAG_REGEXP = /<\/?[a-z][a-z0-9-]*(?:[\s/](?:[^<>"']|"[^"]*"|'[^']*')*)?>/gi

// Best-effort plain-text reduction of inline Markdown for use as a title:
// keeps link/image text, drops inline HTML tags, and unwraps paired
// delimiters only — literal punctuation like `file_name`, `2*3`, or
// `foo~bar` is content, not markup, and survives. Underscores follow
// CommonMark's rule that intraword `_` never emphasizes.
function stripInlineMarkdown(text: string) {
  const reduced = text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(INLINE_HTML_TAG_REGEXP, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*{1,3}([^*]+)\*{1,3}/g, '$1')
    .replace(/(?<![\p{L}\p{N}])_{1,3}([^_]+)_{1,3}(?![\p{L}\p{N}])/gu, '$1')
    .replace(/~~([^~]+)~~/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()

  // Unpaired marker runs ("***", "**") carry no title content.
  return /^[`*_~\s]+$/.test(reduced) ? '' : reduced
}

// Best-effort plain-text reduction of a Markdown line for use as a title:
// strips the common block prefixes and inline markers without a full parse.
// Fence delimiters have already been skipped by the title scan.
function extractTitleTextFromLine(line: string) {
  const trimmed = line.trim()
  if (!trimmed || THEMATIC_BREAK_REGEXP.test(trimmed)) {
    return ''
  }

  return stripInlineMarkdown(
    trimmed
      .replace(/^#{1,6}\s+/, '')
      .replace(/^(?:>\s*)+/, '')
      .replace(/^(?:[-*+]|\d+[.)])\s+/, '')
      .replace(/^\[[ xX]\]\s+/, ''),
  )
}

// Prefer the first readable heading, then a real file name, then a short
// preview. A line of code can be a preview but never outranks a file name.
function deriveDocumentTitle(markdown: string, fallback = '') {
  // A title near the top should not allocate every line of a long document.
  // Empty lines neither change a fence nor supply a title.
  let bodyStart = 0
  if (markdown.startsWith('---')) {
    for (const match of markdown.matchAll(/[^\r\n]+/g)) {
      const delimiter = FRONTMATTER_DELIMITER_REGEXP.test(match[0])
      if (match.index === 0 && !delimiter) break
      if (match.index > 0 && delimiter) {
        bodyStart = match.index + match[0].length
        break
      }
    }
  }

  let fence: FenceDelimiter | null = null
  for (const [line] of markdown.slice(bodyStart).matchAll(/[^\r\n]+/g)) {
    if (fence) {
      if (isFenceClose(line, fence)) {
        fence = null
        continue
      }
    } else {
      fence = parseFenceOpen(line)
      if (fence) continue

      const body = atxHeadingBody(line)
      if (body !== line) {
        const heading = stripInlineMarkdown(body)
        if (heading) return heading
        continue
      }
    }

    if (!fallback) {
      for (const point of extractTitleTextFromLine(line)) {
        if (fallback.length + point.length > TITLE_MAX_LENGTH) break
        fallback += point
      }
      fallback = fallback.trimEnd()
    }
  }
  return fallback
}

export function normalizeMarkdownForEditor(
  rawMarkdown: string,
  preferredLineEnding: LineEnding = 'lf',
): NormalizedMarkdown {
  const { crlf, lf, cr } = countLineEndingKinds(rawMarkdown)
  const kinds = [crlf > 0, lf > 0, cr > 0].filter(Boolean).length
  let lineEnding = preferredLineEnding

  if (crlf > 0 && lf === 0 && cr === 0) {
    lineEnding = 'crlf'
  } else if (lf > 0 && crlf === 0 && cr === 0) {
    lineEnding = 'lf'
  }

  const markdown = rawMarkdown.replace(/\r\n|\r/g, '\n')

  return {
    markdown,
    lineEnding,
    isMixedLineEndings: kinds > 1,
    adjustLineEndingOnSave: lineEnding !== 'lf',
    trimTrailingNewline: detectTrailingNewline(markdown),
  }
}

export function prepareMarkdownForSave(
  markdown: string,
  options: Pick<MarkdownDocumentState, 'adjustLineEndingOnSave' | 'lineEnding' | 'trimTrailingNewline'>,
  saveOptions: MarkdownSaveOptions = {},
) {
  const trailingNewlineMode = saveOptions.trimTrailingNewline ?? options.trimTrailingNewline
  const lineEndingMode = saveOptions.lineEnding ?? 'default'
  const lineEnding = lineEndingMode === 'default' ? options.lineEnding : lineEndingMode
  const adjustLineEndingOnSave = lineEndingMode === 'default'
    ? options.adjustLineEndingOnSave
    : lineEndingMode === 'crlf'
  let nextMarkdown = adjustTrailingNewlines(markdown, trailingNewlineMode)

  if (adjustLineEndingOnSave && lineEnding === 'crlf') {
    nextMarkdown = nextMarkdown.replace(LINE_ENDING_REGEXP, '\r\n')
  }

  return nextMarkdown
}

export function countWords(markdown: string) {
  const latinWords = markdown.match(/[A-Za-z0-9]+(?:['-][A-Za-z0-9]+)*/g)?.length ?? 0
  const cjkCharacters = markdown.match(/[\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af]/g)?.length ?? 0
  return latinWords + cjkCharacters
}

interface FenceDelimiter {
  marker: '`' | '~'
  length: number
}

/**
 * CommonMark allows fence delimiters at most 3 columns of indentation;
 * at 4 the line is indented-code content instead. Tabs advance to the
 * next 4-column stop, so any leading tab already disqualifies.
 */
function fenceIndentDisqualifies(line: string): boolean {
  let width = 0
  for (const character of line) {
    if (character === ' ') {
      width += 1
    } else if (character === '\t') {
      width += 4 - (width % 4)
    } else {
      break
    }
    if (width >= 4) {
      return true
    }
  }
  return false
}

function parseFenceOpen(line: string): FenceDelimiter | null {
  if (fenceIndentDisqualifies(line)) {
    return null
  }

  const match = /^(`{3,}|~{3,})(.*)$/.exec(line.trim())
  if (!match) {
    return null
  }

  const marker = match[1][0] as FenceDelimiter['marker']
  // A backtick fence's info string may not contain backticks (CommonMark):
  // such a line is a paragraph with inline code, not a delimiter. Tilde
  // info strings are unrestricted.
  if (marker === '`' && match[2].includes('`')) {
    return null
  }

  return { marker, length: match[1].length }
}

function isFenceClose(line: string, fence: FenceDelimiter): boolean {
  if (fenceIndentDisqualifies(line)) {
    return false
  }

  // A closing fence is a run of the opener's marker, at least as long,
  // with nothing but whitespace around it — trailing text keeps the line
  // inside the block.
  const content = line.trim()
  if (content.length < fence.length) {
    return false
  }
  for (const character of content) {
    if (character !== fence.marker) {
      return false
    }
  }
  return true
}

/**
 * Lines the user sees as content. Blank lines between blocks are
 * serialization artifacts (Muya's paragraph separators, the trailing
 * newline) and do not count — but inside a fenced code block every line
 * is visible content, blank ones included, while the fence delimiters
 * themselves are syntax (#199, #204 review rounds 1–2).
 */
function countContentLines(markdown: string): number {
  let count = 0
  let fence: FenceDelimiter | null = null

  for (const line of markdown.split(/\r\n|\r|\n/)) {
    if (fence) {
      if (isFenceClose(line, fence)) {
        fence = null
      } else {
        count += 1
      }
      continue
    }

    const opened = parseFenceOpen(line)
    if (opened) {
      fence = opened
      continue
    }

    if (line.trim().length > 0) {
      count += 1
    }
  }

  return count
}

export function getDocumentStats(markdown: string): DocumentStats {
  return {
    words: countWords(markdown),
    characters: markdown.length,
    lines: countContentLines(markdown),
  }
}

/**
 * The user-facing name of a document when it has one: the Untitled-N
 * placeholder is not a real name and yields undefined.
 */
export function getCustomDisplayName(displayName: string): string | undefined {
  const trimmed = displayName.trim()
  return trimmed && !UNTITLED_NAME_REGEXP.test(trimmed) ? trimmed : undefined
}

const UNTITLED_NUMBER_REGEXP = /^Untitled-(\d+)$/

/** The N of an `Untitled-N` placeholder, or null for any other name. */
export function getUntitledNumber(displayName: string | undefined | null): number | null {
  const match = displayName?.trim().match(UNTITLED_NUMBER_REGEXP)
  if (!match) {
    return null
  }

  const value = Number(match[1])
  return Number.isInteger(value) && value >= 1 ? value : null
}

/**
 * The next `Untitled-N` placeholder for a new draft: the lowest positive
 * integer not already held by an existing draft. Numbers are a stable draft
 * identity, so a freed number (a deleted draft) is refilled rather than the
 * sequence marching on.
 */
export function getNextUntitledDisplayName(
  takenDisplayNames: Iterable<string | undefined | null>,
): string {
  const taken = new Set<number>()
  for (const name of takenDisplayNames) {
    const number = getUntitledNumber(name)
    if (number !== null) {
      taken.add(number)
    }
  }

  let next = 1
  while (taken.has(next)) {
    next += 1
  }

  return `Untitled-${next}`
}

/**
 * Whether the Markdown carries a title of its own (a heading or leading text),
 * so a draft that would otherwise fall back to its Untitled-N placeholder can
 * be told apart from one that shows real content.
 */
export function hasDerivedTitle(markdown: string): boolean {
  return deriveDocumentTitle(markdown).length > 0
}

export function getDocumentTitle(markdown: string, displayName = DEFAULT_UNTITLED_NAME) {
  const name = stripMarkdownExtension(displayName)
  const fallback = UNTITLED_NAME_REGEXP.test(displayName) ? '' : name
  return deriveDocumentTitle(markdown, fallback) || name || 'Untitled'
}

export function getSuggestedMarkdownFileName(markdown: string, displayName = DEFAULT_UNTITLED_NAME) {
  const title = getDocumentTitle(markdown, displayName)
  const baseName = stripMarkdownExtension(title)
    .replace(INVALID_FILENAME_CHARS_REGEXP, ' ')
    .replace(/\s+/g, ' ')
    .trim()

  const safeName = baseName || 'Untitled'
  return MARKDOWN_EXTENSION_REGEXP.test(safeName) ? safeName : `${safeName}.md`
}

export function getSuggestedPdfFileName(markdown: string, displayName = DEFAULT_UNTITLED_NAME) {
  const suggestedName = getSuggestedMarkdownFileName(markdown, displayName)
  const baseName = stripMarkdownExtension(suggestedName) || 'Untitled'
  return `${baseName}.pdf`
}

export function getSuggestedMarkdownCopyFileName(
  markdown: string,
  displayName = DEFAULT_UNTITLED_NAME,
  reservedNames: string[] = [],
) {
  const suggestedName = getSuggestedMarkdownFileName(markdown, displayName)
  const extension = suggestedName.match(MARKDOWN_EXTENSION_REGEXP)?.[0] ?? '.md'
  const baseName = suggestedName.slice(0, -extension.length) || 'Untitled'
  const copySuffix = baseName.match(MARKDOWN_COPY_SUFFIX_REGEXP)
  const copyBaseName = copySuffix
    ? baseName.slice(0, copySuffix.index).trim() || 'Untitled'
    : baseName
  const firstCopyIndex = copySuffix ? BigInt(copySuffix[1] ?? '1') + 1n : 1n
  const normalizedReservedNames = new Set(reservedNames.map(name => name.toLocaleLowerCase()))

  for (let index = firstCopyIndex; ; index += 1n) {
    const suffix = index === 1n ? 'copy' : `copy ${index}`
    const candidate = `${copyBaseName} ${suffix}${extension}`
    if (!normalizedReservedNames.has(candidate.toLocaleLowerCase())) {
      return candidate
    }
  }
}

export function createUntitledDocument(options: CreateDocumentOptions = {}): MarkdownDocumentState {
  const now = options.now ?? currentTimestamp()
  const normalized = normalizeMarkdownForEditor(
    options.markdown ?? '',
    options.preferredLineEnding ?? 'lf',
  )
  const displayName = options.displayName ?? DEFAULT_UNTITLED_NAME

  return {
    id: createDocumentId(),
    markdown: normalized.markdown,
    displayName,
    title: getDocumentTitle(normalized.markdown, displayName),
    sourceUri: options.sourceUri ?? null,
    isDirty: false,
    lineEnding: normalized.lineEnding,
    isMixedLineEndings: normalized.isMixedLineEndings,
    adjustLineEndingOnSave: normalized.adjustLineEndingOnSave,
    trimTrailingNewline: normalized.trimTrailingNewline,
    encoding: options.encoding ?? 'utf8',
    hasEncodingBom: options.hasEncodingBom ?? false,
    autosaveTarget: options.autosaveTarget ?? 'local-draft',
    autosaveState: 'clean',
    lastSavedAt: now,
    lastSaveError: null,
    createdAt: options.createdAt ?? now,
    updatedAt: now,
    stats: getDocumentStats(normalized.markdown),
  }
}

export function updateDocumentMarkdown(
  documentState: MarkdownDocumentState,
  markdown: string,
  options: UpdateDocumentOptions = {},
): MarkdownDocumentState {
  const now = options.now ?? currentTimestamp()
  const markDirty = options.markDirty ?? true
  const isDirty = markDirty ? true : documentState.isDirty
  const autosaveState: AutosaveState = markDirty ? 'dirty' : documentState.autosaveState

  return {
    ...documentState,
    markdown,
    title: getDocumentTitle(markdown, documentState.displayName),
    isDirty,
    trimTrailingNewline: detectTrailingNewline(markdown),
    autosaveState,
    lastSaveError: markDirty ? null : documentState.lastSaveError,
    updatedAt: now,
    stats: documentState.markdown === markdown ? documentState.stats : getDocumentStats(markdown),
  }
}

export function markDocumentSaving(documentState: MarkdownDocumentState): MarkdownDocumentState {
  return {
    ...documentState,
    autosaveState: 'saving',
    lastSaveError: null,
  }
}

export function markDocumentSaved(
  documentState: MarkdownDocumentState,
  options: SaveDocumentOptions = {},
): MarkdownDocumentState {
  return {
    ...documentState,
    isDirty: false,
    autosaveTarget: options.autosaveTarget ?? documentState.autosaveTarget,
    autosaveState: 'clean',
    lastSavedAt: options.now ?? currentTimestamp(),
    lastSaveError: null,
  }
}

export function markDocumentSaveFailed(
  documentState: MarkdownDocumentState,
  error: unknown,
): MarkdownDocumentState {
  return {
    ...documentState,
    isDirty: true,
    autosaveState: 'save-failed',
    lastSaveError: error instanceof Error ? error.message : String(error),
  }
}
