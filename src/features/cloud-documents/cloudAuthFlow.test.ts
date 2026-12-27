// @vitest-environment happy-dom

import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  addCloudAuthListener,
  addCloudAuthPendingListener,
  cancelCloudAuth,
  connectCloudAccount,
} from '../../lib/cloudDocuments'
import { createCloudAuthFlow } from './cloudAuthFlow'

vi.mock('../../lib/cloudDocuments', () => ({
  addCloudAuthListener: vi.fn(),
  addCloudAuthPendingListener: vi.fn(),
  cancelCloudAuth: vi.fn(),
  connectCloudAccount: vi.fn(),
}))

const remove = vi.fn(async () => {})

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(addCloudAuthListener).mockResolvedValue({ remove })
  vi.mocked(addCloudAuthPendingListener).mockResolvedValue({ remove })
  vi.mocked(connectCloudAccount).mockResolvedValue({ started: true })
  vi.mocked(cancelCloudAuth).mockResolvedValue({ canceled: true })
})

describe('cloud browser trips', () => {
  it('removes late listener handles without starting a browser after unmount', async () => {
    const flow = createCloudAuthFlow()
    const result = flow.connect('onedrive', 'document')
    flow.cancel()
    await expect(result).resolves.toBeNull()
    expect(remove).toHaveBeenCalledTimes(2)
    expect(connectCloudAccount).not.toHaveBeenCalled()
  })

  it('cleans up if registration or browser launch fails and releases the next pick', async () => {
    const flow = createCloudAuthFlow()
    const failure = { code: 'CLOUD_BROWSER_UNAVAILABLE' }
    vi.mocked(addCloudAuthPendingListener).mockRejectedValueOnce(failure)
    await expect(flow.connect('onedrive', 'document')).rejects.toBe(failure)
    expect(remove).toHaveBeenCalledTimes(1)
    vi.mocked(connectCloudAccount).mockRejectedValueOnce(failure)
    await expect(flow.connect('googledrive', 'folder')).rejects.toBe(failure)
    expect(remove).toHaveBeenCalledTimes(3)
    document.dispatchEvent(new Event('visibilitychange'))
    expect(cancelCloudAuth).not.toHaveBeenCalled()
  })

  it('does not treat visibility as cancellation when the redirect already reached Android', async () => {
    vi.mocked(cancelCloudAuth).mockResolvedValue({ canceled: false })
    const flow = createCloudAuthFlow()
    const result = flow.connect('googledrive', 'folder')
    await vi.waitFor(() => expect(connectCloudAccount).toHaveBeenCalledOnce())
    const requestId = vi.mocked(connectCloudAccount).mock.calls[0]![1]
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.waitFor(() => expect(cancelCloudAuth).toHaveBeenCalledWith('googledrive', requestId, true))
    const completed = vi.mocked(addCloudAuthListener).mock.calls[0]![0]
    const event = { requestId, connected: true, accountName: null, accountSession: 'new' }
    completed({ ...event, provider: 'onedrive' })
    completed({ ...event, provider: 'googledrive', pickedFileIds: ['folder'] })
    await expect(result).resolves.toMatchObject({ accountSession: 'new', pickedFileIds: ['folder'] })
    expect(remove).toHaveBeenCalledTimes(2)
  })
})
