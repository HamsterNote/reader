import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import JSZip from 'jszip'
import { chromium } from 'playwright'
import { createServer } from 'vite'

const text = 'Saved highlight'
const zip = await JSZip.loadAsync(
  await readFile('test/compat/fixtures/epub/duplicate-text.epub')
)
zip.file(
  'OPS/chapter1.xhtml',
  `<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Highlight</title>
  <style>p { margin: 35vh 0 0; text-align: right; }</style>
  </head><body><p>${text}</p></body></html>`
)
const bytes = Array.from(await zip.generateAsync({ type: 'uint8array' }))
const harness = 'test/browser/review-regressions.tsx'
const server = await createServer({
  cacheDir: 'node_modules/.vite-epub-highlight-tap',
  optimizeDeps: { entries: [harness] },
  server: { host: '127.0.0.1', port: 0, hmr: false }
})
let browser
async function checkTap(base, html, mode, target) {
  const page = await browser.newPage({
    viewport: { width: 480, height: 600 },
    hasTouch: true
  })
  page.setDefaultTimeout(20000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.stack))
  await page.route('**/epub-highlight-tap.html', (route) =>
    route.fulfill({ contentType: 'text/html', body: html })
  )
  await page.goto(`${base}/epub-highlight-tap.html`)
  await page.addStyleTag({ content: '.hamster-reader { height: 100%; }' })
  await page.waitForFunction(() => window.readerRegression)
  const dragCalls = await page.evaluateHandle(
    async ({ bytes, text, mode }) => {
      const calls = { legacy: 0, handoff: 0 }
      await window.readerRegression.open('epub', bytes, {
        isEpub: true,
        selectedTool: 'text-selection',
        onDragHighlight: () => {
          calls.legacy++
        },
        ...(mode === 'handoff' && {
          highlightDragHandoff: {
            contract: 'pane-highlight-drag-v1',
            onGesture: () => {
              calls.handoff++
            }
          }
        }),
        data: {
          layoutReadingProgress: { pageNumber: 2, verticalPercentage: 0 }
        },
        ranges: [
          {
            id: 'saved',
            text,
            start: { selectionId: 'page-2', offset: 0 },
            end: { selectionId: 'page-2', offset: text.length },
            rectsBySelectionId: {},
            createdAt: 0
          }
        ]
      })
      return calls
    },
    { bytes, text, mode }
  )
  const paper = page.locator('.hamster-reader__epub-container')
  await page.waitForFunction((text) => {
    const paper = document.querySelector('.hamster-reader__epub-container')
    const chapter = paper
      ?.querySelector('foliate-view')
      ?.renderer?.getContents()[0]
    return (
      paper?.dataset.canNext === 'true' &&
      chapter?.doc.querySelector('p')?.textContent === text
    )
  }, text)
  const points = await paper.evaluate((paper) => {
    const renderer = paper.querySelector('foliate-view').renderer
    const { doc, index, overlayer } = renderer.getContents()[0]
    const frame = doc.defaultView.frameElement.getBoundingClientRect()
    const rect = paper.getBoundingClientRect()
    const range = doc.createRange()
    range.selectNodeContents(doc.querySelector('p'))
    const box = range.getBoundingClientRect()
    const x = Math.round(box.left + box.width / 2)
    const y = Math.round(box.top + box.height / 2)
    const blankY = Math.round(rect.top + rect.height / 2 - frame.top)
    return {
      index,
      page: renderer.page,
      hit: overlayer.hitTest({ x, y })[0],
      blankHit: overlayer.hitTest({ x, y: blankY })[0],
      text: { x: frame.left + x, y: frame.top + y },
      blank: { x: frame.left + x, y: frame.top + blankY },
      nextZoneStart: rect.left + (rect.width * 2) / 3,
      middleTop: rect.top + rect.height / 4,
      middleBottom: rect.bottom - rect.height / 4
    }
  })
  assert.equal(points.hit, `epub-range:${points.index}:saved`)
  assert.equal(points.blankHit, undefined)
  assert(points.text.x >= points.nextZoneStart)
  assert(
    points.text.y >= points.middleTop && points.text.y < points.middleBottom
  )
  if (target === 'blank') {
    await page.touchscreen.tap(points.blank.x, points.blank.y)
    await page.waitForFunction(({ index, page }) => {
      const renderer = document.querySelector('foliate-view')?.renderer
      const chapter = renderer?.getContents()[0]
      return chapter && (chapter.index > index || renderer.page > page)
    }, points)
  } else {
    await page.touchscreen.tap(points.text.x, points.text.y)
    await page
      .getByRole('toolbar', { name: '高亮操作' })
      .waitFor({ state: 'visible' })
    const position = await paper.evaluate((paper) => {
      const renderer = paper.querySelector('foliate-view').renderer
      return { index: renderer.getContents()[0].index, page: renderer.page }
    })
    assert.deepEqual(position, { index: points.index, page: points.page })
    assert.equal(await paper.getAttribute('aria-busy'), 'false')
  }
  const calls = await dragCalls.jsonValue()
  assert.deepEqual(
    calls,
    { legacy: 0, handoff: 0 },
    `Drag callbacks for ${mode} ${target} tap`
  )
  assert.deepEqual(errors, [])
  const outcome =
    target === 'blank'
      ? 'tapping blank EPUB space turns the page'
      : 'tapping a saved EPUB highlight opens its menu without turning the page'
  console.log(
    `PASS: ${outcome} (${mode}, drag callbacks: legacy=${calls.legacy}, handoff=${calls.handoff})`
  )
  await page.close()
}

try {
  await server.listen()
  const base = `http://127.0.0.1:${server.httpServer.address().port}`
  const html = (await (await fetch(base)).text()).replace(
    '/demo/main.tsx',
    `/${harness}`
  )
  browser = await chromium.launch()
  console.log(`Chromium ${browser.version()}`)
  for (const mode of ['legacy', 'handoff']) {
    await checkTap(base, html, mode, 'highlight')
    await checkTap(base, html, mode, 'blank')
  }
} finally {
  await browser?.close()
  await server.close()
}
