// Destructive process tests are confined to an empty, disposable CI emulator.
/* global localStorage */
import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { execFileSync } from 'node:child_process'
import console from 'node:console'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import process from 'node:process'
import { _android as android } from '@playwright/test'

const pkg = 'io.github.renakoni.marktextandroid.debug'
const apk = 'android/app/build/outputs/apk/debug/app-debug.apk'
const previous = 'refs/previous/' + apk
const instrumentation = 'android/app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk'
const prefix = 'marktext-for-android:'
const draftsKey = prefix + 'drafts'
const savedAt = '2026-06-20T12:00:00.000Z'
const times = { createdAt: '2026-06-10T09:00:00.000Z', updatedAt: savedAt, lastSavedAt: savedAt }
const draft = { ...times, id: 'edit', displayName: 'Route notes', markdown: '# Route\n\nFirst stop\n' }
const numbered = { ...times, id: 'numbered', displayName: 'Untitled-7', markdown: '下一站 🚲' }
const originals = [
  draft,
  numbered,
  { ...times, id: 'renamed', displayName: '山路', markdown: '\uFEFF路口  \r\n\r\n尾部\t\r\n' },
  {
    ...times, id: 'android-recovery:content://test/hidden', lastSavedAt: null,
    markdown: '# Recovery\r\n\r\n![hidden](marktext-image://local/hidden.png)\r\n',
  },
]
const metadata = {
  'locale': 'en',
  'settings-ui': JSON.stringify({ startUpAction: 'home', recoveryDrafts: false, sourceCodeModeEnabled: true }),
  'pinned-documents': JSON.stringify([{ id: 'renamed', pinnedAt: savedAt }]),
  'resume-positions': JSON.stringify({
    'local-draft:numbered': {
      schemaVersion: 1, capturedAt: savedAt, normalizedLength: numbered.markdown.length,
      markdownSha256: createHash('sha256').update(numbered.markdown).digest('hex'),
      topBlockIndex: 0, topBlockRatio: 0, displayText: numbered.markdown,
    },
  }),
  'imported-image-registry': JSON.stringify({
    version: 1, managedFileNames: ['hidden.png'], protectedFileNames: ['hidden.png'],
  }),
}

let stage = 'validate CI emulator and debug packages'
function run(command, ...args) {
  return execFileSync(command, args, { encoding: 'utf8', stdio: 'pipe', timeout: 90000 }).trim()
}

async function verifyHome(page) {
  const phase = stage
  stage = phase + ' / visible and hidden documents'
  await page.getByRole('button', { name: /Route notes/ }).first().waitFor()
  await page.getByRole('button', { name: /山路/ }).first().waitFor()
  assert.equal(await page.getByRole('button', { name: /Recovery/ }).count(), 0)
  for (const [key, value] of Object.entries(metadata)) {
    stage = phase + ' / ' + key
    const actual = await page.evaluate(key => localStorage.getItem(key), prefix + key)
    if (key === 'resume-positions') {
      // The edited document can acquire its own position.
      assert.deepEqual(JSON.parse(actual)['local-draft:numbered'], JSON.parse(value)['local-draft:numbered'])
    } else {
      assert.equal(actual, value)
    }
  }
  stage = phase
}

async function readDraftsKey(page) {
  return page.evaluate(key => localStorage.getItem(key), draftsKey)
}

async function readActiveDrafts(page) {
  const marker = await readDraftsKey(page)
  if (marker !== 'indexeddb:v1') return JSON.parse(marker)
  const records = await page.evaluate(key => new Promise((resolve, reject) => {
    const open = globalThis.indexedDB.open(key)
    open.onerror = reject
    open.onsuccess = () => {
      const db = open.result
      try {
        const request = db.transaction('snapshots').objectStore('snapshots').get('drafts')
        request.onerror = reject
        request.onsuccess = () => resolve(request.result)
      } catch (error) {
        reject(error)
      } finally {
        db.close()
      }
    }
  }), draftsKey)
  return JSON.parse(records)
}

async function testUpgrade() {
  assert.equal(process.env.GITHUB_ACTIONS, 'true')
  const serial = run('adb', '-e', 'get-serialno')
  assert.match(serial, /^emulator-\d+$/)
  const adb = (...args) => run('adb', '-s', serial, ...args)
  const shell = (...args) => adb('shell', ...args)
  assert.equal(shell('getprop', 'ro.kernel.qemu'), '1')
  assert.equal(shell('pm', 'list', 'packages', pkg), '')
  for (const file of [previous, apk]) {
    assert.equal(run('apkanalyzer', 'manifest', 'application-id', file), pkg)
  }
  const code = file => Number(run('apkanalyzer', 'manifest', 'version-code', file))
  const beforeCode = code(previous)
  const afterCode = code(apk)
  assert.ok(afterCode > beforeCode)
  console.log('Debug upgrade version codes', beforeCode, afterCode)
  console.log('Android', shell('getprop', 'ro.build.version.release'), shell('getprop', 'ro.product.model'),
    'font scale', shell('settings', 'get', 'system', 'font_scale'),
    'IME', shell('settings', 'get', 'secure', 'default_input_method').split('/')[0])
  const api = Number(shell('getprop', 'ro.build.version.sdk'))
  const fixtures = { ...metadata, drafts: JSON.stringify(originals) }
  stage = 'install v0.2.1'
  adb('install', previous)
  stage = 'install upgrade test runner'
  assert.equal(run('apkanalyzer', 'manifest', 'application-id', instrumentation), pkg + '.test')
  adb('install', '-t', instrumentation)
  function instrument(phase, ...args) {
    stage = 'instrumentation / ' + phase
    const result = shell('am', 'instrument', '-w',
      '-e', 'class', 'io.github.renakoni.marktextandroid.WebViewUpgradeInstrumentationTest',
      '-e', 'upgradePhase', phase, ...args,
      pkg + '.test/androidx.test.runner.AndroidJUnitRunner')
    assert.ok(result.includes('OK (1 test)'))
    console.log('Passed', phase, 'on API', api)
    return result
  }
  function replace() {
    instrument('takeGrant')
    stage = 'replace APK'
    adb('install', '-r', apk)
  }
  if (api < 35) {
    const payload = Buffer.from(JSON.stringify(fixtures)).toString('base64')
    function checkStorage(phase) {
      const result = instrument(phase, '-e', 'upgradeFixture', payload)
      const version = result.match(/WebView Chromium (\d+)/)
      assert.ok(version)
      console.log('API', api, phase, 'WebView Chromium', version[1])
      return Number(version[1])
    }
    const chrome = checkStorage('seed')
    if (chrome < 111) {
      assert.equal(checkStorage('reopen'), chrome)
      replace()
      assert.equal(checkStorage('verify'), chrome)
      instrument('readGrant')
      console.log('Both static update pages retained', originals.length, 'drafts and metadata. Editor requires a newer WebView.')
      return
    }
  }

  const devices = await android.devices({ omitDriverInstall: true })
  try {
    const device = devices.find(d => d.serial() === serial)
    async function launch() {
      shell('am', 'start', '-W', '-n', pkg + '/io.github.renakoni.marktextandroid.MainActivity')
      const view = await device.webView({ pkg, timeout: 30000 })
      const page = await view.page()
      page.setDefaultTimeout(30000)
      const ua = await page.evaluate('navigator.userAgent')
      const version = ua.match(/Chrome\/([\d.]+)/)[1]
      console.log('API', api, 'WebView Chromium', version)
      assert.ok(parseInt(version, 10) >= 111)
      await page.getByTestId('new-document-button').waitFor()
      assert.equal(await page.evaluate('location.origin'), 'https://localhost')
      return page
    }
    async function stop() {
      const view = await device.webView({ pkg, timeout: 15000 })
      const closed = once(view, 'close', { signal: globalThis.AbortSignal.timeout(15000) })
      shell('am', 'force-stop', pkg)
      await closed
    }

    stage = 'seed v0.2.1'
    const old = await launch()
    await old.evaluate(({ prefix, fixtures }) => {
      for (const [key, value] of Object.entries(fixtures)) localStorage.setItem(prefix + key, value)
    }, { prefix, fixtures })
    await old.reload()
    await verifyHome(old)
    assert.deepEqual(JSON.parse(await readDraftsKey(old)), originals)
    await stop()

    replace()
    stage = 'launch upgraded APK'
    const upgraded = await launch()
    stage = 'verify all old records'
    await verifyHome(upgraded)
    assert.deepEqual(await readActiveDrafts(upgraded), originals)
    console.log('In-place upgrade preserved', originals.length, 'drafts and metadata')

    stage = 'ordinary save without quota pressure'
    await upgraded.getByRole('button', { name: /Route notes/ }).first().click()
    const initial = upgraded.getByTestId('source-mode-editor')
    assert.equal((await initial.inputValue()).trimEnd(), draft.markdown.trimEnd())
    const ordinary = draft.markdown + '\nNext stop'
    await initial.fill(ordinary)
    await upgraded.getByText('Autosaved locally', { exact: true }).waitFor()
    const acknowledged = (await readActiveDrafts(upgraded)).find(d => d.id === draft.id)
    assert.equal(acknowledged.markdown.trimEnd(), ordinary)
    await stop()
    stage = 'reopen immediately after an ordinary save'
    const page = await launch()
    await verifyHome(page)
    stage = 'compare small draft in active storage'
    const before = await readActiveDrafts(page)
    const restored = before.find(d => d.id === draft.id)
    assert.equal(restored.markdown, acknowledged.markdown)
    assert.equal(restored.createdAt, draft.createdAt)
    assert.equal(restored.displayName, draft.displayName)
    assert.ok(Date.parse(restored.lastSavedAt) >= Date.parse(acknowledged.lastSavedAt))
    assert.equal(before.length, originals.length)
    for (const record of originals.slice(1)) assert.deepEqual(before.find(d => d.id === record.id), record)
    await page.getByRole('button', { name: /Route notes/ }).first().click()
    const editor = page.getByTestId('source-mode-editor')
    assert.equal((await editor.inputValue()).trimEnd(), ordinary)
    console.log('Cold start restored a regular small edit without quota pressure')

    stage = 'abort draft transaction'
    await page.evaluate(() => {
      const put = globalThis.IDBObjectStore.prototype.put
      globalThis.IDBObjectStore.prototype.put = function (...args) {
        const request = put.apply(this, args)
        if (this.name === 'snapshots') {
          globalThis.IDBObjectStore.prototype.put = put
          this.transaction.abort()
        }
        return request
      }
    })
    const pending = ordinary + '\n\nLast stop'
    await editor.fill(pending)
    await page.getByText('Autosave failed', { exact: true }).waitFor()
    assert.equal(await editor.inputValue(), pending)
    assert.deepEqual(await readActiveDrafts(page), before)
    console.log('Abort retained the previous snapshot and live edit')

    stage = 'retry and force-stop after confirmed save'
    const committed = pending + ' recovered'
    await editor.fill(committed)
    await page.getByText('Autosaved locally', { exact: true }).waitFor()
    assert.equal(await readDraftsKey(page), 'indexeddb:v1')
    await stop()

    stage = 'cold start'
    const reopened = await launch()
    await verifyHome(reopened)
    stage = 'read committed IndexedDB snapshot'
    const marker = await readDraftsKey(reopened)
    console.log('Cold start storage selector', marker === 'indexeddb:v1' ? 'indexeddb'
      : marker === JSON.stringify(originals) ? 'original array' : marker === null ? 'missing' : 'other')
    const saved = await readActiveDrafts(reopened)
    stage = 'compare untouched records'
    assert.equal(saved.length, originals.length)
    for (const record of originals.slice(1)) assert.deepEqual(saved.find(d => d.id === record.id), record)
    stage = 'compare acknowledged edit in IndexedDB'
    const edited = saved.find(d => d.id === draft.id)
    assert.equal(edited.markdown.trimEnd(), committed)
    assert.equal(edited.createdAt, draft.createdAt)
    assert.equal(edited.displayName, draft.displayName)
    console.log('IndexedDB retained the acknowledged edit and', saved.length - 1, 'untouched records')
    stage = 'compare active storage selector'
    assert.equal(marker, 'indexeddb:v1')
    stage = 'open restored draft in the editor'
    await reopened.getByRole('button', { name: /Route notes/ }).first().click()
    assert.equal((await reopened.getByTestId('source-mode-editor').inputValue()).trimEnd(), committed)
    console.log('Cold start restored the acknowledged edit and retained the untouched records')
    await stop()
    instrument('readGrant')
    if (api >= 28) instrument('noWebView')
  } finally {
    await Promise.all(devices.map(device => device.close()))
  }
}

// Playwright errors and assertion diffs may contain document text. No dumps or traces.
testUpgrade().catch(error => {
  const installCode = error.stderr?.match(/\bINSTALL_(?:FAILED|PARSE_FAILED)_[A-Z_]+\b/)?.[0]
  console.error('Android upgrade failed during', stage, installCode ?? error.name)
  process.exitCode = 1
})
