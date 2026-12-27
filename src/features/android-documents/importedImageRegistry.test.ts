import { describe, expect, it, vi } from 'vitest'
import { partialImageRegistry } from '../../lib/documentStorage.fixtures'
import {
  IMPORTED_IMAGE_REGISTRY_STORAGE_KEY,
  protectImportedImagesInAndroidDocument,
  readImportedImageRegistryState,
  registerImportedImageCopy,
} from './importedImageRegistry'

function createMemoryStorage() {
  const values = new Map<string, string>()
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  }
}

describe('imported image registry', () => {
  it('distinguishes an absent registry, a valid empty registry and an inaccessible one', () => {
    const storage = createMemoryStorage()
    expect(readImportedImageRegistryState(storage).status).toBe('missing')
    storage.setItem(IMPORTED_IMAGE_REGISTRY_STORAGE_KEY, JSON.stringify({
      version: 1, managedFileNames: [], protectedFileNames: [],
    }))
    expect(readImportedImageRegistryState(storage).status).toBe('complete')
    expect(readImportedImageRegistryState(null).status).toBe('unavailable')
    expect(readImportedImageRegistryState({
      ...storage, getItem: () => { throw new Error('denied') },
    }).status).toBe('unavailable')
  })

  it.each([
    ['{', 'unavailable'],
    ['null', 'unavailable'],
    ['{"version":2}', 'unavailable'],
    ['{"version":1,"managedFileNames":["a.png"]}', 'partial'],
    ['{"version":1,"managedFileNames":["../x"],"protectedFileNames":[]}', 'partial'],
  ])('rejects unsafe cleanup and registration for %s', (raw, status) => {
    const storage = createMemoryStorage()
    storage.setItem(IMPORTED_IMAGE_REGISTRY_STORAGE_KEY, raw)
    expect(readImportedImageRegistryState(storage).status).toBe(status)
    expect(registerImportedImageCopy('marktext-image://local/new.png', false, storage)).toBe(false)
    expect(storage.getItem(IMPORTED_IMAGE_REGISTRY_STORAGE_KEY)).toBe(raw)
  })

  it('cannot rewrite a damaged protection list when importing or saving a document', () => {
    const storage = createMemoryStorage()
    storage.setItem(IMPORTED_IMAGE_REGISTRY_STORAGE_KEY, partialImageRegistry)
    expect(readImportedImageRegistryState(storage).registry.protectedFileNames).toEqual(['visible.png'])
    const src = 'marktext-image://local/new.png'
    expect(registerImportedImageCopy(src, true, storage)).toBe(false)
    expect(protectImportedImagesInAndroidDocument(src, storage)).toBe(false)
    expect(storage.getItem(IMPORTED_IMAGE_REGISTRY_STORAGE_KEY)).toBe(partialImageRegistry)
  })

  it('persists managed imports and Android document protection independently of recents', () => {
    const storage = createMemoryStorage()

    expect(registerImportedImageCopy(
      'marktext-image://local/draft.png',
      false,
      storage,
    )).toBe(true)
    expect(registerImportedImageCopy(
      'marktext-image://local/android.png',
      true,
      storage,
    )).toBe(true)
    expect(protectImportedImagesInAndroidDocument(
      '![shared](marktext-image://local/shared.png)',
      storage,
    )).toBe(true)

    expect(readImportedImageRegistryState(storage).registry).toEqual({
      managedFileNames: ['draft.png', 'android.png'],
      protectedFileNames: ['android.png', 'shared.png'],
    })
    const write = vi.spyOn(storage, 'setItem')
    expect(protectImportedImagesInAndroidDocument('marktext-image://local/shared.png', storage)).toBe(true)
    expect(write).not.toHaveBeenCalled()
  })
})
