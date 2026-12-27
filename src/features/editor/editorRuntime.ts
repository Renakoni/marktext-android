import type { AppLocale } from '../../lib/i18n'
import { copyTextToClipboard } from '../../lib/clipboard'
import { createLogger } from '../../lib/logger'
import { isDarkAppTheme, type AppThemeId } from '../settings/themeRuntime'
import {
  resolveEditorFontFamily,
  type AppearanceTextSettings,
} from '../settings/appearanceSettings'
import {
  getMuyaEditingOptions,
  getMuyaEditingRuntimeUpdates,
  type EditingSettings,
  type SpellcheckerLanguage,
} from '../settings/editingSettings'

type MuyaCoreModule = typeof import('@muyajs/core')

export type MuyaEditor = InstanceType<MuyaCoreModule['Muya']>

interface EditorRuntimeLogger {
  debug(message: string, context?: Record<string, unknown>): void
  info?(message: string, context?: Record<string, unknown>): void
}

export interface CreateMuyaEditorOptions {
  element: HTMLElement
  markdown: string
  focus?: boolean
  onContentChange: (...args: unknown[]) => void
  onJsonChange: (...args: unknown[]) => void
  onSelectionChange?: (...args: unknown[]) => void
  onImageSelectionChange?: (element: HTMLElement | null) => void
  onReadingLink?: (element: Element) => void
  onFocus: (...args: unknown[]) => void
  onBlur: (...args: unknown[]) => void
  appLocale?: string
  appTheme?: AppThemeId
  appearanceTextSettings?: AppearanceTextSettings
  editingSettings?: EditingSettings
  clipboardText?: () => Promise<string>
  isStale?: () => boolean
  logger?: EditorRuntimeLogger
}

let muyaCore: MuyaCoreModule | null = null

async function loadMuyaCore() {
  if (!muyaCore) {
    muyaCore = await import('@muyajs/core')
    const log = createLogger('muya')
    muyaCore.logger.setSink((level, component) => {
      // The namespace is fixed by the module. Later arguments can include
      // document operations, image URLs or third-party error messages.
      if ((level === 'warn' || level === 'error') && typeof component === 'string') {
        log[level]('editor core diagnostic', { component })
      }
    })
  }

  return muyaCore
}

async function registerMuyaPlugins(logger?: EditorRuntimeLogger) {
  const core = await loadMuyaCore()
  // InlineFormatToolbar is intentionally not registered: it is a desktop
  // mouse-selection format popup and competes with the MarkText mobile
  // selection toolbar for the same selection surface.
  const editorPlugins = [
    core.PreviewToolBar,
    core.CodeBlockLanguageSelector,
    core.EmojiSelector,
  ] as const

  logger?.debug('register Muya plugins start', { count: editorPlugins.length })
  for (const plugin of editorPlugins) {
    if (!core.Muya.plugins.some(entry => entry.plugin === plugin)) {
      core.Muya.use(plugin)
    }
  }
  logger?.debug('register Muya plugins complete', { registered: core.Muya.plugins.length })

  return core
}

// The stock Muya empty-paragraph hint advertises the "/" quick-insert menu,
// whose plugin is deliberately not registered on Android: the toolbar is the
// insert surface, and "/" sits behind the symbols layer on touch keyboards.
// Never promise an interaction that does not exist — swap the hint at the
// locale boundary so vendored Muya stays untouched. Revisit only if a
// curated, touch-adapted quick-insert menu ships (see todolist).
const EDITOR_LOCALES = {
  'en': ['en', 'Start writing...'],
  'zh-CN': ['zhCN', '开始书写…'],
  'zh-TW': ['zhTW', '開始書寫…'],
  'de': ['de', 'Mit dem Schreiben beginnen…'],
  'es': ['es', 'Empieza a escribir…'],
  'fr': ['fr', 'Commencez à écrire…'],
  'ja': ['ja', 'ここに入力…'],
  'ko': ['ko', '여기에 입력하세요…'],
  'pt': ['pt', 'Comece a escrever…'],
  'tr': ['tr', 'Yazmaya başlayın…'],
} as const satisfies Record<AppLocale, readonly [keyof MuyaCoreModule, string]>

type MuyaLocales = Pick<MuyaCoreModule, (typeof EDITOR_LOCALES)[AppLocale][0]>

export function resolveMuyaLocale(core: MuyaLocales, appLocale = 'en') {
  const locale = Object.prototype.hasOwnProperty.call(EDITOR_LOCALES, appLocale)
    ? appLocale as AppLocale
    : 'en'
  const [key, hint] = EDITOR_LOCALES[locale]
  const base = core[key]
  const resource: Record<string, string> = {
    ...base.resource,
    'Type / to insert...': hint,
  }

  return { ...base, resource }
}

export function getDiagramThemeOptions(theme: AppThemeId) {
  return isDarkAppTheme(theme)
    ? { mermaidTheme: 'dark', vegaTheme: 'dark' }
    : { mermaidTheme: 'default', vegaTheme: 'latimes' }
}

function getMuyaAppearanceOptions(settings?: AppearanceTextSettings) {
  if (!settings) {
    return {}
  }

  return {
    fontSize: settings.fontSize,
    lineHeight: settings.lineHeight,
    editorFontFamily: resolveEditorFontFamily(settings.editorFontFamily),
  }
}

export function applyMuyaAppearanceSettings(
  editor: MuyaEditor | null,
  settings: AppearanceTextSettings,
) {
  editor?.setOptions(getMuyaAppearanceOptions(settings))
}

function applyMuyaSpellcheckLanguage(editor: MuyaEditor, language: SpellcheckerLanguage) {
  editor.domNode.setAttribute('lang', language)
}

export function applyMuyaEditingSettings(
  editor: MuyaEditor | null,
  settings: EditingSettings,
  previousSettings?: EditingSettings,
) {
  if (!editor) {
    return
  }

  for (const update of getMuyaEditingRuntimeUpdates(settings, previousSettings)) {
    if (update.kind === 'setOptions') {
      editor.setOptions(update.options, update.forceRender)
    } else if (update.kind === 'setListIndentation') {
      editor.setListIndentation(update.listIndentation)
    } else {
      applyMuyaSpellcheckLanguage(editor, update.language)
    }
  }
}

export async function applyMuyaEditorLocale(
  editor: MuyaEditor | null,
  appLocale: string,
  logger?: EditorRuntimeLogger,
) {
  if (!editor) {
    return
  }

  const core = await loadMuyaCore()
  editor.locale(resolveMuyaLocale(core, appLocale))
  logger?.debug('Muya locale applied', { appLocale })
}

async function copyHeadingAnchor(core: MuyaCoreModule, editor: MuyaEditor, headingIndex: number) {
  const id = new core.MarkdownToHtml(editor.getMarkdown(), editor).getHeadingId(headingIndex)
  return id ? copyTextToClipboard(`#${id}`) : false
}

export async function createMuyaEditor({
  element,
  markdown,
  focus = false,
  onContentChange,
  onJsonChange,
  onSelectionChange,
  onImageSelectionChange,
  onReadingLink,
  onFocus,
  onBlur,
  appLocale,
  appTheme,
  appearanceTextSettings,
  editingSettings,
  clipboardText,
  isStale,
  logger,
}: CreateMuyaEditorOptions) {
  const core = await registerMuyaPlugins(logger)
  const { Muya } = core
  if (isStale?.()) {
    return null
  }

  logger?.info?.('Muya init start', {
    initialCharacters: markdown.length,
  })
  let editor: MuyaEditor | null = null
  try {
    editor = new Muya(element, {
      markdown,
      ...getMuyaAppearanceOptions(appearanceTextSettings),
      ...(appTheme ? getDiagramThemeOptions(appTheme) : {}),
      ...(editingSettings ? getMuyaEditingOptions(editingSettings) : {}),
      ...(clipboardText ? { clipboardText } : {}),
      clipboardWriteText: copyTextToClipboard,
      frontMatter: true,
      locale: resolveMuyaLocale(core, appLocale),
    })

    editor.init({ focus })
    if (editingSettings) {
      applyMuyaSpellcheckLanguage(editor, editingSettings.spellcheckerLanguage)
    }
    editor.on('content-change', onContentChange)
    editor.on('json-change', onJsonChange)
    const current = editor
    editor.on('format-click', payload => {
      const { event, formatType, data } = payload as { event: Event; formatType: string; data?: { href?: string } }
      if (current.isReadOnly && !isStale?.() && event.isTrusted && formatType === 'link' &&
        data?.href && event.target instanceof Element && current.domNode.contains(event.target)) {
        onReadingLink?.(event.target)
      }
    })
    editor.on('heading-copy-link', event => {
      const { headingIndex, onCopied } = event as { headingIndex: number; onCopied: (ok: boolean) => void }
      void copyHeadingAnchor(core, current, headingIndex).then(onCopied, () => onCopied(false))
    })
    if (onSelectionChange) {
      editor.on('selection-change', onSelectionChange)
    }
    if (onImageSelectionChange) {
      editor.on('image-selection-change', element => {
        onImageSelectionChange(element instanceof HTMLElement ? element : null)
      })
    }
    editor.on('focus', onFocus)
    editor.on('blur', onBlur)

    return editor
  } catch (error) {
    // A Muya instance that constructed but then failed to finish initializing
    // (init(), spellcheck, event wiring) has already registered document-level
    // listeners (clipboard, selection) and may have appended plugin nodes to
    // document.body. Dispose it so a persistent failure or repeated Retry does
    // not accumulate stale global handlers and orphaned DOM. (A throw from
    // inside the Muya constructor itself still leaks its own partial side
    // effects — that needs a rollback-safe boundary in vendored Muya and is out
    // of scope here.)
    editor?.destroy()
    throw error
  }
}

export function destroyMuyaEditor(editor: MuyaEditor | null) {
  editor?.destroy()
}
