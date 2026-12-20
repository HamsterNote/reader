import assert from 'node:assert/strict'
import { resolve, sep } from 'node:path'
import { setTimeout } from 'node:timers/promises'
import { chromium } from 'playwright'

const origin = 'http://localhost'
const bundle = resolve('webview-dist')
const fixture = resolve('test/fixtures/native-pdf/two-hundred-pages.pdf')
const browser = await chromium.launch({ args: ['--no-sandbox'] })
try {
  const page = await browser.newPage({ viewport: { width: 800, height: 900 } })
  await page.route(`${origin}/**`, async (route) => {
    const pathname = new URL(route.request().url()).pathname
    if (pathname === '/publication.pdf') {
      await setTimeout(3500)
      return route.fulfill({ path: fixture })
    }
    const path = resolve(bundle, '.' + pathname)
    assert(path.startsWith(bundle + sep))
    return route.fulfill({ path })
  })
  await page.addInitScript(() => {
    const sessionId = 's14-browser'
    const sourceToken = 's14-fixture'
    const messages = new Map()
    let order = 0
    const deliver = (message) =>
      window.dispatchEvent(
        new MessageEvent('message', { data: JSON.stringify(message) })
      )
    function bridge(type, payload) {
      deliver({
        version: 1,
        type,
        sessionId,
        payload,
        requestId: `host-${++order}`
      })
    }
    window.__READER_HOST__ = { sessionId, sourceToken, s14Capture: true }
    window.s14Test = {
      messages,
      census(requestId) {
        deliver({ type: 'page-render-census-request', requestId })
      }
    }
    window.ReactNativeWebView = {
      postMessage(raw) {
        const message = JSON.parse(raw)
        if (message.type === 'page-render-census') {
          messages.set(message.requestId ?? 'paint', message)
        } else if (message.type === 'ready') {
          window.s14Test.openAt = Date.now()
          bridge('open', {
            document: {
              fileId: 's14-fixture',
              format: 'pdf',
              fileUrl: location.origin + '/publication.pdf'
            }
          })
          bridge('restore', { data: null, progress: null, revision: 0 })
        } else if (message.type === 'change' || message.type === 'progress') {
          bridge('ack', {
            requestId: message.requestId,
            revision: message.payload.revision
          })
        }
      }
    }
  })
  await page.goto(`${origin}/index.html`)
  await page.waitForFunction(() => window.s14Test.messages.has('paint'))
  const paint = await page.evaluate(() => {
    const message = window.s14Test.messages.get('paint')
    return {
      afterOpenMs: message.paintCandidateAt - window.s14Test.openAt,
      afterQueueMs: message.paintCandidateAt - message.firstRenderAt
    }
  })
  assert(paint.afterOpenMs > 3000)
  assert(paint.afterQueueMs > 0)
  console.log('Delayed Web paint marker', paint)

  const samples = await page.evaluate(() => {
    const startId = 's14-scroll-browser-start'
    const endId = 's14-scroll-browser-end'
    const { census, messages } = window.s14Test
    census(startId)
    const start = messages.get(startId)
    const viewport = document.querySelector('.pdfViewer').parentElement
    return new Promise((resolve) => {
      function scroll(now) {
        if (now - start.sampledAtMs >= 60000) {
          census(endId)
          resolve({ start, end: messages.get(endId) })
          return
        }
        viewport.scrollTop += 20
        requestAnimationFrame(scroll)
      }
      requestAnimationFrame(scroll)
    })
  })
  assert.equal(
    samples.start.surfaceTimeOriginMs,
    samples.end.surfaceTimeOriginMs
  )
  const durationMs = samples.end.sampledAtMs - samples.start.sampledAtMs
  const renderCalls =
    samples.end.pageCanvasRenders - samples.start.pageCanvasRenders
  assert(durationMs >= 60000)
  assert(renderCalls > 0)
  console.log('Web scroll census', { durationMs, renderCalls, ...samples })
} finally {
  await browser.close()
}
