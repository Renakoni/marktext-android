/// <reference types="node" />

import { readdirSync, readFileSync } from 'node:fs'
import { basename, dirname, join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'
import { APP_THEME_IDS, isDarkAppTheme, type AppThemeId } from '../features/settings/themeRuntime'

const sourceRoot = join(process.cwd(), 'src')
const themesRoot = join(sourceRoot, 'styles', 'themes')
const structuralTokensPath = join(sourceRoot, 'styles', 'theme-tokens.css')
const taskListStylesPath = join(
  process.cwd(),
  'third_party',
  'muya',
  'src',
  'assets',
  'styles',
  'blockSyntax.css',
)

const styles = collectStyleFiles(sourceRoot).map(path => ({ path, css: readFileSync(path, 'utf8') }))
const structure = styles.find(file => file.path === structuralTokensPath)!.css
const themes = styles
  .filter(({ path }) => dirname(path) === themesRoot && !basename(path).startsWith('prism-'))
  .map(({ path, css }) => ({
    path, css, id: basename(path, '.css'),
    tokens: collectTokenValues(structure + css),
  }))

// Tokens set from JS at runtime (inline style vars) rather than in a stylesheet.
const RUNTIME_DEFINED_TOKENS = new Set([
  '--editor-area-width',
  '--outline-indent',
  '--mu-font-size',
  '--mu-line-height',
])

// The semantic contract every theme must satisfy (documented in theme-tokens.css).
const REQUIRED_SEMANTIC_TOKENS = [
  '--app-bg',
  '--surface',
  '--surface-muted',
  '--surface-sunken',
  '--surface-raised',
  '--text',
  '--text-muted',
  '--text-faint',
  '--task-completed-color',
  '--on-accent',
  '--border',
  '--border-strong',
  '--separator',
  '--accent',
  '--accent-strong',
  '--accent-hover',
  '--accent-soft',
  '--danger',
  '--focus-ring',
  '--press',
  '--scrim',
  '--shadow-sm',
  '--shadow-float',
  '--shadow-thumb',
  '--shadow-accent',
  '--editor-bg-color',
  '--editor-color',
  '--theme-color',
  '--selection-color',
  '--link-color',
  '--h1-color',
  '--h2-color',
  '--h3-color',
  '--h4-color',
  '--h5-color',
  '--h6-color',
  '--blockquote-text-color',
  '--list-marker-color',
  '--code-block-bg-color',
]

function collectStyleFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const path = join(directory, entry.name)

    if (entry.isDirectory()) {
      return collectStyleFiles(path)
    }

    return entry.name.endsWith('.css') || entry.name.endsWith('.vue') ? [path] : []
  })
}

function collectDefinedTokens(css: string): Set<string> {
  return new Set(Array.from(css.matchAll(/(--[\w-]+)\s*:/g), match => match[1]))
}

function collectTokenValues(css: string): Map<string, string> {
  return new Map(
    Array.from(css.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g), match => [
      match[1],
      match[2].trim(),
    ]),
  )
}

function resolveColor(
  tokens: Map<string, string>,
  token: string,
  background?: [number, number, number],
  visited = new Set<string>(),
): [number, number, number] {
  if (visited.has(token)) {
    throw new Error(`circular color token: ${token}`)
  }
  visited.add(token)

  const value = token.startsWith('--') ? tokens.get(token) : token
  if (!value) {
    throw new Error(`missing color token: ${token}`)
  }

  const reference = value.match(/^var\(\s*(--[\w-]+)\s*\)$/)
  if (reference) {
    return resolveColor(tokens, reference[1], background, visited)
  }

  if (background && value.startsWith('rgb')) {
    return compositeOver(parseOverlay(value), background)
  }

  const hex = value.match(/^#([\da-f]{6})$/i)
  if (!hex) {
    throw new Error(`expected an opaque hex color for ${token}, received: ${value}`)
  }

  return [
    Number.parseInt(hex[1].slice(0, 2), 16),
    Number.parseInt(hex[1].slice(2, 4), 16),
    Number.parseInt(hex[1].slice(4, 6), 16),
  ]
}

function relativeLuminance([red, green, blue]: [number, number, number]) {
  const linearize = (channel: number) => {
    const value = channel / 255
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  }

  return 0.2126 * linearize(red) + 0.7152 * linearize(green) + 0.0722 * linearize(blue)
}

function contrastRatio(foreground: [number, number, number], background: [number, number, number]) {
  const lighter = Math.max(relativeLuminance(foreground), relativeLuminance(background))
  const darker = Math.min(relativeLuminance(foreground), relativeLuminance(background))
  return (lighter + 0.05) / (darker + 0.05)
}

function collectReferencedTokens(css: string): Set<string> {
  return new Set(Array.from(css.matchAll(/var\(\s*(--[\w-]+)/g), match => match[1]))
}

function parseOverlay(value: string): { rgb: [number, number, number]; alpha: number } {
  const rgba = value.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+))?\s*\)$/)
  if (!rgba) {
    throw new Error(`expected an rgb/rgba color, received: ${value}`)
  }

  return {
    rgb: [Number(rgba[1]), Number(rgba[2]), Number(rgba[3])],
    alpha: rgba[4] === undefined ? 1 : Number(rgba[4]),
  }
}

function compositeOver(
  overlay: { rgb: [number, number, number]; alpha: number },
  background: [number, number, number],
): [number, number, number] {
  return background.map((channel, index) =>
    Math.round(overlay.alpha * overlay.rgb[index] + (1 - overlay.alpha) * channel),
  ) as [number, number, number]
}

describe('theme token architecture', () => {
  it('keeps modern color functions out of shipped styles for old WebViews', () => {
    const modernColorFunctionPattern = /\b(?:oklch|color-mix)\(/
    const offenders = styles
      .filter(({ css }) => modernColorFunctionPattern.test(css))
      .map(({ path }) => relative(process.cwd(), path))

    expect(offenders).toEqual([])
  })

  it('ships exactly one palette per registered theme', () => {
    const paletteIds = themes.map(theme => theme.id).sort()
    expect(paletteIds).toEqual([...APP_THEME_IDS].sort())
  })

  it('scopes each palette to its own data-theme and matching color-scheme', () => {
    for (const { id, css } of themes) {
      expect(css, id).toContain(`[data-theme='${id}']`)

      const scheme = css.match(/color-scheme:\s*(light|dark)/)?.[1]
      const expected = isDarkAppTheme(id as AppThemeId) ? 'dark' : 'light'
      expect(scheme, `${id} color-scheme`).toBe(expected)
    }
  })

  it('defines the same required palette tokens in every theme', () => {
    const [first, ...others] = themes
    const canonical = collectDefinedTokens(first.css)
    expect(REQUIRED_SEMANTIC_TOKENS.filter(token => !canonical.has(token)), first.id).toEqual([])
    for (const { id, css } of others) {
      expect(collectDefinedTokens(css), id).toEqual(canonical)
    }
  })

  it('keeps document ink, headings, syntax, links and selection legible in every theme', () => {
    for (const { path, tokens } of themes) {
      const paper = resolveColor(tokens, '--editor-bg-color')
      const code = resolveColor(tokens, '--code-block-bg-color', paper)
      const selection = resolveColor(tokens, '--editor-selection-fill')
      const check = (role: string, background = paper) => {
        const ratio = contrastRatio(resolveColor(tokens, role, background), background)
        expect.soft(ratio, `${basename(path)} ${role}: ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(4.5)
      }
      for (const role of [
        '--editor-color', '--editor-note-color', '--task-completed-color', '--link-color', '--blockquote-text-color',
        '--list-marker-color', '--ui-status-color', '--h1-color', '--h2-color', '--h3-color',
        '--h4-color', '--h5-color', '--h6-color',
      ]) {
        check(role)
      }
      check('--editor-code-color', code)
      check('--editor-note-color', code)
      check('--editor-selection-ink', selection)
      for (const background of [paper, code]) {
        expect.soft(contrastRatio(selection, background), `${basename(path)} selection`)
          .toBeGreaterThanOrEqual(3)
      }
    }
  })

  it('keeps Prism colors legible over code and diff backgrounds', () => {
    const overlays = styles.filter(({ path }) => dirname(path) === themesRoot && basename(path).startsWith('prism-'))
    const base = overlays.find(({ path }) => basename(path) === 'prism-base.css')!.css
    for (const { id, tokens } of themes) {
      const palette = overlays.find(({ css }) => css.includes(`[data-theme='${id}']`))?.css ?? base
      const paper = resolveColor(tokens, '--editor-bg-color')
      const code = resolveColor(tokens, '--code-block-bg-color', paper)
      // Each flat rule can style a group of tokens. Check its color once
      // and fail if a new rule format would escape the check.
      const rules = [...palette.matchAll(/\.token\.([\w-]+)\s*\{\s*color:\s*([^;]+);(?:\s*background:\s*([^;]+);)?/g)]
      expect(rules.length, id).toBeGreaterThan(0)
      expect(rules, id).toHaveLength(palette.match(/\bcolor\s*:/g)?.length ?? 0)
      for (const [, role, color, overlay] of rules) {
        const background = overlay ? resolveColor(tokens, overlay, code) : code
        const ratio = contrastRatio(resolveColor(tokens, color, background), background)
        expect.soft(ratio, `${id} .token.${role}: ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(4.5)
      }
    }
  })

  it('keeps every raised-surface text role at WCAG AA contrast in every theme', () => {
    // Sheets, menus, and floating toolbars all sit on --surface-raised and
    // render normal-sized copy in these roles: body labels (--text),
    // secondary copy (--text-muted), accent actions (--accent-strong — the
    // accent TEXT role; plain --accent is reserved for fills and borders),
    // and destructive actions (--danger). Pressed rows composite --press
    // over the surface, which shifts it toward the ink and erodes contrast,
    // so every role is checked against both the resting surface and the
    // pressed composite.
    const RAISED_TEXT_ROLES = ['--text', '--text-muted', '--accent-strong', '--danger']

    for (const { path, tokens } of themes) {
      const raised = resolveColor(tokens, '--surface-raised')
      const pressed = resolveColor(tokens, '--press', raised)
      const name = relative(process.cwd(), path)

      for (const role of RAISED_TEXT_ROLES) {
        const foreground = resolveColor(tokens, role)
        for (const [state, background] of [['resting', raised], ['pressed', pressed]] as const) {
          const ratio = contrastRatio(foreground, background)
          expect(ratio, `${name} ${role} (${state}): ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(
            4.5,
          )
        }
      }
    }
  })

  it('keeps on-accent contrast on accent fills in every theme', () => {
    // The resting --accent fill carries normal-sized --on-accent text (the
    // editor-failure retry action is 15px copy and keeps its fill while
    // pressed), so that pair needs the full 4.5:1 text contrast. The
    // pressed --accent-hover fill only ever shows --on-accent glyphs (the
    // new-document "+" icon), so WCAG 1.4.11's 3:1 non-text minimum
    // applies there. --accent-strong is deliberately absent: it is the
    // accent TEXT role and must never be used as a fill.
    for (const { path, tokens } of themes) {
      const onAccent = resolveColor(tokens, '--on-accent')
      const name = relative(process.cwd(), path)

      for (const [fill, minimum] of [
        ['--accent', 4.5],
        ['--accent-hover', 3],
      ] as const) {
        const ratio = contrastRatio(onAccent, resolveColor(tokens, fill))
        expect(ratio, `${name} on-accent vs ${fill}: ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(
          minimum,
        )
      }
    }
  })

  it('keeps the unchecked toggle thumb visible on its track in every theme', () => {
    // The resting settings-toggle thumb is --text-muted over the
    // --surface-sunken track (SettingsToggleRow.vue); --on-accent has no
    // guaranteed contrast against neutral surfaces, so the thumb must not
    // use it while unchecked. WCAG 1.4.11 requires 3:1 for this control
    // boundary. The checked state (on-accent thumb over the accent track)
    // is covered by the accent-fill contract above.
    for (const { path, tokens } of themes) {
      const ratio = contrastRatio(
        resolveColor(tokens, '--text-muted'),
        resolveColor(tokens, '--surface-sunken'),
      )
      const name = relative(process.cwd(), path)

      expect(ratio, `${name} thumb vs track: ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(3)
    }
  })

  it('uses the completed-task token for checked task content', () => {
    const taskListStyles = readFileSync(taskListStylesPath, 'utf8')
    const checkedTaskRule = taskListStyles.match(
      /li\.mu-task-list-item > input\.mu-checkbox-checked ~ \*,[\s\S]*?\{([\s\S]*?)\}/,
    )

    expect(checkedTaskRule?.[1]).toMatch(/color:\s*var\(--task-completed-color\)/)
  })

  it('never references an undefined token from app styles', () => {
    const definedTokens = new Set<string>(RUNTIME_DEFINED_TOKENS)
    for (const { css } of styles) {
      for (const token of collectDefinedTokens(css)) {
        definedTokens.add(token)
      }
    }

    const offenders = styles.flatMap(({ path, css }) => {
      const referenced = collectReferencedTokens(css)
      return [...referenced]
        .filter(token => !definedTokens.has(token))
        .map(token => `${relative(process.cwd(), path)}: ${token}`)
    })

    expect(offenders.sort()).toEqual([])
  })
})
