import { expect, test, type Page } from '@playwright/test'
import { installAndroidAppMock, type MockCapacitorWindow } from './helpers/androidAppMock'
import { openLocalDraft } from './helpers/drafts'

test('diagram preview zooms without duplicating live SVG ids or leaving the document', async ({ page }) => {
  await installAndroidAppMock(page)
  await openLocalDraft(page, {
    id: 'diagram-viewer',
    title: /Diagram viewer/,
    markdown: '# Diagram viewer\n\n```mermaid\ngraph TD\n  A[Start] --> B[Done]\n```\n',
  })
  const view = page.locator('.mu-diagram-view')
  await expect(view).toBeVisible({ timeout: 30000 })
  await view.click()
  const dialog = page.getByTestId('media-viewer')
  await expect(dialog).toBeVisible()
  await expect.poll(() => dialog.locator('img').evaluate(img => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)
  await expect(page.getByTestId('viewer-close')).toBeFocused()
  await expect(page.locator('svg[id^="mu-mermaid-"]')).toHaveCount(1)
  await page.getByTestId('viewer-zoom-in').click()
  await expect(page.getByTestId('viewer-fit')).toHaveText('150%')
  await expect(page.getByTestId('viewer-fit')).toHaveAccessibleDescription('150%')
  await page.getByTestId('viewer-fit').click()
  await expect(page.getByTestId('viewer-fit')).toHaveText('100%')
  await expect(page.getByTestId('viewer-fit')).toHaveAccessibleDescription('100%')
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(view).toBeFocused()

  await page.getByTestId('editor-menu-button').click()
  await page.getByTestId('reading-mode-toggle-button').click()
  await page.locator('.mu-diagram-preview').click()
  await expect(dialog).toBeVisible()
  await page.evaluate(() => (window as MockCapacitorWindow).__emitCapacitorAppBackButton?.())
  await expect(dialog).toBeHidden()
  await expect(page.locator('.mu-editor')).toHaveAttribute('contenteditable', 'false')
})

test('Android receives a standalone PNG for a diagram with text labels', async ({ page }) => {
  await installAndroidAppMock(page)
  await openLocalDraft(page, {
    id: 'diagram-export',
    title: /Image export/,
    markdown: '# Image export\n\n```mermaid\ngraph LR\n  A[First stage] --> B[Second stage]\n```\n',
  })
  await page.locator('.mu-diagram-view').click({ timeout: 30000 })
  await expect(page.getByTestId('viewer-share-original')).toHaveCount(0)
  await page.getByTestId('viewer-share-png').click()
  await expect.poll(() => page.evaluate(() => (window as MockCapacitorWindow).__sharedPng?.slice(0, 8)))
    .toBe('iVBORw0K')
  const hasDrawing = await page.evaluate(async () => {
    const image = new Image()
    image.src = 'data:image/png;base64,' + (window as MockCapacitorWindow).__sharedPng
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = image.naturalWidth
    canvas.height = image.naturalHeight
    const context = canvas.getContext('2d')!
    context.drawImage(image, 0, 0)
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data
    return pixels.some((channel, i) => channel !== pixels[i % 4])
  })
  expect(hasDrawing).toBe(true)
  await expect(page.getByTestId('viewer-close')).toBeVisible()
})

test('shares a local image from the reader and leaves cross-origin images viewable', async ({ page, baseURL }) => {
  await installAndroidAppMock(page)
  const local = new URL('/favicon.svg', baseURL).href
  const remote = 'https://images.example.org/remote.svg'
  await page.route(remote, route => route.fulfill({
    contentType: 'image/svg+xml',
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="50" height="50"><rect width="50" height="50"/></svg>',
  }))
  await openLocalDraft(page, {
    id: 'picture-viewer',
    title: /Picture viewer/,
    markdown: `# Picture viewer\n\n![local](${local})\n\n![remote](${remote})\n`,
  })
  await page.getByTestId('editor-menu-button').click()
  await page.getByTestId('reading-mode-toggle-button').click()
  const images = page.locator('.mu-inline-image img')
  await images.first().click()
  await page.getByTestId('viewer-share-png').click()
  await expect.poll(() => page.evaluate(() => (window as MockCapacitorWindow).__sharedPng?.slice(0, 8)))
    .toBe('iVBORw0K')
  await page.getByTestId('viewer-close').click()
  await images.last().click()
  await expect(page.getByTestId('media-viewer').locator('img')).toHaveAttribute('src', remote)
  await expect(page.getByTestId('viewer-share-png')).toHaveCount(0)
  await page.getByTestId('viewer-close').click()
})

type ImageWindow = MockCapacitorWindow & {
  finishCheck?: () => void
  originalCalls: Array<{ method: string; options?: Record<string, unknown> }>
}

const localSource = 'marktext-image://local/sky.gif'
const linkedSource = 'marktext-image://android/' + encodeURIComponent('content://photos/sky.gif')

async function openPictures(page: Page, markdown: string, includeLinked = false) {
  await installAndroidAppMock(page)
  await page.addInitScript(() => {
    const win = window as Window & { Capacitor?: { convertFileSrc?: (uri: string) => string } }
    win.Capacitor ??= {}
    win.Capacitor.convertFileSrc = uri => uri
      .replace(/^file:\/\/.*\/images\//, location.origin + '/images/')
      .replace('content://photos/', location.origin + '/linked/')
  })
  await page.route('**/*/sky.gif', route => route.fulfill({
    contentType: 'image/gif',
    body: Buffer.from('R0lGODlhAgACAIAAAP8zAEJmmSH/C05FVFNDQVBFMi4wAwEAAAAh+QQACgAAACwAAAAAAgACAAACAoRRACH5BAAKAAAALAAAAAACAAIAAAICjFMAOw==', 'base64'),
  }))
  await openLocalDraft(page, {
    id: 'original-image',
    title: /Original image/,
    markdown: '# Original image\n\n' + markdown + '\n',
    settings: { shareLinkedImages: includeLinked },
  })
  await page.evaluate(() => {
    const win = window as unknown as ImageWindow
    const cap = win.Capacitor!
    const header = cap.PluginHeaders!.find(plugin => plugin.name === 'AndroidDocuments')!
    const native = cap.nativePromise!
    win.originalCalls = []
    for (const name of ['shareOriginalImage', 'getOriginalImageType']) {
      header.methods.push({ name, rtype: 'promise' })
    }
    cap.nativePromise = async (plugin, method, options) => {
      if (plugin === 'AndroidDocuments' && (method === 'shareOriginalImage' || method === 'getOriginalImageType')) {
        win.originalCalls.push({ method, options })
        if (method === 'shareOriginalImage' && String(options?.source).includes('://android/')) {
          throw new Error('Grant revoked')
        }
        return { mimeType: 'image/gif' }
      }
      return native(plugin, method, options)
    }
  })
  await page.getByTestId('editor-menu-button').click()
  await page.getByTestId('reading-mode-toggle-button').click()
}

function originalCalls(page: Page) {
  return page.evaluate(() => (window as unknown as ImageWindow).originalCalls)
}

test('reading an import shares only its source without converting it to PNG', async ({ page }) => {
  await openPictures(page, `![sky](${localSource})`)
  await page.locator('.mu-inline-image img').click()
  const original = page.getByTestId('viewer-share-original')
  await expect(original).toHaveAccessibleDescription(/Imported copy.*location data/)
  await expect(page.getByTestId('viewer-share-png')).toHaveAccessibleName('Share as PNG')
  await original.click()
  await expect.poll(() => originalCalls(page)).toEqual([
    { method: 'getOriginalImageType', options: { source: localSource } },
    { method: 'shareOriginalImage', options: { source: localSource } },
  ])
  expect(await page.evaluate(() => (window as MockCapacitorWindow).__sharedPng)).toBeUndefined()
  await page.getByTestId('viewer-close').click()
  await expect(page.getByTestId('media-viewer')).toBeHidden()
})

test('a revoked linked original leaves PNG available only by explicit choice', async ({ page }) => {
  await openPictures(page, `![sky][sky-id]\n\n[sky-id]: ${linkedSource}`, true)
  await page.locator('.mu-editor img[alt="sky"]').click()
  const original = page.getByTestId('viewer-share-original')
  await expect(original).toHaveAccessibleDescription(/Linked image.*location data/)
  await original.click()
  await expect(page.getByTestId('media-viewer').getByRole('alert')).toContainText('Could not share the original')
  expect((await originalCalls(page)).at(-1)).toEqual({ method: 'shareOriginalImage', options: { source: linkedSource } })
  expect(await page.evaluate(() => (window as MockCapacitorWindow).__sharedPng)).toBeUndefined()
  await page.getByTestId('viewer-share-png').click()
  await expect.poll(() => page.evaluate(() => (window as MockCapacitorWindow).__sharedPng?.slice(0, 8))).toBe('iVBORw0K')
  await expect(page.getByTestId('media-viewer').getByRole('alert')).toHaveCount(0)
})

test('disabled links and unrelated preview URLs are never probed for originals', async ({ page, baseURL }) => {
  const raw = new URL('/images/sky.gif', baseURL).href
  await openPictures(page, `![linked](${linkedSource})\n\n![raw](${raw})\n\n\`![example](${localSource})\``)
  for (const alt of ['linked', 'raw']) {
    await page.locator(`.mu-inline-image img[alt="${alt}"]`).click()
    await expect(page.getByTestId('viewer-share-png')).toBeVisible()
    await expect(page.getByTestId('viewer-share-original')).toHaveCount(0)
    await page.getByTestId('viewer-close').click()
  }
  expect(await originalCalls(page)).toEqual([])
})

test('a late image check cannot enable original sharing after the same document reopens', async ({ page, baseURL }) => {
  await openPictures(page, 'Start')
  const open = async (title: string, source: string) => {
    await page.evaluate(({ title, source }) => {
      const win = window as MockCapacitorWindow
      win.__emitAndroidOpenWithDocument?.({
        document: {
          sourceUri: 'content://test/reader',
          displayName: 'reader.md',
          markdown: `# ${title}\n\n![picture](${source})\n`,
          canWrite: true,
          persisted: true,
        },
      })
    }, { title, source })
    await expect(page.getByTestId('editor-host')).toContainText(title)
    await page.getByTestId('editor-menu-button').click()
    await page.getByTestId('reading-mode-toggle-button').click()
    await page.locator('.mu-inline-image img').click()
    await expect(page.getByTestId('viewer-share-png')).toBeVisible()
  }
  await page.evaluate(() => {
    const win = window as unknown as ImageWindow
    const native = win.Capacitor!.nativePromise!
    win.Capacitor!.nativePromise = (plugin, method, options) => {
      if (method !== 'getOriginalImageType') return native(plugin, method, options)
      return new Promise(resolve => { win.finishCheck = () => resolve({ mimeType: 'image/gif' }) })
    }
  })
  await open('First session', localSource)
  await page.waitForFunction(() => !!(window as unknown as ImageWindow).finishCheck)
  await open('Second session', new URL('/images/sky.gif', baseURL).href)
  await page.evaluate(() => (window as unknown as ImageWindow).finishCheck!())
  await expect(page.getByTestId('viewer-share-original')).toHaveCount(0)
  await page.getByTestId('viewer-close').click()
  await expect(page.getByTestId('editor-host')).toContainText('Second session')
})
