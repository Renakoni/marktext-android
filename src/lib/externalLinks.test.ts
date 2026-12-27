import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AppLauncher } from '@capacitor/app-launcher'
import { openExternalUrl } from './externalLinks'

vi.mock('@capacitor/app-launcher', () => ({ AppLauncher: { openUrl: vi.fn() } }))

describe('editor link dispatch', () => {
  const launch = vi.mocked(AppLauncher.openUrl)
  beforeEach(() => { launch.mockReset() })

  it('checks the final destination again before handing it to Android', async () => {
    for (const target of ['#intro', './note.md', 'https:readme', 'intent://scan', 'file:///note.md', 'data:text/plain,test']) {
      expect(await openExternalUrl(target)).toBe(false)
    }
    expect(launch).not.toHaveBeenCalled()
    const url = 'https://example.org/指南?q=a%20b&next=%2Fnotes'
    launch.mockResolvedValueOnce({ completed: true })
    expect(await openExternalUrl(url)).toBe(true)
    expect(launch).toHaveBeenCalledExactlyOnceWith({ url })
  })

  it('reports rejection and missing handlers without retrying the launch', async () => {
    launch.mockResolvedValueOnce({ completed: false }).mockRejectedValueOnce(new Error('Unavailable'))
    expect(await openExternalUrl('tel:123')).toBe(false)
    expect(await openExternalUrl('mailto:reader@example.org')).toBe(false)
    expect(launch.mock.calls).toEqual([[{ url: 'tel:123' }], [{ url: 'mailto:reader@example.org' }]])
  })
})
