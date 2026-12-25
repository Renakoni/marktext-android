import { describe, expect, it } from 'vitest'
import { transformMedia } from './mediaViewer'

const viewport = { width: 300, height: 500 }
const image = { naturalWidth: 600, naturalHeight: 400 }
const start = { x: 0, y: 0, scale: 1 }

describe('media viewport', () => {
  it('keeps the pinch origin under the finger and ignores empty margins', () => {
    const finger = { x: 50, y: 30 }
    const zoom = transformMedia(start, finger, finger, 2, viewport, image)
    expect(zoom).toEqual({ x: -50, y: 0, scale: 2 })
  })

  it('keeps a panned image on screen and centers it again when fitted', () => {
    const away = { x: 1000, y: -2000 }
    const pan = transformMedia(start, start, away, 3, viewport, image)
    expect(pan).toEqual({ x: 300, y: -50, scale: 3 })
    expect(transformMedia(pan, away, away, 0.2, viewport, image)).toEqual(start)
  })

  it('ignores gestures on an image that is still loading', () => {
    expect(transformMedia(start, start, start, 2, viewport, { naturalWidth: 0, naturalHeight: 0 })).toBe(start)
  })
})
