import { Capacitor, SystemBars, SystemBarsStyle } from '@capacitor/core'

/**
 * Capacitor 8 core's built-in `SystemBars` plugin owns Android edge-to-edge
 * insets (it pads the WebView for the status bar and the IME) and exposes
 * `setStyle` for system-bar icon appearance.
 *
 * Do NOT add `@capacitor/status-bar` for this: its load-time
 * `overlaysWebView: true` default applies legacy fullscreen layout flags that
 * defeat the core insets handling — the top bar slides under the status bar
 * and `adjustResize` keyboard handling stops working.
 */

export function isSystemBarStyleAvailable() {
  return Capacitor.isNativePlatform()
}

/**
 * Capacitor fills the insets with the native DayNight window background.
 * Match both bars to the system even when the WebView has a fixed theme.
 * `Dark` means a dark background with light icons.
 */
export async function applySystemBarsForTheme(systemDark: boolean): Promise<boolean> {
  if (!isSystemBarStyleAvailable()) {
    return false
  }

  try {
    await SystemBars.setStyle({
      style: systemDark ? SystemBarsStyle.Dark : SystemBarsStyle.Light,
    })
    return true
  } catch {
    return false
  }
}
