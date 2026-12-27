import { expect, test } from '@playwright/test'
import { partialRecents, storedRecent } from '../../src/lib/documentStorage.fixtures'
import { installAndroidAppMock } from './helpers/androidAppMock'
import { expectEditorReady } from './helpers/editor'

const hidden = 'android-document:content://test/hidden'
const pins = JSON.stringify([{ id: hidden, pinnedAt: storedRecent.updatedAt }])
const positions = JSON.stringify({
  [hidden]: {
    schemaVersion: 1, capturedAt: storedRecent.updatedAt, normalizedLength: 5,
    markdownSha256: 'a'.repeat(64), topBlockIndex: 0, topBlockRatio: 0, displayText: 'Hidden',
  },
})

test('opening a readable recent preserves the original index, pins and positions until a complete read', async ({ page }) => {
  await installAndroidAppMock(page, {
    sourceUri: storedRecent.sourceUri, displayName: storedRecent.displayName, markdown: '# Visible',
  })
  await page.goto('/')
  await page.evaluate(({ partialRecents, pins, positions }) => {
    localStorage.setItem('marktext-for-android:recent-documents', partialRecents)
    localStorage.setItem('marktext-for-android:pinned-documents', pins)
    localStorage.setItem('marktext-for-android:resume-positions', positions)
  }, { partialRecents, pins, positions })
  await page.reload()
  const notice = page.getByText(/Some document records are read-only/)
  await expect(notice).toBeVisible()
  await page.getByRole('button', { name: /Visible/i }).first().click()
  await expectEditorReady(page)
  const indexes = () => page.evaluate(() => ({
    recents: localStorage.getItem('marktext-for-android:recent-documents'),
    pins: localStorage.getItem('marktext-for-android:pinned-documents'),
    positions: localStorage.getItem('marktext-for-android:resume-positions'),
  }))
  expect(await indexes()).toEqual({ recents: partialRecents, pins, positions })

  await page.evaluate(() => localStorage.setItem('marktext-for-android:recent-documents', '[]'))
  await page.reload()
  await expect(page.getByTestId('new-document-button')).toBeVisible()
  await expect(notice).toBeHidden()
  expect(await indexes()).toEqual({ recents: '[]', pins: null, positions: null })
})
