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
