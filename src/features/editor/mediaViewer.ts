import type { IPreviewDiagramPayload } from '@muyajs/core'

export interface EditorMedia {
  source: string | SVGSVGElement
  label: string
  diagram?: IPreviewDiagramPayload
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
