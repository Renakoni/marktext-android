import { expect, test, type Locator } from '@playwright/test'
import { installAndroidAppMock, type MockCapacitorWindow } from './helpers/androidAppMock'
import { openLocalDraft } from './helpers/drafts'

test.describe.configure({ timeout: 60000 })

async function checkArrowheads(diagrams: Locator) {
  await expect(diagrams).toHaveCount(2)
  const markers = await diagrams.evaluateAll(svgs => svgs.map(svg => {
    const ids = [...svg.querySelectorAll('marker[id]')].map(marker => marker.id)
    const arrows = [...svg.querySelectorAll<SVGElement>('path, line')]
      .map(line => line.style.markerEnd)
      .filter(value => value.startsWith('url('))
      .map(value => value.match(/#([^"')]+)/)?.[1])
    return { ids, arrows }
  }))
  for (const { ids, arrows } of markers) {
    expect(ids).toHaveLength(2)
    expect(arrows.sort()).toEqual(ids.sort())
  }
  const ids = markers.flatMap(diagram => diagram.ids)
  expect(new Set(ids).size).toBe(4)
  return ids
}

test('each sequence diagram keeps its own open and filled arrows in the editor and PDF', async ({ page }) => {
  await installAndroidAppMock(page)
  const diagram = ['```sequence', 'A->B: request', 'B-->>A: reply', '```'].join('\n')
  const markdown = ['# Messages', diagram, diagram].join('\n\n')
  await openLocalDraft(page, { id: 'print-sequence', markdown, title: /Messages/ })
  const editorIds = await checkArrowheads(page.locator('.mu-diagram-preview svg.sequence'))

  await page.getByTestId('editor-menu-button').click()
  await page.getByTestId('export-pdf-button').click()
  const html = await page.waitForFunction(() => (window as unknown as MockCapacitorWindow).__lastAndroidPdfHtml)
  await page.emulateMedia({ media: 'print' })
  await page.setContent(await html.jsonValue() ?? '')
  const printIds = await checkArrowheads(page.locator('.markdown-body svg.sequence'))
  expect(printIds.some(id => editorIds.includes(id))).toBe(false)
})
