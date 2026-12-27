/**
 * MIUI WebViews pin CJK glyphs to a single weight: measured on-device
 * (Xiaomi 23127PN0CC, WebView 149, single-frame screenshot ink analysis),
 * `font-weight: 400` and `700` rasterize to identical pixels at every font
 * size and family — real bold faces are unreachable and synthetic bold is
 * suppressed — while Latin text bolds normally. No font stack, rendering
 * property, named weight family, or variation axis escapes the clamp, so
 * bold Markdown needs stroke-based compensation on those devices.
 */

const CLAMPED_CJK_WEIGHT_MANUFACTURERS = ['xiaomi', 'redmi', 'poco', 'blackshark']

// Newer fonts on the same device family may already render bold. Width
// cannot distinguish full-width glyphs, so compare the ink of a fixed CJK
// sample at startup. Never sample document content or retain the pixels.
function rendersCjkBold() {
  if (typeof document === 'undefined') {
    return false
  }
  const canvas = document.createElement('canvas')
  canvas.width = 96
  canvas.height = 40
  const context = canvas.getContext('2d')
  if (!context) {
    return false
  }

  const ink = (weight: number) => {
    context.clearRect(0, 0, canvas.width, canvas.height)
    context.font = `${weight} 32px sans-serif`
    context.fillText('山城路', 0, 32)
    return context.getImageData(0, 0, canvas.width, canvas.height).data
      .reduce((sum, value) => sum + value, 0)
  }
  return ink(700) > ink(400)
}

export function shouldCompensateCjkBold(manufacturer: string | undefined): boolean {
  if (!manufacturer) {
    return false
  }

  const normalized = manufacturer.trim().toLowerCase()
  return CLAMPED_CJK_WEIGHT_MANUFACTURERS.some(name => normalized.includes(name)) && !rendersCjkBold()
}

/** Stamp the compensation flag used by editor-typography.css. */
export function applyCjkBoldCompensation(enabled: boolean, root?: HTMLElement) {
  const target = root ?? (typeof document !== 'undefined' ? document.documentElement : null)
  if (!target) {
    return
  }

  if (enabled) {
    target.dataset.cjkBoldCompensation = 'true'
  } else {
    delete target.dataset.cjkBoldCompensation
  }
}
