// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createLogger, exportNativeLogs, installGlobalLogging } from './logger'

const native = vi.hoisted(() => ({
  write: vi.fn<(entry: { context: string }) => Promise<void>>().mockResolvedValue(undefined),
  exportLogs: vi.fn(),
}))
vi.mock('@capacitor/core', () => ({
  Capacitor: { getPlatform: () => 'android', isNativePlatform: () => true },
  registerPlugin: () => native,
}))

const logger = createLogger('draft')
const secret = 'synthetic-private-value'

beforeEach(() => {
  vi.stubGlobal('Capacitor', { PluginHeaders: [{ name: 'NativeLogger' }] })
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'info').mockImplementation(() => {})
  localStorage.clear()
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

describe('diagnostic privacy', () => {
  it('keeps useful counters and error categories without recording provider or document data', async () => {
    logger.error('local draft save failed', {
      characters: 73, generation: 8, elapsedMs: 10, bytes: secret, id: 54321,
      sourceUri: 'content://test/' + secret, displayName: secret + '.md',
      clipboard: secret, account: secret, markdown: secret, metadata: { [secret]: true },
      error: new DOMException(secret, 'QuotaExceededError'),
    })
    const entry = native.write.mock.calls[0][0]
    expect(JSON.parse(entry.context)).toEqual({
      characters: 73, generation: 8, elapsedMs: 10, error: 'QuotaExceededError',
    })
    await exportNativeLogs()
    const exported = native.exportLogs.mock.calls[0][0].webLogs
    expect(JSON.parse(exported)).toEqual(entry)
    expect(JSON.parse(localStorage.getItem('marktext-for-android:debug-logs:v3')!)).toEqual([entry])
    expect(JSON.stringify([entry, vi.mocked(console.error).mock.calls])).not.toContain(secret)
  })

  it('does not re-export unsanitized entries from a previous version', async () => {
    localStorage.setItem('marktext-for-android:debug-logs:v2', JSON.stringify([{ message: secret }]))
    logger.error('could not load local drafts', new TypeError(secret))
    await exportNativeLogs()
    const webLogs = native.exportLogs.mock.calls[0][0].webLogs
    expect(webLogs).not.toContain(secret)
    expect(JSON.parse(JSON.parse(webLogs).context)).toEqual({ error: 'TypeError' })
  })

  it('does not stringify arbitrary values, error names, window errors or rejections', () => {
    installGlobalLogging()
    logger.error('load failed', secret)
    logger.error('load failed', { error: Object.assign(new Error(secret), { name: secret }) })
    logger.error('load failed', { get bytes() { throw new Error(secret) } })
    window.dispatchEvent(new ErrorEvent('error', { message: secret, filename: secret, error: new Error(secret) }))
    window.dispatchEvent(Object.assign(new Event('unhandledrejection'), { reason: secret }))
    expect(native.write).toHaveBeenCalledTimes(6)
    expect(JSON.stringify(native.write.mock.calls)).not.toContain(secret)
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain(secret)
  })
})
