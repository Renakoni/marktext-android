import { describe, expect, it } from 'vitest'
import type { SettingsValue } from '../settings/settingsState'
import {
  getImageSharingSettings,
  normalizeImageSharingSettingValue,
  getShareImageOptions,
} from './imageSharingSettings'

describe('imageSharingSettings', () => {
  it('requires a separate opt-in for linked images in ZIP copies', () => {
    expect(normalizeImageSharingSettingValue('shareImages', 'archive')).toBe('archive')
    for (const shareLinkedImages of [true, false]) {
      expect(getShareImageOptions({ shareImages: 'archive', shareLinkedImages })).toEqual({
        archive: true, attachImages: true, attachLinkedImages: shareLinkedImages,
      })
    }
  })

  it('normalizes image and share setting values', () => {
    expect(normalizeImageSharingSettingValue('imageCopyImages', false)).toBe(false)
    expect(normalizeImageSharingSettingValue('imageCopyImages', 'false')).toBe(true)
    expect(normalizeImageSharingSettingValue('shareImages', 'link-only')).toBe('link-only')
    expect(normalizeImageSharingSettingValue('shareImages', 'bad')).toBe('attach')
    expect(normalizeImageSharingSettingValue('shareLinkedImages', true)).toBe(true)
    expect(normalizeImageSharingSettingValue('shareLinkedImages', 'true')).toBe(false)
  })

  it('reads settings with safe defaults', () => {
    const values: Record<string, SettingsValue> = {
      imageCopyImages: false,
      shareImages: 'link-only',
      shareLinkedImages: true,
    }

    const settings = getImageSharingSettings((key, fallback) => {
      const value = values[key]
      return value === undefined ? fallback : (value as typeof fallback)
    })

    expect(settings).toEqual({
      imageCopyImages: false,
      shareImages: 'link-only',
      shareLinkedImages: true,
    })
    expect(getShareImageOptions(settings)).toEqual({
      attachImages: false,
      attachLinkedImages: false,
    })
  })
})
