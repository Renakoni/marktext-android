import {
  getDocumentLocalImageExportSource,
  isLocalRelativeImageSource,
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

// An inline image destination and a reference definition, each split so only
// the destination is replaced. Kept in step with the editor's own local-source
// test (`isLocalRelativeImageSource`).
const MARKDOWN_INLINE_IMAGE_DESTINATION_REGEXP = /(!\[[^\]]*\]\(\s*)(<[^>\n]*>|[^\s)]+)/g
const MARKDOWN_REFERENCE_IMAGE_DESTINATION_REGEXP = /^([ \t]{0,3}\[[^\]\n]+\]:[ \t]*)(<[^>\n]*>|\S+)/gm

// Rewrites relative sibling image destinations to content URIs the native
// print WebView can open directly. That WebView has no Capacitor local server,
// so the `http://localhost/...` form the live editor resolves them to would
// simply not load in the exported PDF.
export function rewriteLocalMarkdownImageSourcesForExport(
  markdown: string,
  resolveLocalSource: (source: string) => string | null,
) {
  const rewrite = (prefix: string, destination: string) => {
    const wrapped = destination.startsWith('<') && destination.endsWith('>')
    const source = wrapped ? destination.slice(1, -1).trim() : destination
    if (!isLocalRelativeImageSource(source)) {
      return `${prefix}${destination}`
    }

    let resolved: string | null
    try {
      resolved = resolveLocalSource(source)
    } catch {
      resolved = null
    }
    return resolved ? `${prefix}${resolved}` : `${prefix}${destination}`
  }

  return markdown
    .replace(
      MARKDOWN_INLINE_IMAGE_DESTINATION_REGEXP,
      (_match: string, prefix: string, destination: string) => rewrite(prefix, destination),
    )
    .replace(
      MARKDOWN_REFERENCE_IMAGE_DESTINATION_REGEXP,
      (_match: string, prefix: string, destination: string) => rewrite(prefix, destination),
    )
}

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
  const exportMarkdown = rewriteLocalMarkdownImageSourcesForExport(
    markdown,
    source => getDocumentLocalImageExportSource(source),
  )

  const { MarkdownToHtml } = await import('@muyajs/core')
  return new MarkdownToHtml(exportMarkdown, muya ?? undefined).generate({
    title,
    // Pass the managed identity directly. Only the print client resolves it
    // against the import directory or the current Android image grants.
    resolveImageSource: source => 'https://print.marktext.invalid/image/' + encodeURIComponent(source),
    extraCSS: PDF_EXPORT_PRINT_CSS,
    dir: textDirection === 'rtl' ? 'rtl' : undefined,
  })
}
