import { describe, expect, it } from 'vitest'
import {
  buildMarkdownImage,
  buildMarkdownLink,
  normalizeLinkField,
} from './editorMarkdownInsert'

describe('editorMarkdownInsert', () => {
  it('normalizes selected link text for the mobile insert sheet', () => {
    expect(normalizeLinkField('  MarkText\n  for\tAndroid  ')).toBe('MarkText for Android')
  })

  it('escapes Markdown link text and URL delimiters', () => {
    expect(buildMarkdownLink('MarkText [Android]', 'https://example.com/a)b')).toBe(
      '[MarkText \\[Android\\]](https://example.com/a\\)b)',
    )
  })

  it('uses the URL as link text when the label is empty', () => {
    expect(buildMarkdownLink('', ' https://example.com/docs ')).toBe(
      '[https://example.com/docs](https://example.com/docs)',
    )
  })

  it('keeps URL text readable and protects both parentheses and spaces in destinations', () => {
    expect(buildMarkdownLink('', 'https://example.com/文档 (v2)')).toBe(
      '[https://example.com/文档 (v2)](https://example.com/文档%20\\(v2\\))',
    )
    expect(buildMarkdownImage('a[b]\\c', '图 片(v2).png')).toBe(
      '![a\\[b\\]\\\\c](图%20片\\(v2\\).png)',
    )
  })

  it('preserves literal entities and pre-encoded URL parts in link and image destinations', () => {
    const url = 'https://example.org/a%20b&copy;.svg#one'
    const escaped = 'https://example.org/a%20b\\&copy;.svg#one'
    expect(buildMarkdownLink('link', url)).toBe('[link](' + escaped + ')')
    expect(buildMarkdownImage('pic', url)).toBe('![pic](' + escaped + ')')
  })

  it('builds image Markdown with a single-line escaped alt label', () => {
    expect(buildMarkdownImage('Picked\nicon]', 'marktext-image://local/icon.png')).toBe(
      '![Picked icon\\]](marktext-image://local/icon.png)',
    )
  })
})
