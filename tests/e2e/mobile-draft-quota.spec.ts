import { expect, test, type Page } from '@playwright/test'
import { installAndroidAppMock, longPress, type MockCapacitorWindow } from './helpers/androidAppMock'
import { expectEditorReady } from './helpers/editor'
import { legacyMarkdown } from '../../src/lib/documentStorage.fixtures'

// A failed migration must leave both the previous draft store and the live
// edit intact. A successful migration must survive a full page reload.

const DRAFTS_KEY = 'marktext-for-android:drafts'

function makeDrafts(count: number, bytesEach: number) {
  const body = 'x'.repeat(Math.max(0, bytesEach - 100))
  const base = Date.parse('2026-07-01T00:00:00.000Z')
  return Array.from({ length: count }, (_, i) => ({
    id: `probe-${String(i).padStart(4, '0')}`,
    markdown: `# Probe ${i}\n\n${body}`,
    createdAt: new Date(base).toISOString(),
    updatedAt: new Date(base + i * 1000).toISOString(),
    lastSavedAt: new Date(base + i * 1000).toISOString(),
  }))
}

test('a draft with a large inline image survives quota, reload, editing and removal', async ({ page }) => {
  test.setTimeout(120000)
  await page.goto('/')
  await page.evaluate(async () => {
    const module = '/src/lib/documentStorage.ts'
    const { writeStoredLocalDrafts } = await import(module)
    const now = new Date().toISOString()
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1">'
      + ' '.repeat(5_400_000) + '</svg>'
    await writeStoredLocalDrafts([{
      id: 'large',
      markdown: '# Large\n\n![photo](data:image/svg+xml;base64,' + btoa(svg) + ')\n\n尾',
      createdAt: now,
      updatedAt: now,
      lastSavedAt: now,
    }])
  })
  await page.reload()
  await page.getByRole('button', { name: /Large/ }).first().click()
  const image = page.getByTestId('editor-host').locator('.mu-inline-image img[alt="photo"]')
  await expect(image).toHaveJSProperty('naturalWidth', 1, { timeout: 30000 })
  const tail = page.getByTestId('editor-host').getByText('尾', { exact: true })
  await tail.click({ timeout: 30000 })
  await page.keyboard.press('End')
  await page.keyboard.insertText(' edited')
  await expect(page.getByText('Autosaved locally')).toBeVisible({ timeout: 30000 })
  await page.reload()
  await page.getByRole('button', { name: /Large/ }).first().click()
  await expect(image).toHaveJSProperty('naturalWidth', 1, { timeout: 30000 })
  await expect(page.getByTestId('editor-host')).toContainText('尾 edited', { timeout: 30000 })
  const result = await page.evaluate(async () => {
    const module = '/src/lib/documentStorage.ts'
    const { readStoredLocalDrafts, writeStoredLocalDrafts } = await import(module)
    const [saved] = await readStoredLocalDrafts()
    await writeStoredLocalDrafts([])
    return {
      length: saved.markdown.length,
      tail: saved.markdown.trimEnd().slice(-8),
      remaining: (await readStoredLocalDrafts()).length,
    }
  })
  expect(result.length).toBeGreaterThan(7_200_000)
  expect(result.tail).toBe('尾 edited')
  expect(result.remaining).toBe(0)
  await page.reload()
  await expect(page.getByRole('button', { name: /Large/ })).toHaveCount(0)
})

test('a save and a clear queued during migration cannot resurrect old drafts', async ({ page }) => {
  await page.goto('/')
  const drafts = makeDrafts(2, 200)
  const persisted = await page.evaluate(async ({ key, drafts }) => {
    const module = '/src/lib/documentStorage.ts'
    const { readStoredLocalDrafts, writeStoredLocalDrafts } = await import(module)
    localStorage.setItem(key, JSON.stringify(drafts))
    const first = writeStoredLocalDrafts([{ ...drafts[0], markdown: 'x'.repeat(6_000_000) }, drafts[1]])
    const second = writeStoredLocalDrafts([{ ...drafts[0], markdown: '# Renamed' }, drafts[1]])
    await Promise.all([first, second])
    const saved = await readStoredLocalDrafts()
    const pending = writeStoredLocalDrafts(drafts)
    const clear = writeStoredLocalDrafts([])
    await Promise.all([pending, clear])
    return { saved, remaining: await readStoredLocalDrafts(), marker: localStorage.getItem(key) }
  }, { key: DRAFTS_KEY, drafts })
  expect(persisted.saved).toEqual([drafts[1], { ...drafts[0], markdown: '# Renamed' }])
  expect(persisted.remaining).toEqual([])
  expect(persisted.marker).toBe('indexeddb:v1')
  await page.reload()
  await expect(page.getByTestId('new-document-button')).toBeVisible()
  await expect(page.getByText(/Could not load drafts/)).toBeHidden()
})

for (const source of ['old array', 'missing key', 'conflicting array']) {
  test('recovers an interrupted storage marker with ' + source, async ({ page }) => {
    await page.goto('/')
    const [original] = makeDrafts(1, 100)
    const committed = { ...original, markdown: '# Confirmed edit\n\n正文  \r\n' }
    const earlier = source === 'missing key' ? null : JSON.stringify([original])
    const onDisk = source === 'conflicting array'
      ? JSON.stringify([{ ...original, markdown: '# Changed separately' }])
      : earlier
    await page.evaluate(async ({ key, earlier, onDisk, committed }) => {
      const module = '/src/lib/documentStorage.ts'
      const { writeStoredLocalDrafts } = await import(module)
      if (earlier !== null) localStorage.setItem(key, earlier)
      const set = Storage.prototype.setItem
      Storage.prototype.setItem = function (name, value) {
        if (name === key && value.startsWith('[')) throw new DOMException('full', 'QuotaExceededError')
        set.call(this, name, value)
      }
      await writeStoredLocalDrafts([committed])
      Storage.prototype.setItem = set
      // WebView acknowledged setItem, but the process died before it reached disk.
      if (onDisk === null) localStorage.removeItem(key)
      else localStorage.setItem(key, onDisk)
    }, { key: DRAFTS_KEY, earlier, onDisk, committed })
    await page.reload()
    if (source === 'conflicting array') {
      await expect(page.getByText(/Could not load drafts/)).toBeVisible()
      await expect(page.getByRole('button', { name: /Changed separately/ }).first()).toBeVisible()
      expect(await page.evaluate(key => localStorage.getItem(key), DRAFTS_KEY)).toBe(onDisk)
    } else {
      await expect(page.getByRole('button', { name: /Confirmed edit/ }).first()).toBeVisible()
      expect(await page.evaluate(key => localStorage.getItem(key), DRAFTS_KEY)).toBe('indexeddb:v1')
    }
    expect(await page.evaluate(async () => {
      const module = '/src/lib/indexedDrafts.ts'
      const { indexedDraftSnapshot } = await import(module)
      return JSON.parse(await indexedDraftSnapshot())
    })).toEqual([committed])
  })
}

test('an unmarked pre-upgrade database cannot silently overwrite or be overwritten by the array', async ({ page }) => {
  await page.goto('/')
  const [older, unmarked] = makeDrafts(2, 100)
  const result = await page.evaluate(async ({ key, older, unmarked }) => {
    const module = '/src/lib/documentStorage.ts'
    const { restoreStoredLocalDrafts } = await import(module)
    const indexed = '/src/lib/indexedDrafts.ts'
    const { indexedDraftSnapshot } = await import(indexed)
    localStorage.setItem(key, JSON.stringify([older]))
    await indexedDraftSnapshot(JSON.stringify([unmarked]))
    const restored = await restoreStoredLocalDrafts()
    return { restored, array: localStorage.getItem(key), indexed: await indexedDraftSnapshot() }
  }, { key: DRAFTS_KEY, older, unmarked })
  expect(result.restored).toEqual({ status: 'partial', records: [older] })
  expect(result.array).toBe(JSON.stringify([older]))
  expect(result.indexed).toBe(JSON.stringify([unmarked]))
})

test('an aborted legacy import keeps both the old key and the IndexedDB snapshot for retry', async ({ page }) => {
  await page.goto('/')
  const [existing] = makeDrafts(1, 100)
  const failed = await page.evaluate(async ({ legacyMarkdown, existing }) => {
    const module = '/src/lib/documentStorage.ts'
    const { restoreStoredLocalDrafts, readStoredLocalDrafts } = await import(module)
    const indexedModule = '/src/lib/indexedDrafts.ts'
    const { indexedDraftSnapshot } = await import(indexedModule)
    await indexedDraftSnapshot(JSON.stringify([existing]))
    localStorage.setItem('marktext-for-android:drafts', 'indexeddb:v1')
    localStorage.setItem('marktext-for-android:draft', legacyMarkdown)
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (...args) {
      const request = put.apply(this, args)
      if (this.name === 'snapshots') this.transaction.abort()
      return request
    }
    const { status } = await restoreStoredLocalDrafts()
    return {
      status,
      legacy: localStorage.getItem('marktext-for-android:draft'),
      snapshot: await readStoredLocalDrafts(),
    }
  }, { legacyMarkdown, existing })
  expect(failed).toEqual({ status: 'partial', legacy: legacyMarkdown, snapshot: [existing] })
  await page.reload()
  await expect(page.getByTestId('new-document-button')).toBeVisible()
  const restored = await page.evaluate(async () => {
    const module = '/src/lib/documentStorage.ts'
    const { readStoredLocalDrafts } = await import(module)
    return {
      legacy: localStorage.getItem('marktext-for-android:draft'),
      snapshot: await readStoredLocalDrafts(),
    }
  })
  expect(restored.legacy).toBeNull()
  expect(restored.snapshot).toMatchObject([{ markdown: legacyMarkdown }, existing])
})

test('an aborted IndexedDB save leaves the last committed draft intact', async ({ page }) => {
  await page.goto('/')
  const actual = await page.evaluate(async drafts => {
    const module = '/src/lib/documentStorage.ts'
    const { readStoredLocalDrafts, writeStoredLocalDrafts } = await import(module)
    const original = { ...drafts[0], markdown: '# Original\n\n' + 'x'.repeat(6_000_000) }
    await writeStoredLocalDrafts([original])
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (...args) {
      const request = put.apply(this, args)
      if (this.name === 'snapshots') this.transaction.abort()
      return request
    }
    const failed = await writeStoredLocalDrafts(drafts).then(() => false, () => true)
    const [draft] = await readStoredLocalDrafts()
    return { failed, retained: draft.markdown === original.markdown }
  }, makeDrafts(1, 100))
  expect(actual).toEqual({ failed: true, retained: true })
})

for (const [failure, snapshot] of [
  ['missing IndexedDB data', 'indexeddb:v1'],
  ['truncated localStorage data', '[{"id":"truncated"'],
]) {
  test('preserves drafts and pins after ' + failure, async ({ page }) => {
    await page.goto('/')
    const pinsKey = 'marktext-for-android:pinned-documents'
    await page.evaluate(({ pinsKey, drafts, snapshot }) => {
      localStorage.setItem('marktext-for-android:drafts', snapshot)
      localStorage.setItem(pinsKey, JSON.stringify([{ id: drafts[0].id, pinnedAt: drafts[0].updatedAt }]))
    }, { pinsKey, drafts: makeDrafts(1, 100), snapshot })
    await page.reload()
    await expect(page.getByText('Could not load drafts. Reopen the app to try again.')).toBeVisible()
    await page.getByTestId('new-document-button').click()
    await expectEditorReady(page)
    await page.getByTestId('editor-host').click()
    await page.keyboard.insertText('temporary')
    await page.getByTestId('back-button').click()
    await page.getByRole('button', { name: 'Discard', exact: true }).click()
    await expect(page.getByTestId('new-document-button')).toBeVisible()
    expect(await page.evaluate(key => localStorage.getItem(key), DRAFTS_KEY)).toBe(snapshot)
    expect(await page.evaluate(key => localStorage.getItem(key), pinsKey)).toContain('probe-0000')
  })
}

async function blockDraftMigration(page: Page, failSecond: boolean) {
  await page.evaluate(({ key, failSecond }) => {
    const set = Storage.prototype.setItem
    let writes = 0
    Storage.prototype.setItem = function (name, value) {
      if (name === key && (++writes === 1 || failSecond)) throw new DOMException('full', 'QuotaExceededError')
      set.call(this, name, value)
    }
    // Hold migration while the optimistic list is visible.
    let blocked = true
    indexedDB.open = () => {
      const request = { error: new DOMException('unavailable') } as IDBOpenDBRequest
      const fail = () => request.onerror?.call(request, new Event('error'))
      if (blocked) {
        blocked = false
        window.addEventListener('fail-migration', fail, { once: true })
      } else {
        queueMicrotask(fail)
      }
      return request
    }
  }, { key: DRAFTS_KEY, failSecond })
}

async function checkQueuedDeletes(page: Page, failSecond: boolean) {
  await page.goto('/')
  await page.evaluate(({ key, drafts }) => {
    localStorage.setItem(key, JSON.stringify(drafts))
  }, { key: DRAFTS_KEY, drafts: makeDrafts(3, 150) })
  await page.reload()
  const first = page.getByRole('button', { name: /Probe 0/ })
  const second = page.getByRole('button', { name: /Probe 1/ })
  await expect(first).toBeVisible()
  await blockDraftMigration(page, failSecond)

  for (const row of [first, second]) {
    await expect(page.getByTestId('open-file-button')).toBeVisible()
    await longPress(page, row)
    await page.getByTestId('home-selection-delete').click()
    await page.getByTestId('home-delete-confirm').click()
    await expect(row).toBeHidden()
  }
  await page.evaluate(() => window.dispatchEvent(new Event('fail-migration')))
  await expect(first).toBeVisible()
  await expect(second).toBeVisible({ visible: failSecond })
  await page.reload()
  await expect(first).toBeVisible()
  await expect(second).toBeVisible({ visible: failSecond })
}

test('two failed deletes restore the committed list, including the first deleted draft', async ({ page }) => {
  await checkQueuedDeletes(page, true)
})

test('a failed delete stays rolled back when the next delete commits', async ({ page }) => {
  await checkQueuedDeletes(page, false)
})

test('a pending recovery deletion cannot release the original file grant', async ({ page }) => {
  const original = 'content://test/protected'
  const drafts = makeDrafts(2, 150)
  drafts[0].id = `android-recovery:${original}`
  await installAndroidAppMock(page)
  await page.goto('/')
  await page.evaluate(({ key, drafts }) => localStorage.setItem(key, JSON.stringify(drafts)), {
    key: DRAFTS_KEY, drafts,
  })
  await page.reload()
  const recovery = page.getByRole('button', { name: /Probe 0/ })
  await expect(recovery).toBeVisible()
  await blockDraftMigration(page, false)
  await page.evaluate(() => {
    const bridge = (window as MockCapacitorWindow).Capacitor!
    const native = bridge.nativePromise!
    bridge.nativePromise = (plugin, name, options) => {
      if (name === 'cleanupDocumentGrants') sessionStorage.setItem('references', JSON.stringify(options))
      return native(plugin, name, options)
    }
  })
  await longPress(page, recovery)
  await page.getByTestId('home-selection-delete').click()
  await page.getByTestId('home-delete-confirm').click()
  await expect(recovery).toBeHidden()

  const openFile = async (title: string) => {
    await page.evaluate(title => {
      (window as MockCapacitorWindow).__emitAndroidOpenWithDocument!({
        document: {
          sourceUri: `content://test/${title}`, displayName: `${title}.md`,
          markdown: title, canWrite: true, persisted: true,
        },
      })
    }, title)
    await expect(page.getByTestId('editor-host')).toContainText(title)
  }
  const references = () => page.evaluate(() => sessionStorage.getItem('references'))
  await openFile('During')
  expect(await references()).toBeNull()
  await page.evaluate(() => window.dispatchEvent(new Event('fail-migration')))
  await openFile('After')
  await expect.poll(references).toContain(original)
})

test('autosave failure at quota keeps stored data and the live edit', async ({ page }) => {
  test.setTimeout(120000)
  // Seed one existing draft, open a new document, type, then make every
  // setItem throw QuotaExceededError and let the autosave fire.
  await page.goto('/')
  await page.evaluate(
    ({ key, drafts }) => {
      localStorage.clear()
      localStorage.setItem(key, JSON.stringify(drafts))
    },
    { key: DRAFTS_KEY, drafts: makeDrafts(1, 500) },
  )
  await page.reload()
  await page.getByTestId('new-document-button').click()
  await expectEditorReady(page)
  await page.getByTestId('editor-host').click()
  await page.keyboard.type('quota probe content survives')

  const storedBefore = await page.evaluate(key => localStorage.getItem(key) ?? '', DRAFTS_KEY)

  await page.evaluate(() => {
    const original = Storage.prototype.setItem
    ;(window as unknown as { __restoreSetItem: () => void }).__restoreSetItem = () => {
      Storage.prototype.setItem = original
    }
    Storage.prototype.setItem = function () {
      const error = new DOMException('quota exceeded (injected)', 'QuotaExceededError')
      throw error
    }
  })

  // Autosave debounce fires; the status chip must report the failure.
  await expect(page.getByText('Autosave failed')).toBeVisible({ timeout: 20000 })

  const results = await page.evaluate(key => {
    const stored = localStorage.getItem(key) ?? ''
    ;(window as unknown as { __restoreSetItem: () => void }).__restoreSetItem()
    return { stored }
  }, DRAFTS_KEY)

  // Stored data untouched by the failed write.
  expect(results.stored).toBe(storedBefore)
  expect(await page.evaluate(async () => {
    const module = '/src/lib/indexedDrafts.ts'
    const { indexedDraftMigrationSource } = await import(module)
    return indexedDraftMigrationSource()
  })).toBeUndefined()
  // The live edit is still in the editor.
  await expect(page.getByTestId('editor-host')).toContainText('quota probe content survives')

  // Recovery: with storage healthy again, the next autosave persists BOTH
  // the seeded draft and the new document.
  await page.getByTestId('editor-host').click()
  await page.keyboard.type(' and recovers')
  await expect.poll(
    () => page.evaluate(key => localStorage.getItem(key) ?? '', DRAFTS_KEY),
    { timeout: 20000 },
  ).toContain('quota probe content')
  const finalStored = await page.evaluate(key => localStorage.getItem(key) ?? '', DRAFTS_KEY)
  expect(finalStored).toContain('recovers')
  expect(finalStored).toContain('Probe 0')
})
