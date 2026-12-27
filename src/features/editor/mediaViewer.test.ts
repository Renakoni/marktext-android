import { Capacitor } from '@capacitor/core'
import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_IMAGE_SHARING_SETTINGS } from '../android-documents/imageSharingSettings'
import { findPreviewOriginal, transformMedia } from './mediaViewer'

const viewport = { width: 300, height: 500 }
const image = { naturalWidth: 600, naturalHeight: 400 }
const start = { x: 0, y: 0, scale: 1 }

describe('original image identity', () => {
  const source = 'marktext-image://android/' + encodeURIComponent('content://photos/1')
  const preview = 'https://localhost/_capacitor_content_/photos/1'
  const optedIn = { ...DEFAULT_IMAGE_SHARING_SETTINGS, shareLinkedImages: true }

  it('matches the mapped destination only when linked attachments are enabled', () => {
    const convert = vi.spyOn(Capacitor, 'convertFileSrc').mockReturnValue(preview)
    try {
      expect(findPreviewOriginal(preview, source, DEFAULT_IMAGE_SHARING_SETTINGS)).toBeUndefined()
      expect(findPreviewOriginal(preview, source, { ...optedIn, shareImages: 'link-only' })).toBeUndefined()
      expect(convert).not.toHaveBeenCalled()
      expect(findPreviewOriginal(preview, source, optedIn)).toEqual({ source, linked: true })
      expect(convert).toHaveBeenCalledWith('content://photos/1')
      expect(findPreviewOriginal(preview + '0', source, optedIn)).toBeUndefined()
    } finally {
      convert.mockRestore()
    }
  })

  it('never infers a source from a preview URL or a malformed reference', () => {
    for (const candidate of [undefined, preview, 'content://photos/1', 'file:///photos/1',
      'marktext-image://android/%ZZ', 'marktext-image://android/file%3A%2F%2Fprivate']) {
      expect(findPreviewOriginal(preview, candidate, optedIn)).toBeUndefined()
    }
  })
})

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
