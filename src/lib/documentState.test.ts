import { describe, expect, it } from 'vitest'
import {
  createUntitledDocument,
  getCustomDisplayName,
  getDocumentStats,
  getDocumentTitle,
  getNextUntitledDisplayName,
  getSuggestedMarkdownCopyFileName,
  getSuggestedMarkdownFileName,
  getSuggestedPdfFileName,
  getUntitledNumber,
  hasDerivedTitle,
  normalizeMarkdownForEditor,
  prepareMarkdownForSave,
  updateDocumentMarkdown,
  markDocumentSaved,
  markDocumentSaveFailed,
} from './documentState'

describe('documentState', () => {
  it('derives a title from the first markdown heading', () => {
    expect(getDocumentTitle('intro\n\n## Mobile Notes\nbody', 'draft.md')).toBe('Mobile Notes')
  })

  it('uses the heading body for titles and suggested file names', () => {
    const markdown = 'intro\r\n  ##\t**计划** C#  ### \t\r\nbody'
    expect(getDocumentTitle(markdown, 'old.md')).toBe('计划 C#')
    expect(getSuggestedMarkdownFileName(markdown)).toBe('计划 C#.md')
    expect(getSuggestedPdfFileName(markdown)).toBe('计划 C#.pdf')
    expect(getDocumentTitle('# issue # #')).toBe('issue #')
    expect(getDocumentTitle('# word#')).toBe('word#')
    expect(getDocumentTitle('### ###\nNext line')).toBe('Next line')
    expect(hasDerivedTitle('#\n##\t###  ')).toBe(false)
  })

  it('keeps all line endings and unclosed front matter consistent when scanning lazily', () => {
    for (const eol of ['\r', '\r\n', '\n']) {
      expect(getDocumentTitle(['---', '# hidden', '', '--- ', '## Top', 'Body'].join(eol))).toBe('Top')
      expect(getDocumentTitle(['---', '# Kept', '...'].join(eol))).toBe('Kept')
      expect(getDocumentTitle(['', '---', '# Kept', '---'].join(eol))).toBe('Kept')
      expect(getDocumentTitle(['---text', '# Top'].join(eol))).toBe('Top')
    }
  })

  it('skips YAML comments and fenced examples when choosing a heading', () => {
    const intro = '---\n# metadata\n---\n~~~~md\n# example\n~~~\n# still code\n~~~~'
    expect(getDocumentTitle(intro, 'old.md')).toBe('old')
    expect(getDocumentTitle(intro + '\n\n# Real ###')).toBe('Real')
    expect(getDocumentTitle('```\n# code\n```\n## Title')).toBe('Title')
    expect(getDocumentTitle('    # indented\n## Title')).toBe('Title')
    expect(getDocumentTitle('###\n#### **Later**')).toBe('Later')
    expect(getDocumentTitle('x'.repeat(47) + '🙂later')).toBe('x'.repeat(47))
  })

  it('falls back to the display name without markdown extension', () => {
    expect(getDocumentTitle('plain text', 'notes.md')).toBe('notes')
  })

  it('names untitled drafts from their first meaningful line', () => {
    // Drafts have no real file name, so without a heading they previously
    // all read "Untitled-1" on the home list.
    expect(getDocumentTitle('买菜清单，周六之前')).toBe('买菜清单，周六之前')
    expect(getDocumentTitle('- first item\n- second item')).toBe('first item')
    expect(getDocumentTitle('> quoted opening line\nbody')).toBe('quoted opening line')
    expect(getDocumentTitle('**bold start** of a note')).toBe('bold start of a note')
    expect(getDocumentTitle('[a link](https://example.com) opens this'))
      .toBe('a link opens this')
    expect(getDocumentTitle('1. step one\n2. step two')).toBe('step one')
  })

  it('drops inline HTML tags from derived titles', () => {
    // Styled first lines always resolve to plain text — with or without
    // emphasis around the tags, the title is the same readable content.
    expect(getDocumentTitle('***<u>alpha</u>*** bravo charlie delta'))
      .toBe('alpha bravo charlie delta')
    expect(getDocumentTitle('<u>alpha</u> bravo charlie delta'))
      .toBe('alpha bravo charlie delta')
    expect(getDocumentTitle('<mark>note</mark> for later')).toBe('note for later')
    expect(getDocumentTitle('alpha<br>beta')).toBe('alpha beta')
    // Autolinks are content, not markup.
    expect(getDocumentTitle('<https://example.com> reading list'))
      .toBe('<https://example.com> reading list')
  })

  it('reduces styled headings to plain-text titles', () => {
    expect(getDocumentTitle('# **Trip** to <u>Paris</u>')).toBe('Trip to Paris')
    // A pure-markup heading names nothing; the content below wins.
    expect(getDocumentTitle('# ***\n\nreal text')).toBe('real text')
  })

  it('keeps literal Markdown punctuation that is not paired markup', () => {
    expect(getDocumentTitle('# file_name')).toBe('file_name')
    expect(getDocumentTitle('# snake_case_name here')).toBe('snake_case_name here')
    expect(getDocumentTitle('# `file_name`')).toBe('file_name')
    expect(getDocumentTitle('# 2*3 benchmark')).toBe('2*3 benchmark')
    expect(getDocumentTitle('# foo~bar')).toBe('foo~bar')
    expect(getDocumentTitle('# ~~done~~ next steps')).toBe('done next steps')
    expect(getDocumentTitle('# _emphasized_ word')).toBe('emphasized word')
  })

  it('strips custom elements and tags with quoted attribute values', () => {
    expect(getDocumentTitle('<my-widget>alpha</my-widget> beta')).toBe('alpha beta')
    expect(getDocumentTitle('<span title="a>b">alpha</span> beta')).toBe('alpha beta')
    expect(getDocumentTitle('<user@example.com> contact line'))
      .toBe('<user@example.com> contact line')
  })

  it('skips front matter and pure-syntax lines when deriving draft titles', () => {
    expect(getDocumentTitle('---\ntitle: meta\n---\nActual first line')).toBe('Actual first line')
    expect(getDocumentTitle('---\n\nBelow a thematic break')).toBe('Below a thematic break')
    expect(getDocumentTitle('```js\nconst x = 1\n```')).toBe('const x = 1')
  })

  it('truncates long derived titles and keeps empty drafts untitled', () => {
    const longLine = 'word '.repeat(30).trim()
    expect(getDocumentTitle(longLine).length).toBeLessThanOrEqual(48)
    expect(getDocumentTitle('')).toBe('Untitled-1')
    expect(getDocumentTitle('   \n\n')).toBe('Untitled-1')
  })

  it('keeps real file display names ahead of content-derived titles', () => {
    expect(getDocumentTitle('leading text without heading', 'trip-notes.md'))
      .toBe('trip-notes')
  })

  it('treats the Untitled placeholder as no custom display name', () => {
    expect(getCustomDisplayName('Untitled-1')).toBeUndefined()
    expect(getCustomDisplayName('  ')).toBeUndefined()
    expect(getCustomDisplayName(' Trip plan ')).toBe('Trip plan')
  })

  it('reads the number out of an Untitled-N placeholder only', () => {
    expect(getUntitledNumber('Untitled-1')).toBe(1)
    expect(getUntitledNumber(' Untitled-42 ')).toBe(42)
    expect(getUntitledNumber('Untitled-0')).toBeNull()
    expect(getUntitledNumber('Untitled-01')).toBe(1)
    expect(getUntitledNumber('Trip plan')).toBeNull()
    expect(getUntitledNumber('Untitled')).toBeNull()
    expect(getUntitledNumber(undefined)).toBeNull()
  })

  it('gap-fills the next Untitled number so a freed slot is reused', () => {
    expect(getNextUntitledDisplayName([])).toBe('Untitled-1')
    // A name and a content-titled draft (no placeholder) never reserve numbers.
    expect(getNextUntitledDisplayName(['Trip plan', undefined])).toBe('Untitled-1')
    expect(getNextUntitledDisplayName(['Untitled-1', 'Untitled-2'])).toBe('Untitled-3')
    // The lowest hole wins over marching the sequence onward.
    expect(getNextUntitledDisplayName(['Untitled-2', 'Untitled-3'])).toBe('Untitled-1')
    expect(getNextUntitledDisplayName(['Untitled-1', 'Untitled-3'])).toBe('Untitled-2')
  })

  it('detects whether Markdown carries a title of its own', () => {
    expect(hasDerivedTitle('# Heading')).toBe(true)
    expect(hasDerivedTitle('plain first line\nmore')).toBe(true)
    expect(hasDerivedTitle('- shopping item')).toBe(true)
    // Existing derivation is unchanged: a code body line is still leading
    // text, so a code block WITH content keeps deriving its own title.
    expect(hasDerivedTitle('```js\nconst x = 1\n```')).toBe(true)
    // A genuinely untitled draft — an empty-bodied fence, a bare thematic
    // break, or nothing — derives no title and earns a number.
    expect(hasDerivedTitle('```js\n```')).toBe(false)
    expect(hasDerivedTitle('')).toBe(false)
    expect(hasDerivedTitle('# ***')).toBe(false)
  })

  it('suggests a Markdown file name from the first heading', () => {
    expect(getSuggestedMarkdownFileName('# Trip notes\n\nbody', 'draft.md')).toBe('Trip notes.md')
  })

  it('sanitizes suggested Markdown file names for Android document creation', () => {
    expect(getSuggestedMarkdownFileName('# Meeting: A/B?')).toBe('Meeting A B.md')
  })

  it('suggests a PDF file name from the document title', () => {
    expect(getSuggestedPdfFileName('# Trip notes\n\nbody', 'draft.md')).toBe('Trip notes.pdf')
    expect(getSuggestedPdfFileName('# Meeting: A/B?')).toBe('Meeting A B.pdf')
    expect(getSuggestedPdfFileName('plain text', 'notes.md')).toBe('notes.pdf')
    expect(getSuggestedPdfFileName('')).toBe('Untitled-1.pdf')
  })

  it('finds the next available copy name past a hundred collisions without losing numeric precision', () => {
    const reserved = Array.from({ length: 104 }, (_, i) => i ? `Plan copy ${i + 1}.md` : 'Plan copy.md')
    expect(getSuggestedMarkdownCopyFileName('# Plan ###', undefined, reserved)).toBe('Plan copy 105.md')
    expect(getSuggestedMarkdownCopyFileName('# Plan copy 9007199254740992')).toBe('Plan copy 9007199254740993.md')
  })

  it('suggests a copy file name without changing the source Markdown title', () => {
    expect(getSuggestedMarkdownCopyFileName('# Trip notes\n\nbody', 'draft.md')).toBe(
      'Trip notes copy.md',
    )
  })

  it('increments copy file names around reserved Android document names', () => {
    expect(
      getSuggestedMarkdownCopyFileName('plain text', 'Trip notes copy.md', [
        'Trip notes copy 2.md',
      ]),
    ).toBe('Trip notes copy 3.md')
  })

  it('counts latin words and CJK characters for mobile status text', () => {
    expect(getDocumentStats('Hello MarkText\n你好').words).toBe(4)
  })

  it('counts only non-blank lines, ignoring block separators and the trailing newline', () => {
    expect(getDocumentStats('').lines).toBe(0)
    expect(getDocumentStats('one').lines).toBe(1)
    // Muya-style serialization: heading, blank separator, two paragraphs,
    // trailing newline — the user sees three content lines.
    expect(getDocumentStats('# Title\n\npara one\n\npara two\n').lines).toBe(3)
    expect(getDocumentStats('a\r\n\r\nb\r\n').lines).toBe(2)
    expect(getDocumentStats('\n\n  \n').lines).toBe(0)
  })

  it('counts fenced code interiors verbatim and fence markers as syntax', () => {
    // The user sees three lines in the block: alpha, a blank, beta. The
    // interior blank is real content; the fences are not (#204 review).
    expect(getDocumentStats('```js\nalpha\n\nbeta\n```\n').lines).toBe(3)
    // A lone blank interior line is still one visible line.
    expect(getDocumentStats('~~~\n\n~~~\n').lines).toBe(1)
    // Tildes do not close a backtick fence: they are content inside it.
    expect(getDocumentStats('```\n~~~\ncode\n```\n').lines).toBe(2)
    // A longer run of the same marker does close (CommonMark).
    expect(getDocumentStats('```\ncode\n````\n').lines).toBe(1)
    // Fenced blocks between paragraphs compose with separator filtering.
    expect(getDocumentStats('# T\n\n```\ncode\n```\n\npara\n').lines).toBe(3)
  })

  it('applies CommonMark delimiter rules to fence detection', () => {
    // Four columns of indentation make the backticks indented-code
    // CONTENT, not delimiters: all three lines are visible.
    expect(getDocumentStats('    ```\n    alpha\n    ```\n').lines).toBe(3)
    expect(getDocumentStats('\t```\n').lines).toBe(1)
    // A 4-space-indented marker run cannot close a real fence either.
    expect(getDocumentStats('```\ncode\n    ```\nstill code\n```\n').lines).toBe(3)
    // Trailing text keeps a would-be closer inside the block.
    expect(getDocumentStats('```\nalpha\n```not-a-closing-fence\nbeta\n```\n').lines).toBe(3)
    // A backtick info string may not contain backticks: this is a
    // paragraph with inline code, not a fence opener.
    expect(getDocumentStats('```foo``` bar\n').lines).toBe(1)
    // Tilde info strings are unrestricted.
    expect(getDocumentStats('~~~ info `x`\ncode\n~~~\n').lines).toBe(1)
    // Up to three spaces of indentation still delimit, and a closer may
    // carry trailing whitespace.
    expect(getDocumentStats('   ```\ncode\n```  \n').lines).toBe(1)
  })

  it('normalizes CRLF documents to LF internally while preserving save intent', () => {
    const normalized = normalizeMarkdownForEditor('one\r\ntwo\r\n')

    expect(normalized.markdown).toBe('one\ntwo\n')
    expect(normalized.lineEnding).toBe('crlf')
    expect(normalized.adjustLineEndingOnSave).toBe(true)
  })

  it('detects mixed line endings', () => {
    const normalized = normalizeMarkdownForEditor('one\r\ntwo\nthree\r')

    expect(normalized.markdown).toBe('one\ntwo\nthree\n')
    expect(normalized.isMixedLineEndings).toBe(true)
  })

  it('prepares markdown for CRLF save targets', () => {
    const saved = prepareMarkdownForSave('one\ntwo\n', {
      adjustLineEndingOnSave: true,
      lineEnding: 'crlf',
      trimTrailingNewline: 1,
    })

    expect(saved).toBe('one\r\ntwo\r\n')
  })

  it('overrides preserved line endings when a global save setting is selected', () => {
    const documentState = createUntitledDocument({ markdown: 'one\r\ntwo\r\n' })
    const saved = prepareMarkdownForSave('one\ntwo\n', documentState, {
      lineEnding: 'lf',
      trimTrailingNewline: 1,
    })

    expect(saved).toBe('one\ntwo\n')
  })

  it('trims trailing newlines when the global save setting requests it', () => {
    const documentState = createUntitledDocument({ markdown: 'one\n\n' })
    const saved = prepareMarkdownForSave('one\n\n', documentState, {
      trimTrailingNewline: 0,
    })

    expect(saved).toBe('one')
  })

  it('reuses unchanged statistics while preserving renamed titles and save transitions', () => {
    const first = createUntitledDocument({ markdown: 'line\n\n正文', displayName: 'old.md' })
    const same = updateDocumentMarkdown({ ...first, displayName: 'new.md' }, first.markdown)
    expect(same.stats).toBe(first.stats)
    expect(same.title).toBe('new')
    expect(same.isDirty).toBe(true)
    expect(same.autosaveState).toBe('dirty')

    const changed = updateDocumentMarkdown(same, 'line\n\ntext')
    expect(changed.stats).toEqual(getDocumentStats('line\n\ntext'))
    expect(changed.stats.words).not.toBe(first.stats.words)
    expect(updateDocumentMarkdown(changed, changed.markdown, { markDirty: false }).stats)
      .toBe(changed.stats)
  })

  it('preserves a final newline added after opening a document without one', () => {
    const documentState = createUntitledDocument({ markdown: 'one' })
    const dirty = updateDocumentMarkdown(documentState, 'one\n')
    const saved = prepareMarkdownForSave(dirty.markdown, dirty)

    expect(dirty.trimTrailingNewline).toBe(1)
    expect(saved).toBe('one\n')
  })

  it('preserves final newline removal after opening a document with one', () => {
    const documentState = createUntitledDocument({ markdown: 'one\n' })
    const dirty = updateDocumentMarkdown(documentState, 'one')
    const saved = prepareMarkdownForSave(dirty.markdown, dirty)

    expect(dirty.trimTrailingNewline).toBe(0)
    expect(saved).toBe('one')
  })

  it('marks edited local drafts dirty until autosave succeeds', () => {
    const documentState = createUntitledDocument({
      markdown: 'initial',
      now: '2026-06-29T00:00:00.000Z',
    })
    const dirty = updateDocumentMarkdown(documentState, 'changed', {
      now: '2026-06-29T00:00:01.000Z',
    })

    expect(dirty.isDirty).toBe(true)
    expect(dirty.autosaveState).toBe('dirty')

    const saved = markDocumentSaved(dirty, { now: '2026-06-29T00:00:02.000Z' })
    expect(saved.isDirty).toBe(false)
    expect(saved.autosaveState).toBe('clean')
    expect(saved.lastSavedAt).toBe('2026-06-29T00:00:02.000Z')
  })

  it('keeps content dirty when autosave fails', () => {
    const documentState = createUntitledDocument({ markdown: 'initial' })
    const failed = markDocumentSaveFailed(documentState, new Error('write denied'))

    expect(failed.isDirty).toBe(true)
    expect(failed.autosaveState).toBe('save-failed')
    expect(failed.lastSaveError).toBe('write denied')
  })
})
