// @vitest-environment happy-dom

import { afterEach, expect, it, vi } from 'vitest'
import { installAndroidSelectionDiagnostics } from './androidSelectionDiagnostics'

vi.mock('./androidSelection', () => ({
  getAndroidEditorSelectionMenuState: async () => ({ native: false }),
}))

afterEach(() => {
  vi.restoreAllMocks()
  document.getSelection()?.removeAllRanges()
  document.body.replaceChildren()
})

it('reports selection geometry without user text or markup and drops pending frames on teardown', () => {
  const root = document.createElement('div')
  root.innerHTML = '<span id="private-id" class="private-class">private text</span>'
  document.body.appendChild(root)
  const selection = document.getSelection()!
  selection.selectAllChildren(root.firstElementChild!)
  const frames: FrameRequestCallback[] = []
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => frames.push(callback))
  const logger = { debug: vi.fn(), warn: vi.fn() }
  const dispose = installAndroidSelectionDiagnostics({ root, getFallbackRoot: () => root, logger })
  try {
    document.dispatchEvent(new Event('selectionchange'))
    frames.shift()!(0)
    expect(logger.debug).toHaveBeenCalledWith('editor selection checkpoint', expect.objectContaining({
      selection: expect.objectContaining({ length: 'private text'.length }),
    }))
    expect(JSON.stringify(logger.debug.mock.calls)).not.toContain('private')
    document.dispatchEvent(new Event('selectionchange'))
  } finally {
    dispose()
  }
  logger.debug.mockClear()
  frames.shift()!(0)
  expect(logger.debug).not.toHaveBeenCalled()
})
