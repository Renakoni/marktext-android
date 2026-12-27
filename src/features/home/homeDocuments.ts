import type { RecentDocumentKind, RecentDocumentListItem, RecentDocumentRecord } from '../../lib/recentDocuments'
import { getAndroidRecoverySourceUri } from '../android-documents/androidRecoveryDrafts'

export interface HomeDocumentItem {
  id: string
  kind: RecentDocumentKind
  title: string
  /** The document's own name (file name for device documents); titles can be heading-derived. */
  displayName: string
  fileLabel: string | null
  sourceUri: string | null
  canWrite: boolean | null
  details: string
}

export interface HomeDocumentSections<Item extends { id: string }> {
  continueItem: Item | null
  pinnedItems: Item[]
  earlierItems: Item[]
}

/**
 * Splits the sorted document list into the home sections. The Continue
 * masthead stays the top of the user-sorted list regardless of pins — it
 * means "your latest work", not "your favorite" — and pinned documents form
 * a block above Earlier while keeping their relative sort order.
 */
export function partitionHomeDocumentItems<Item extends { id: string }>(
  items: Item[],
  pinnedIds: ReadonlySet<string>,
): HomeDocumentSections<Item> {
  const continueItem = items.length > 0 ? items[0] : null
  const rest = items.slice(1)

  return {
    continueItem,
    pinnedItems: rest.filter(item => pinnedIds.has(item.id)),
    earlierItems: rest.filter(item => !pinnedIds.has(item.id)),
  }
}

export interface HomeDocumentText {
  localDraftSource: string
  recoveryCopy: string
  readOnly: string
  markdownDocumentSource: string
  detailsSeparator: string
  formatWordCount: (count: number) => string
}

const DEFAULT_HOME_DOCUMENT_TEXT: HomeDocumentText = {
  localDraftSource: 'Local draft',
  recoveryCopy: 'Local recovery copy',
  readOnly: 'Read only',
  markdownDocumentSource: 'Markdown document',
  detailsSeparator: ' - ',
  formatWordCount: count => `${count} ${count === 1 ? 'word' : 'words'}`,
}

export function formatHomeDocumentSavedTime(value: string | null, locale?: string) {
  if (!value) {
    return ''
  }

  const date = new Date(value)
  if (Number.isNaN(date.getTime())) {
    return ''
  }

  return new Intl.DateTimeFormat(locale, {
    year: date.getFullYear() === new Date().getFullYear() ? undefined : 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date)
}

// A content URI identifies the file internally. Only display the location
// supplied for people by the provider, never derive folders from an ID.
function fileLabel(file: RecentDocumentRecord, title: string) {
  const name = file.displayName
  const hint = file.pathHint?.trim()
  if (!hint || hint === name || hint === file.sourceUri || /^[a-z][\w+.-]*:/i.test(hint)) {
    return name === title ? null : name
  }
  return hint.endsWith('/' + name) ? hint : [hint, name].join(' / ')
}

export function toHomeDocumentItem(
  item: RecentDocumentListItem,
  text: HomeDocumentText = DEFAULT_HOME_DOCUMENT_TEXT,
  locale?: string,
  originals?: ReadonlyMap<string, RecentDocumentRecord>,
): HomeDocumentItem {
  const updatedAt = formatHomeDocumentSavedTime(item.updatedAt, locale)
  const count = item.stats ? text.formatWordCount(item.stats.words) : ''
  const recoveryUri = getAndroidRecoverySourceUri(item.id)
  const file = item.kind === 'android-document' ? item : recoveryUri && originals?.get(recoveryUri)
  const source = item.kind === 'android-document'
    ? item.providerName ?? text.markdownDocumentSource
    : recoveryUri ? text.recoveryCopy : text.localDraftSource
  const readOnly = item.canWrite === false ? text.readOnly : ''

  return {
    id: item.id,
    kind: item.kind,
    title: item.title,
    displayName: item.displayName,
    fileLabel: file ? fileLabel(file, recoveryUri ? '' : item.title) : null,
    sourceUri: item.sourceUri,
    canWrite: item.canWrite,
    details: [source, readOnly, updatedAt, count].filter(Boolean).join(text.detailsSeparator),
  }
}
