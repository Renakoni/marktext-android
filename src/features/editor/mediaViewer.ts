import type { IPreviewDiagramPayload } from '@muyajs/core'
import { getImportedAndroidImageDirectory, resolveMarkTextImageSource } from '../../lib/androidImages'
import { getShareImageOptions, type ImageSharingSettings } from '../android-documents/imageSharingSettings'

export interface EditorMedia {
  source: string | SVGSVGElement
  label: string
  diagram?: IPreviewDiagramPayload
  original?: { source: string; linked: boolean }
}

// A WebView URL alone never identifies a file to send. The original
// destination of the clicked image must resolve back to the same preview.
export function findPreviewOriginal(
  preview: string,
  source: string | undefined,
  settings: ImageSharingSettings,
): EditorMedia['original'] {
  if (!source) return
  const linked = /^marktext-image:\/\/android\//i.test(source)
  if (linked && !getShareImageOptions(settings).attachLinkedImages) return
  try {
    if (resolveMarkTextImageSource(source, getImportedAndroidImageDirectory()) === preview) {
      return { source, linked }
    }
  } catch {
    // Malformed destinations cannot qualify for original sharing.
  }
}

// Use an isolated image document. Cloning the SVG into the editor's own
// document would duplicate ids for markers, arrows and gradients.
export function diagramBlob(svg: SVGSVGElement): Blob {
  const copy = svg.cloneNode(true) as SVGSVGElement
  const box = svg.viewBox.baseVal
  if (box.width > 0 && box.height > 0) {
    copy.setAttribute('width', String(box.width))
    copy.setAttribute('height', String(box.height))
    copy.style.removeProperty('max-width')
    copy.style.removeProperty('width')
    copy.style.removeProperty('height')
  }
  return new Blob([new XMLSerializer().serializeToString(copy)], { type: 'image/svg+xml' })
}

export interface ViewerPoint { x: number; y: number }

export function transformMedia(
  current: ViewerPoint & { scale: number },
  from: ViewerPoint,
  to: ViewerPoint,
  factor: number,
  viewport: { width: number; height: number },
  image: { naturalWidth: number; naturalHeight: number },
) {
  if (!image.naturalWidth || !image.naturalHeight) return current
  const scale = Math.max(1, current.scale * factor)
  const fit = Math.min(viewport.width / image.naturalWidth, viewport.height / image.naturalHeight)
  function offset(axis: 'x' | 'y', extent: number, available: number) {
    const bound = (extent * fit * scale - available) / 2
    if (bound <= 0) return 0
    const moved = to[axis] + (current[axis] - from[axis]) * scale / current.scale
    return Math.min(bound, Math.max(-bound, moved))
  }
  return {
    scale,
    x: offset('x', image.naturalWidth, viewport.width),
    y: offset('y', image.naturalHeight, viewport.height),
  }
}

// Chromium will not paint Mermaid's HTML labels into a readable canvas.
// Regenerate only these diagrams with SVG text, in the shared render queue.
async function mermaidTextImage(code: string, dark: boolean) {
  const { renderDiagramForExport } = await import('@muyajs/core')
  const target = document.createElement('div')
  target.setAttribute('aria-hidden', 'true')
  target.style.cssText = 'position:fixed;left:-100vw;top:0;width:100vw;pointer-events:none;opacity:0'
  document.body.appendChild(target)
  try {
    await renderDiagramForExport({
      type: 'mermaid', target, code, htmlLabels: false,
      mermaidTheme: dark ? 'dark' : 'default', vegaTheme: '', plantumlServer: '', sequenceTheme: 'hand',
    })
    const svg = target.querySelector('svg')
    if (!svg) throw new Error('No Mermaid image was rendered')
    const url = URL.createObjectURL(diagramBlob(svg))
    try {
      const image = new Image()
      image.src = url
      await image.decode()
      return image
    } finally {
      URL.revokeObjectURL(url)
    }
  } finally {
    target.remove()
  }
}

export async function exportMediaPng(media: EditorMedia, preview: HTMLImageElement, dark: boolean) {
  const redraw = media.diagram?.type === 'mermaid' && typeof media.source !== 'string'
    && media.source.querySelector('foreignObject')
  const image = redraw ? await mermaidTextImage(media.diagram!.code, dark) : preview
  if (!image.naturalWidth) await image.decode()

  const canvas = document.createElement('canvas')
  canvas.width = image.naturalWidth
  canvas.height = image.naturalHeight
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Image export failed')
  if (media.diagram) {
    const themed = media.diagram.type === 'mermaid' || media.diagram.type === 'vega-lite'
    context.fillStyle = dark && themed ? '#1e1e1e' : '#fff'
    context.fillRect(0, 0, canvas.width, canvas.height)
  }
  context.drawImage(image, 0, 0)
  return canvas.toDataURL('image/png').split(',')[1]
}
