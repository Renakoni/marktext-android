import type { Page } from '@playwright/test'

type LinkProbe = Window & { openedLinks?: string[] }

// AppLauncher's web adapter calls window.open. Record the original spelling
// and every call without navigating to a real site or external application.
export async function recordOpenedLinks(page: Page, fail = false) {
  await page.evaluate(fail => {
    const calls: string[] = []
    ;(window as LinkProbe).openedLinks = calls
    window.open = url => {
      calls.push(String(url))
      if (fail) throw new Error('No application for this address')
      return null
    }
  }, fail)
  return () => page.evaluate(() => (window as LinkProbe).openedLinks)
}
