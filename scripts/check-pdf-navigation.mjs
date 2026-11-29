import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { PDFDocument, PDFName, StandardFonts, rgb } from 'pdf-lib'
import { createServer } from 'vite'
import { chromium } from 'playwright'

const repo = resolve(import.meta.dirname, '..')
const output = resolve(repo, '../ham160-browser')
await mkdir(output, { recursive: true })
const outlineSource = process.env.PDF_NAVIGATION_OUTLINE_PDF
const outlineBytes = outlineSource
  ? await readFile(resolve(outlineSource))
  : undefined
const doc = await PDFDocument.create()
const font = await doc.embedFont(StandardFonts.Helvetica)
for (let p = 1; p <= 5; p++) {
  const sheet = doc.addPage([600, 1800])
  if (p !== 3) {
    for (let line = 0; line < 100; line++)
      sheet.drawText(
        `PAGE ${p} LINE ${String(line).padStart(3, '0')} repeated words for reading`,
        {
          x: 45,
          y: 1750 - line * 17,
          font,
          size: 12
        }
      )
  } else
    sheet.drawRectangle({
      x: 40,
      y: 60,
      width: 520,
      height: 1640,
      color: rgb(0.7, 0.8, 0.9)
    })
}
const generatedLinkTarget = doc.getPage(3)
const generatedLink = doc.context.register(
  doc.context.obj({
    Type: 'Annot',
    Subtype: 'Link',
    Rect: [45, 1745, 450, 1766],
    Border: [0, 0, 0],
    Dest: [generatedLinkTarget.ref, PDFName.of('XYZ'), 0, 1762, null]
  })
)
doc.getPage(0).node.addAnnot(generatedLink)
const file = resolve(output, 'navigation.pdf')
await writeFile(file, await doc.save())
const server = await createServer({
  root: repo,
  server: { host: '127.0.0.1', port: 0 },
  plugins: [
    {
      name: 'pdf-navigation-fixture',
      configureServer(server) {
        server.middlewares.use(
          '/navigation.pdf',
          async (_request, response) => {
            response.setHeader('Content-Type', 'application/pdf')
            response.end(Buffer.from(await doc.save()))
          }
        )
        if (outlineBytes)
          server.middlewares.use('/outline.pdf', (_request, response) => {
            response.setHeader('Content-Type', 'application/pdf')
            response.end(outlineBytes)
          })
        server.middlewares.use(
          '/pdf-navigation',
          async (_request, response) => {
            response.setHeader('Content-Type', 'text/html')
            response.end(
              await server.transformIndexHtml(
                '/pdf-navigation',
                `
          <html><body style="margin:0"><div id="root"></div>
          <script type="module" src="/scripts/pdf-navigation-harness.jsx"></script></body></html>`
              )
            )
          }
        )
      }
    }
  ]
})
let browser
const report = { checks: [], errors: [] }
try {
  await server.listen()
  browser = await chromium.launch({ headless: true })
  const page = await browser.newPage({
    viewport: { width: 1440, height: 1000 }
  })
  page.setDefaultTimeout(30000)
  page.on('pageerror', (error) => report.errors.push(error.message))

  // Always-run generated link: internal Dest annotations and PDF.js zoom both
  // arrive as XYZ destinations, so this must stay independent of external PDFs.
  await page.goto(
    `http://127.0.0.1:${server.httpServer.address().port}/pdf-navigation`
  )
  await page.locator('.pdfViewer .page').first().waitFor()
  const generatedHost = page.locator('.hamster-reader__pdf-viewer-container')
  const generatedAnnotation = page
    .locator('.pdfViewer .annotationLayer a')
    .first()
  const gotoGeneratedPage = (index) =>
    generatedHost.evaluate((element, index) => {
      const sheet = element.querySelectorAll('.page')[index]
      element.dispatchEvent(new WheelEvent('wheel', { bubbles: true }))
      element.scrollTop +=
        sheet.getBoundingClientRect().top - element.getBoundingClientRect().top
    }, index)
  const measureGeneratedTitle = () =>
    page.evaluate(() => {
      const host = document.querySelector(
        '.hamster-reader__pdf-viewer-container'
      )
      const sheet = host.querySelectorAll('.page')[3]
      const span = [...sheet.querySelectorAll('.textLayer span')].find((item) =>
        item.textContent.includes('PAGE 4 LINE 000')
      )
      if (!span) return null
      const range = document.createRange()
      range.selectNodeContents(span)
      return {
        hostTop: host.getBoundingClientRect().top,
        titleTop: range.getBoundingClientRect().top,
        scrollTop: host.scrollTop
      }
    })
  const clickGeneratedLink = async (inset) => {
    await page.evaluate(
      (value) => window.pdfNavigationTest.setInset(value),
      inset
    )
    await gotoGeneratedPage(0)
    await generatedAnnotation.waitFor()
    await generatedAnnotation.click()
    await page
      .locator('.pdfViewer .page')
      .nth(3)
      .locator('.textLayer span')
      .first()
      .waitFor({ timeout: 60000 })
    await page.evaluate(
      () =>
        new Promise((done) =>
          requestAnimationFrame(() => requestAnimationFrame(done))
        )
    )
    const measured = await measureGeneratedTitle()
    assert(measured, 'generated link target title must be measurable')
    return measured
  }
  const generatedInsets = [65, 0]
  const generatedMeasured = {}
  for (const inset of generatedInsets)
    generatedMeasured[inset] = await clickGeneratedLink(inset)
  const generatedWithInset = generatedMeasured[65]
  const generatedWithoutInset = generatedMeasured[0]
  assert(
    generatedWithInset.titleTop - generatedWithInset.hostTop >= 64,
    `generated link inset 65 must keep the title below the safe top: ${JSON.stringify(generatedWithInset)}`
  )
  assert(
    generatedWithoutInset.titleTop - generatedWithoutInset.hostTop < 10,
    `generated link inset 0 must leave the title at the container top: ${JSON.stringify(generatedWithoutInset)}`
  )
  assert(
    generatedWithInset.titleTop - generatedWithoutInset.titleTop > 60,
    'a 65px inset must move the generated embedded-link destination down by 65px'
  )
  report.checks.push({
    name: 'generated internal link respects the reader top inset',
    withoutInset: generatedWithoutInset,
    withInset: generatedWithInset
  })
  await page.screenshot({
    path: resolve(output, 'generated-outline-inset.png')
  })

  // PDF.js zoom derives an XYZ destination from the current reading location.
  // It must not consume the link-only inset compensation.
  await page.evaluate(() => window.pdfNavigationTest.setInset(65))
  await page.evaluate(
    () =>
      new Promise((done) =>
        requestAnimationFrame(() => requestAnimationFrame(done))
      )
  )
  await page.evaluate(() => {
    window.pdfNavigationViewer.currentScale = 1
  })
  await page.waitForFunction(() => {
    const host = document.querySelector('.hamster-reader__pdf-viewer-container')
    const sheet = host?.querySelectorAll('.page')[2]
    return !!sheet && Math.abs(sheet.getBoundingClientRect().height - 2400) < 2
  })
  await page.evaluate(() => {
    const host = document.querySelector('.hamster-reader__pdf-viewer-container')
    const sheet = host.querySelectorAll('.page')[2]
    host.dispatchEvent(new WheelEvent('wheel', { bubbles: true }))
    host.scrollTop +=
      sheet.getBoundingClientRect().top - host.getBoundingClientRect().top
    host.scrollTop += sheet.getBoundingClientRect().height / 2
  })
  await page.evaluate(
    () =>
      new Promise((done) =>
        requestAnimationFrame(() => requestAnimationFrame(done))
      )
  )
  const measureGeneratedZoom = () =>
    page.evaluate(() => {
      const host = document.querySelector(
        '.hamster-reader__pdf-viewer-container'
      )
      const sheet = host.querySelectorAll('.page')[2]
      const hostTop = host.getBoundingClientRect().top
      const topInset =
        Number.parseFloat(
          getComputedStyle(host).getPropertyValue('--pdf-top-inset')
        ) || 0
      const safeTop = hostTop + topInset
      const rect = sheet.getBoundingClientRect()
      const scale = rect.height / 1800
      return {
        pageTop: rect.top,
        pageHeight: rect.height,
        scale,
        topInset,
        pdfY: (rect.bottom - safeTop) / scale,
        scrollTop: host.scrollTop
      }
    })
  const beforeZoom = await measureGeneratedZoom()
  await page.evaluate(() => {
    window.pdfNavigationViewer.currentScale = 1.25
  })
  await page.waitForFunction(() => {
    const host = document.querySelector('.hamster-reader__pdf-viewer-container')
    const sheet = host?.querySelectorAll('.page')[2]
    return !!sheet && Math.abs(sheet.getBoundingClientRect().height - 3000) < 2
  })
  await page.evaluate(
    () =>
      new Promise((done) =>
        requestAnimationFrame(() => requestAnimationFrame(done))
      )
  )
  const afterZoom = await measureGeneratedZoom()
  assert(
    Math.abs(afterZoom.pdfY - beforeZoom.pdfY) <= 2,
    `zoom must preserve the PDF y at the viewport top: ${JSON.stringify({ beforeZoom, afterZoom })}`
  )
  report.checks.push({
    name: 'PDF.js zoom preserves the reading position with a link-only inset',
    beforeZoom,
    afterZoom
  })

  // A named link may still be resolving while PDF.js zooms. The pending
  // window is not a link navigation; only the final synchronous scroll is.
  await page.evaluate(() => {
    window.pdfNavigationViewer.currentScale = 1
  })
  await page.waitForFunction(() => {
    const host = document.querySelector('.hamster-reader__pdf-viewer-container')
    const sheet = host?.querySelectorAll('.page')[2]
    return !!sheet && Math.abs(sheet.getBoundingClientRect().height - 2400) < 2
  })
  await page.evaluate(() => {
    const host = document.querySelector('.hamster-reader__pdf-viewer-container')
    const sheet = host.querySelectorAll('.page')[2]
    host.dispatchEvent(new WheelEvent('wheel', { bubbles: true }))
    host.scrollTop +=
      sheet.getBoundingClientRect().top - host.getBoundingClientRect().top
    host.scrollTop += sheet.getBoundingClientRect().height / 2
  })
  await page.evaluate(
    () =>
      new Promise((done) =>
        requestAnimationFrame(() => requestAnimationFrame(done))
      )
  )
  const beforePendingLinkZoom = await measureGeneratedZoom()
  await page.evaluate(() => {
    const linkService = window.pdfNavigationViewer.linkService
    const pdfDocument = linkService.pdfDocument
    const originalGetDestination = pdfDocument.getDestination.bind(pdfDocument)
    let release
    const gate = new Promise((resolve) => {
      release = resolve
    })
    window.pdfNamedLinkGate = {
      started: false,
      release
    }
    pdfDocument.getDestination = async (name) => {
      if (name !== 'ham400-gated') return originalGetDestination(name)
      window.pdfNamedLinkGate.started = true
      await gate
      return [3, { name: 'XYZ' }, 0, 1762, null]
    }
    window.pdfNamedLinkPending = linkService
      .goToDestination('ham400-gated')
      .catch((error) => {
        window.pdfNamedLinkGate.error = String(error)
      })
  })
  await page.waitForFunction(() => window.pdfNamedLinkGate.started)
  await page.evaluate(() => {
    window.pdfNavigationViewer.currentScale = 1.25
  })
  await page.waitForFunction(() => {
    const host = document.querySelector('.hamster-reader__pdf-viewer-container')
    const sheet = host?.querySelectorAll('.page')[2]
    return !!sheet && Math.abs(sheet.getBoundingClientRect().height - 3000) < 2
  })
  await page.evaluate(
    () =>
      new Promise((done) =>
        requestAnimationFrame(() => requestAnimationFrame(done))
      )
  )
  const duringPendingLinkZoom = await measureGeneratedZoom()
  assert(
    Math.abs(duringPendingLinkZoom.pdfY - beforePendingLinkZoom.pdfY) <= 2,
    `zoom during pending link resolution must preserve the PDF y: ${JSON.stringify({ beforePendingLinkZoom, duringPendingLinkZoom })}`
  )
  // Read in the same evaluate that releases the link: Reader reconciles its
  // reading position after a scripted scale change and can move the viewport
  // again, so the link's own landing has to be observed synchronously.
  const afterPendingLink = await page.evaluate(async () => {
    window.pdfNamedLinkGate.release()
    await window.pdfNamedLinkPending
    if (window.pdfNamedLinkGate.error) {
      return { error: window.pdfNamedLinkGate.error }
    }
    const host = document.querySelector('.hamster-reader__pdf-viewer-container')
    const sheet = host.querySelectorAll('.page')[3]
    const span = [...sheet.querySelectorAll('.textLayer span')].find((item) =>
      item.textContent.includes('PAGE 4 LINE 000')
    )
    if (!span) return { error: 'page 4 title missing' }
    const range = document.createRange()
    range.selectNodeContents(span)
    return {
      hostTop: host.getBoundingClientRect().top,
      titleTop: range.getBoundingClientRect().top,
      scrollTop: host.scrollTop
    }
  })
  assert(
    !afterPendingLink.error,
    `pending named link must settle without error: ${afterPendingLink.error}`
  )
  assert(
    afterPendingLink.titleTop - afterPendingLink.hostTop >= 64 &&
      afterPendingLink.titleTop - afterPendingLink.hostTop <= 80,
    `pending named link must land below the top inset: ${JSON.stringify(afterPendingLink)}`
  )
  report.checks.push({
    name: 'zoom during pending named link resolution keeps both behaviors',
    beforePendingLinkZoom,
    duringPendingLinkZoom,
    afterPendingLink
  })

  if (outlineBytes) {
    await page.setViewportSize({ width: 1440, height: 1000 })
    await page.goto(
      `http://127.0.0.1:${server.httpServer.address().port}/pdf-navigation?fixture=/outline.pdf`
    )
    await page.locator('.pdfViewer .page').first().waitFor({ timeout: 120000 })
    const host = page.locator('.hamster-reader__pdf-viewer-container')
    const tocPage = page.locator('.pdfViewer .page').nth(7)
    const chapterLink = tocPage.locator('.annotationLayer a').nth(1)
    const gotoPage = (index) =>
      host.evaluate((element, index) => {
        const sheet = element.querySelectorAll('.page')[index]
        element.dispatchEvent(new WheelEvent('wheel', { bubbles: true }))
        element.scrollTop +=
          sheet.getBoundingClientRect().top -
          element.getBoundingClientRect().top
      }, index)
    const measureChapterTop = () =>
      page.evaluate(() => {
        const viewer = document.querySelector(
          '.hamster-reader__pdf-viewer-container'
        )
        const sheet = viewer.querySelectorAll('.page')[21]
        const span = [...sheet.querySelectorAll('.textLayer span')].find(
          (item) => item.textContent.includes('第一章')
        )
        const range = document.createRange()
        range.selectNodeContents(span)
        return {
          hostTop: viewer.getBoundingClientRect().top,
          titleTop: range.getBoundingClientRect().top,
          scrollTop: viewer.scrollTop
        }
      })
    const clickChapter = async (inset) => {
      await page.evaluate(
        (value) => window.pdfNavigationTest.setInset(value),
        inset
      )
      await gotoPage(7)
      await chapterLink.waitFor()
      assert.equal(
        await chapterLink.getAttribute('title'),
        '第一章 揭开网络引战的面纱'
      )
      await chapterLink.click()
      await page
        .locator('.pdfViewer .page')
        .nth(21)
        .locator('.textLayer span')
        .first()
        .waitFor({ timeout: 60000 })
      await page.evaluate(
        () =>
          new Promise((done) =>
            requestAnimationFrame(() => requestAnimationFrame(done))
          )
      )
      return measureChapterTop()
    }
    const insets = [65, 0]
    const measured = {}
    for (const inset of insets) measured[inset] = await clickChapter(inset)
    const withInset = measured[65]
    const withoutInset = measured[0]
    assert(
      withInset.titleTop - withInset.hostTop >= 64,
      `inset 65 must keep the chapter title below the safe top: ${JSON.stringify(withInset)}`
    )
    assert(
      withoutInset.titleTop - withoutInset.hostTop < 10,
      `inset 0 must leave the chapter title at the container top: ${JSON.stringify(withoutInset)}`
    )
    assert(
      withInset.titleTop - withoutInset.titleTop > 60,
      'a 65px inset must move the embedded-link destination down by 65px'
    )
    report.checks.push({
      name: 'embedded TOC link respects the reader top inset',
      withoutInset,
      withInset
    })
    await page.screenshot({ path: resolve(output, 'outline-inset.png') })
  } else {
    report.checks.push({
      name: 'embedded TOC link respects the reader top inset',
      skipped: 'PDF_NAVIGATION_OUTLINE_PDF is not set'
    })
  }
  await page.goto(
    `http://127.0.0.1:${server.httpServer.address().port}/pdf-navigation`
  )
  const viewer = page.locator('.hamster-reader__pdf-viewer-container')
  await page
    .locator('.pdfViewer [data-selection-start-offset]')
    .first()
    .waitFor()
  await page.getByRole('button', { name: '页面浏览', exact: true }).click()
  await page.getByTestId('page-browser-page-1').locator('img').waitFor()
  const lastPreview = page.getByTestId('page-browser-page-5')
  await lastPreview.scrollIntoViewIfNeeded()
  await lastPreview.locator('img').waitFor()
  const preview = await lastPreview.locator('img').evaluate((image) => ({
    width: image.naturalWidth,
    height: image.naturalHeight
  }))
  assert(Math.abs(preview.width / preview.height - 1 / 3) < 0.01)
  await lastPreview.click()
  await page
    .locator(
      '.pdfViewer .page[data-page-number="5"] [data-selection-start-offset]'
    )
    .first()
    .waitFor()
  await page.screenshot({ path: resolve(output, 'previews.png') })
  report.checks.push({ name: 'unvisited preview and page navigation', preview })
  await page.getByRole('button', { name: '页面浏览', exact: true }).click()
  await page.getByRole('button', { name: '页面浏览', exact: true }).click()
  await page.getByTestId('page-browser-page-1').scrollIntoViewIfNeeded()
  await page.getByTestId('page-browser-page-1').locator('img').waitFor()
  await page.getByRole('button', { name: '页面浏览', exact: true }).click()

  const installMeasurement = () =>
    page.evaluate(() => {
      // eslint-disable-next-line sonarjs/cognitive-complexity -- independent character-level browser measurement oracle
      window.sourceCharacter = (mode, source) => {
        const host = document.querySelector(
          mode === 'layout'
            ? '.hamster-reader__pdf-viewer-container'
            : '.hamster-reader__pdf-text-viewport'
        )
        if (!host) return null
        const box = host.getBoundingClientRect()
        const top = box.top + window.pdfNavigationInset
        let first = null
        for (const span of host.querySelectorAll(
          '[data-selection-start-offset][data-text-id]'
        )) {
          const pageNumber = Number(
            span.dataset.textId.match(/^page-(\d+)/)?.[1]
          )
          if (source && pageNumber !== source.pageNumber) continue
          const start = Number(span.dataset.selectionStartOffset)
          const walker = document.createTreeWalker(span, NodeFilter.SHOW_TEXT)
          let consumed = 0
          while (walker.nextNode()) {
            const node = walker.currentNode
            for (let local = 0; local < node.length; local++) {
              const offset = start + consumed + local
              if (source && source.offset !== offset) continue
              if (!source && !node.textContent[local].trim()) continue
              const range = document.createRange()
              range.setStart(node, local)
              range.setEnd(node, local + 1)
              const rect = range.getBoundingClientRect()
              const result = {
                pageNumber,
                offset,
                textId: span.dataset.textId,
                text: span.textContent.slice(local, local + 60),
                top: rect.top,
                safeTop: top,
                scrollTop: host.scrollTop,
                maxScroll: host.scrollHeight - host.clientHeight,
                delta: rect.top - top,
                left: rect.left,
                visible:
                  rect.bottom > top &&
                  rect.top < box.bottom - 80 &&
                  rect.right > box.left &&
                  rect.left < box.right
              }
              if (source) return result
              if (result.visible && (!first || rect.top < first.top - 0.5))
                first = result
            }
            consumed += node.length
          }
        }
        return first
      }
      window.pdfNavigationInset = 36
    })
  await installMeasurement()
  const capture = (mode) =>
    page.evaluate((mode) => window.sourceCharacter(mode), mode)
  const waitSource = async (mode, source, align = false) => {
    await page.waitForFunction(
      ({ mode, source, align }) => {
        const result = window.sourceCharacter(mode, source)
        return result?.visible && (!align || Math.abs(result.delta) < 2)
      },
      { mode, source, align }
    )
    return page.evaluate(
      ({ mode, source }) => window.sourceCharacter(mode, source),
      { mode, source }
    )
  }
  const mode = () => page.getByTestId('tool-bottom-bar-render-mode').click()
  const goLine = async (line) => {
    await viewer.evaluate((element, line) => {
      element.dispatchEvent(new WheelEvent('wheel', { bubbles: true }))
      const span = [
        ...element.querySelectorAll('[data-selection-start-offset]')
      ].find((span) =>
        span.textContent.includes(
          `PAGE 1 LINE ${String(line).padStart(3, '0')}`
        )
      )
      element.scrollTop +=
        span.getBoundingClientRect().top -
        element.getBoundingClientRect().top -
        36
    }, line)
  }
  await goLine(60)
  const sourceA = await capture('layout')
  assert(sourceA.offset > 1000)
  await page.waitForFunction((source) => {
    const saved = window.pdfNavigationTest.data.layoutReadingProgress
    return (
      saved?.pageNumber === source.pageNumber && saved.offset === source.offset
    )
  }, sourceA)
  await mode()
  await page
    .locator('.hamster-reader__pdf-text-viewport .hsn-selection-content')
    .waitFor()
  const inText = await waitSource('text', sourceA)
  const sourceB = await capture('text')
  await page.screenshot({ path: resolve(output, 'text.png') })
  await mode()
  const inLayout = await waitSource('layout', sourceB, true)
  report.checks.push({
    name: 'bidirectional source character and safe alignment',
    sourceA,
    inText,
    sourceB,
    inLayout
  })
  await page.screenshot({ path: resolve(output, 'layout-restored.png') })

  // Select a deep range and navigate back from page 1's top using the real list.
  await goLine(70)
  const selected = page
    .locator('.pdfViewer [data-selection-start-offset]')
    .filter({ hasText: 'PAGE 1 LINE 070' })
    .first()
  await selected.evaluate((span) => {
    const range = document.createRange()
    range.setStart(span.firstChild, 0)
    range.setEnd(span.firstChild, 15)
    const selection = document.getSelection()
    selection.removeAllRanges()
    selection.addRange(range)
    document.dispatchEvent(new Event('selectionchange'))
    span.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }))
  })
  await page.getByRole('button', { name: '高亮', exact: true }).click()
  await page.waitForFunction(
    () => window.pdfNavigationTest.data.ranges.length === 1
  )
  const highlight = await page.evaluate(
    () => window.pdfNavigationTest.data.ranges[0]
  )
  await viewer.evaluate((element) => {
    element.dispatchEvent(new WheelEvent('wheel', { bubbles: true }))
    element.scrollTop = 0
  })
  await page.getByRole('button', { name: '页面浏览', exact: true }).click()
  await page.getByRole('tab', { name: '高亮', exact: true }).click()
  await page.getByTestId(`page-browser-highlight-${highlight.id}`).click()
  const highlightPosition = await waitSource(
    'layout',
    { pageNumber: 1, offset: highlight.start.offset },
    true
  )
  report.checks.push({
    name: 'deep highlight list destination',
    highlightPosition
  })
  await page.getByRole('button', { name: '页面浏览', exact: true }).click()

  // Bookmark captures the source first line at the instant the button is used.
  await goLine(50)
  const bookmarkSource = await capture('layout')
  await page.getByRole('button', { name: '页面浏览', exact: true }).click()
  await page.getByRole('tab', { name: '书签', exact: true }).click()
  await page.getByRole('button', { name: '新增书签', exact: true }).click()
  await page.waitForFunction(
    () => window.pdfNavigationTest.data.bookmarks.length === 1
  )
  const bookmark = await page.evaluate(
    () => window.pdfNavigationTest.data.bookmarks[0]
  )
  assert.equal(bookmark.offset, bookmarkSource.offset)
  assert(
    await page
      .getByRole('button', { name: '新增书签', exact: true })
      .isDisabled()
  )
  await viewer.evaluate((element) => {
    element.dispatchEvent(new WheelEvent('wheel', { bubbles: true }))
    element.scrollTop = 0
  })
  await page.locator('.hamster-reader__bookmark-link').first().click()
  const bookmarkPosition = await waitSource('layout', bookmark, true)
  await page.screenshot({ path: resolve(output, 'bookmark.png') })
  report.checks.push({
    name: 'instant bookmark capture, deduplication and restore',
    bookmark,
    bookmarkPosition
  })
  await page.getByRole('button', { name: '页面浏览', exact: true }).click()

  // A scanned page has no text context to wait for; retain the 60% handoff.
  await viewer.evaluate((element) => {
    element.dispatchEvent(new WheelEvent('wheel', { bubbles: true }))
    const sheet = element.querySelector('.page[data-page-number="3"]')
    element.scrollTop +=
      sheet.getBoundingClientRect().top -
      element.getBoundingClientRect().top +
      sheet.clientHeight * 0.6 -
      36
  })
  await page.waitForFunction(
    () => window.pdfNavigationTest.data.layoutReadingProgress?.pageNumber === 3
  )
  await mode()
  await page.waitForFunction(
    () =>
      window.pdfNavigationTest.data.textReadingProgress?.currentPageNumber === 3
  )
  await page.waitForFunction(
    () =>
      !document.querySelector(
        '.hamster-reader__viewport-pagination button[aria-label="下一页"]'
      )?.disabled
  )
  const noText = await page.evaluate(
    () => window.pdfNavigationTest.data.textReadingProgress
  )
  assert(Math.abs(noText.verticalPercentage - 60) < 1)
  await page.getByRole('button', { name: '页面浏览', exact: true }).click()
  await page.getByRole('tab', { name: '书签', exact: true }).click()
  await page.getByRole('button', { name: '新增书签', exact: true }).click()
  const scanBookmark = await page.evaluate(() =>
    window.pdfNavigationTest.data.bookmarks.at(-1)
  )
  assert(Math.abs(scanBookmark.verticalPercentage - 60) < 1)
  await page.getByRole('button', { name: '页面浏览', exact: true }).click()
  await page.getByRole('button', { name: '外部模式切换', exact: true }).click()
  await page.waitForFunction(() => {
    const host = document.querySelector('.hamster-reader__pdf-viewer-container')
    const sheet = host?.querySelector('.page[data-page-number="3"]')
    if (!sheet) return false
    const ratio =
      (100 *
        (host.getBoundingClientRect().top +
          36 -
          sheet.getBoundingClientRect().top)) /
      sheet.clientHeight
    return Math.abs(ratio - 60) < 1
  })
  report.checks.push({ name: 'scanned page 60% round trip', noText })
  await page.screenshot({ path: resolve(output, 'scanned-60.png') })

  for (const zoom of ['50%', '100%', '200%']) {
    await page.getByTestId('tool-bottom-bar-layout-zoom').click()
    await page.getByRole('menuitem', { name: zoom, exact: true }).click()
    await goLine(55)
    const first = await capture('layout')
    await mode()
    await waitSource('text', first)
    const textFirst = await capture('text')
    await mode()
    const restored = await waitSource('layout', textFirst, true)
    report.checks.push({
      name: `source alignment at ${zoom}`,
      first,
      textFirst,
      restored
    })
  }
  for (const viewport of [
    { width: 320, height: 720 },
    { width: 720, height: 320 }
  ]) {
    await page.setViewportSize(viewport)
    await goLine(55)
    const first = await capture('layout')
    assert(first)
    await mode()
    await waitSource('text', first)
    const textFirst = await capture('text')
    await mode()
    const restored = await waitSource('layout', textFirst, true)
    report.checks.push({
      name: `responsive ${viewport.width}x${viewport.height}`,
      first,
      textFirst,
      restored
    })
    await page.screenshot({
      path: resolve(output, `viewport-${viewport.width}.png`)
    })
  }
  await page.setViewportSize({ width: 1000, height: 800 })
  for (const fixture of ['two-column', 'ligature', 'rotated']) {
    await page.goto(
      `http://127.0.0.1:${server.httpServer.address().port}/pdf-navigation?fixture=/test/compat/fixtures/pdf/${fixture}.pdf`
    )
    await page
      .locator('.pdfViewer [data-selection-start-offset]')
      .first()
      .waitFor()
    await installMeasurement()
    const original = await capture('layout')
    assert(original, `${fixture} must expose a visible source character`)
    await mode()
    await waitSource('text', original)
    const textFirst = await capture('text')
    await mode()
    const restored = await waitSource('layout', textFirst, false)
    assert(
      Math.abs(restored.delta) < 2 ||
        Math.abs(restored.scrollTop - restored.maxScroll) < 2,
      `${fixture} must align its source character or reach the document boundary`
    )
    report.checks.push({
      name: `${fixture} fixture source mapping`,
      original,
      textFirst,
      restored
    })
    await page.screenshot({ path: resolve(output, `${fixture}.png`) })
  }
  assert.deepEqual(report.errors, [])
} catch (error) {
  report.failure = error.stack
  if (browser) {
    const page = browser.contexts()[0]?.pages()[0]
    await page?.screenshot({ path: resolve(output, 'failure.png') })
    report.body = (await page?.locator('body').innerText())?.slice(-1000)
    report.state = await page?.evaluate(() => window.pdfNavigationTest?.data)
  }
  throw error
} finally {
  await writeFile(
    resolve(output, 'report.json'),
    JSON.stringify(report, null, 2)
  )
  await browser?.close()
  await server.close()
}
