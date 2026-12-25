import { expect, test } from '@playwright/test'
import { getStoredDraftMarkdown, openLocalDraft } from './helpers/drafts'

test.describe.configure({ timeout: 60000 })

test('renders loaded CommonMark and GFM blocks as Muya editor structures', async ({ page }) => {
  await openLocalDraft(
    page,
    {
      id: 'markdown-rendering-draft',
      markdown: `# Rendering Matrix

> Quoted **strong** and *emphasized* text with \`inline code\`.

---

- Bullet item
- [x] Checked item
- [ ] Unchecked item

1. First item
2. Second item

[MarkText](https://github.com/marktext/marktext)

| Feature | State |
| --- | --- |
| Table | Ready |
`,
      title: /Rendering Matrix/,
      now: '2026-07-01T10:00:00.000Z',
    },
  )

  const editor = page.getByTestId('editor-host')
  await expect(editor.locator('h1.mu-atx-heading')).toContainText('Rendering Matrix')
  await expect(editor.locator('.mu-block-quote')).toContainText('Quoted')
  // The inline marks render as their own Muya structures inside the quote.
  await expect(editor.locator('.mu-block-quote strong.mu-inline-rule')).toContainText('strong')
  await expect(editor.locator('.mu-block-quote em.mu-inline-rule')).toContainText('emphasized')
  await expect(editor.locator('.mu-thematic-break')).toHaveCount(1)
  await expect(editor.locator('ul').filter({ hasText: 'Bullet item' })).toHaveCount(1)
  await expect(editor.locator('ol').filter({ hasText: 'Second item' })).toHaveCount(1)
  await expect(editor.locator('.mu-task-list-checkbox')).toHaveCount(2)
  await expect(editor.locator('.mu-task-list-checkbox.mu-checkbox-checked')).toHaveCount(1)
  await expect(editor.locator('.mu-link').filter({ hasText: 'MarkText' })).toBeVisible()
  await expect(editor.locator('figure.mu-table')).toHaveCount(1)
  await expect(editor.locator('figure.mu-table')).toContainText('Ready')
})

test('keeps a C++ reference link usable when Find refreshes its definition', async ({ page }) => {
  await openLocalDraft(page, {
    id: 'reference-label-draft',
    markdown: '# Reference labels\n\nSee [the guide][C++].\n\n[c++]: https://example.org/guide\n',
    title: /Reference labels/,
  })

  const link = page.getByTestId('editor-host').locator('a').filter({ hasText: 'the guide' })
  await expect(link).toHaveAttribute('href', 'https://example.org/guide')
  await page.getByTestId('search-open-button').click()
  await page.getByTestId('search-input').fill('example.org/guide')
  await expect(page.getByTestId('search-count')).toHaveText('1/1')
  await page.getByTestId('search-close-button').click()
  await expect(link).toHaveAttribute('href', 'https://example.org/guide')
})

test('renders loaded math, fenced code, and Mermaid previews', async ({ page }) => {
  await openLocalDraft(
    page,
    {
      id: 'markdown-rendering-draft',
      markdown: `# Preview Matrix

Inline math $x^2 + y^2$.

$$
E = mc^2
$$

\`\`\`ts
const ready: boolean = true
\`\`\`

\`\`\`mermaid
graph TD
  A[Start] --> B[Done]
\`\`\`
`,
      title: /Preview Matrix/,
      now: '2026-07-01T10:00:00.000Z',
    },
  )

  const editor = page.getByTestId('editor-host')
  await expect.poll(() => editor.locator('.katex').count()).toBeGreaterThan(0)
  await expect(editor.locator('.mu-math-block')).toHaveCount(1)
  await expect(editor.locator('.mu-math-error')).toHaveCount(0)
  await expect(editor.locator('.mu-code-block')).toHaveCount(1)
  await expect(editor.locator('.mu-code-block .mu-code-copy')).toBeVisible()
  await expect(editor.locator('.mu-code-block .token.keyword').first()).toBeVisible()
  await expect(editor.locator('.mu-diagram-block')).toHaveCount(1)
  await expect(editor.locator('.mu-diagram-error')).toHaveCount(0)
  await expect
    .poll(() => editor.locator('.mu-diagram-preview svg').count(), { timeout: 30000 })
    .toBeGreaterThan(0)
})

test('gives simultaneously loaded Mermaid diagrams distinct SVG ids', async ({ page }) => {
  const graph = '```mermaid\ngraph TD\n  A[Start] --> B[Done]\n```'
  await openLocalDraft(page, {
    id: 'mermaid-pair',
    title: /Diagram pair/,
    markdown: ['# Diagram pair', graph, graph].join('\n\n'),
  })
  const diagrams = page.locator('.mu-diagram-preview svg[id]')
  await expect(diagrams).toHaveCount(2, { timeout: 30000 })
  const ids = await diagrams.evaluateAll(nodes => nodes.map(node => node.id))
  expect(new Set(ids).size).toBe(2)
})

test('renders all supported diagram previews without rewriting the Markdown source', async ({ page }) => {
  await page.route('https://www.plantuml.com/plantuml/svg/**', route =>
    route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="40"><text x="4" y="24">PlantUML</text></svg>',
    }),
  )

  const markdown = `# Diagram Matrix

\`\`\`mermaid
graph TD
  A[Start] --> B[Done]
\`\`\`

\`\`\`plantuml
@startuml
Alice -> Bob: Hello
@enduml
\`\`\`

\`\`\`vega-lite
{
  "data": { "values": [{ "category": "A", "value": 1 }, { "category": "B", "value": 2 }] },
  "mark": "bar",
  "encoding": {
    "x": { "field": "category", "type": "nominal" },
    "y": { "field": "value", "type": "quantitative" }
  }
}
\`\`\`

\`\`\`flowchart
st=>start: Start
op=>operation: Process
e=>end: End
st->op->e
\`\`\`

\`\`\`sequence
Alice->Bob: Hello Bob
Bob-->Alice: Hello Alice
\`\`\`
`

  await openLocalDraft(page, {
    id: 'markdown-rendering-draft',
    markdown,
    title: /Diagram Matrix/,
    now: '2026-07-01T10:00:00.000Z',
  })

  const editor = page.getByTestId('editor-host')
  await expect(editor.locator('.mu-diagram-block')).toHaveCount(5)
  await expect(editor.locator('.mu-code-block')).toHaveCount(0)
  await expect(editor.locator('.mu-diagram-error')).toHaveCount(0)
  await expect(editor.locator('.mu-diagram-preview img[src^="https://www.plantuml.com/plantuml/svg/"]')).toHaveCount(1)
  await expect
    .poll(() => editor.locator('.mu-diagram-preview svg').count(), { timeout: 45000 })
    .toBeGreaterThanOrEqual(4)
  await expect.poll(() => getStoredDraftMarkdown(page)).toBe(markdown)
})

test('applies Editing runtime settings on editor startup without rewriting source', async ({
  page,
}) => {
  const markdown = `# Settings Matrix

\`\`\`js
const one = 1
const two = 2
\`\`\`

Footnote marker.[^note]

<div class="html-probe"><strong>Hidden HTML</strong></div>

[^note]: Footnote body.
`

  await openLocalDraft(page, {
    id: 'markdown-rendering-draft',
    markdown,
    title: /Settings Matrix/,
    now: '2026-07-01T10:00:00.000Z',
    settings: {
      codeBlockLineNumbers: true,
      footnote: true,
      isHtmlEnabled: false,
      spellcheckerEnabled: true,
      spellcheckerLanguage: 'de-DE',
    },
  })

  const editor = page.getByTestId('editor-host')
  await expect(editor.locator('.mu-code-block.mu-line-numbers')).toHaveCount(1)
  await expect(editor.locator('.mu-line-numbers-rows')).toHaveCount(1)
  await expect(editor.locator('.mu-footnote')).toHaveCount(1)
  await expect(editor.locator('.mu-html-block.mu-disable-html-render')).toHaveCount(1)
  await expect(editor.locator('[lang="de-DE"]')).toHaveCount(1)
  await expect.poll(() => getStoredDraftMarkdown(page)).toBe(markdown)
})

test('renders viewBox-only SVGs and respects inline image dimensions', async ({ page }) => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100"><rect width="200" height="100"/></svg>'
  const src = 'data:image/svg+xml;base64,' + btoa(svg)
  await openLocalDraft(page, {
    id: 'svg-size',
    markdown: '# SVG sizing\n\n![diagram](' + src + ')\n\nInline <img src="' + src
      + '" width="80" height="40" alt="small" />\n',
    title: /SVG sizing/,
  })
  const editor = page.getByTestId('editor-host')
  const diagram = editor.locator('img[alt="diagram"]')
  await expect(diagram).toBeVisible()
  await expect.poll(() => diagram.evaluate(img => img.getBoundingClientRect().width)).toBeGreaterThan(0)
  const small = editor.locator('img[alt="small"]')
  await expect(small).toHaveCSS('width', '80px')
  await expect(small).toHaveCSS('height', '40px')
  await diagram.click()
  await editor.locator('h1').first().click()
  await expect(diagram).toBeVisible()
  await expect(small).toHaveCSS('width', '80px')
})

test('renders loaded front matter, footnotes, HTML blocks, and inline images', async ({ page }) => {
  await page.goto('/')
  const appIconUrl = await page.evaluate(() => new URL('/favicon.svg', location.href).href)

  await openLocalDraft(
    page,
    {
      id: 'markdown-rendering-draft',
      markdown: `---
title: Mobile Render Probe
---

# Extended Matrix

Reference with footnote.[^note]

Inline image: ![App icon](${appIconUrl})

<div class="html-probe"><strong>HTML Rendered</strong></div>

[^note]: Footnote body text.
`,
      title: /Extended Matrix/,
      now: '2026-07-01T10:00:00.000Z',
      settings: { footnote: true },
    },
  )

  const editor = page.getByTestId('editor-host')
  await expect(editor.locator('pre.mu-frontmatter')).toHaveCount(1)
  await expect(editor.locator('pre.mu-frontmatter')).toContainText('Mobile Render Probe')
  await expect(editor.locator('.mu-footnote')).toHaveCount(1)
  await expect(editor.locator('.mu-footnote')).toContainText('Footnote body text')
  await expect(editor.locator('.mu-html-block')).toHaveCount(1)
  await expect(editor.locator('.mu-html-preview')).toContainText('HTML Rendered')
  await expect(editor.locator('.mu-inline-image img[alt="App icon"]')).toHaveCount(1)
  await expect.poll(() => editor.locator('.mu-inline-image.mu-image-success').count()).toBeGreaterThan(0)
})

test('adjacent footnotes survive removing and undoing one definition', async ({ page }) => {
  await openLocalDraft(page, {
    id: 'footnote-edit',
    title: /Footnote editing/,
    markdown: '# Footnote editing\n\n[^a.b:1] start and note[^2].\n\n[^a.b:1]: First note\n[^2]: Second note\n',
    settings: { footnote: true },
  })
  const editor = page.getByTestId('editor-host')
  const notes = editor.locator('figure.mu-footnote')
  await expect(notes).toHaveCount(2)
  await expect(editor.locator('sup').first()).toHaveAttribute('id', 'noteref-a.b:1')

  await notes.first().getByText('First note').click()
  await page.keyboard.press('Home')
  await page.keyboard.press('Backspace')
  await expect(notes).toHaveCount(1)
  await expect(notes).toContainText('Second note')
  await expect.poll(() => getStoredDraftMarkdown(page)).toContain('\n\nFirst note\n')

  await page.getByTestId('toolbar-command-edit.undo').click()
  await expect(notes).toHaveCount(2)
  await expect.poll(() => getStoredDraftMarkdown(page)).toMatch(/\[\^a\.b:1\]: First note\n+\[\^2\]: Second note/)
})

test('hard breaks keep their source offsets and do not wrap a full line twice', async ({ page }) => {
  const words = 'AAAA BBBB CCCC DDDD EEEE FFFF GGGG HHHH'
  const markdown = `# Break layout\n\n${words}  \nsecond\n\n${words}\nsecond\n\n正文\\\n   下一行\n`
  await openLocalDraft(page, {
    id: 'hard-line-breaks',
    markdown,
    title: /Break layout/,
    now: '2026-07-01T10:00:00.000Z',
  })

  const paragraphs = page.getByTestId('editor-host').locator('p.mu-paragraph')
  const extraRows = await paragraphs.evaluateAll(([hard, control]) => {
    const mismatches: number[] = []
    for (let width = 210; width <= 360; width++) {
      for (const paragraph of [hard, control])
        (paragraph as HTMLElement).style.width = `${width}px`
      if (hard.getBoundingClientRect().height !== control.getBoundingClientRect().height)
        mismatches.push(width)
    }
    return mismatches
  })
  expect(extraRows).toEqual([])
  const last = paragraphs.last()
  await expect(last.locator('.mu-hard-line-break-space > .mu-remove')).toHaveText('\\')
  expect(await last.textContent()).toBe('正文\\\n   下一行')
  await last.click()
  await page.keyboard.press('Control+End')
  await page.keyboard.insertText('尾')
  await expect.poll(() => getStoredDraftMarkdown(page)).toContain('正文\\\n   下一行尾')
})

test('loads bundled notation glyphs without replacing the editor text font', async ({ page }) => {
  await openLocalDraft(page, {
    id: 'notation-glyphs',
    markdown: '# Notation\n\n\u{1D11E} \u23DF\n',
    title: /Notation/,
  })
  const editor = page.getByTestId('editor-host').locator('.mu-editor')
  await expect(editor).toHaveCSS('font-family', /Noto Music.*Noto Sans Math.*Open Sans/)
  const faces = await editor.evaluate(async () => {
    const music = await document.fonts.load('16px "Noto Music"', '\u{1D11E}')
    const bracket = await document.fonts.load('16px "Noto Sans Math"', '\u23DF')
    return [music[0]?.status, bracket[0]?.status]
  })
  expect(faces).toEqual(['loaded', 'loaded'])
})
