import {
  ensureAndroidImageResolver,
  getMarkTextImageExportFileSource,
  getImportedAndroidImageDirectory,
} from '../../lib/androidImages'
import type { MuyaEditor } from './editorRuntime'

// Print CSS appended to Muya's export document. Page geometry lives in
// @page (the native print pipeline is told to use no printer margins), the
// export body padding is dropped so @page is the single margin source, and
// backgrounds are forced on so code blocks keep their fill — the WebView
// print pipeline otherwise strips backgrounds like desktop Chromium does
// without printBackground.
export const PDF_EXPORT_PRINT_CSS = `
/* The renderer parses front matter into pre.front-matter; like the desktop
   export, it is document metadata and never part of the printed page. */
pre.front-matter {
  display: none !important;
}

@media print {
  @page {
    margin: 18mm;
  }

  * {
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }

  .markdown-body {
    max-width: none;
    padding: 0;
  }

  h1, h2, h3, h4, h5, h6 {
    break-after: avoid;
    break-inside: avoid;
  }

  /* A long outline should not push every heading off the first page. */
  h1:has(+ h1), h2:has(+ h2), h3:has(+ h3),
  h4:has(+ h4), h5:has(+ h5), h6:has(+ h6) {
    break-after: auto;
  }

  /* Both GitHub and Prism set white-space on the code element itself. */
  .markdown-body pre,
  .markdown-body pre code {
    white-space: pre-wrap;
    word-break: normal;
    overflow-wrap: anywhere;
  }

  .markdown-body pre {
    overflow: visible;
  }

  .markdown-body table {
    display: table;
    width: 100%;
    table-layout: fixed;
    overflow-wrap: anywhere;
  }

  .markdown-body img, .markdown-body svg {
    max-width: 100%;
    max-height: 255mm;
    object-fit: contain;
  }

  pre, blockquote, tr, img {
    break-inside: avoid;
  }
}
`

export interface RenderPdfExportHtmlOptions {
  markdown: string
  title: string
  textDirection: 'ltr' | 'rtl'
  muya?: Pick<MuyaEditor, 'options'> | null
}

// Capture before draft I/O. The renderer only uses scalar options and can
// outlive the editor that supplied them.
export function capturePdfRenderer(editor: MuyaEditor | null) {
  const muya = editor && { options: { ...editor.options } }
  return (input: Omit<RenderPdfExportHtmlOptions, 'muya'>) =>
    renderMarkdownToPdfExportHtml({ ...input, muya })
}

// Builds the self-contained export document the native PDF printer renders:
// Muya's desktop export pipeline (inlined GitHub styles, KaTeX with embedded
// fonts, Prism highlighting, diagrams pre-rendered to SVG in this WebView)
// plus the print CSS above. Only the native print client can open managed images.
export async function renderMarkdownToPdfExportHtml({
  markdown,
  title,
  textDirection,
  muya,
}: RenderPdfExportHtmlOptions) {
  await ensureAndroidImageResolver()
  const imageDirectory = getImportedAndroidImageDirectory()
  const { MarkdownToHtml } = await import('@muyajs/core')
  const sources = new Map<string, string>()
  const html = await new MarkdownToHtml(markdown, muya ?? undefined).generate({
    title,
    resolveImageSource: source => {
      const resolved = getMarkTextImageExportFileSource(source, imageDirectory)
      if (resolved) sources.set(resolved, source)
      return resolved
    },
    extraCSS: PDF_EXPORT_PRINT_CSS,
    dir: textDirection === 'rtl' ? 'rtl' : undefined,
  })
  if (!sources.size) return html

  // Keep the original source identity for the native grant check. Rewriting
  // only resolved img attributes in an inert body leaves links, examples,
  // diagrams and the inlined font styles alone.
  return html.replace(/<body>([\s\S]*)<\/body>/, (_, body: string) => {
    const template = document.createElement('template')
    template.innerHTML = body
    for (const image of template.content.querySelectorAll('img[src]')) {
      const source = sources.get(image.getAttribute('src')!)
      if (source) image.setAttribute('src', 'https://print.marktext.invalid/image/' + encodeURIComponent(source))
    }
    return `<body>${template.innerHTML}</body>`
  })
}
