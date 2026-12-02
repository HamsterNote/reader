import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import {
  copyFile,
  cp,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import react from '@vitejs/plugin-react'
import { PDFDocument, StandardFonts } from 'pdf-lib'
import { chromium } from 'playwright'
import { expect } from 'playwright/test'
import { createServer } from 'vite'

const root = resolve(import.meta.dirname, '..')
const packaged = process.argv.includes('--packaged')
const desktopOnly = process.argv.includes('--desktop-only')
const evidenceDir = process.env.READER_OCR_EVIDENCE_DIR
const fixturePath = resolve(root, 'test/fixtures/pdf/native-ocr-scan.pdf')
const fixture = JSON.parse(
  await readFile(
    resolve(root, 'test/fixtures/pdf/native-ocr-scan.json'),
    'utf8'
  )
)
assert.equal(
  createHash('sha256')
    .update(await readFile(fixturePath))
    .digest('hex'),
  fixture.sha256
)
const texts = fixture.lines.map(
  ({ text, rect: [left, top, right, bottom] }, index) => ({
    id: `line-${index}`,
    content: text,
    polygon: [
      [left, top],
      [right, top],
      [right, bottom],
      [left, bottom]
    ]
  })
)
const server = await createServer({
  configFile: false,
  root,
  plugins: [react()],
  resolve: {
    alias: {
      '@hamster-note/reader': resolve(root, 'src/index.ts'),
      '@hamster-note/image-parser': resolve(
        root,
        'test/browser/native-ocr-parser.ts'
      )
    }
  },
  optimizeDeps: {
    entries: ['test/browser/native-ocr.html', 'webview/index.html']
  },
  server: {
    host: '127.0.0.1',
    port: 0,
    watch: {
      ignored: [
        '**/webview-dist/**',
        '**/app/android/**',
        '**/app/modules/**/build/**'
      ]
    }
  }
})

async function verifySelection(page) {
  const layer = page.getByTestId('pdf-ocr-page-1')
  await expect(layer).toBeVisible({ timeout: 30_000 })
  const sheet = page.locator('.pdfViewer .page').filter({ has: layer })
  await expect(sheet.locator('canvas').first()).toBeVisible({ timeout: 30_000 })
  await expect(layer.locator('[data-selection-start-offset]')).toHaveCount(3)
  for (const {
    text,
    rect: [left, top, right, bottom]
  } of fixture.lines) {
    const line = layer.getByText(text, { exact: true })
    const measured = await line.evaluate((node) => {
      const overlay = node.closest('[data-testid="pdf-ocr-page-1"]')
      const sheetBox = overlay.getBoundingClientRect()
      const box = node.getBoundingClientRect()
      const y = box.top + box.height / 2
      return {
        x: (box.left + box.width / 2 - sheetBox.left) / sheetBox.width,
        y: (y - sheetBox.top) / sheetBox.height,
        points: [box.left + 1, box.right - 1, y]
      }
    })
    assert(measured.x >= left && measured.x <= right, `${text} x=${measured.x}`)
    assert(measured.y >= top && measured.y <= bottom, `${text} y=${measured.y}`)
    const [from, to, y] = measured.points
    await page.mouse.move(from, y)
    await page.mouse.down()
    await page.mouse.move(to, y, { steps: 12 })
    await page.mouse.up()
    await expect
      .poll(() => page.evaluate(() => getSelection().toString().trim()))
      .toBe(text)
  }
  const blankHit = await layer.evaluate((node, [x, y]) => {
    const rect = node.getBoundingClientRect()
    return Boolean(
      document
        .elementFromPoint(
          rect.left + x * rect.width,
          rect.top + y * rect.height
        )
        ?.closest(
          '[data-testid="pdf-ocr-page-1"] [data-selection-start-offset]'
        )
    )
  }, fixture.blank)
  assert.equal(blankHit, false)
}

async function measureDesktopOcr(page) {
  const line = page.getByTestId('pdf-ocr-page-1').getByText('OCR TEST 123')
  await expect(line).toBeVisible()
  const geometry = await line.evaluate(async (node) => {
    const { pdfCaretAtPoint } = await import('/src/pdf/pdfTouchSelection.ts')
    const root = node.closest('.hamster-reader__pdf-viewer-container')
    const box = node.getBoundingClientRect()
    const style = getComputedStyle(node)
    const matrix = new DOMMatrix(style.transform)
    const hitAt = (x) => {
      const y = box.top + box.height / 2
      return {
        dom: document.elementFromPoint(x, y)?.closest('[data-ocr]') === node,
        managed: pdfCaretAtPoint(root, x, y)?.startContainer.textContent ?? null
      }
    }
    return {
      width: style.width,
      scaleX: matrix.a,
      userSelect: style.userSelect,
      rect: box.toJSON(),
      center: hitAt(box.left + box.width / 2),
      justPastRight: hitAt(box.right + 2)
    }
  })
  assert.notEqual(geometry.scaleX, 1)
  assert.deepEqual(geometry.center, { dom: true, managed: null })
  assert.deepEqual(geometry.justPastRight, { dom: false, managed: null })
  const { left, right, top, height } = geometry.rect
  await page.mouse.move(left + 1, top + height / 2)
  await page.mouse.down()
  await page.mouse.move(right - 1, top + height / 2, { steps: 12 })
  await page.mouse.up()
  const mouseSelection = await page.evaluate(() => getSelection().toString())
  assert(mouseSelection.length > 0)
  console.log(
    `DESKTOP_OCR_GEOMETRY ${JSON.stringify({ ...geometry, mouseSelection })}`
  )
}

async function measureVisionCache(page, nativeOcr) {
  const layer = page.getByTestId('pdf-ocr-page-1')
  await expect(layer).toBeVisible({ timeout: 30_000 })
  assert.equal(
    await layer.evaluate((node) =>
      node.classList.contains('hamster-reader__pdf-ocr-text-layer')
    ),
    nativeOcr
  )
  const spans = layer.locator('[data-ocr]')
  await expect(spans).toHaveCount(fixture.lines.length)
  const geometry = await spans.evaluateAll((nodes, lines) => {
    const layer = nodes[0].closest('[data-testid="pdf-ocr-page-1"]')
    const page = layer.getBoundingClientRect()
    const round = (value) => Number(value.toFixed(3))
    return nodes.map((node) => {
      const text = node.textContent
      const {
        rect: [left, top, right, bottom]
      } = lines.find((line) => line.text === text)
      const box = node.getBoundingClientRect()
      const hit =
        document
          .elementFromPoint(
            page.left + ((left + right) / 2) * page.width,
            page.top + ((top + bottom) / 2) * page.height
          )
          ?.closest('[data-ocr]') === node
      return {
        text,
        x: round(box.left - page.left),
        y: round(box.top - page.top),
        width: round(box.width),
        height: round(box.height),
        hit
      }
    })
  }, fixture.lines)
  const state = await page.evaluate(() => ({
    nativeRequests: window.ocrTest.messages.filter(
      ({ type }) => type === 'ocr-request'
    ).length,
    paddle: document.body.getAttribute('data-ocr-parser')
  }))
  console.log(
    `VISION_CACHE_GEOMETRY ${JSON.stringify({ nativeOcr, geometry, ...state })}`
  )
  assert.deepEqual(state, { nativeRequests: 0, paddle: null })
  return geometry
}

async function verifyVisionCacheWithoutNativeOcr(page) {
  const native = await measureVisionCache(page, true)
  await page.evaluate(() => sessionStorage.setItem('ocr-without-native', '1'))
  await page.reload()
  const fallback = await measureVisionCache(page, false)
  const positions = (geometry) =>
    geometry.map(({ text, x, y, height }) => [text, x, y, height])
  assert.deepEqual(positions(fallback), positions(native))
  assert(native.every(({ hit }) => hit))
  assert(fallback.every(({ hit }) => hit))
  await page.evaluate(() => sessionStorage.removeItem('ocr-without-native'))
  console.log(
    'PASS saved Vision cache retains position and hits without native OCR capability'
  )
}

async function mixedOcrFixture() {
  const pdf = await PDFDocument.load(await readFile(fixturePath))
  const font = await pdf.embedFont(StandardFonts.Helvetica)
  pdf.getPage(0).drawText('PAGE47', { x: 220, y: 48, size: 14, font })
  return pdf.save()
}

function touch(cdp, type, point) {
  return cdp.send('Input.dispatchTouchEvent', {
    type,
    touchPoints: point ? [point] : []
  })
}

function glyphPoint(line, index) {
  return line.evaluate((span, index) => {
    const range = document.createRange()
    range.setStart(span.firstChild, index)
    range.setEnd(span.firstChild, index + 1)
    const glyph = range.getBoundingClientRect()
    const box = span.getBoundingClientRect()
    const x = glyph.left + glyph.width / 2
    const y =
      (Math.max(glyph.top, box.top) + Math.min(glyph.bottom, box.bottom)) / 2
    return { x, y }
  }, index)
}

async function longPress(cdp, page, point) {
  await touch(cdp, 'touchStart', point)
  await page.waitForTimeout(600)
  await touch(cdp, 'touchEnd')
}

async function verifyDragLens(page, cdp, target, expected, excluded, evidence) {
  const handle = await page
    .getByRole('button', { name: '拖动以调整选区终点' })
    .boundingBox()
  assert(handle)
  await touch(cdp, 'touchStart', {
    x: handle.x + handle.width / 2,
    y: handle.y + handle.height / 2
  })
  await touch(cdp, 'touchMove', target)
  const lens = page.getByTestId('range-magnifier')
  await expect(lens).toBeVisible()
  const copiedLine = lens.getByText(expected, { exact: true })
  await expect(copiedLine).toBeVisible()
  await expect(copiedLine).toHaveCSS('color', 'rgb(17, 17, 17)')
  await expect(lens).not.toContainText(excluded)
  console.log(
    `MIXED_PDF_LENS ${JSON.stringify({
      expected,
      excluded,
      lensText: await lens.textContent(),
      color: await copiedLine.evaluate((span) => getComputedStyle(span).color)
    })}`
  )
  if (evidenceDir) {
    await mkdir(evidenceDir, { recursive: true })
    await page.screenshot({ path: resolve(evidenceDir, evidence) })
  }
  await touch(cdp, 'touchCancel')
  await expect(lens).toBeHidden()
}

async function verifyVisionTouchHighlight(page) {
  const line = page.getByTestId('pdf-ocr-page-1').getByText('OCR TEST 123')
  const point = await line.evaluate((node) => {
    const range = document.createRange()
    range.setStart(node.firstChild, 1)
    range.setEnd(node.firstChild, 2)
    const glyph = range.getBoundingClientRect()
    const span = node.getBoundingClientRect()
    const x = glyph.left + glyph.width / 2
    const y =
      (Math.max(glyph.top, span.top) + Math.min(glyph.bottom, span.bottom)) / 2
    return {
      x,
      y,
      hit: document.elementFromPoint(x, y)?.closest('[data-ocr]')?.textContent
    }
  })
  assert.equal(point.hit, 'OCR TEST 123')
  const cdp = await page.context().newCDPSession(page)
  await longPress(cdp, page, { x: point.x, y: point.y })
  const toolbar = page.getByRole('toolbar', { name: '选区操作' })
  const state = await line.evaluate((node) => ({
    nativeRangeCount: getSelection().rangeCount,
    userSelect: getComputedStyle(node).userSelect,
    toolbar: Boolean(document.querySelector('[aria-label="选区操作"]'))
  }))
  console.log(
    `Vision OCR after touch long press ${JSON.stringify({ hit: point.hit, ...state })}`
  )
  await expect(toolbar).toBeVisible({ timeout: 3000 })
  assert.equal(state.userSelect, 'none')
  assert.equal(state.nativeRangeCount, 0)
  await expect(page.locator('[data-range-handle-circle]')).toHaveCount(2)
  await expect(
    page.locator('.hamster-reader__pdf-selection-preview path')
  ).toBeVisible()
  await verifyDragLens(
    page,
    cdp,
    await glyphPoint(line, 5),
    'OCR TEST 123',
    'PAGE47',
    'ocr-body.png'
  )
  await toolbar.getByRole('button', { name: '高亮', exact: true }).tap()
  await expect(page.getByRole('toolbar', { name: '高亮操作' })).toBeVisible()
  await expect
    .poll(() =>
      page.evaluate(() =>
        JSON.parse(
          sessionStorage.getItem('ocr-confirmed')
        ).data.annotations?.ranges?.map(({ text }) => text)
      )
    )
    .toEqual(['OCR'])
  const savedRange = await page.evaluate(() => {
    const { text, start, end, rectsBySelectionId } = JSON.parse(
      sessionStorage.getItem('ocr-confirmed')
    ).data.annotations.ranges[0]
    return { text, start, end, rectCount: rectsBySelectionId['page-1']?.length }
  })
  assert.equal(savedRange.start.selectionId, 'page-1')
  assert.equal(savedRange.end.selectionId, 'page-1')
  assert.equal(savedRange.end.offset - savedRange.start.offset, 3)
  assert(savedRange.rectCount > 0)
  console.log(`Saved Vision OCR highlight ${JSON.stringify(savedRange)}`)
  await page.reload()
  await expect(
    page.locator('.hamster-reader__pdf-highlight-rect path')
  ).toBeVisible({ timeout: 30_000 })
  const pageNumber = page
    .locator('.pdfViewer .page')
    .first()
    .locator('.textLayer')
    .getByText('PAGE47', { exact: true })
  await expect(pageNumber).toBeVisible()
  await longPress(cdp, page, await glyphPoint(pageNumber, 2))
  await verifyDragLens(
    page,
    cdp,
    await glyphPoint(pageNumber, 4),
    'PAGE47',
    'OCR TEST 123',
    'official-page-number.png'
  )
  console.log(
    'PASS simulated iOS Vision touch long press, OCR text magnifier during handle drag, persisted OCR highlight restored after reload'
  )
}

let browser
let staged

async function verifyHostedCases(origin, errors) {
  const sourceUrl = `${origin}/webview/`
  const mixedPdf = await mixedOcrFixture()
  let webviewUrl = sourceUrl
  if (packaged) {
    staged = await mkdtemp(resolve(tmpdir(), 'reader-ocr-browser-'))
    const dist = resolve(root, 'webview-dist')
    const manifest = JSON.parse(
      await readFile(resolve(dist, 'asset-manifest.json'), 'utf8')
    )
    const session = resolve(
      staged,
      'reader-sessions',
      'ocr-fixture',
      manifest.buildId
    )
    await cp(dist, session, { recursive: true })
    await copyFile(fixturePath, resolve(session, 'native-ocr-scan.pdf'))
    await writeFile(resolve(session, 'mixed-ocr-scan.pdf'), mixedPdf)
    webviewUrl = pathToFileURL(resolve(session, 'index.html')).href
    console.log(
      `Packaged file entry, build ${manifest.buildId}, Chromium offline`
    )
  }
  const host = { sourceUrl, webviewUrl, mixedPdf, errors }
  await verifyWebviewHost('mlkit-chinese-bundled', host)
  await verifyWebviewHost('vision', host)
  await verifyWebviewHost(null, host)
}

async function verifyWebviewHost(
  engine,
  { sourceUrl, webviewUrl, mixedPdf, errors }
) {
  const android = engine === 'mlkit-chinese-bundled'
  const webview = await browser.newPage({
    viewport: { width: 920, height: 900 },
    hasTouch: engine === 'vision'
  })
  if (packaged && engine) await webview.context().setOffline(true)
  webview.on('pageerror', (error) => errors.push(error.message))
  await webview.route('**/webview/native-ocr-scan.pdf', (route) =>
    route.fulfill({
      path: fixturePath,
      contentType: 'application/pdf'
    })
  )
  await webview.route('**/webview/mixed-ocr-scan.pdf', (route) =>
    route.fulfill({
      body: Buffer.from(mixedPdf),
      contentType: 'application/pdf'
    })
  )
  await webview.route('**/webview/pdfjs/pdf.worker.min.mjs', (route) =>
    route.fulfill({
      path: resolve(root, 'node_modules/pdfjs-dist/build/pdf.worker.min.mjs'),
      contentType: 'text/javascript'
    })
  )
  await webview.addInitScript(
    ({ texts, engine, android }) => {
      const sessionId = 'ocr-browser-session'
      const sourceToken = 'ocr-browser-token'
      let hostCounter = 0
      const send = (type, payload, requestId = `host-${++hostCounter}`) => {
        // RN WebView dispatches on document on Android and on window on iOS.
        const target = android ? document : window
        target.dispatchEvent(
          new MessageEvent('message', {
            data: JSON.stringify({
              version: 1,
              sessionId,
              requestId,
              type,
              payload
            })
          })
        )
      }
      window.ocrTest = { send, messages: [], confirmed: null }
      function openSession(payload) {
        if (
          payload.ocrProtocol !== 1 ||
          JSON.stringify(payload.ocrEngines) !==
            JSON.stringify(['mlkit-chinese-bundled', 'vision'])
        )
          throw new Error('OCR capability absent')
        const confirmed = JSON.parse(
          sessionStorage.getItem('ocr-confirmed') ?? 'null'
        )
        send('open', {
          document: {
            fileId: 'ocr-fixture',
            format: 'pdf',
            fileUrl:
              engine === 'vision' ? 'mixed-ocr-scan.pdf' : 'native-ocr-scan.pdf'
          },
          ocrProtocol: 1,
          ocr: confirmed ? { enabled: true, pages: [1] } : false,
          ...(engine && !sessionStorage.getItem('ocr-without-native')
            ? {
                nativeOcr: {
                  protocol: 1,
                  locale: 'multilingual',
                  // Exercise the legacy Android capability as well.
                  ...(android ? {} : { engine })
                }
              }
            : {})
        })
        send(
          'restore',
          confirmed ?? { revision: 0, data: null, progress: null }
        )
      }

      function sendOcrResponse({ payload, requestId }) {
        if (!engine) throw new Error('OCR request without a provider')
        const { mimeType, locale, chunkCount, chunkIndex, imageBase64 } =
          payload
        if (
          mimeType !== 'image/png' ||
          locale !== 'multilingual' ||
          chunkCount !== 1 ||
          chunkIndex !== 0 ||
          !imageBase64.startsWith('iVBOR')
        )
          throw new Error('Incorrect OCR PNG payload')
        send('ocr-response', { ok: true, engine, locale, texts }, requestId)
      }

      window.ReactNativeWebView = {
        postMessage(raw) {
          const message = JSON.parse(raw)
          window.ocrTest.messages.push(message)
          if (
            message.sourceToken !== sourceToken ||
            message.sessionId !== sessionId
          )
            throw new Error('Incorrect OCR bridge envelope')
          if (message.type === 'ready') {
            openSession(message.payload)
          } else if (message.type === 'ocr-request') {
            sendOcrResponse(message)
          } else if (message.type === 'change') {
            const { data, revision } = message.payload
            if (data?.readerData?.ocrTexts?.[1]?.length === 3)
              sessionStorage.setItem(
                'ocr-confirmed',
                JSON.stringify({ data, revision, progress: null })
              )
            send('ack', { revision, requestId: message.requestId })
          }
        }
      }
      window.ocrTest.injectHost = () => {
        window.__READER_HOST__ = { sessionId, sourceToken }
        window.dispatchEvent(new Event('reader-host-ready'))
      }
      if (!android) window.ocrTest.injectHost()
    },
    { texts, engine, android }
  )
  // RN WebView runs injectedJavaScript onPageFinished, after the bundle.
  async function injectAfterLoad() {
    assert.deepEqual(
      await webview.evaluate(() => ({
        bootstrap: window.__READER_HOST__,
        messages: window.ocrTest.messages.length
      })),
      { bootstrap: undefined, messages: 0 }
    )
    await webview.evaluate(() => {
      window.ocrTest.injectHost()
      window.ocrTest.injectHost()
    })
    assert.equal(
      await webview.evaluate(
        () =>
          window.ocrTest.messages.filter(({ type }) => type === 'ready').length
      ),
      1
    )
  }
  await webview.goto(engine ? webviewUrl : sourceUrl)
  if (android) await injectAfterLoad()
  else
    await webview.waitForFunction(
      () =>
        window.ocrTest.messages.filter(({ type }) => type === 'ready')
          .length === 1
    )
  await expect(webview.locator('.pdfViewer canvas').first()).toBeVisible({
    timeout: 30_000
  })
  await expect(webview.getByTestId('pdf-ocr-page-1')).toHaveCount(0)
  await webview.evaluate(() =>
    window.ocrTest.send('ocr-config', { ocr: { enabled: true, pages: [1] } })
  )
  if (engine) await verifySelection(webview)
  const countRequests = () =>
    webview.evaluate(
      () =>
        window.ocrTest.messages.filter(({ type }) => type === 'ocr-request')
          .length
    )
  if (!engine) {
    await expect(webview.locator('body')).toHaveAttribute(
      'data-ocr-parser',
      'ImageParser.encode'
    )
    assert.equal(await countRequests(), 0)
    await webview.close()
    console.log(
      'PASS simulated iOS PDF WebView without native capability uses ImageParser.encode and sends no native OCR requests'
    )
    return
  }
  await expect
    .poll(() =>
      webview.evaluate(() => {
        return window.ocrTest.messages
          .filter(({ type }) => type === 'ocr-event')
          .map(({ payload }) => [
            payload.kind,
            payload.pageNumber,
            payload.texts.length
          ])
      })
    )
    .toEqual([['texts', 1, 3]])
  assert.equal(
    await webview.locator('body').getAttribute('data-ocr-parser'),
    null
  )
  await webview.waitForFunction(
    () => sessionStorage.getItem('ocr-confirmed') !== null
  )
  assert.equal(await countRequests(), 1)
  if (!android) {
    const saved = await webview.evaluate(
      () =>
        JSON.parse(sessionStorage.getItem('ocr-confirmed')).data.readerData
          .ocrTexts[1]
    )
    assert.deepEqual(
      saved.map(({ ocrNormalized, polygon }) => [ocrNormalized, polygon]),
      texts.map(({ polygon }) => [true, polygon])
    )
  }
  await webview.reload()
  if (android) await injectAfterLoad()
  await verifySelection(webview)
  assert.equal(await countRequests(), 0)
  if (!android) {
    await verifyVisionCacheWithoutNativeOcr(webview)
    // Native PDF writes the same normalized polygons without the WebView marker.
    await webview.evaluate(() => {
      const saved = JSON.parse(sessionStorage.getItem('ocr-confirmed'))
      for (const block of saved.data.readerData.ocrTexts[1])
        delete block.ocrNormalized
      sessionStorage.setItem('ocr-confirmed', JSON.stringify(saved))
    })
    await webview.reload()
    await verifySelection(webview)
    assert.equal(await countRequests(), 0)
    await verifyVisionTouchHighlight(webview)
  }
  await webview.close()
  console.log(
    android
      ? 'PASS simulated Android post-load bootstrap, one ready per document, PNG bridge, coordinates, selection, page-1 event, ACK and reopen without recognition'
      : 'PASS simulated iOS early bootstrap, Vision PNG bridge, coordinates, selection, page-1 event, ACK and reopen with WebView and native PDF coordinate caches'
  )
}

try {
  await server.listen()
  const origin = `http://127.0.0.1:${server.httpServer.address().port}`
  browser = await chromium.launch({
    headless: true,
    args: [
      '--no-sandbox',
      ...(packaged ? ['--allow-file-access-from-files'] : [])
    ]
  })
  console.log(
    `Chromium ${browser.version()}, scan PDF SHA-256 ${fixture.sha256}`
  )

  const desktop = await browser.newPage({
    viewport: { width: 920, height: 900 }
  })
  const errors = []
  desktop.on('pageerror', (error) => errors.push(error.message))
  await desktop.goto(`${origin}/test/browser/native-ocr.html`)
  await expect(desktop.locator('body')).toHaveAttribute(
    'data-pdf-text',
    '[[],[],["Text layer control"]]'
  )
  await expect(desktop.locator('body')).toHaveAttribute(
    'data-ocr-parser',
    'ImageParser.encode',
    { timeout: 30_000 }
  )
  await measureDesktopOcr(desktop)
  assert.equal(
    await desktop.evaluate(() => window.ReactNativeWebView),
    undefined
  )
  console.log(
    'PASS desktop ImageParser.encode fallback, raster/text-layer controls, and default OCR hit geometry'
  )
  await desktop.close()

  if (!desktopOnly) await verifyHostedCases(origin, errors)
  assert.deepEqual(errors, [])
} finally {
  await browser?.close()
  await server.close()
  if (staged) await rm(staged, { recursive: true, force: true })
}
