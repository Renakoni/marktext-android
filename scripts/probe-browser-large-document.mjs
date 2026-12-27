// Run against a production build, in a disposable browser context per case.
// See docs/large-document.md for the measurement boundaries.
import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import process from 'node:process'
import { chromium, devices } from '@playwright/test'
import { preview } from 'vite'

const repeat = (count, line) => Array.from({ length: count }, (_, i) => line(i)).join('\n')
function inlineImage(size) {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="2" height="2"><!--' + 'x'.repeat(size) + '--></svg>'
  return '![sample](data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64') + ')'
}

const cases = {
  short: 'Short draft.',
  paragraph: 'a'.repeat(196608),
  headings: repeat(10000, i => '## Heading ' + i + '\n'),
  list: repeat(3000, i => '- List item ' + i),
  quotes: repeat(400, i => '> > > > Nested ' + i + '\n'),
  table: '| Cell '.repeat(256) + '|\n' + '| --- '.repeat(256) + '|\n' + ('| x '.repeat(256) + '|\n').repeat(8),
  math: '$x^2+y^2$ and $x_i$.\n\n'.repeat(500),
  image: inlineImage(144000),
  image2m: inlineImage(1536 * 1024),
}

async function measure(page, url, markdown, drafts, start) {
  await page.goto(url)
  const input = await page.evaluate(() => globalThis.input)
  await page.getByRole('button', { name: /E3 probe/ }).waitFor()
  await page.evaluate(() => {
    const { document, performance, MutationObserver, requestAnimationFrame, Storage } = globalThis
    const metrics = globalThis.metrics = {
      home: performance.now(), reads: 0, serializations: 0, syncMount: 0, heap: 0, longestTask: 0,
    }
    const sample = () => { metrics.heap = Math.max(metrics.heap, performance.memory.usedJSHeapSize) }
    globalThis.setInterval(sample, 50)
    const now = () => performance.now()
    new globalThis.PerformanceObserver(entries => {
      for (const { startTime, duration } of entries.getEntries()) {
        if (startTime >= metrics.searchStart && !metrics.search) {
          metrics.longestTask = Math.max(metrics.longestTask, duration)
        }
      }
    }).observe({ type: 'longtask' })
    let key
    const write = Storage.prototype.setItem
    Storage.prototype.setItem = function (name, value) {
      write.call(this, name, value)
      if (name === 'marktext-for-android:drafts' && key && !metrics.saved) metrics.saved = now() - key
    }
    const observe = new MutationObserver(() => {
      const root = document.querySelector('.mu-container')
      if (!root) return
      observe.disconnect()
      const muya = globalThis.muya = root.__MUYA_BLOCK__.muya
      const getMarkdown = muya.getMarkdown.bind(muya)
      muya.getMarkdown = () => { metrics.reads++; return getMarkdown() }
      const { jsonState, scrollPage } = muya.editor
      const serialize = jsonState.getMarkdownFromState.bind(jsonState)
      jsonState.getMarkdownFromState = state => { metrics.serializations++; return serialize(state) }
      const flush = scrollPage.flushPendingMount.bind(scrollPage)
      scrollPage.flushPendingMount = () => {
        const start = now()
        flush()
        metrics.syncMount += now() - start
      }
      const mounted = () => {
        metrics.mounted = now() - metrics.open
        sample()
      }
      if (muya.editor.scrollPage.mounting) muya.once('muya-mount-complete', mounted)
      else mounted()
      requestAnimationFrame(() => {
        if (!root.getBoundingClientRect().height) throw new Error('Editor has no layout')
        metrics.visible = now() - metrics.open
        root.querySelector('p .mu-content').__MUYA_BLOCK__.setCursor(0, 0, true)
        metrics.ready = now() - metrics.open
      })
    })
    observe.observe(document.body, { childList: true, subtree: true })
    document.addEventListener('click', () => { metrics.open = now() }, { capture: true, once: true })
    document.addEventListener('keydown', () => {
      key = now()
      metrics.pendingAtInput = globalThis.muya.editor.scrollPage.mounting
      requestAnimationFrame(() => { metrics.keyFrame = now() - key })
    }, { capture: true, once: true })
  })
  await page.getByRole('button', { name: /E3 probe/ }).click()
  await page.waitForFunction(() => globalThis.metrics.ready !== undefined)
  await page.keyboard.type('X')
  await page.evaluate(() => {
    const { muya, metrics, performance } = globalThis
    muya.flush()
    const snapshot = globalThis.snapshot = muya.getMarkdown()
    if (!snapshot.includes('Xintro') || !snapshot.includes('E3-tail')) throw new Error('Incomplete export')
    metrics.pendingAtExport = muya.editor.scrollPage.mounting
    metrics.exported = performance.now() - metrics.open
  })
  if (process.env.WAIT_FOR_MOUNT) {
    await page.waitForFunction(() => !globalThis.muya.editor.scrollPage.mounting, null, { timeout: 180000 })
  }
  await page.getByTestId('search-open-button').evaluate(button => button.click())
  await page.evaluate(() => { globalThis.metrics.searchStart = globalThis.performance.now() })
  await page.getByTestId('search-input').fill('E3-tail')
  await page.waitForFunction(() => globalThis.document.querySelector('[data-testid="search-count"]')?.textContent.trim() === '1/1',
    null, { timeout: 180000 })
  await page.evaluate(() => { globalThis.metrics.search = globalThis.performance.now() - globalThis.metrics.searchStart })
  await page.getByTestId('search-close-button').evaluate(button => button.click())
  await page.waitForFunction(() => globalThis.metrics.mounted !== undefined && globalThis.metrics.saved !== undefined)
  await page.getByTestId('outline-open-button').evaluate(button => {
    globalThis.metrics.outlineStart = globalThis.performance.now()
    button.click()
  })
  await page.getByTestId('outline-row').first().waitFor()
  const result = await page.evaluate(({ markdown, drafts }) => {
    const { document, performance, muya, metrics, localStorage } = globalThis
    metrics.outline = performance.now() - metrics.outlineStart
    metrics.rows = document.querySelectorAll('[data-testid="outline-row"]').length
    metrics.heap = Math.max(metrics.heap, performance.memory.usedJSHeapSize)
    const { reads, serializations } = metrics
    const records = JSON.parse(localStorage.getItem('marktext-for-android:drafts'))
    const saved = records.find(record => record.id === 'probe').markdown
    if (records.length !== drafts || saved !== globalThis.snapshot || saved !== muya.getMarkdown()) {
      throw new Error('Saved content differs from immediate or fully mounted export')
    }
    const { jsonState, scrollPage } = muya.editor
    const parse = performance.now()
    const source = jsonState.markdownToState(markdown)
    metrics.parse = performance.now() - parse
    metrics.blocks = source.length
    // Rebuild both sides independently. Re-reading the revision cache alone
    // would not detect a missing, duplicated or stale block in the live tree.
    const expected = jsonState.getMarkdownFromState(source).replace('\nintro\n', '\nXintro\n')
    const mounted = scrollPage.children.map(block => block.getState())
    if (saved !== expected || jsonState.getMarkdownFromState(mounted) !== expected) {
      throw new Error('Saved or rendered document differs from the edited fixture')
    }
    delete metrics.open
    delete metrics.searchStart
    delete metrics.outlineStart
    return { ...metrics, reads, serializations }
  }, { markdown, drafts })
  globalThis.console.log(JSON.stringify({ ...start, drafts, ...input, ...result },
    (_, value) => typeof value === 'number' ? Math.round(value * 10) / 10 : value))
}

const [outDir = 'dist', ...names] = process.argv.slice(2)
const drafts = Number(process.env.DRAFTS ?? 1)
const target = Number(process.env.TARGET_BYTES ?? 0)
assert.ok(Number.isSafeInteger(drafts) && drafts > 0 && Number.isSafeInteger(target) && target >= 0)
const server = await preview({ configFile: false, build: { outDir }, preview: { host: '127.0.0.1', port: 0 } })
let browser
try {
  browser = await chromium.launch({ args: ['--enable-precise-memory-info'] })
  for (const name of names.length ? names : Object.keys(cases)) {
    assert.ok(Object.hasOwn(cases, name), 'Unknown sample ' + name)
    const body = '# E3 probe\n\nintro\n\n' + cases[name] + '\n\n'
    const tail = '## E3-tail\n'
    const pad = target - Buffer.byteLength(body + '\n\n' + tail)
    assert.ok(!target || pad > 0, 'Choose a target larger than the sample')
    const markdown = body + (target ? 'x'.repeat(pad) + '\n\n' : '') + tail
    const context = await browser.newContext({ ...devices['Pixel 5'] })
    await context.addInitScript(({ markdown, drafts }) => {
      const { localStorage, performance, File, TextDecoder } = globalThis
      localStorage.clear()
      const file = new File([markdown], 'fixture.md')
      const start = performance.now()
      globalThis.input = file.arrayBuffer().then(bytes => {
        const read = performance.now()
        const body = new TextDecoder().decode(bytes)
        const decoded = performance.now()
        if (body !== markdown) throw new Error('Decode mismatch')
        return { bytes: bytes.byteLength, read: read - start, decode: decoded - read }
      })
      const records = Array.from({ length: drafts }, (_, i) => ({
        id: i ? 'other-' + i : 'probe', markdown: i ? '# Other ' + i : markdown,
        updatedAt: new Date(1700000000000 - i).toISOString(), lastSavedAt: null,
      }))
      localStorage.setItem('marktext-for-android:drafts', JSON.stringify(records))
    }, { markdown, drafts })
    const page = await context.newPage()
    for (const pass of ['cold', 'warm']) {
      await measure(page, server.resolvedUrls.local[0], markdown, drafts, { name, pass, browser: browser.version() })
    }
    await context.close()
  }
} finally {
  await browser?.close()
  await server.close()
}
