import { expect, test } from '@playwright/test'
import { legacyMarkdown, oldDrafts, partialRecents, storedRecent } from '../../src/lib/documentStorage.fixtures'
import { installAndroidAppMock } from './helpers/androidAppMock'
import { expectEditorReady } from './helpers/editor'

test('a jump upgrade leaves every draft and the original single-draft text intact across restarts', async ({ page }) => {
  await page.goto('/')
  await page.evaluate(({ legacyMarkdown, oldDrafts }) => {
    localStorage.setItem('marktext-for-android:draft', legacyMarkdown)
    localStorage.setItem('marktext-for-android:drafts', JSON.stringify(oldDrafts))
  }, { legacyMarkdown, oldDrafts })
  const snapshot = () => page.evaluate(() => ({
    legacy: localStorage.getItem('marktext-for-android:draft'),
    drafts: JSON.parse(localStorage.getItem('marktext-for-android:drafts')!),
  }))
  await page.reload()
  await expect(page.getByTestId('new-document-button')).toBeVisible()
  const migrated = await snapshot()
  expect(migrated.legacy).toBeNull()
  expect(migrated.drafts).toMatchObject([{ markdown: legacyMarkdown }, ...oldDrafts])
  await page.reload()
  await expect(page.getByTestId('new-document-button')).toBeVisible()
  expect(await snapshot()).toEqual(migrated)
})

test('discarding edits in a readable draft never removes data from a damaged snapshot', async ({ page }) => {
  const raw = JSON.stringify([oldDrafts[0], { id: 'unreadable' }])
  await page.goto('/')
  await page.evaluate(raw => localStorage.setItem('marktext-for-android:drafts', raw), raw)
  await page.reload()
  await expect(page.getByText(/Could not load drafts/)).toBeVisible()
  await page.getByRole('button', { name: /山路/ }).first().click()
  await expectEditorReady(page)
  await page.getByTestId('editor-host').click()
  await page.keyboard.insertText('temporary change')
  await page.getByTestId('back-button').click()
  await page.getByRole('button', { name: 'Discard', exact: true }).click()
  await expect(page.getByTestId('new-document-button')).toBeVisible()
  expect(await page.evaluate(() => localStorage.getItem('marktext-for-android:drafts'))).toBe(raw)
})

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
