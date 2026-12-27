import { beforeEach, describe, expect, it, vi } from 'vitest'

const readCloudDocument = vi.fn()
const writeCloudDocument = vi.fn()
const createCloudDocument = vi.fn()
const readAndroidMarkdownDocument = vi.fn()
const writeAndroidMarkdownDocument = vi.fn()

vi.mock('../../lib/cloudDocuments', () => ({
  readCloudDocument: (...args: unknown[]) => readCloudDocument(...args),
  writeCloudDocument: (...args: unknown[]) => writeCloudDocument(...args),
  createCloudDocument: (...args: unknown[]) => createCloudDocument(...args),
}))

vi.mock('../../lib/androidDocuments', () => ({
  AndroidDocumentError: class AndroidDocumentError extends Error {
    code: string
    constructor(code: string, message: string) {
      super(message)
      this.code = code
    }
  },
  readAndroidMarkdownDocument: (...args: unknown[]) => readAndroidMarkdownDocument(...args),
  writeAndroidMarkdownDocument: (...args: unknown[]) => writeAndroidMarkdownDocument(...args),
}))

import {
  adoptCloudDocument,
  createRoutedCloudDocument,
  readRoutedMarkdownDocument,
  toOpenedDocumentFromCloud,
  writeRoutedMarkdownDocument,
} from './cloudDocumentBridge'

const CLOUD_CONTENT = {
  accountSession: 'login-a',
  fileId: 'item-1',
  displayName: 'notes.md',
  markdown: '# hi',
  encoding: 'utf8' as const,
  hasEncodingBom: false,
  eTag: 'etag-1',
  providerName: 'OneDrive',
  canWrite: true,
}

beforeEach(() => {
  vi.clearAllMocks()
  adoptCloudDocument(null)
})

describe('cloudDocumentBridge', () => {
  it('adapts cloud content to the opened-document shape with a cloud source URI', () => {
    const opened = toOpenedDocumentFromCloud('onedrive', CLOUD_CONTENT)

    expect(opened.sourceUri).toBe('cloud:onedrive:item-1')
    expect(opened.displayName).toBe('notes.md')
    expect(opened.markdown).toBe('# hi')
    expect(opened.canWrite).toBe(true)
    expect(opened.persisted).toBe(true)
    expect(opened.providerName).toBe('OneDrive')
  })

  it('builds the source URI from the caller-declared provider', () => {
    const opened = toOpenedDocumentFromCloud('googledrive', {
      ...CLOUD_CONTENT,
      providerName: 'Google Drive',
    })

    expect(opened.sourceUri).toBe('cloud:googledrive:item-1')
    expect(opened.providerName).toBe('Google Drive')
  })

  it('routes cloud source URIs to the cloud plugin on read', async () => {
    readCloudDocument.mockResolvedValue(CLOUD_CONTENT)

    const opened = await readRoutedMarkdownDocument('cloud:onedrive:item-1', {
      defaultEncoding: 'utf8',
    })

    expect(readCloudDocument).toHaveBeenCalledWith('onedrive', 'item-1', {
      defaultEncoding: 'utf8',
    })
    expect(readAndroidMarkdownDocument).not.toHaveBeenCalled()
    expect(opened.sourceUri).toBe('cloud:onedrive:item-1')
  })

  it('routes Google Drive source URIs with the googledrive provider id', async () => {
    readCloudDocument.mockResolvedValue({ ...CLOUD_CONTENT, providerName: 'Google Drive' })

    const opened = await readRoutedMarkdownDocument('cloud:googledrive:item-1', {})

    expect(readCloudDocument).toHaveBeenCalledWith('googledrive', 'item-1', {})
    expect(opened.sourceUri).toBe('cloud:googledrive:item-1')
    expect(opened.providerName).toBe('Google Drive')
  })

  it('passes content URIs through to the SAF reader', async () => {
    readAndroidMarkdownDocument.mockResolvedValue({ sourceUri: 'content://doc/1' })

    await readRoutedMarkdownDocument('content://doc/1', {})

    expect(readAndroidMarkdownDocument).toHaveBeenCalledWith('content://doc/1', {})
    expect(readCloudDocument).not.toHaveBeenCalled()
  })

  it('writes with the accepted version even after a background read of the same file', async () => {
    readCloudDocument.mockResolvedValue(CLOUD_CONTENT)
    writeCloudDocument.mockResolvedValue({
      accountSession: 'login-a',
      fileId: 'item-1',
      displayName: 'notes.md',
      eTag: 'etag-2',
      lastModified: '2026-08-07T02:00:00Z',
    })

    const opened = await readRoutedMarkdownDocument('cloud:onedrive:item-1', {})
    adoptCloudDocument(opened)
    readCloudDocument.mockResolvedValue({ ...CLOUD_CONTENT, eTag: 'background' })
    await readRoutedMarkdownDocument('cloud:onedrive:item-1', {})
    const saved = await writeRoutedMarkdownDocument('cloud:onedrive:item-1', '# hi!', {
      encoding: 'utf8',
    })

    expect(writeCloudDocument).toHaveBeenCalledWith('onedrive', 'item-1', '# hi!', {
      accountSession: 'login-a',
      encoding: 'utf8',
      writeBom: undefined,
      eTag: 'etag-1',
    })
    expect(saved.sourceUri).toBe('cloud:onedrive:item-1')
    expect(saved.persisted).toBe(true)

    // The next save carries the ETag returned by the previous one.
    await writeRoutedMarkdownDocument('cloud:onedrive:item-1', '# hi!!', { encoding: 'utf8' })
    expect(writeCloudDocument).toHaveBeenLastCalledWith('onedrive', 'item-1', '# hi!!', {
      accountSession: 'login-a',
      encoding: 'utf8',
      writeBom: undefined,
      eTag: 'etag-2',
    })
    expect(writeAndroidMarkdownDocument).not.toHaveBeenCalled()
  })

  it('ignores a write completing after the same URI was reopened', async () => {
    const opened = toOpenedDocumentFromCloud('onedrive', CLOUD_CONTENT)
    const options = { encoding: 'utf8' as const }
    await expect(writeRoutedMarkdownDocument(opened.sourceUri, 'x', options))
      .rejects.toMatchObject({ code: 'CLOUD_VERSION_MISSING' })
    adoptCloudDocument(opened)
    writeCloudDocument.mockResolvedValueOnce({ ...CLOUD_CONTENT, eTag: 'late' })
      .mockResolvedValueOnce({ ...CLOUD_CONTENT, accountSession: 'login-b', eTag: 'after-reopen' })
    const oldWrite = writeRoutedMarkdownDocument(opened.sourceUri, 'old', options)
    adoptCloudDocument(toOpenedDocumentFromCloud('onedrive', {
      ...CLOUD_CONTENT, accountSession: 'login-b', eTag: 'reopened',
    }))
    await oldWrite
    await writeRoutedMarkdownDocument(opened.sourceUri, 'new', options)
    expect(writeCloudDocument).toHaveBeenLastCalledWith('onedrive', 'item-1', 'new',
      expect.objectContaining({ eTag: 'reopened', accountSession: 'login-b' }))
  })

  it('fails closed when no baseline ETag is known for a cloud write', async () => {
    await expect(
      writeRoutedMarkdownDocument('cloud:onedrive:item-orphan', 'text', { encoding: 'utf8' }),
    ).rejects.toMatchObject({ code: 'CLOUD_VERSION_MISSING' })
    expect(writeCloudDocument).not.toHaveBeenCalled()
  })

  it('never reuses an old tag or performs a blind write after a response without a version', async () => {
    const document = toOpenedDocumentFromCloud('onedrive', CLOUD_CONTENT)
    adoptCloudDocument(document)
    writeCloudDocument.mockResolvedValue({ ...CLOUD_CONTENT, eTag: '' })
    const save = () => writeRoutedMarkdownDocument(document.sourceUri, 'x', { encoding: 'utf8' })
    await save()
    await expect(save()).rejects.toMatchObject({ code: 'CLOUD_VERSION_MISSING' })
    expect(writeCloudDocument).toHaveBeenCalledTimes(1)
  })

  it('never adopts a different account or version from a conflict or a background read', async () => {
    const document = toOpenedDocumentFromCloud('googledrive', CLOUD_CONTENT)
    adoptCloudDocument(document)
    readCloudDocument.mockResolvedValue({ ...CLOUD_CONTENT, eTag: 'newer', accountSession: 'login-b' })
    await readRoutedMarkdownDocument(document.sourceUri)
    writeCloudDocument.mockRejectedValue({ code: 'CLOUD_DOCUMENT_CONFLICT' })
    for (const text of ['edit', 'edit again']) {
      await expect(writeRoutedMarkdownDocument(document.sourceUri, text, { encoding: 'utf8' }))
        .rejects.toMatchObject({ code: 'CLOUD_DOCUMENT_CONFLICT' })
      expect(writeCloudDocument).toHaveBeenLastCalledWith('googledrive', 'item-1', text,
        expect.objectContaining({ accountSession: 'login-a', eTag: 'etag-1' }))
    }
  })

  it('blocks writes to read-only or unbound targets even when a version is present', async () => {
    for (const content of [{ ...CLOUD_CONTENT, canWrite: false }, { ...CLOUD_CONTENT, accountSession: '' }]) {
      const document = toOpenedDocumentFromCloud('onedrive', content)
      adoptCloudDocument(document)
      await expect(writeRoutedMarkdownDocument(document.sourceUri, 'x', { encoding: 'utf8' }))
        .rejects.toMatchObject({ code: content.canWrite ? 'CLOUD_ACCOUNT_CHANGED' : 'CLOUD_PERMISSION_DENIED' })
    }
    expect(writeCloudDocument).not.toHaveBeenCalled()
  })

  it.each(['', 'folder-1'])('save-as uses Drive parent %j and seeds autosave', async parentId => {
    createCloudDocument.mockResolvedValue({
      accountSession: 'login-save',
      fileId: 'new-1',
      displayName: 'fresh.md',
      eTag: 'etag-created',
      lastModified: '2026-08-08T02:00:00Z',
    })
    writeCloudDocument.mockResolvedValue({
      accountSession: 'login-save',
      fileId: 'new-1',
      displayName: 'fresh.md',
      eTag: 'etag-2',
      lastModified: '2026-08-08T02:01:00Z',
    })

    const created = await createRoutedCloudDocument('googledrive', parentId, 'fresh.md', '# new', {
      accountSession: 'login-save',
      encoding: 'utf8',
      writeBom: false,
    })

    expect(createCloudDocument).toHaveBeenCalledWith('googledrive', {
      accountSession: 'login-save',
      parentId,
      name: 'fresh.md',
      markdown: '# new',
      encoding: 'utf8',
      writeBom: false,
    })
    expect(created.sourceUri).toBe('cloud:googledrive:new-1')
    expect(created.providerName).toBe('Google Drive')
    expect(created.persisted).toBe(true)

    adoptCloudDocument(created)
    // The very first autosave must carry the created ETag — without the
    // seed it would fail closed and demand a reopen of a brand-new file.
    await writeRoutedMarkdownDocument('cloud:googledrive:new-1', '# new!', { encoding: 'utf8' })
    expect(writeCloudDocument).toHaveBeenCalledWith('googledrive', 'new-1', '# new!', {
      accountSession: 'login-save',
      encoding: 'utf8',
      writeBom: undefined,
      eTag: 'etag-created',
    })
  })

  it('passes non-cloud writes through to the SAF writer', async () => {
    writeAndroidMarkdownDocument.mockResolvedValue({ sourceUri: 'content://doc/1' })

    await writeRoutedMarkdownDocument('content://doc/1', 'text', { encoding: 'utf8' })

    expect(writeAndroidMarkdownDocument).toHaveBeenCalledWith('content://doc/1', 'text', {
      encoding: 'utf8',
    })
    expect(writeCloudDocument).not.toHaveBeenCalled()
  })
})
