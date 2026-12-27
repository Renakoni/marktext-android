import { expect, test } from '@playwright/test'
import { partialRecents } from '../../src/lib/documentStorage.fixtures'
import { installAndroidAppMock, type MockCapacitorWindow } from './helpers/androidAppMock'

test('damaged recents block both native cleanups until a complete reload', async ({ page }) => {
  await installAndroidAppMock(page)
  await page.addInitScript(recents => {
    if (localStorage.getItem('marktext-for-android:recent-documents') === null) {
      localStorage.setItem('marktext-for-android:recent-documents', recents)
      localStorage.setItem('marktext-for-android:imported-image-registry', JSON.stringify({
        version: 1, managedFileNames: ['hidden.png'], protectedFileNames: [],
      }))
    }
    // All init scripts have run when parsing finishes, before the app module boots.
    document.addEventListener('readystatechange', () => {
      const bridge = (window as MockCapacitorWindow).Capacitor!
      const plugin = bridge.PluginHeaders!.find(header => header.name === 'AndroidDocuments')!
      plugin.methods.push({ name: 'cleanupImportedImages', rtype: 'promise' })
      const native = bridge.nativePromise!
      bridge.nativePromise = (name, method, options) => {
        if (method === 'cleanupDocumentGrants' || method === 'cleanupImportedImages') {
          sessionStorage.setItem(method, JSON.stringify(options))
        }
        if (method === 'cleanupImportedImages') {
          return Promise.resolve({ bytes: 0, fileCount: 0, removedBytes: 0, removedFileCount: 0, failedFileCount: 0 })
        }
        return native(name, method, options)
      }
    }, { once: true })
  }, partialRecents)

  const cleanImages = async () => {
    await page.getByTestId('bottom-nav-settings').click()
    await page.getByTestId('settings-entry-advanced').click()
    await page.getByTestId('settings-advanced-clean-imported-images-action').click()
    await page.getByTestId('settings-maintenance-clean-images-confirm').click()
  }
  const requests = () => page.evaluate(() => [
    sessionStorage.getItem('cleanupDocumentGrants'), sessionStorage.getItem('cleanupImportedImages'),
  ])

  await page.goto('/')
  await expect(page.getByText(/Some document records are read-only/)).toBeVisible()
  await cleanImages()
  await expect(page.getByText(/No images were deleted/)).toBeVisible()
  expect(await requests()).toEqual([null, null])

  await page.evaluate(() => localStorage.setItem('marktext-for-android:recent-documents', '[]'))
  await page.reload()
  await cleanImages()
  await expect(page.getByText('Nothing to clean up.')).toBeVisible()
  expect(await requests()).toEqual([
    JSON.stringify({ referencedUris: [] }),
    JSON.stringify({ referencedFileNames: [], managedFileNames: ['hidden.png'] }),
  ])
})
