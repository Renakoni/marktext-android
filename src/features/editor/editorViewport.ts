// All rectangles use CSS pixels in getBoundingClientRect() coordinates.
// The shell already excludes the system bars and the app's header/footer.
// adjustResize may have shrunk it as well. Intersect once, never subtract a
// native keyboard height from a viewport that has already lost that space.
export function getEditorViewport(shell: HTMLElement) {
  const rect = shell.getBoundingClientRect()
  const visual = window.visualViewport
  const x = visual?.offsetLeft ?? 0
  const y = visual?.offsetTop ?? 0
  const left = Math.max(rect.left, x)
  const top = Math.max(rect.top, y)
  const right = Math.min(rect.right, x + (visual?.width ?? window.innerWidth))
  const bottom = Math.min(rect.bottom, y + (visual?.height ?? window.innerHeight))
  return {
    left,
    top,
    width: Math.max(0, right - left),
    height: Math.max(0, bottom - top),
  }
}

// A caret has zero width. Its line must still intersect the visible paper.
export function intersectsEditorViewport(
  rect: Pick<DOMRect, 'top' | 'bottom' | 'left' | 'right'>,
  viewport: ReturnType<typeof getEditorViewport>,
) {
  return viewport.width > 0 && viewport.height > 0 &&
    rect.bottom > viewport.top && rect.top < viewport.top + viewport.height &&
    rect.right >= viewport.left && rect.left <= viewport.left + viewport.width
}

// Expanding a panel resizes the editor without necessarily resizing the window.
export function observeEditorViewport(host: HTMLElement, update: () => void) {
  const observer = new ResizeObserver(update)
  observer.observe(host)
  window.addEventListener('resize', update)
  window.visualViewport?.addEventListener('resize', update)
  window.visualViewport?.addEventListener('scroll', update)
  return () => {
    observer.disconnect()
    window.removeEventListener('resize', update)
    window.visualViewport?.removeEventListener('resize', update)
    window.visualViewport?.removeEventListener('scroll', update)
  }
}
