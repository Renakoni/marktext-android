import { describe, expect, it } from 'vitest'
import {
  DEFAULT_EDITING_SETTINGS,
  getEditingSettings,
  getMuyaEditingOptions,
  getMuyaEditingRuntimeUpdates,
  resolveCodeFontFamily,
  type EditingSettings,
} from './editingSettings'

describe('editingSettings', () => {
  it('uses the mobile Editing page defaults as runtime defaults', () => {
    const settings = getEditingSettings((_, defaultValue) => defaultValue)

    expect(settings).toEqual(DEFAULT_EDITING_SETTINGS)
    expect(getMuyaEditingOptions(settings)).toMatchObject({
      autoPairBracket: true,
      autoPairMarkdownSyntax: true,
      autoPairQuote: true,
      hideQuickInsertHint: false,
      hideLinkPopup: false,
      autoCheck: false,
      preferLooseListItem: true,
      bulletListMarker: '-',
      orderListDelimiter: '.',
      listIndentation: 1,
      frontmatterType: '-',
      footnote: false,
      cjkEmphasis: true,
      texMathDollars: true,
      texMathSingleBackslash: false,
      texMathDoubleBackslash: false,
      highlightSyntax: false,
      inlineDiff: false,
      multilineBlockquote: false,
      githubAlerts: false,
      fancyLists: false,
      superSubScript: false,
      disableHtml: false,
      texMathGfm: false,
      codeBlockLineNumbers: false,
      wrapCodeBlocks: true,
      trimUnnecessaryCodeBlockEmptyLines: true,
      codeFontSize: 14,
      tabSize: 4,
      spellcheckEnabled: false,
      spellcheckHideMarks: false,
    })
  })

  it('keeps a literal tab independent from list indentation when switching live', () => {
    const settings = getEditingSettings((key, fallback) =>
      key === 'tabSize' ? ('tab' as typeof fallback) : fallback,
    )
    expect(getMuyaEditingOptions(settings)).toMatchObject({ tabSize: 'tab', listIndentation: 1 })
    expect(getMuyaEditingRuntimeUpdates(settings, DEFAULT_EDITING_SETTINGS)).toEqual([
      { kind: 'setOptions', options: { tabSize: 'tab' }, forceRender: false },
    ])
  })

  it('normalizes stored values before handing them to Muya', () => {
    const values = new Map<string, boolean | number | string>([
      ['autoPairBracket', false],
      ['bulletListMarker', '+'],
      ['orderListDelimiter', ')'],
      ['listIndentation', 'dfm'],
      ['frontmatterType', '+'],
      ['sequenceTheme', 'simple'],
      ['plantumlServer', ' https://plantuml.example.com/uml '],
      ['codeFontSize', 99],
      ['codeFontFamily', 'system-mono'],
      ['tabSize', '2'],
      ['spellcheckerLanguage', 'zh-CN'],
    ])

    const settings = getEditingSettings((key, defaultValue) =>
      values.has(key) ? (values.get(key) as typeof defaultValue) : defaultValue,
    )

    expect(settings).toMatchObject({
      autoPairBracket: false,
      bulletListMarker: '+',
      orderListDelimiter: ')',
      listIndentation: 'dfm',
      frontmatterType: '+',
      sequenceTheme: 'simple',
      plantumlServer: 'https://plantuml.example.com/uml',
      codeFontSize: 28,
      codeFontFamily: 'system-mono',
      tabSize: 2,
      spellcheckerLanguage: 'zh-CN',
    })
    expect(resolveCodeFontFamily(settings.codeFontFamily)).toContain('ui-monospace')
  })

  it('falls back on invalid values instead of sending invalid runtime options', () => {
    const values = new Map<string, boolean | number | string>([
      ['autoPairQuote', 'false'],
      ['bulletListMarker', '~'],
      ['orderListDelimiter', ':'],
      ['listIndentation', 'wide'],
      ['frontmatterType', '='],
      ['sequenceTheme', 'plain'],
      ['plantumlServer', 'javascript:alert(1)'],
      ['codeFontSize', 'large'],
      ['codeFontFamily', 'comic-code'],
      ['tabSize', 'wide'],
      ['spellcheckerLanguage', 'it-IT'],
    ])

    const settings = getEditingSettings((key, defaultValue) =>
      values.has(key) ? (values.get(key) as typeof defaultValue) : defaultValue,
    )

    expect(settings).toMatchObject({
      autoPairQuote: true,
      bulletListMarker: '-',
      orderListDelimiter: '.',
      listIndentation: 1,
      frontmatterType: '-',
      sequenceTheme: 'hand',
      plantumlServer: DEFAULT_EDITING_SETTINGS.plantumlServer,
      codeFontSize: 14,
      codeFontFamily: 'dejavu-sans-mono',
      tabSize: 4,
      spellcheckerLanguage: 'en-US',
    })
  })

  it('maps positive UI toggles to Muya inverse options', () => {
    const settings: EditingSettings = {
      ...DEFAULT_EDITING_SETTINGS,
      quickInsert: false,
      linkPopup: false,
      isHtmlEnabled: false,
      spellcheckerUnderline: false,
    }

    expect(getMuyaEditingOptions(settings)).toMatchObject({
      hideQuickInsertHint: true,
      hideLinkPopup: true,
      disableHtml: true,
      spellcheckHideMarks: true,
    })
  })

  it('builds desktop-parity live runtime updates without touching UI-only rows', () => {
    const next: EditingSettings = {
      ...DEFAULT_EDITING_SETTINGS,
      autoPairBracket: false,
      footnote: true,
      codeBlockLineNumbers: true,
      listIndentation: 4,
      sourceCodeModeEnabled: true,
      spellcheckerLanguage: 'zh-CN',
    }

    expect(getMuyaEditingRuntimeUpdates(next, DEFAULT_EDITING_SETTINGS)).toEqual([
      {
        kind: 'setOptions',
        options: { autoPairBracket: false },
        forceRender: false,
      },
      {
        kind: 'setListIndentation',
        listIndentation: 4,
      },
      {
        kind: 'setOptions',
        options: { footnote: true, codeBlockLineNumbers: true },
        forceRender: true,
      },
      {
        kind: 'setSpellcheckLanguage',
        language: 'zh-CN',
      },
    ])
  })

  it('sends soft-break-as-space as a no-reparse presentation option (#142)', () => {
    const next: EditingSettings = {
      ...DEFAULT_EDITING_SETTINGS,
      renderSoftBreakAsSpace: true,
    }

    expect(getMuyaEditingOptions(next)).toMatchObject({ renderSoftBreakAsSpace: true })
    // A pure CSS re-style: muya toggles a root class, so the live update must
    // NOT force a re-parse (that would drop the cursor and undo history).
    expect(getMuyaEditingRuntimeUpdates(next, DEFAULT_EDITING_SETTINGS)).toEqual([
      {
        kind: 'setOptions',
        options: { renderSoftBreakAsSpace: true },
        forceRender: false,
      },
    ])
  })

  it('does not emit runtime work for the stored-only source mode row', () => {
    const next: EditingSettings = {
      ...DEFAULT_EDITING_SETTINGS,
      sourceCodeModeEnabled: true,
    }

    expect(getMuyaEditingRuntimeUpdates(next, DEFAULT_EDITING_SETTINGS)).toEqual([])
  })

  it('applies the CJK emphasis preference when opening and updating an editor', () => {
    const settings = getEditingSettings((key, value) =>
      key === 'cjkEmphasis' ? (false as typeof value) : value,
    )
    expect(getMuyaEditingOptions(settings).cjkEmphasis).toBe(false)
    expect(getMuyaEditingRuntimeUpdates(settings, DEFAULT_EDITING_SETTINGS)).toEqual([
      { kind: 'setOptions', options: { cjkEmphasis: false }, forceRender: true },
    ])
  })

  it.each(['texMathSingleBackslash', 'texMathDoubleBackslash'] as const)(
    'opts into %s independently at runtime',
    key => {
      const settings = getEditingSettings((id, value) => id === key ? (true as typeof value) : value)
      expect(getMuyaEditingOptions(settings)[key]).toBe(true)
      expect(getMuyaEditingRuntimeUpdates(settings, DEFAULT_EDITING_SETTINGS)).toEqual([
        { kind: 'setOptions', options: { [key]: true }, forceRender: true },
      ])
    },
  )

  it('preserves the previous math fence setting independently of dollar math', () => {
    const settings = getEditingSettings((key, value) =>
      key === 'isGitlabCompatibilityEnabled' ? (true as typeof value) : value,
    )
    expect(getMuyaEditingOptions(settings)).toMatchObject({ texMathDollars: true, texMathGfm: true })
    expect(getMuyaEditingRuntimeUpdates(settings, DEFAULT_EDITING_SETTINGS)).toEqual([
      { kind: 'setOptions', options: { texMathGfm: true }, forceRender: true },
    ])
  })

  it('applies the dollar math preference when opening and updating an editor', () => {
    const settings = getEditingSettings((key, value) =>
      key === 'texMathDollars' ? (false as typeof value) : value,
    )
    expect(getMuyaEditingOptions(settings).texMathDollars).toBe(false)
    expect(getMuyaEditingRuntimeUpdates(settings, DEFAULT_EDITING_SETTINGS)).toEqual([
      { kind: 'setOptions', options: { texMathDollars: false }, forceRender: true },
    ])
  })
})
