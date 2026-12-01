import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import { chromium, webkit } from 'playwright'
import { createServer } from 'vite'

const browserType = process.argv.includes('--webkit') ? webkit : chromium
const server = await createServer({
  configFile: false,
  root: resolve(import.meta.dirname, '..'),
  plugins: [react()],
  server: { host: '127.0.0.1', port: 0 }
})
const containerSelector = '.hamster-reader__pdf-viewer-container'
const near = (actual, expected, tolerance, label) =>
  assert(
    Math.abs(actual - expected) <= tolerance,
    `${label}: expected ${expected} ±${tolerance}, got ${actual}`
  )
const anchorError = (point, anchor) =>
  Math.hypot(point.x - anchor.x, point.y - anchor.y)
const report = { browser: browserType.name() }

let browser
try {
  await server.listen()
  browser = await browserType.launch()
  const page = await browser.newPage({ viewport: { width: 840, height: 720 } })
  await page.clock.install()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  const url = `http://127.0.0.1:${server.httpServer.address().port}/test/browser/pdf-pinch-zoom.html`
  const metrics = (column = 0) =>
    page.evaluate((column) => window.pdfPinchHarness.metrics(column), column)
  const probe = () =>
    page.evaluate(() => ({
      scales: window.pdfPinchHarness.scaleEchoes(),
      samples: window.pdfPinchHarness.samples()
    }))
  const frames = () =>
    page.evaluate(
      () =>
        new Promise((done) =>
          requestAnimationFrame(() => requestAnimationFrame(done))
        )
    )
  const ready = (column = 0) =>
    page
      .locator(containerSelector)
      .nth(column)
      .locator('.page .textLayer span', { hasText: 'ANCHOR2' })
      .first()
      .waitFor()
  const start = async (query = '?viewer') => {
    await page.goto(url + query)
    await ready()
    await page.evaluate((selector) => {
      const scroller = document.querySelector(selector)
      const second = scroller.querySelectorAll('.pdfViewer .page')[1]
      scroller.scrollTop +=
        second.getBoundingClientRect().top -
        scroller.getBoundingClientRect().top -
        24
    }, containerSelector)
    await frames()
    await page.waitForTimeout(250)
    const state = await metrics()
    assert(state.anchor, 'missing PDF anchor')
    await page.evaluate(() => window.pdfPinchHarness.clearSamples())
    return state
  }
  // A single browser task guarantees that all events arrive within one frame.
  const dispatch = (at, events, column = 0) =>
    page.evaluate(
      ({ at, events, column, selector }) => {
        const scroller = document.querySelectorAll(selector)[column]
        const harness = window.pdfPinchHarness
        const before = harness.scaleEchoes().length
        const prevented = events.map(
          ({ type = 'wheel', scale, x, y, ...input }) => {
            const init = {
              bubbles: true,
              cancelable: true,
              clientX: x ?? at.x,
              clientY: y ?? at.y
            }
            const event =
              type === 'wheel'
                ? new WheelEvent(type, { ...init, ...input })
                : Object.assign(new MouseEvent(type, init), { scale })
            const target = document.elementFromPoint(init.clientX, init.clientY)
            ;(scroller.contains(target) ? target : scroller).dispatchEvent(
              event
            )
            return event.defaultPrevented
          }
        )
        return {
          prevented,
          synchronousUpdates: harness.scaleEchoes().length - before
        }
      },
      { at, events, column, selector: containerSelector }
    )
  const stable = async () => {
    await page.waitForFunction(
      () => window.pdfPinchHarness.samples().length > 0
    )
    await page.waitForTimeout(300)
    const { samples } = await probe()
    assert.equal(samples.length, 1, 'exactly one stable progress sample')
    return samples.length
  }

  for (const modifier of ['ctrlKey', 'metaKey']) {
    const before = await start()
    const now = await page.evaluate(() => Date.now())
    await page.clock.pauseAt(now + 100)
    const initialUpdates = (await probe()).scales.length
    const batch = await dispatch(
      before.anchor,
      [-30, -40, -50].map((deltaY) => ({
        [modifier]: true,
        deltaY
      }))
    )
    assert.deepEqual(batch, {
      prevented: [true, true, true],
      synchronousUpdates: 0
    })
    await page.clock.runFor(32)
    const first = await metrics()
    near(first.scale / before.scale, Math.exp(0.48), 0.01, modifier)
    assert.equal(
      (await probe()).scales.length - initialUpdates,
      1,
      'one scale write per frame'
    )
    const scales = [first.scale]
    for (let i = 0; i < 3; i++) {
      const { prevented } = await dispatch(before.anchor, [
        { [modifier]: true, deltaY: -35 }
      ])
      assert.deepEqual(prevented, [true])
      await page.clock.runFor(32)
      scales.push((await metrics()).scale)
      assert.equal(
        (await probe()).samples.length,
        0,
        'no progress during wheel input'
      )
    }
    assert(
      scales.every((scale, i) => i === 0 || scale > scales[i - 1]),
      'monotonic wheel scale'
    )
    const anchorPx = anchorError((await metrics()).anchor, before.anchor)
    assert(anchorPx <= 4, `wheel anchor moved ${anchorPx}px`)
    near((await metrics()).visualViewportScale, 1, 0.001, 'browser zoom')
    await page.clock.resume()
    report[modifier] = {
      scales,
      anchorPx,
      stableReports: await stable(),
      updatesInFirstFrame: 1
    }

    // Same distance in DOM_DELTA_LINE units, opposite direction.
    await dispatch(before.anchor, [
      { [modifier]: true, deltaY: 2, deltaMode: 1 }
    ])
    await frames()
    near(
      (await metrics()).scale / scales.at(-1),
      Math.exp(-128 / 1000),
      0.01,
      'line delta'
    )
    await dispatch(before.anchor, [
      { [modifier]: true, deltaY: 2, deltaMode: 2 }
    ])
    await frames()
    const minimum = await metrics()
    const widest = minimum.pages.reduce((a, b) => (b.width > a.width ? b : a))
    const minimumWidth = widest.width / minimum.clientWidth
    near(minimumWidth, 0.25, 0.005, 'wheel minimum width')
    near(
      widest.left + widest.width / 2,
      minimum.clientLeft + minimum.clientWidth / 2,
      1,
      'center at minimum'
    )
    assert.equal(minimum.transform, '', 'minimum clears damped displacement')
    await dispatch(before.anchor, [{ [modifier]: true, deltaY: -3000 }])
    await frames()
    near((await metrics()).scale / before.scale, 3, 0.01, 'wheel 3x limit')
    await dispatch(before.anchor, [{ [modifier]: true, deltaY: 40 }])
    await frames()
    near(
      (await metrics()).scale / before.scale,
      3 * Math.exp(-0.16),
      0.01,
      'reverse immediately at limit'
    )
    report[modifier].minimumViewportWidth = minimumWidth
  }

  {
    const before = await start()
    const { prevented } = await dispatch(before.anchor, [{ deltaY: 120 }])
    assert.deepEqual(prevented, [false])
    await page.mouse.move(before.anchor.x, before.anchor.y)
    await page.mouse.wheel(0, 120)
    await page.waitForFunction(
      (top) => window.pdfPinchHarness.metrics().scrollTop > top + 50,
      before.scrollTop
    )
    const after = await metrics()
    near(after.scale, before.scale, 0.001, 'ordinary wheel scale')
    report.ordinaryWheel = {
      scrollDelta: after.scrollTop - before.scrollTop,
      prevented: false
    }
  }

  {
    const before = await start()
    await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 100)
    await dispatch(before.anchor, [{ deltaY: -150, ctrlKey: true }])
    await page.clock.runFor(32)
    await dispatch(before.anchor, [{ deltaY: 150, ctrlKey: true }])
    await page.clock.runFor(32)
    const atBaseline = await metrics()
    near(atBaseline.scale, before.scale, 0.001, 'returned to 1x')

    await page.mouse.move(before.anchor.x, before.anchor.y)
    await page.mouse.wheel(0, 120)
    await page.clock.runFor(32)
    await page.waitForTimeout(80)
    const scrolled = await metrics()
    near(
      scrolled.scrollTop - atBaseline.scrollTop,
      120,
      2,
      'native scroll after 1x'
    )
    await page.clock.runFor(200)
    const afterIdle = await metrics()
    near(
      afterIdle.scrollTop,
      scrolled.scrollTop,
      1,
      'scroll survives zoom timeout'
    )
    await page.clock.resume()
    report.wheelAfterBaseline = {
      scrollDelta: scrolled.scrollTop - atBaseline.scrollTop,
      retainedAfterIdle: afterIdle.scrollTop - atBaseline.scrollTop
    }
  }

  {
    const before = await start()
    const now = await page.evaluate(() => Date.now())
    await page.clock.pauseAt(now + 100)
    const startEvents = await dispatch(before.anchor, [
      // WebKit can report wheel before the explicit gesture begins.
      { deltaY: -240, ctrlKey: true },
      { type: 'gesturestart', scale: 1 },
      { type: 'gesturechange', scale: 1.27 },
      { deltaY: -300, ctrlKey: true }
    ])
    assert.deepEqual(startEvents.prevented, [true, true, true, true])
    await page.clock.runFor(32)
    near(
      (await metrics()).scale / before.scale,
      1.27,
      0.01,
      'gesture supersedes wheel'
    )
    const next = { x: before.anchor.x + 16, y: before.anchor.y + 18 }
    await dispatch(next, [
      { type: 'gesturechange', scale: 1.7 },
      { deltaY: -180, ctrlKey: true }
    ])
    await page.clock.runFor(32)
    const during = await metrics()
    near(during.scale / before.scale, 1.7, 0.01, 'absolute gesture scale')
    const anchorPx = anchorError(during.anchor, next)
    assert(anchorPx <= 4, `gesture anchor moved ${anchorPx}px`)
    assert.equal(
      (await probe()).samples.length,
      0,
      'no progress during GestureEvent'
    )
    const ended = await dispatch(next, [
      { type: 'gesturechange', scale: 1.8 },
      { type: 'gestureend', scale: 1.8 },
      { deltaY: -200, ctrlKey: true }
    ])
    assert.deepEqual(ended, {
      prevented: [true, true, true],
      synchronousUpdates: 0
    })
    await page.clock.runFor(32)
    near(
      (await metrics()).scale / before.scale,
      1.8,
      0.01,
      'last gesture frame and wheel tail'
    )
    const tail = await dispatch(next, [{ deltaY: -200, ctrlKey: true }])
    assert.deepEqual(tail.prevented, [true])
    await page.clock.runFor(32)
    near(
      (await metrics()).scale / before.scale,
      1.8,
      0.01,
      'wheel tail after final frame'
    )
    await page.clock.resume()
    report.gesture = { anchorPx, stableReports: await stable(), scale: 1.8 }
  }

  {
    const before = await start()
    const startPoint = before.anchor
    const finalPoint = { x: startPoint.x + 24, y: startPoint.y + 18 }
    await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 100)
    await dispatch(startPoint, [{ type: 'gesturestart', scale: 1 }])
    await dispatch(finalPoint, [{ type: 'gesturechange', scale: 1.5 }])
    await page.clock.runFor(32)
    const pinched = await metrics()
    near(pinched.scale / before.scale, 1.5, 0.01, 'gesture scale before wheel')
    const ended = await dispatch(finalPoint, [
      { type: 'gestureend', scale: 1.5, x: startPoint.x, y: startPoint.y },
      { deltaY: -100, ctrlKey: true }
    ])
    assert.deepEqual(ended.prevented, [true, true])
    await page.clock.runFor(16)
    const matched = await metrics()
    near(
      matched.scale,
      pinched.scale,
      0.001,
      'first wheel after gestureend is absorbed at the last midpoint'
    )
    const far = await dispatch(startPoint, [{ deltaY: -100, ctrlKey: true }])
    assert.deepEqual(far.prevented, [true])
    await page.clock.runFor(32)
    const independent = await metrics()
    near(
      independent.scale / matched.scale,
      Math.exp(0.4),
      0.01,
      'wheel away from last midpoint zooms within the tail window'
    )
    await page.clock.resume()
    report.firstWheelAfterGestureEnd = {
      pinchScale: pinched.scale / before.scale,
      nearbyScale: matched.scale / before.scale,
      distantScale: independent.scale / before.scale
    }
  }

  {
    const before = await start()
    await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 100)
    const initialWrites = (await probe()).scales.length
    const batch = await dispatch(before.anchor, [
      { deltaY: -100, ctrlKey: true },
      { deltaY: -100, metaKey: true }
    ])
    assert.deepEqual(batch, { prevented: [true, true], synchronousUpdates: 0 })
    await page.clock.runFor(32)
    const writes = (await probe()).scales.length - initialWrites
    assert.equal(writes, 1, 'one write for mixed wheel input')
    const scale = (await metrics()).scale / before.scale
    near(scale, Math.exp(0.8), 0.01, 'both wheel deltas contribute to one zoom')
    await page.clock.resume()
    report.mixedWheelFrame = { writes, scale }
  }

  {
    const before = await start()
    const point = before.anchor
    await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 100)
    await dispatch(point, [{ deltaY: -75, metaKey: true }])
    await page.clock.runFor(32)
    const afterCmd = await metrics()
    near(
      afterCmd.scale / before.scale,
      Math.exp(0.3),
      0.01,
      'independent Cmd wheel'
    )
    await dispatch(point, [
      { type: 'gesturestart', scale: 1 },
      { type: 'gesturechange', scale: 1.5 },
      { deltaY: -100, ctrlKey: true },
      { type: 'gestureend', scale: 1.5 }
    ])
    await page.clock.runFor(32)
    const afterGesture = await metrics()
    near(
      afterGesture.scale / afterCmd.scale,
      1.5,
      0.01,
      'gesture keeps the preceding Cmd zoom'
    )

    // Keep the Ctrl+wheel coordinates, direction and timing identical to a
    // companion sample. The physical key state identifies this separate input.
    await page.keyboard.down('Control')
    try {
      const { prevented } = await dispatch(point, [
        { deltaY: -75, ctrlKey: true }
      ])
      assert.deepEqual(prevented, [true])
    } finally {
      await page.keyboard.up('Control')
    }
    await page.clock.runFor(32)
    const afterCtrl = await metrics()
    near(
      afterCtrl.scale / afterGesture.scale,
      Math.exp(0.3),
      0.01,
      'independent Ctrl wheel after pinch'
    )
    await page.clock.resume()
    report.independentDesktopZoom = {
      cmdScale: afterCmd.scale / before.scale,
      gestureScale: afterGesture.scale / before.scale,
      ctrlScale: afterCtrl.scale / before.scale
    }
  }

  {
    const before = await start()
    await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 100)
    await dispatch(before.anchor, [{ deltaY: -1500, ctrlKey: true }])
    await page.clock.runFor(250)
    const edge = await page.locator(containerSelector).evaluate((scroller) => {
      scroller.scrollTop = scroller.scrollHeight
      const bounds = scroller.getBoundingClientRect()
      return { x: bounds.left + bounds.width / 2, y: bounds.top + 36 }
    })
    await page.clock.runFor(120)
    const atEdge = await metrics()
    near(atEdge.scale / before.scale, 3, 0.01, 'wheel starts at 3x')
    await dispatch(edge, [{ deltaY: 110, ctrlKey: true }])
    await page.clock.runFor(32)
    const damped = await metrics()
    near(
      damped.scrollTop,
      damped.scrollHeight - damped.clientHeight,
      1,
      'wheel clamps at bottom edge'
    )
    const translateY = () =>
      page
        .locator('.pdfViewer')
        .evaluate(
          (content) => new DOMMatrix(getComputedStyle(content).transform).m42
        )
    const peak = await translateY()
    near(peak, -48, 0.1, 'wheel damped offset limit')
    await page.clock.runFor(200)
    const rebounding = await translateY()
    assert(
      rebounding > peak && rebounding < 0,
      'wheel rebounds after inactivity'
    )
    await page.clock.runFor(250)
    const settled = await metrics()
    assert.equal(settled.transform, '', 'wheel rebound clears the transform')
    near(
      settled.scrollTop,
      settled.scrollHeight - settled.clientHeight,
      1,
      'rebound keeps the legal boundary'
    )
    await page.clock.resume()
    report.wheelRebound = { peak, rebounding, settled: await translateY() }
  }

  {
    const before = await start()
    const point = before.anchor
    await dispatch(point, [
      { type: 'gesturestart', scale: 1 },
      { type: 'gesturechange', scale: 5 }
    ])
    await frames()
    near((await metrics()).scale / before.scale, 3, 0.01, 'gesture 3x limit')
    await dispatch(point, [
      { type: 'gesturechange', scale: 5, x: point.x + 2400 }
    ])
    await frames()
    const damped = await metrics()
    near(damped.scrollLeft, 0, 1, 'legal scroll boundary')
    const translateX = await page
      .locator('.pdfViewer')
      .evaluate(
        (content) => new DOMMatrix(getComputedStyle(content).transform).m41
      )
    near(translateX, 48, 0.1, 'damped offset limit')
    await dispatch(point, [{ type: 'gestureend', scale: 5 }])
    await frames()
    const earlyRebound = await metrics()
    assert(earlyRebound.transform, 'damped offset animates after release')
    assert.equal(
      (await probe()).samples.length,
      0,
      'no progress during rebound'
    )
    await page.waitForFunction(
      () => window.pdfPinchHarness.metrics().transform === ''
    )
    report.rebound = { translateX, stableReports: await stable() }
  }

  {
    const before = await start('?viewer&annotations')
    const overlay = page.getByTestId('pdf-overlay-page-2')
    const selectors = [
      '[data-range-id="zoom-highlight"]',
      '.hamster-reader__pdf-rect-annotation',
      '.hamster-reader__drawing-layer'
    ]
    for (const selector of selectors) await overlay.locator(selector).waitFor()
    const highlight = overlay.locator(selectors[0])
    const beforeWidth = await highlight.evaluate(
      (node) => node.getBoundingClientRect().width
    )
    const observer = await highlight.evaluateHandle((node) => {
      const state = {
        writes: 0,
        observer: new MutationObserver((records) => {
          state.writes += records.length
        })
      }
      state.observer.observe(node, {
        attributes: true,
        attributeFilter: ['width']
      })
      return state
    })
    const writes = () => observer.evaluate((state) => state.writes)
    const visible = () =>
      page.evaluate(
        (selectors) =>
          selectors.map((selector) => {
            const node = document.querySelector(
              `[data-testid="pdf-overlay-page-2"] ${selector}`
            )
            return node ? getComputedStyle(node).visibility : 'hidden'
          }),
        selectors
      )
    await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 100)
    const initialWrites = (await probe()).scales.length
    for (let index = 0; index < 4; index++) {
      await dispatch(before.anchor, [{ ctrlKey: true, deltaY: -40 }])
      await page.clock.runFor(32)
      assert.deepEqual(await visible(), ['hidden', 'hidden', 'hidden'])
    }
    const scaleWrites = (await probe()).scales.length - initialWrites
    assert.equal(scaleWrites, 4)
    const hiddenWrites = await writes()
    assert.equal(hiddenWrites, 0, 'annotation geometry waits for wheel idle')
    await page.clock.runFor(400)
    await page.clock.resume()
    await page.waitForFunction(
      () => !document.querySelector('[data-pdf-zooming]')
    )
    for (const selector of selectors) await overlay.locator(selector).waitFor()
    assert.deepEqual(await visible(), ['visible', 'visible', 'visible'])
    const settledWrites = await writes()
    assert.equal(
      settledWrites,
      1,
      'annotation geometry commits once after zoom'
    )
    const afterWidth = await highlight.evaluate(
      (node) => node.getBoundingClientRect().width
    )
    near(
      afterWidth / beforeWidth,
      Math.exp(0.64),
      0.02,
      'restored annotation is reprojected'
    )
    await observer.evaluate((state) => state.observer.disconnect())
    await observer.dispose()
    report.annotationGeometry = { scaleWrites, hiddenWrites, settledWrites }
  }

  {
    const before = await start('')
    await dispatch(before.anchor, [
      { type: 'gesturestart', scale: 1 },
      { type: 'gesturechange', scale: 1.6 }
    ])
    await frames()
    near(
      (await metrics()).scale / before.scale,
      1.6,
      0.01,
      'Reader gesture scale'
    )
    const saved = () =>
      page.evaluate(() => window.pdfPinchHarness.layoutProgressSaves())
    assert.equal(
      await saved(),
      0,
      'Reader saves no progress during GestureEvent'
    )
    await dispatch(before.anchor, [{ type: 'gestureend', scale: 1.6 }])
    await page.waitForFunction(
      () => window.pdfPinchHarness.layoutProgressSaves() === 1
    )
    await page.waitForTimeout(400)
    assert.equal(await saved(), 1, 'Reader saves gesture-only progress once')
    report.readerGestureProgressSaves = 1
  }

  {
    await start('')
    await page.evaluate(() => window.pdfPinchHarness.setMode('dual'))
    await Promise.all([ready(0), ready(1)])
    const [left, right] = await Promise.all([metrics(0), metrics(1)])
    const point = await page
      .locator(containerSelector)
      .nth(1)
      .evaluate((container) => {
        const bounds = container.getBoundingClientRect()
        return {
          x: bounds.left + bounds.width / 2,
          y: bounds.top + bounds.height / 2
        }
      })
    await dispatch(point, [{ deltaY: -240, metaKey: true }], 1)
    await frames()
    const [leftAfter, rightAfter] = await Promise.all([metrics(0), metrics(1)])
    near(leftAfter.scale, left.scale, 0.001, 'other pane scale')
    near(leftAfter.scrollTop, left.scrollTop, 1, 'other pane scroll')
    near(
      rightAfter.scale / right.scale,
      Math.exp(0.96),
      0.012,
      'target pane scale'
    )
    report.dualPane = {
      left: leftAfter.scale / left.scale,
      right: rightAfter.scale / right.scale
    }
  }

  assert.deepEqual(errors, [])
  console.log(JSON.stringify(report, null, 2))
  console.log(`PASS PDF desktop zoom (${browserType.name()})`)
} finally {
  await browser?.close()
  await server.close()
}
