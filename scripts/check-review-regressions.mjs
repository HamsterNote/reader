import assert from 'node:assert/strict'
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { createServer } from 'vite'
import { chromium } from 'playwright'
import { PDFDocument } from 'pdf-lib'
import JSZip from 'jszip'

const repo = resolve(import.meta.dirname, '..')
const output = resolve(
  process.env.READER_BROWSER_OUTPUT ?? resolve(repo, '../ham91-review-browser')
)
await mkdir(output, { recursive: true })
const server = await createServer({
  root: repo,
  cacheDir: 'node_modules/.vite-review-regressions',
  optimizeDeps: { entries: ['test/browser/review-regressions.tsx'] },
  server: {
    host: '127.0.0.1',
    port: 0,
    fs: { allow: [repo, await realpath(resolve(repo, 'node_modules'))] }
  }
})
await server.listen()
const base = `http://127.0.0.1:${server.httpServer.address().port}`
const browser = await chromium.launch({ headless: true })
const report = { chromium: browser.version(), cases: [] }
const componentCase = process.env.READER_COMPONENT_CASE
async function open(page, format, bytes, props = {}) {
  await page.evaluate(
    ({ format, bytes, props }) =>
      window.readerRegression.open(format, bytes, props),
    { format, bytes: [...bytes], props }
  )
  await page.locator(`[data-engine=${format}]`).waitFor()
}
async function update(page, props) {
  await page.evaluate((props) => window.readerRegression.update(props), props)
}
async function pdfVisible(page) {
  return page
    .locator('.pdfViewer .page')
    .evaluateAll((pages) =>
      pages.flatMap((page, index) =>
        page.getBoundingClientRect().width ? [index + 1] : []
      )
    )
}
async function selectText(page, selector, start, end) {
  await page
    .locator(selector)
    .first()
    .evaluate(
      (span, { start, end }) => {
        const range = document.createRange()
        range.setStart(span.firstChild, start)
        range.setEnd(span.firstChild, end)
        const selection = document.getSelection()
        selection.removeAllRanges()
        selection.addRange(range)
        document.dispatchEvent(new Event('selectionchange'))
        span.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }))
      },
      { start, end }
    )
}
async function confirm(page) {
  await page.waitForFunction(() => window.readerRegression.selection.current)
  await page.evaluate(() =>
    window.readerRegression.selection.current.highlight()
  )
  await page.waitForFunction(
    () => window.readerRegression.state.ranges.length > 0
  )
  return page.evaluate(() => window.readerRegression.state.ranges.at(-1))
}

async function checkDeletion(page, pdf) {
  const { ranges } = JSON.parse(
    await readFile(
      resolve(repo, 'test/compat/fixtures/highlights/pdf-two-column.v4.json')
    )
  )
  await page.evaluate(
    ({ bytes, ranges }) =>
      window.readerRegression.openDeletionCases(bytes, ranges),
    { bytes: [...pdf], ranges }
  )
  await page.getByRole('button', { name: '目录', exact: true }).click()
  const sidebar = page.getByTestId('page-browser')
  const close = sidebar.getByRole('button', { name: '关闭页面浏览' })
  await close.waitFor()
  assert(await close.evaluate((button) => button === document.activeElement))
  const surface = () =>
    sidebar.evaluate((nav) => getComputedStyle(nav).backgroundColor)
  const lightSurface = await surface()
  await update(page, { darkMode: true, themeColor: '#1c5aa0' })
  assert.notEqual(await surface(), lightSurface)
  const theme = await page.getByTestId('reader-root').evaluate((root) => {
    const style = getComputedStyle(root)
    return [
      root.dataset.mode,
      style.getPropertyValue('--hamster-reader-theme-color').trim()
    ]
  })
  assert.deepEqual(theme, ['dark', '#1c5aa0'])
  await update(page, { darkMode: false })
  assert.equal(await surface(), lightSurface)
  for (const { tab, title, target, other, key, deleted } of [
    {
      tab: '书签',
      title: '删除书签？',
      target: 'First bookmark',
      other: 'Second bookmark',
      key: 'bookmarks',
      deleted: 'First bookmark'
    },
    {
      tab: '高亮',
      title: '删除高亮？',
      target: ranges[0].text,
      other: ranges[1].text,
      key: 'ranges',
      deleted: ranges[0].id
    }
  ]) {
    await sidebar.getByRole('tab', { name: tab, exact: true }).click()
    const row = sidebar.getByRole('button', {
      name: `跳转到${tab}：${target}`,
      exact: true
    })
    const survivor = sidebar.getByRole('button', {
      name: `跳转到${tab}：${other}`,
      exact: true
    })
    const remove = sidebar.getByRole('button', {
      name: `删除${tab}：${target}`,
      exact: true
    })
    const dialog = page.getByRole('dialog', { name: title })
    await remove.click()
    await dialog
      .getByText(`删除“${target}”${tab}后无法恢复。`, { exact: true })
      .waitFor()
    await dialog.getByRole('button', { name: '取消', exact: true }).click()
    await dialog.waitFor({ state: 'hidden' })
    assert(await row.isVisible())
    assert(await survivor.isVisible())
    assert.deepEqual(
      await page.evaluate((key) => window.readerRegression.deletions[key], key),
      []
    )
    await remove.click()
    await dialog.getByRole('button', { name: '删除', exact: true }).click()
    await dialog.waitFor({ state: 'hidden' })
    await row.waitFor({ state: 'detached' })
    assert(await survivor.isVisible())
    assert.deepEqual(
      await page.evaluate((key) => window.readerRegression.deletions[key], key),
      [deleted]
    )
  }
}

async function createScanFixture(page) {
  const png = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 400
    canvas.height = 300
    const context = canvas.getContext('2d')
    context.fillStyle = 'white'
    context.fillRect(0, 0, 400, 300)
    context.fillStyle = 'black'
    context.font = '20px sans-serif'
    context.fillText('Scanned text', 20, 36)
    return canvas.toDataURL('image/png')
  })
  const scan = await PDFDocument.create()
  const image = await scan.embedPng(png)
  for (let index = 0; index < 2; index++)
    scan
      .addPage([400, 300])
      .drawImage(image, { x: 0, y: 0, width: 400, height: 300 })
  return { scan, png }
}

async function checkLoading(page, scan, png) {
  await page.evaluate(
    ({ bytes, png }) => window.readerRegression.openLayoutLoading(bytes, png),
    { bytes: [...scan], png }
  )
  const loading = page.getByTestId('intermediate-page-ocr-loading-1')
  await loading.getByText('OCR 识别中…', { exact: true }).waitFor()
  assert.equal(
    await page.getByTestId('intermediate-page-ocr-loading-2').count(),
    0
  )
  await page.waitForFunction(
    () => window.readerRegression.state.ocrPages.length === 0
  )
  await page.evaluate(() => window.readerRegression.finishOcr())
  await loading.waitFor({ state: 'detached' })
  await page.locator('[data-text-id="ocr-1-word"]').waitFor()
  assert.deepEqual(
    await page.evaluate(() => window.readerRegression.state.ocrPages),
    [1]
  )

  await page.evaluate(
    (png) => window.readerRegression.openProgressLoading(png),
    png
  )
  const slider = page.getByRole('slider', { name: '版面阅读进度' })
  const box = await slider.boundingBox()
  await page.mouse.move(box.x + box.width / 2, box.y + box.height * 0.9)
  await page.mouse.down()
  const spinner = slider.locator('.hn-loading--small')
  await spinner.waitFor()
  await page.evaluate(() => window.readerRegression.finishPreview())
  const image = slider.getByTestId('reading-progress-preview-2')
  await image.waitFor()
  await image.evaluate((element) => element.decode())
  await spinner.waitFor({ state: 'detached' })
  await page.mouse.up()
}

async function checkSpineNavigation(page, epub, label, result) {
  const zip = await JSZip.loadAsync(epub)
  const opfFile = zip.file(/\.opf$/)[0]
  const opf = await page.evaluate(
    (xml) => {
      const doc = new DOMParser().parseFromString(xml, 'application/xml')
      const spine = doc.getElementsByTagNameNS('*', 'spine')[0]
      const nav = doc.createElementNS(spine.namespaceURI, 'itemref')
      nav.setAttribute('idref', 'nav')
      const chapter = [...spine.children].find(
        (item) => item.getAttribute('idref') === 'chapter2'
      )
      if (!chapter) throw new Error('Missing chapter2 fixture')
      spine.insertBefore(nav, chapter)
      return new XMLSerializer().serializeToString(doc)
    },
    await opfFile.async('string')
  )
  zip.file(opfFile.name, opf)
  await open(page, 'epub', await zip.generateAsync({ type: 'uint8array' }), {
    pageRange: { start: 2, end: 3 }
  })
  await page.waitForFunction(
    () =>
      document.querySelector('foliate-view')?.renderer?.getContents()[0]
        ?.index === 1
  )
  await page.evaluate(async () => {
    await document.querySelector('foliate-view').renderer.next()
  })
  await page.waitForFunction(
    () =>
      document.querySelector('foliate-view')?.renderer?.getContents()[0]
        ?.index === 3
  )
  await page.evaluate(async () => {
    await document.querySelector('foliate-view').renderer.prev()
  })
  await page.waitForFunction(
    () =>
      document.querySelector('foliate-view')?.renderer?.getContents()[0]
        ?.index === 1
  )
  await page.evaluate(async () => {
    const view = document.querySelector('foliate-view')
    const doc = view.renderer.getContents()[0].doc
    const link = doc.createElement('a')
    link.href = 'nav.xhtml'
    link.textContent = 'Navigation document'
    doc.body.append(link)
    link.click()
    await new Promise((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(resolve))
    )
    link.remove()
  })
  assert.equal(
    await page.evaluate(
      () =>
        document.querySelector('foliate-view').renderer.getContents()[0].index
    ),
    1
  )
  await update(page, { edgeCropEditing: true })
  await page.evaluate(async () => {
    await document.querySelector('foliate-view').renderer.next()
  })
  await page.waitForFunction(
    () =>
      document.querySelector('foliate-view')?.renderer?.getContents()[0]
        ?.index === 3
  )
  await update(page, {
    pageRange: { start: 2, end: 2 },
    edgeCropEditing: false
  })
  await page.waitForFunction(
    () =>
      document.querySelector('foliate-view')?.renderer?.getContents()[0]
        ?.index === 1
  )
  assert.equal(
    await page.evaluate(
      () => document.querySelector('foliate-view').book.sections[2].linear
    ),
    'no'
  )
  await page.screenshot({
    path: resolve(output, `${label}-spine-nav-excluded.png`)
  })
  await update(page, { pageRange: undefined })
  await page.evaluate(async () => {
    const renderer = document.querySelector('foliate-view').renderer
    renderer.getContents()[0].doc.dispatchEvent(new Event('keydown'))
    await renderer.next()
  })
  await page.waitForFunction(
    () =>
      document.querySelector('foliate-view')?.renderer?.getContents()[0]
        ?.index === 2
  )
  const positionCount = await page.evaluate(
    () => window.readerRegression.state.positions.length
  )
  await update(page, { pageRange: { start: 2, end: 2 } })
  await page.waitForFunction(
    (count) =>
      document.querySelector('foliate-view')?.renderer?.getContents()[0]
        ?.index === 1 && window.readerRegression.state.positions.length > count,
    positionCount
  )
  const positions = await page.evaluate(
    (count) => window.readerRegression.state.positions.slice(count),
    positionCount
  )
  assert(positions.length > 0 && positions.every((number) => number === 2))
  await page.screenshot({
    path: resolve(output, `${label}-spine-nav-range-restored.png`)
  })
  const restoredPositionCount = await page.evaluate(
    () => window.readerRegression.state.positions.length
  )
  await update(page, { data: { hiddenPages: [2] } })
  await page.waitForFunction(
    () => document.querySelector('foliate-view')?.style.visibility === 'hidden'
  )
  assert.equal(
    await page.locator('.hamster-reader__epub-container').isVisible(),
    false
  )
  assert.equal(
    await page.evaluate(() => window.readerRegression.state.positions.length),
    restoredPositionCount
  )
  await update(page, {
    data: { hiddenPages: [] },
    pageRange: { start: 3, end: 3 }
  })
  await page.waitForFunction(
    (count) =>
      document.querySelector('foliate-view')?.renderer?.getContents()[0]
        ?.index === 3 &&
      document.querySelector('foliate-view').style.visibility === '' &&
      window.readerRegression.state.positions.length > count &&
      window.readerRegression.state.positions.at(-1) === 3,
    restoredPositionCount
  )
  result.checks.push(
    'spine navigation document: next/prev skip it, body link rejected, crop edit and single-page range stay bounded; clearing range restores original spine; re-enabling range returns actual section and persisted position callback to page 2; no readable pages hides content without publishing stale progress and recovers on a valid range'
  )
  await checkConcurrentRangeRestore(page, label, result)
}

async function checkConcurrentRangeRestore(page, label, result) {
  await update(page, { pageRange: undefined })
  await page.evaluate(async () => {
    await document.querySelector('foliate-view').renderer.prev()
  })
  await page.waitForFunction(
    () =>
      document.querySelector('foliate-view').renderer.getContents()[0].index ===
      2
  )
  await page.evaluate(() => {
    const view = document.querySelector('foliate-view')
    const earlier = view.book.sections[1]
    const later = view.book.sections[3]
    const originalEarlierLoad = earlier.load.bind(earlier)
    const originalLaterLoad = later.load.bind(later)
    let release
    let earlierRelocated
    let laterRelocated
    const gate = new Promise((resolve) => (release = resolve))
    const earlierFinished = new Promise(
      (resolve) => (earlierRelocated = resolve)
    )
    const laterFinished = new Promise((resolve) => (laterRelocated = resolve))
    const state = { started: false, laterStarted: false }
    const relocated = ({ detail }) => {
      if (detail.index === 1) earlierRelocated()
      if (detail.index === 3) laterRelocated()
    }
    view.renderer.addEventListener('relocate', relocated)
    earlier.load = async () => {
      state.started = true
      await gate
      return originalEarlierLoad()
    }
    later.load = () => {
      state.laterStarted = true
      return originalLaterLoad()
    }
    window.readerRangeRace = {
      state,
      async release() {
        // Concurrent implementations must settle the newer navigation first;
        // a serialized implementation starts it after the older load finishes.
        if (state.laterStarted) await laterFinished
        release()
        await earlierFinished
      },
      cleanup() {
        earlier.load = originalEarlierLoad
        later.load = originalLaterLoad
        view.renderer.removeEventListener('relocate', relocated)
      }
    }
  })
  const positionCount = await page.evaluate(
    () => window.readerRegression.state.positions.length
  )
  await update(page, { pageRange: { start: 2, end: 2 } })
  await page.waitForFunction(() => window.readerRangeRace.state.started)
  await update(page, { pageRange: { start: 3, end: 3 } })
  await page.waitForFunction(
    () =>
      document.querySelector('foliate-view').book.sections[1].linear === 'no'
  )
  await page.evaluate(async () => {
    await new Promise((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(resolve))
    )
    await window.readerRangeRace.release()
  })
  await page.waitForFunction((count) => {
    const view = document.querySelector('foliate-view')
    const contents = view.renderer.getContents()[0]
    return (
      contents.index === 3 &&
      contents.doc.body.textContent.includes('第二章') &&
      view.style.visibility === '' &&
      window.readerRegression.state.positions.length > count &&
      window.readerRegression.state.positions.at(-1) === 3
    )
  }, positionCount)
  assert.equal(await page.locator('foliate-view').isVisible(), true)
  assert(
    await page.evaluate(
      (count) =>
        window.readerRegression.state.positions
          .slice(count)
          .every((number) => number === 3),
      positionCount
    )
  )
  await page.screenshot({
    path: resolve(output, `${label}-range-load-race.png`)
  })
  await page.evaluate(() => window.readerRangeRace.cleanup())
  result.checks.push(
    'delayed original section.load: restoring page 2 from navigation then changing to page 3 keeps final actual section, visible chapter and persisted position on page 3 after the older load completes'
  )
}

async function run(mobile) {
  const label = mobile ? 'mobile' : 'desktop'
  const page = await browser.newPage({
    viewport: mobile
      ? { width: 390, height: 844 }
      : { width: 1280, height: 800 },
    hasTouch: mobile
  })
  const errors = []
  page.setDefaultTimeout(15000)
  page.on('pageerror', (error) => errors.push(error.stack ?? error.message))
  const result = { label, passed: false, checks: [] }
  report.cases.push(result)
  try {
    const html = await server.transformIndexHtml(
      '/review-regressions.html',
      '<html><body style="margin:0"><div id="root"></div><script type="module" src="/test/browser/review-regressions.tsx"></script></body></html>'
    )
    await page.route('**/review-regressions.html', (route) =>
      route.fulfill({ contentType: 'text/html', body: html })
    )
    await page.goto(`${base}/review-regressions.html`)
    await page.waitForFunction(() => window.readerRegression)
    const pdf = await readFile(
      resolve(repo, 'test/compat/fixtures/pdf/two-column.pdf')
    )
    if (componentCase === 'confirm') {
      await checkDeletion(page, pdf)
      assert.deepEqual(errors, [])
      result.checks.push(
        'Bookmark and highlight: cancel keeps both rows and calls 0 times, confirm removes only the target and calls once'
      )
      result.passed = true
      return
    }
    if (componentCase === 'loading') {
      const { scan, png } = await createScanFixture(page)
      await checkLoading(page, await scan.save(), png)
      assert.deepEqual(errors, [])
      result.checks.push(
        'Layout OCR overlay appears only on page 1, then yields to recognized text; progress spinner yields to the decoded page 2 preview'
      )
      result.passed = true
      return
    }
    await open(page, 'pdf', pdf, { pageRange: { start: 2, end: 2 } })
    await page.waitForFunction(
      () => document.querySelectorAll('.pdfViewer .page').length === 2
    )
    await page.locator('.pdfViewer .page').nth(1).waitFor({ state: 'visible' })
    assert.deepEqual(await pdfVisible(page), [2])
    await update(page, { edgeCropEditing: true })
    assert.deepEqual(await pdfVisible(page), [2])
    await update(page, { pageRange: { start: 9, end: 10 } })
    assert.deepEqual(await pdfVisible(page), [])
    await update(page, { pageRange: undefined, edgeCropEditing: false })
    assert.deepEqual(await pdfVisible(page), [1, 2])
    result.checks.push(
      'PDF pageRange, crop editing, empty range, clear range; original page IDs'
    )

    const epub = await readFile(
      resolve(repo, 'test/compat/fixtures/epub/duplicate-text.epub')
    )
    await open(page, 'epub', epub, { pageRange: { start: 2, end: 2 } })
    await page.waitForFunction(
      () =>
        document.querySelector('foliate-view')?.renderer?.getContents()[0]
          ?.index === 1
    )
    await update(page, { edgeCropEditing: true })
    await page.waitForFunction(() =>
      document.querySelector('[data-engine-page="page-2"]')
    )
    assert.equal(await page.locator('[data-engine-page="page-1"]').count(), 0)
    assert.equal(
      await page.evaluate(async () => {
        const view = document.querySelector('foliate-view')
        const event = new CustomEvent('link', {
          cancelable: true,
          detail: { href: 'OPS/chapter3.xhtml' }
        })
        view.dispatchEvent(event)
        await new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(resolve))
        )
        return (
          event.defaultPrevented && view.renderer.getContents()[0]?.index === 1
        )
      }),
      true
    )
    await update(page, { pageRange: { start: 9, end: 10 } })
    await page
      .locator('.hamster-reader__epub-container')
      .waitFor({ state: 'hidden' })
    await update(page, {
      pageRange: { start: 3, end: 3 },
      edgeCropEditing: false
    })
    await page.waitForFunction(
      () =>
        document.querySelector('foliate-view')?.renderer?.getContents()[0]
          ?.index === 2
    )
    result.checks.push(
      'EPUB pageRange, internal link, crop editing, empty range, range update; original chapter IDs'
    )
    await checkSpineNavigation(page, epub, label, result)

    const compat = Buffer.from(
      await readFile(resolve(repo, 'test/compat/fixtures/pdf/ligature.pdf'))
    )
    Buffer.from('<2469>').copy(compat, compat.indexOf(Buffer.from('<FB01>')))
    await open(page, 'pdf', compat)
    await page.locator('.textLayer [data-text-id]').first().waitFor()
    const nativeText = await page
      .locator('.textLayer [data-text-id]')
      .allTextContents()
      .then((texts) => texts.join(''))
    assert.equal(nativeText, '⑩ x')
    await page
      .locator('.textLayer [data-text-id]')
      .filter({ hasText: 'x' })
      .evaluate((span) => {
        const offset = span.textContent.indexOf('x')
        const range = document.createRange()
        range.setStart(span.firstChild, offset)
        range.setEnd(span.firstChild, offset + 1)
        const selection = document.getSelection()
        selection.removeAllRanges()
        selection.addRange(range)
        document.dispatchEvent(new Event('selectionchange'))
      })
    const oldRange = await confirm(page)
    assert.equal(oldRange.text, 'x')
    assert.equal(oldRange.start.offset, 2)
    await update(page, {
      ranges: [JSON.parse(JSON.stringify(oldRange))],
      selectedRangeId: oldRange.id
    })
    await page.evaluate(
      (id) => window.readerRegression.selection.current.scrollToRange(id),
      oldRange.id
    )
    await page.waitForFunction(
      () => document.getSelection()?.toString() === 'x'
    )
    result.checks.push(
      'compatibility character: real PDF text layer preserves legacy x offset 2 and restores highlighter'
    )
    const { scan } = await createScanFixture(page)
    await open(page, 'pdf', await scan.save(), {
      ocr: { enabled: true, pages: [1] }
    })
    const span = page.locator('[data-text-id="ocr-1-word"]')
    await span.waitFor()
    assert.equal(
      await span.evaluate((span) => getComputedStyle(span).color),
      'rgba(0, 0, 0, 0)'
    )
    assert.equal(
      await span.evaluate((span) => {
        const box = span.getBoundingClientRect()
        return (
          document.elementFromPoint(
            box.x + box.width / 2,
            box.y + box.height / 2
          ) === span
        )
      }),
      true
    )
    await selectText(page, '[data-text-id="ocr-1-word"]', 0, 7)
    await page.waitForFunction(
      () => window.readerRegression.state.segments.join('') === 'Scanned'
    )
    const range = await confirm(page)
    assert.equal(range.text, 'Scanned')
    assert.deepEqual(range.start, { selectionId: 'page-1', offset: 0 })
    await update(page, {
      ranges: [JSON.parse(JSON.stringify(range))],
      selectedRangeId: range.id,
      ocrDebug: true
    })
    await page.evaluate(
      (id) => window.readerRegression.selection.current.scrollToRange(id),
      range.id
    )
    await page.waitForFunction(
      () => document.getSelection()?.toString() === 'Scanned'
    )
    assert.equal(
      await span.evaluate((span) => getComputedStyle(span).color),
      'rgba(0, 0, 0, 0.5)'
    )
    const pixels = await page
      .locator('.pdfViewer canvas')
      .first()
      .evaluate((canvas) => {
        const data = canvas
          .getContext('2d')
          .getImageData(0, 0, canvas.width, canvas.height).data
        let ink = 0
        for (let index = 0; index < data.length; index += 4)
          if (data[index] < 180 && data[index + 3]) ink++
        return ink
      })
    assert(pixels > 50)
    const state = await page.evaluate(() => window.readerRegression.state)
    assert.deepEqual(state.ocrPages, [1])
    assert(state.images[0].startsWith('data:image/png;base64,'))
    assert.deepEqual(state.errors, [])
    await page.screenshot({ path: resolve(output, `${label}-ocr.png`) })
    await update(page, { ocr: false })
    await span.waitFor({ state: 'detached' })
    result.checks.push(
      'image-only PDF: real raster input, custom OCR callback, transparent hittable text, legacy selection callbacks, saved range restore, debug, disable; nonblank canvas'
    )
    assert.deepEqual(errors, [])
    result.passed = true
  } catch (error) {
    result.failure = error.stack
    result.errors = errors
    result.debug = await page.locator('.pdfViewer .page').evaluateAll((pages) =>
      pages.map((page) => ({
        html: page.outerHTML.slice(0, 600),
        box: page.getBoundingClientRect().toJSON(),
        parent: page.parentElement.getBoundingClientRect().toJSON()
      }))
    )
    await page.screenshot({ path: resolve(output, `${label}-failed.png`) })
    console.error(label, error)
  } finally {
    await page.close()
  }
}
try {
  await run(false)
  if (!componentCase) await run(true)
} finally {
  await browser.close()
  await server.close()
  await writeFile(
    resolve(output, 'report.json'),
    JSON.stringify(report, null, 2)
  )
}
console.log(JSON.stringify(report, null, 2))
if (report.cases.some((result) => !result.passed)) process.exitCode = 1
