import { describe, expect, it } from 'vitest'
import {
  AndroidDocumentError,
  getAndroidDocumentErrorCode,
  getAndroidDocumentUserMessage,
} from './androidDocuments'

describe('androidDocuments', () => {
  it('reads Capacitor-style document error codes', () => {
    expect(
      getAndroidDocumentErrorCode({
        code: 'DOCUMENT_NOT_FOUND',
        message: 'missing',
      }),
    ).toBe('DOCUMENT_NOT_FOUND')
  })

  it('reads local AndroidDocumentError codes', () => {
    expect(
      getAndroidDocumentErrorCode(
        new AndroidDocumentError('DOCUMENT_PERMISSION_LOST', 'permission lost'),
      ),
    ).toBe('DOCUMENT_PERMISSION_LOST')
  })

  it('maps recoverable Android document failures to user messages', () => {
    expect(getAndroidDocumentUserMessage({ code: 'DOCUMENT_NOT_FOUND' })).toBe(
      'This file was moved or deleted. Open it again from Android.',
    )
    expect(getAndroidDocumentUserMessage({ code: 'DOCUMENT_PERMISSION_LOST' })).toBe(
      'Reopen this file from Android before saving again.',
    )
    expect(getAndroidDocumentUserMessage({ code: 'DOCUMENT_READ_FAILED' })).toBe(
      'Could not read this Markdown file.',
    )
    expect(getAndroidDocumentUserMessage({ code: 'DOCUMENT_WRITE_FAILED' })).toBe(
      'Could not save this Markdown file.',
    )
  })

  it('distinguishes cloud version, permission, sign-in, and transport failures', () => {
    const message = (code: string) => getAndroidDocumentUserMessage({ code })
    expect(message('CLOUD_VERSION_MISSING')).toMatch(/verify.*version.*save a copy/i)
    expect(message('CLOUD_DOCUMENT_CONFLICT')).toMatch(/changed.*cloud.*save a copy/i)
    expect(message('CLOUD_PERMISSION_DENIED')).toMatch(/permission/i)
    expect(message('CLOUD_ACCOUNT_CHANGED')).toMatch(/original account/i)
    expect(message('CLOUD_AUTH_EXPIRED')).toMatch(/sign in/i)
    expect(message('CLOUD_NETWORK_FAILED')).toMatch(/connection/i)
  })
})
