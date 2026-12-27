import { collectMarkTextLocalImageFileNames } from '../../lib/androidImages'

export const IMPORTED_IMAGE_REGISTRY_STORAGE_KEY =
  'marktext-for-android:imported-image-registry'

interface ImportedImageRegistryStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

export interface ImportedImageRegistrySnapshot {
  managedFileNames: string[]
  protectedFileNames: string[]
}

interface StoredImportedImageRegistry extends ImportedImageRegistrySnapshot {
  version: 1
}

interface ImportedImageRegistryState {
  status: 'missing' | 'complete' | 'partial' | 'unavailable'
  registry: ImportedImageRegistrySnapshot
}

// SAF cannot prove that an external document stopped referencing an image.
// Protection is therefore monotonic, and pre-registry files never enter the managed cleanup set.

function getDefaultStorage(): ImportedImageRegistryStorage | null {
  try {
    return localStorage
  } catch {
    return null
  }
}

function normalizeStoredFileNames(value: unknown) {
  if (!Array.isArray(value)) return { fileNames: [], complete: false }
  const fileNames = new Set<string>()
  let complete = true
  for (const name of value) {
    if (typeof name === 'string') {
      const source = `marktext-image://local/${encodeURIComponent(name)}`
      if (collectMarkTextLocalImageFileNames(source)[0] === name) {
        fileNames.add(name)
        continue
      }
    }
    complete = false
  }
  return { fileNames: [...fileNames], complete }
}

export function readImportedImageRegistryState(
  storage: ImportedImageRegistryStorage | null = getDefaultStorage(),
): ImportedImageRegistryState {
  const unavailable: ImportedImageRegistryState = {
    status: 'unavailable',
    registry: { managedFileNames: [], protectedFileNames: [] },
  }
  if (!storage) return unavailable

  try {
    const raw = storage.getItem(IMPORTED_IMAGE_REGISTRY_STORAGE_KEY)
    if (raw === null) return { status: 'missing', registry: unavailable.registry }
    const value: unknown = JSON.parse(raw)
    if (!value || typeof value !== 'object' || (value as { version?: unknown }).version !== 1) {
      return unavailable
    }
    const registry = value as Partial<StoredImportedImageRegistry>
    const managed = normalizeStoredFileNames(registry.managedFileNames)
    const protectedFiles = normalizeStoredFileNames(registry.protectedFileNames)
    return {
      status: managed.complete && protectedFiles.complete ? 'complete' : 'partial',
      registry: {
        managedFileNames: managed.fileNames,
        protectedFileNames: protectedFiles.fileNames,
      },
    }
  } catch {
    return unavailable
  }
}

export function readImportedImageRegistry(
  storage: ImportedImageRegistryStorage | null = getDefaultStorage(),
): ImportedImageRegistrySnapshot {
  const { status, registry } = readImportedImageRegistryState(storage)
  // Never expose a cleanup set without the full protection list.
  return status === 'complete' ? registry : { managedFileNames: [], protectedFileNames: [] }
}

function writeImportedImageRegistry(
  registry: ImportedImageRegistrySnapshot,
  storage: ImportedImageRegistryStorage | null,
) {
  if (!storage) {
    return false
  }

  try {
    storage.setItem(IMPORTED_IMAGE_REGISTRY_STORAGE_KEY, JSON.stringify({
      version: 1,
      ...registry,
    } satisfies StoredImportedImageRegistry))
    return true
  } catch {
    return false
  }
}

export function registerImportedImageCopy(
  markdownSource: string,
  protectFromCleanup: boolean,
  storage: ImportedImageRegistryStorage | null = getDefaultStorage(),
) {
  const importedFileNames = collectMarkTextLocalImageFileNames(markdownSource)
  if (importedFileNames.length === 0) {
    return true
  }

  const { status, registry } = readImportedImageRegistryState(storage)
  if (status !== 'missing' && status !== 'complete') return false
  return writeImportedImageRegistry({
    managedFileNames: [...new Set([...registry.managedFileNames, ...importedFileNames])],
    protectedFileNames: protectFromCleanup
      ? [...new Set([...registry.protectedFileNames, ...importedFileNames])]
      : registry.protectedFileNames,
  }, storage)
}

export function protectImportedImagesInAndroidDocument(
  markdown: string,
  storage: ImportedImageRegistryStorage | null = getDefaultStorage(),
) {
  const referencedFileNames = collectMarkTextLocalImageFileNames(markdown)
  if (referencedFileNames.length === 0) {
    return true
  }

  const { status, registry } = readImportedImageRegistryState(storage)
  if (status !== 'missing' && status !== 'complete') return false
  return writeImportedImageRegistry({
    ...registry,
    protectedFileNames: [
      ...new Set([...registry.protectedFileNames, ...referencedFileNames]),
    ],
  }, storage)
}
