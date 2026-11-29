import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import { chromium } from 'playwright'

// HAM-414 Chromium 验收：C1–C6（reader PDF Layout 自研双指缩放）。
const repo = resolve(import.meta.dirname, '..')
const server = await createServer({
  configFile: false,
  root: repo,
  plugins: [react()],
  server: { host: '127.0.0.1', port: 0 }
})
const report = { cases: [], platform: 'Chromium CDP touch' }
const near = (a, b, tolerance, label) =>
  assert(
    Math.abs(a - b) <= tolerance,
    `${label}: expected ${b} ±${tolerance}, got ${a}`
  )

let browser
try {
  await server.listen()
  browser = await chromium.launch({
    headless: true,
    args: ['--no-sandbox', '--enable-features=TouchEventFeatureDetection']
  })
  const context = await browser.newContext({
    viewport: { width: 420, height: 720 },
    hasTouch: true
  })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(
    `http://127.0.0.1:${server.httpServer.address().port}/test/browser/pdf-pinch-zoom.html`
  )
  await page.waitForFunction(() => window.pdfPinchHarness?.ready)
  await page
    .locator('.pdfViewer .page .textLayer span', { hasText: 'ANCHOR2' })
    .first()
    .waitFor({ timeout: 30_000 })

  const cdp = await context.newCDPSession(page)
  await cdp.send('Emulation.setTouchEmulationEnabled', {
    enabled: true,
    maxTouchPoints: 5
  })

  const frame = () =>
    page.evaluate(
      () =>
        new Promise((done) =>
          requestAnimationFrame(() => requestAnimationFrame(() => done(null)))
        )
    )
  const metrics = () => page.evaluate(() => window.pdfPinchHarness.metrics())
  const touch = (type, points) =>
    cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: points.map((point, index) => ({
        x: Math.round(point.x),
        y: Math.round(point.y),
        id: point.id ?? index + 1,
        radiusX: 2,
        radiusY: 2,
        force: 1
      }))
    })

  const pairs = (center, separation, angle = 0) => {
    const dx = (Math.cos(angle) * separation) / 2
    const dy = (Math.sin(angle) * separation) / 2
    return [
      { id: 1, x: center.x - dx, y: center.y - dy },
      { id: 2, x: center.x + dx, y: center.y + dy }
    ]
  }

  const gesture = async (from, to, steps = 8) => {
    await touch('touchStart', from)
    for (let step = 1; step <= steps; step++) {
      const ratio = step / steps
      await touch(
        'touchMove',
        from.map((point, index) => ({
          id: point.id,
          x: point.x + (to[index].x - point.x) * ratio,
          y: point.y + (to[index].y - point.y) * ratio
        }))
      )
      await frame()
    }
  }

  const scrollToPage = (pageNumber) =>
    page.evaluate((number) => {
      const container = document.querySelector(
        '.hamster-reader__pdf-viewer-container'
      )
      const target = document.querySelectorAll('.pdfViewer .page')[number - 1]
      if (!container || !target) throw new Error('missing page')
      const containerRect = container.getBoundingClientRect()
      const rect = target.getBoundingClientRect()
      container.scrollTop += rect.top - containerRect.top - 24
    }, pageNumber)

  const resetToPage2 = async () => {
    await page.evaluate(() => window.pdfPinchHarness.reset())
    await page.waitForFunction(
      () =>
        window.pdfPinchHarness.metrics().pages.length === 3 &&
        window.pdfPinchHarness.metrics().scale > 0
    )
    await page
      .locator('.pdfViewer .page .textLayer span', { hasText: 'ANCHOR2' })
      .first()
      .waitFor({ timeout: 30_000 })
    await frame()
    await page.evaluate(() => {
      const container = document.querySelector(
        '.hamster-reader__pdf-viewer-container'
      )
      container.scrollTop = 0
      container.scrollLeft = 0
    })
    await scrollToPage(2)
    await frame()
    return metrics()
  }

  // ---- C1 缩放上下限 ----
  {
    const before = await resetToPage2()
    const baseline = before.scale
    const center = before.anchor
    assert(center, 'C1 anchor marker missing')
    const start = pairs(center, 80)
    const end = pairs(center, 160)
    const originalStart = start.map((point) => ({ ...point }))
    await gesture(originalStart, end)
    const during = await metrics()
    await touch('touchEnd', [])
    await frame()
    const settled = await metrics()
    near(settled.scale / baseline, 2, 0.02, 'C1 2x ratio')
    near(settled.visualViewportScale, 1, 0.001, 'C1 visualViewport')
    report.cases.push({
      case: 'C1a',
      baseline,
      during: during.scale,
      settled: settled.scale
    })

    // 从 1× 拉到 320 => 3×（先捏回 1×）。
    const back = pairs(settled.anchor ?? center, 160)
    await gesture(back, pairs(settled.anchor ?? center, 80))
    await touch('touchEnd', [])
    await frame()
    const atOne = await metrics()
    near(atOne.scale / baseline, 1, 0.02, 'C1 back to 1x')

    const center2 = { x: 190, y: 320 }
    await gesture(pairs(center2, 80), pairs(center2, 320), 10)
    await touch('touchEnd', [])
    await frame()
    const clampHigh = await metrics()
    near(clampHigh.scale / baseline, 3, 0.02, 'C1 clamp 3x')

    const center3 = { x: 190, y: 320 }
    await gesture(pairs(center3, 300), pairs(center3, 40), 10)
    await touch('touchEnd', [])
    await frame()
    const clampLow = await metrics()
    near(clampLow.scale / baseline, 1, 0.02, 'C1 clamp 1x')
    report.cases.push({
      case: 'C1b',
      high: clampHigh.scale / baseline,
      low: clampLow.scale / baseline
    })
  }

  // ---- C2 中点跟随 ----
  {
    const start = await resetToPage2()
    const baseline = start.scale
    const marker = start.anchor
    assert(marker, 'C2 marker missing')
    const from = pairs(marker, 80)
    const shifted = { x: marker.x + 30, y: marker.y + 20 }
    const to = pairs(shifted, 160)
    await gesture(from, to)
    const midDuring = await metrics()
    await touch('touchEnd', [])
    await frame()
    const settled = await metrics()
    near(settled.scale / baseline, 2, 0.02, 'C2 scale')
    const anchorAfter = settled.anchor
    assert(anchorAfter, 'C2 anchor lost')
    near(anchorAfter.x, shifted.x, 4, 'C2 anchor x follows midpoint')
    near(anchorAfter.y, shifted.y, 4, 'C2 anchor y follows midpoint')
    const jump = Math.hypot(
      midDuring.anchor.x - settled.anchor.x,
      midDuring.anchor.y - settled.anchor.y
    )
    assert(jump <= 4, `C2 release jump ${jump.toFixed(2)}px > 4px`)
    report.cases.push({ case: 'C2', jump: Number(jump.toFixed(2)) })
  }

  // ---- C3 平移与回弹 ----
  {
    const start = await resetToPage2()
    const baseline = start.scale
    const marker = start.anchor
    assert(marker, 'C3 marker missing')
    await gesture(pairs(marker, 80), pairs(marker, 160))
    await touch('touchEnd', [])
    await frame()

    // 单指正文平移。
    const panFrom = { x: 60, y: 300 }
    const panTo = { x: 120, y: 380 }
    const beforePan = await metrics()
    await touch('touchStart', [{ id: 1, ...panFrom }])
    for (let step = 1; step <= 6; step++) {
      await touch('touchMove', [
        {
          id: 1,
          x: panFrom.x + ((panTo.x - panFrom.x) * step) / 6,
          y: panFrom.y + ((panTo.y - panFrom.y) * step) / 6
        }
      ])
      await frame()
    }
    const duringPan = await metrics()
    await touch('touchEnd', [])
    await frame()
    const afterPan = await metrics()
    near(
      duringPan.pages[1].left - beforePan.pages[1].left,
      panTo.x - panFrom.x,
      2,
      'C3 inner displacement x'
    )
    near(
      duringPan.pages[1].top - beforePan.pages[1].top,
      panTo.y - panFrom.y,
      2,
      'C3 inner displacement y'
    )
    near(
      afterPan.scale / baseline,
      beforePan.scale / baseline,
      0.02,
      'C3 pan keeps scale'
    )

    // 双指固定间距平移，倍率不变。
    const mid = { x: 190, y: 320 }
    await touch('touchStart', pairs(mid, 100))
    for (let step = 1; step <= 4; step++)
      await touch(
        'touchMove',
        pairs({ x: mid.x + step * 12, y: mid.y + step * 8 }, 100)
      )
    await frame()
    const twoFingerPan = await metrics()
    await touch('touchEnd', [])
    await frame()
    near(
      twoFingerPan.scale / baseline,
      afterPan.scale / baseline,
      0.02,
      'C3 two-finger pan keeps scale'
    )

    // 越界：先贴到右边界，再双指把内容继续向左拖过界。
    await page.evaluate(() => {
      const container = document.querySelector(
        '.hamster-reader__pdf-viewer-container'
      )
      container.scrollLeft = container.scrollWidth - container.clientWidth
    })
    await frame()
    const edge = await metrics()
    const maxLeft = edge.scrollWidth - edge.clientWidth
    const over = { x: 300, y: 320 }
    await touch('touchStart', pairs(over, 100))
    for (let step = 1; step <= 8; step++)
      await touch(
        'touchMove',
        pairs({ x: over.x - step * 25, y: over.y }, 100)
      )
    await frame()
    const damped = await metrics()
    const translateX = Number(
      /translate3d\((-?[\d.]+)px/.exec(damped.transform)?.[1] ?? 0
    )
    near(
      damped.scrollLeft,
      damped.scrollWidth - damped.clientWidth,
      2,
      'C3 clamps at right edge'
    )
    assert(
      Math.abs(translateX) > 0 && Math.abs(translateX) <= 48,
      `C3 damped overscroll ${translateX}px should be within (0,48]`
    )
    await touch('touchEnd', [])
    await page.waitForTimeout(320)
    const rebound = await metrics()
    assert.equal(rebound.transform, '', 'C3 rebound clears transform')
    near(
      rebound.scrollLeft,
      rebound.scrollWidth - rebound.clientWidth,
      2,
      'C3 rebound at legal boundary'
    )
    report.cases.push({
      case: 'C3',
      translateX,
      maxLeft,
      overscrollLimit: 48
    })
  }

  // ---- C4 回到基准 ----
  {
    await resetToPage2()
    const current = await metrics()
    const baseline = current.scale
    const marker = current.anchor
    assert(marker, 'C4 marker missing')
    await gesture(pairs(marker, 80), pairs(marker, 160))
    await touch('touchEnd', [])
    await frame()
    // 平移让原页 2 中段可见（保持在同一页）。
    await page.evaluate(() => {
      const container = document.querySelector(
        '.hamster-reader__pdf-viewer-container'
      )
      container.scrollTop += 60
    })
    await frame()
    const zoomed = await metrics()
    const zoomedMarker = zoomed.anchor
    assert(zoomedMarker, 'C4 marker lost at 2x')
    const finalMid = zoomedMarker
    await gesture(pairs(finalMid, 160), pairs(finalMid, 80))
    await touch('touchEnd', [])
    await frame()
    const landed = await metrics()
    near(landed.scale / baseline, 1, 0.02, 'C4 back to 1x')
    near(landed.scrollLeft, 0, 2, 'C4 baseline horizontal alignment')
    const landedMarker = landed.anchor
    assert(landedMarker, 'C4 page 2 must remain visible')
    near(landedMarker.y, finalMid.y, 4, 'C4 anchor Y at final midpoint')
    const page2 = landed.pages[1]
    assert(
      page2 &&
        page2.top < 640 &&
        page2.top + page2.height > 0,
      'C4 page 2 stays on screen'
    )
    // 普通纵向滚动恢复。
    const scrollBefore = landed.scrollTop
    await touch('touchStart', [{ id: 1, x: 200, y: 500 }])
    for (let step = 1; step <= 5; step++)
      await touch('touchMove', [{ id: 1, x: 200, y: 500 - step * 20 }])
    await touch('touchEnd', [])
    await page.waitForTimeout(120)
    const scrolled = await metrics()
    assert(
      scrolled.scrollTop > scrollBefore + 10,
      `C4 native scroll restored (${scrollBefore} -> ${scrolled.scrollTop})`
    )
    report.cases.push({
      case: 'C4',
      anchorErrorY: Number(Math.abs(landedMarker.y - finalMid.y).toFixed(2)),
      scrollBefore,
      scrollAfter: scrolled.scrollTop
    })
  }

  // ---- C5 输入优先级 ----
  {
    const start = await resetToPage2()
    const baseline = start.scale
    const marker = start.anchor
    assert(marker, 'C5 marker missing')
    // 长按未成立前加第二指：不产生选区。
    await page.evaluate(() => window.getSelection()?.removeAllRanges())
    await touch('touchStart', [{ id: 1, x: marker.x, y: marker.y }])
    await page.waitForTimeout(180)
    await touch('touchStart', [
      { id: 1, x: marker.x, y: marker.y },
      { id: 2, x: marker.x + 80, y: marker.y }
    ])
    await page.waitForTimeout(60)
    await touch('touchMove', [
      { id: 1, x: marker.x - 40, y: marker.y },
      { id: 2, x: marker.x + 120, y: marker.y }
    ])
    await frame()
    await touch('touchEnd', [])
    await page.waitForTimeout(600)
    const selection = await page.evaluate(
      () => window.getSelection()?.toString() ?? ''
    )
    assert.equal(selection, '', 'C5 pending long-press cancelled by pinch')
    const pinchSelection = await page.evaluate(
      () =>
        document.querySelectorAll('.hamster-reader__pdf-highlight-rect').length
    )
    assert.equal(pinchSelection, 0, 'C5 no highlight committed')

    // 已接管的选区手柄拖拽：第二指不改倍率。
    await page.evaluate(() => {
      document
        .querySelector('.hamster-reader__pdf-viewer-container')
        ?.setAttribute('data-pdf-handle-dragging', 'true')
    })
    const lockedBefore = await metrics()
    await touch('touchStart', pairs(marker, 80))
    await touch('touchMove', pairs(marker, 160))
    await frame()
    await touch('touchEnd', [])
    await frame()
    const lockedAfter = await metrics()
    near(
      lockedAfter.scale,
      lockedBefore.scale,
      0.001,
      'C5 active handle drag owns the sequence'
    )
    await page.evaluate(() => {
      document
        .querySelector('.hamster-reader__pdf-viewer-container')
        ?.removeAttribute('data-pdf-handle-dragging')
    })

    // 捏合后留一指扫动：不触发平移或翻页。
    const remainingBefore = await metrics()
    await touch('touchStart', pairs(remainingBefore.anchor ?? marker, 80))
    await touch('touchMove', pairs(remainingBefore.anchor ?? marker, 160))
    await touch('touchEnd', [{ id: 1, x: 220, y: 320 }])
    const held = await metrics()
    await touch('touchMove', [{ id: 1, x: 300, y: 420 }])
    await frame()
    await touch('touchEnd', [])
    await page.waitForTimeout(60)
    const afterHold = await metrics()
    near(
      afterHold.scrollTop,
      held.scrollTop,
      1,
      'C5 remaining finger cannot pan'
    )
    near(
      afterHold.scrollLeft,
      held.scrollLeft,
      1,
      'C5 remaining finger cannot scroll'
    )
    report.cases.push({
      case: 'C5',
      selection: JSON.stringify(selection),
      lockedDelta: Number(
        (lockedAfter.scale - lockedBefore.scale).toFixed(4)
      ),
      baseline
    })
  }

  // ---- C6 清理与换书 ----
  {
    const start = await resetToPage2()
    const marker = start.anchor
    assert(marker, 'C6 marker missing')
    const startScale = start.scale
    const startScroll = start.scrollTop
    await gesture(pairs(marker, 80), pairs(marker, 160))
    await frame()
    const zooming = await metrics()
    assert(zooming.scale > startScale, 'C6 pinch in progress')
    await touch('touchCancel', [])
    await frame()
    const cancelled = await metrics()
    near(cancelled.scale, startScale, 0.001, 'C6 cancel restores scale')
    near(cancelled.scrollTop, startScroll, 2, 'C6 cancel restores position')

    // 换文档后旧手势状态清理，新文档回到 1×。
    await gesture(pairs(marker, 80), pairs(marker, 160))
    await touch('touchEnd', [])
    await frame()
    await page.evaluate(() => window.pdfPinchHarness.swap())
    await page.waitForFunction(
      () =>
        window.pdfPinchHarness.metrics().pages.length === 2 &&
        window.pdfPinchHarness.metrics().scale > 0
    )
    await frame()
    const swapped = await metrics()
    near(swapped.scrollLeft, 0, 2, 'C6 new document baseline horizontal')
    assert.equal(swapped.touchAction, 'pan-x pan-y', 'C6 touch-action reset')
    report.cases.push({
      case: 'C6',
      cancelledScale: cancelled.scale,
      swappedScale: swapped.scale,
      touchAction: swapped.touchAction
    })
    await page.evaluate(() => window.pdfPinchHarness.restore())
    await page.waitForFunction(
      () => window.pdfPinchHarness.metrics().pages.length === 3
    )
  }

  assert.deepEqual(errors, [], `page errors: ${errors.join('; ')}`)
  console.log(JSON.stringify(report, null, 2))
  console.log('PASS C1–C6 pdf pinch zoom (Chromium CDP touch)')
} finally {
  await browser?.close()
  await server.close()
}
