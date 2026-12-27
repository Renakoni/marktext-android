import { expect, test, type Locator } from '@playwright/test'
import { installAndroidAppMock, longPress } from './helpers/androidAppMock'
import { newBlankDocument, openLocalDraft } from './helpers/drafts'

// Scroll strips may clip a button until the user scrolls to it.
async function checkTargets(controls: Locator) {
  const measurements = await controls.evaluateAll(nodes => nodes.map(node => {
    const target = node.closest('label') ?? node
    const { x, y, width, height } = target.getBoundingClientRect()
    const strip = node.closest('.toolbar-quick-strip, .toolbar-command-strip')?.getBoundingClientRect()
    const name = node.getAttribute('data-testid') || node.className
    const left = Math.max(x, strip?.left ?? x)
    const right = Math.min(x + width, strip?.right ?? x + width)
    return { name, left, right, y, width, height }
  }))
  expect(measurements.length).toBeGreaterThan(0)
  for (const [i, box] of measurements.entries()) {
    expect.soft(Math.min(box.width, box.height), String(box.name)).toBeGreaterThanOrEqual(48)
    for (const other of measurements.slice(i + 1)) {
      const overlap = Math.max(box.left, other.left) < Math.min(box.right, other.right) &&
        box.y < other.y + other.height && box.y + box.height > other.y
      if (overlap) expect.soft(overlap, `${box.name} and ${other.name} overlap`).toBe(false)
    }
  }
}

test('home, selection and cloud controls have separate touch targets', async ({ page }) => {
  await page.setViewportSize({ width: 240, height: 520 })
  await installAndroidAppMock(page, undefined, {
    oneDriveCloud: { accountName: 'Field notes', folders: { '': [{ id: 'project', name: 'Notes', isFolder: true }] } },
  })
  await openLocalDraft(page, { id: 'walk', markdown: '# On Foot', title: /On Foot/ })
  await page.reload()
  const entry = page.getByRole('button', { name: /On Foot/ })
  await expect(entry).toBeVisible()
  const buttons = page.locator('button:visible')
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(240)
  await checkTargets(buttons)
  await longPress(page, entry)
  await expect(page.getByTestId('home-selection-menu')).toBeVisible()
  await checkTargets(buttons)
  await page.reload()
  await page.getByTestId('open-file-button').click()
  const drive = page.getByRole('button', { name: /OneDrive/ })
  await expect(drive).toBeVisible()
  await checkTargets(buttons)
  await drive.click()
  await expect(page.getByRole('button', { name: 'Notes' })).toBeVisible()
  await checkTargets(buttons)
})

test('settings keep full-size commands even in dense grids', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  await page.getByTestId('bottom-nav-settings').click()
  for (const id of ['appearance', 'editing', 'advanced', 'selection-toolbar', 'toolbar']) {
    await page.getByTestId('settings-entry-' + id).click()
    const back = page.getByTestId('settings-detail-back')
    await expect(back).toBeFocused()
    await expect(page.locator('.settings-content')).toHaveCount(1)
    await checkTargets(page.locator('.settings-screen button:visible'))
    for (const slider of await page.locator('input[type=range]:visible').all()) {
      expect((await slider.boundingBox())!.height).toBeGreaterThanOrEqual(48)
    }
    await back.click()
    await expect(page.locator('.settings-content')).toHaveCount(0)
  }
})

test('the editor title, toolbar and outline have reachable, distinct targets', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  await installAndroidAppMock(page)
  await openLocalDraft(page, {
    id: 'trail',
    markdown: '# Trail\n\n## Walk\n\nNotes\n\n- [ ] One\n- [x] Two\n\n```js\n1\n```',
    title: /Trail/,
  })
  await checkTargets(page.locator('.top-bar button:visible'))
  const tasks = page.locator('.mu-task-list-checkbox')
  await expect(tasks).toHaveCount(2)
  await checkTargets(tasks)
  await checkTargets(page.locator('.mu-code-copy:visible'))
  const title = page.getByTestId('document-info-button')
  await expect(title).toHaveAccessibleName(/Trail/)
  await expect(title).toHaveAccessibleDescription(/Ready/)
  const misses = await title.evaluate(button => {
    const r = button.getBoundingClientRect()
    const cx = r.left + r.width / 2
    const cy = r.top + r.height / 2
    return [[cx, r.top + 1], [cx, r.top + 47], [r.left + 1, cy], [r.right - 1, cy]]
      .filter(([x, y]) => !button.contains(document.elementFromPoint(x, y)))
  })
  expect(misses).toEqual([])
  await page.getByTestId('editor-host').locator('.mu-paragraph').first().click()
  const toolbar = page.getByTestId('mobile-editor-toolbar')
  await expect(toolbar).toBeVisible()
  await checkTargets(toolbar.locator('button:visible'))
  await page.getByTestId('toolbar-expand-button').click()
  await expect(page.getByTestId('toolbar-group-switcher')).toBeVisible()
  await checkTargets(toolbar.locator('button:visible'))
  await page.setViewportSize({ width: 240, height: 520 })
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(240)
  await checkTargets(page.locator('.top-bar button:visible'))
  await checkTargets(toolbar.locator('button:visible'))
  await page.setViewportSize({ width: 360, height: 640 })
  await page.getByTestId('outline-open-button').click()
  const outline = page.getByTestId('outline-sheet')
  await expect(outline).toBeVisible()
  await checkTargets(outline.locator('button:visible'))
})

test('large text gives a full line to the settled save without shifting the editor', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 540 })
  await page.addInitScript(() => localStorage.setItem('marktext-for-android:locale', 'zh-CN'))
  await openLocalDraft(page, { id: 'large-save', title: /山路/, markdown: '# 山路\n\n步行' })
  await page.addStyleTag({ content: 'html { font-size: 32px }' })
  const line = page.getByTestId('editor-host').getByText('步行', { exact: true })
  await line.click()
  await page.keyboard.press('End')
  const top = () => page.locator('.editor-pane').evaluate(el => el.getBoundingClientRect().top)
  const before = await top()
  await page.keyboard.insertText('一公里')
  await expect(page.locator('.document-meta p')).toHaveText('已自动保存到本地')
  expect(await top()).toBe(before)
  for (const width of [360, 320]) {
    await page.setViewportSize({ width, height: 540 })
    await expect(page.getByTestId('outline-open-button')).toHaveCount(width === 360 ? 1 : 0)
    await checkTargets(page.locator('.top-bar button:visible'))
    const clipped = await page.locator('.document-meta > *').evaluateAll(items =>
      items.filter(el => el.scrollWidth > el.clientWidth).map(el => el.textContent),
    )
    expect(clipped).toEqual([])
  }
  await page.getByTestId('document-info-button').click()
  await expect(page.getByTestId('editor-action-sheet')).toBeVisible()
})

test('pressing near the edge keeps the full action under the pointer', async ({ page }) => {
  await newBlankDocument(page)
  const search = page.getByTestId('search-open-button')
  const box = (await search.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + 1)
  await page.mouse.down()
  expect((await search.boundingBox())!.height).toBeGreaterThanOrEqual(48)
  await page.mouse.up()
  await expect(page.getByTestId('search-input')).toBeFocused()
})

test('wrapping keyboard focus keeps the active action visible in a short window', async ({ page }) => {
  await page.setViewportSize({ width: 420, height: 260 })
  await installAndroidAppMock(page)
  await newBlankDocument(page)
  await page.getByTestId('editor-menu-button').click()
  const sheet = page.getByTestId('editor-action-sheet')
  const buttons = sheet.locator('button:visible:enabled')
  await expect(buttons.first()).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(buttons.last()).toBeFocused()
  await expect(buttons.last()).toBeInViewport()
  await page.keyboard.press('Tab')
  await expect(buttons.first()).toBeFocused()
  await expect(buttons.first()).toBeInViewport()
})
