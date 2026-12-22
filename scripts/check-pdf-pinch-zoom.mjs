import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import { chromium } from 'playwright'

// HAM-414 Chromium 验收：C1–C17（reader PDF Layout 自研双指缩放 + 输入仲裁）。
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
  page.setDefaultTimeout(30_000)
  await page.goto(
    `http://127.0.0.1:${server.httpServer.address().port}/test/browser/pdf-pinch-zoom.html`
  )
  await page.waitForFunction(() => window.pdfPinchHarness?.ready)
  await page
    .locator('.pdfViewer .page .textLayer span', { hasText: 'ANCHOR2' })
    .first()
    .waitFor()

  const cdp = await context.newCDPSession(page)
  await cdp.send('Emulation.setTouchEmulationEnabled', {
    enabled: true,
    maxTouchPoints: 5
  })

  const settle = () =>
    new Promise((done) =>
      requestAnimationFrame(() => requestAnimationFrame(() => done(null)))
    )
  const frame = () => page.evaluate(settle)
  const wait = (ms) => page.waitForTimeout(ms)
  const metrics = (column = 0) =>
    page.evaluate((col) => window.pdfPinchHarness.metrics(col), column)
  const counts = () => page.evaluate(() => window.pdfPinchHarness.counts())
  const generation = () =>
    page.evaluate(() => window.pdfPinchHarness.generation())
  const samples = () => page.evaluate(() => window.pdfPinchHarness.samples())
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

  const tapAt = async (x, y) => {
    await touch('touchStart', [{ id: 7, x, y }])
    await touch('touchEnd', [])
    await wait(60)
  }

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
    // Chromium 可能合并最后一帧的 touchmove；补发终点并等一帧再结束。
    await touch('touchMove', to)
    await frame()
  }

  const finish = async (type = 'touchEnd') => {
    await touch(type, [])
    await frame()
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

  const hardReset = async (pageCount = 3, query = '') => {
    await page.goto(
      `http://127.0.0.1:${server.httpServer.address().port}/test/browser/pdf-pinch-zoom.html${query}`
    )
    await page.waitForFunction(() => window.pdfPinchHarness?.ready)
    await page.waitForFunction((count) => {
      try {
        const state = window.pdfPinchHarness.metrics()
        return state.pages.length === count && state.scale > 0
      } catch {
        return false
      }
    }, pageCount)
    await page
      .locator('.pdfViewer .page .textLayer span', { hasText: 'ANCHOR2' })
      .first()
      .waitFor()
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

  const pinchTo = async (center, from, to, steps = 8) => {
    await gesture(pairs(center, from), pairs(center, to), steps)
    await finish()
  }

  // ---- C1 缩放上下限 ----
  {
    const before = await hardReset()
    const baseline = before.scale
    const center = before.anchor
    assert(center, 'C1 anchor marker missing')
    await gesture(pairs(center, 80), pairs(center, 160))
    await finish()
    const settled = await metrics()
    near(settled.scale / baseline, 2, 0.02, 'C1 2x ratio')
    near(settled.visualViewportScale, 1, 0.001, 'C1 visualViewport')

    // 从 1× 拉到 320 => 3×（先捏回 1×）。
    await gesture(
      pairs(settled.anchor ?? center, 160),
      pairs(settled.anchor ?? center, 80)
    )
    await finish()
    const atOne = await metrics()
    near(atOne.scale / baseline, 1, 0.02, 'C1 back to 1x')

    // 重新起手，捏到 3× 夹取。
    const fresh = await hardReset()
    const anchor3 = fresh.anchor
    assert(anchor3, 'C1 fresh anchor missing')
    await pinchTo(anchor3, 80, 320, 6)
    const clampHigh = await metrics()
    near(clampHigh.scale / baseline, 3, 0.02, 'C1 clamp 3x')

    await pinchTo(clampHigh.anchor ?? anchor3, 170, 8, 6)
    const clampLow = await metrics()
    const widest = clampLow.pages.reduce((a, b) => (b.width > a.width ? b : a))
    near(
      widest.width / clampLow.clientWidth,
      0.25,
      0.005,
      'C1 touch minimum width'
    )
    near(
      widest.left + widest.width / 2,
      clampLow.clientLeft + clampLow.clientWidth / 2,
      1,
      'C1 centered at minimum'
    )
    report.cases.push({
      case: 'C1',
      high: clampHigh.scale / baseline,
      lowViewportWidth: widest.width / clampLow.clientWidth
    })
  }

  // ---- C2 中点跟随 ----
  {
    const start = await hardReset()
    const baseline = start.scale
    const marker = start.anchor
    assert(marker, 'C2 marker missing')
    const shifted = { x: marker.x + 30, y: marker.y + 20 }
    await gesture(pairs(marker, 80), pairs(shifted, 160))
    const midDuring = await metrics()
    await finish()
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

  // ---- C3 平移与回弹（方向、时限、无滚动轴） ----
  {
    const start = await hardReset()
    const baseline = start.scale
    const marker = start.anchor
    assert(marker, 'C3 marker missing')
    await pinchTo(marker, 80, 160)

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
    await finish()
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
    near(afterPan.scale / baseline, 2, 0.02, 'C3 pan keeps scale')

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
    await finish()
    near(twoFingerPan.scale / baseline, 2, 0.02, 'C3 two-finger pan scale')

    // 右边界：内容继续向左拖过界 => 负向阻尼位移。
    await page.evaluate(() => {
      const container = document.querySelector(
        '.hamster-reader__pdf-viewer-container'
      )
      container.scrollLeft = container.scrollWidth - container.clientWidth
    })
    await frame()
    const over = { x: 300, y: 320 }
    await touch('touchStart', pairs(over, 100))
    for (let step = 1; step <= 8; step++)
      await touch('touchMove', pairs({ x: over.x - step * 25, y: over.y }, 100))
    await frame()
    const dampedRight = await metrics()
    await page.evaluate(() => {
      const content = document.querySelector('.pdfViewer')
      window.reboundDuration = new Promise((done) => {
        document.addEventListener(
          'touchend',
          () => {
            const released = performance.now()
            const observer = new MutationObserver(() => {
              if (content.style.transform) return
              observer.disconnect()
              done(performance.now() - released)
            })
            observer.observe(content, {
              attributes: true,
              attributeFilter: ['style']
            })
          },
          { capture: true, once: true }
        )
      })
    })
    await finish()
    const rightX = Number(
      /translate3d\((-?[\d.]+)px/.exec(dampedRight.transform)?.[1] ?? 0
    )
    assert(rightX < 0, `C3 right-edge damping must be negative, got ${rightX}`)
    assert(
      Math.abs(rightX) <= 48,
      `C3 right-edge damping ${rightX}px should be within 48px`
    )
    near(
      dampedRight.scrollLeft,
      dampedRight.scrollWidth - dampedRight.clientWidth,
      2,
      'C3 clamps at right edge'
    )
    await wait(100)
    const midRebound = await metrics()
    assert(midRebound.transform !== '', 'C3 rebound still animating at 100ms')
    const reboundMs = await page.evaluate(() => window.reboundDuration)
    // The mutation observer sees the first rendered frame after the deadline.
    assert(reboundMs <= 250 + 1000 / 60, `C3 rebound took ${reboundMs}ms`)
    const rebound = await metrics()
    assert.equal(rebound.transform, '', 'C3 rebound clears transform by 400ms')
    near(
      rebound.scrollLeft,
      rebound.scrollWidth - rebound.clientWidth,
      2,
      'C3 rebound at legal boundary'
    )

    // 左边界：内容向右拖过界 => 正向阻尼位移。
    await page.evaluate(() => {
      document.querySelector(
        '.hamster-reader__pdf-viewer-container'
      ).scrollLeft = 0
    })
    await frame()
    const left = { x: 80, y: 320 }
    await touch('touchStart', pairs(left, 100))
    for (let step = 1; step <= 8; step++)
      await touch('touchMove', pairs({ x: left.x + step * 25, y: left.y }, 100))
    await frame()
    const dampedLeft = await metrics()
    await finish()
    const leftX = Number(
      /translate3d\((-?[\d.]+)px/.exec(dampedLeft.transform)?.[1] ?? 0
    )
    assert(leftX > 0, `C3 left-edge damping must be positive, got ${leftX}`)
    await wait(50)
    assert.notEqual(
      (await metrics()).transform,
      '',
      'C3 interrupt a live rebound'
    )
    await touch('touchStart', pairs(mid, 80))
    await touch('touchMove', pairs({ x: mid.x - 32, y: mid.y }, 80))
    await frame()
    near((await metrics()).scrollLeft, 32, 2, 'C3 resumed layout anchor')
    await finish()
    assert.equal(
      (await metrics()).transform,
      '',
      'C3 left-edge rebound clears transform'
    )
    report.cases.push({
      case: 'C3',
      rightX,
      leftX,
      reboundMs
    })
  }

  // ---- C4 回到基准 ----
  {
    const current = await hardReset()
    const baseline = current.scale
    const marker = current.anchor
    assert(marker, 'C4 marker missing')
    await pinchTo(marker, 80, 160)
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
    await finish()
    const landed = await metrics()
    near(landed.scale / baseline, 1, 0.02, 'C4 back to 1x')
    near(landed.scrollLeft, 0, 2, 'C4 baseline horizontal alignment')
    assert.equal(landed.transform, '', 'C4 landing clears overscroll transform')
    const landedMarker = landed.anchor
    assert(landedMarker, 'C4 page 2 must remain visible')
    near(landedMarker.y, finalMid.y, 4, 'C4 anchor Y at final midpoint')
    const page2 = landed.pages[1]
    assert(
      page2 && page2.top < 640 && page2.top + page2.height > 0,
      'C4 page 2 stays on screen'
    )
    // 普通纵向滚动恢复。
    const scrollBefore = landed.scrollTop
    await touch('touchStart', [{ id: 1, x: 200, y: 500 }])
    for (let step = 1; step <= 5; step++)
      await touch('touchMove', [{ id: 1, x: 200, y: 500 - step * 20 }])
    await finish()
    await wait(120)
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

  // ---- C5 输入优先级：长按让位、阻塞认领、剩余触点 ----
  {
    const start = await hardReset()
    const baseline = start.scale
    const marker = start.anchor
    assert(marker, 'C5 marker missing')
    await page.evaluate(() => window.pdfPinchHarness.resetCounters())

    // 长按未成立前加第二指；两指静止超过 500ms 也不弹菜单。
    await page.evaluate(() => window.getSelection()?.removeAllRanges())
    await touch('touchStart', [{ id: 1, x: marker.x, y: marker.y }])
    await wait(180)
    await touch('touchStart', [
      { id: 1, x: marker.x, y: marker.y },
      { id: 2, x: marker.x + 80, y: marker.y }
    ])
    await wait(620)
    const holdToolbar = await page.evaluate(
      () =>
        document.querySelectorAll('.hsn-selection-popover').length > 0 ||
        (window.getSelection()?.toString() ?? '').length > 0
    )
    assert.equal(holdToolbar, false, 'C5 two-finger hold must not open menu')
    await touch('touchMove', [
      { id: 1, x: marker.x - 40, y: marker.y },
      { id: 2, x: marker.x + 120, y: marker.y }
    ])
    await frame()
    await finish()
    const pinchSelection = await page.evaluate(
      () =>
        document.querySelectorAll('.hamster-reader__pdf-highlight-rect').length
    )
    assert.equal(pinchSelection, 0, 'C5 no highlight committed')
    const selectionUI = await page
      .locator(
        '.hamster-reader__pdf-selection-preview, .hamster-reader__engine-handle, .hsn-selection-popover'
      )
      .count()
    assert.equal(selectionUI, 0, 'C5 no managed selection after release')
    assert(
      (await metrics()).scale > baseline + 0.05,
      'C5 pinch still scales after long-press handoff'
    )

    // 阻塞认领（真实拖拽进行中）：捏合让位。
    await hardReset()
    await page.evaluate(() => window.pdfPinchHarness.resetCounters())
    await page.evaluate(() => window.pdfPinchHarness.claimHost(true))
    const blockedBefore = await metrics()
    await pinchTo(marker, 80, 160)
    const blockedAfter = await metrics()
    near(
      blockedAfter.scale,
      blockedBefore.scale,
      0.001,
      'C5 blocking claim owns the sequence'
    )
    await page.evaluate(() => window.pdfPinchHarness.releaseHost())

    // 可取消认领（草稿）：捏合接管并通知取消。
    const claimBefore = await metrics()
    await page.evaluate(() => window.pdfPinchHarness.claimHost(false))
    await pinchTo(marker, 80, 160)
    const claimAfter = await metrics()
    assert(
      claimAfter.scale > claimBefore.scale + 0.05,
      'C5 cancelable claim yields to pinch'
    )
    assert(
      (await counts()).hostCancels >= 1,
      'C5 cancelable claim notified cancel'
    )
    await page.evaluate(() => window.pdfPinchHarness.releaseHost())

    // 捏合后留一指扫动：不触发平移或翻页。
    const remainingBefore = await metrics()
    await touch('touchStart', pairs(remainingBefore.anchor ?? marker, 80))
    await touch('touchMove', pairs(remainingBefore.anchor ?? marker, 160))
    await touch('touchEnd', [{ id: 1, x: 220, y: 320 }])
    const held = await metrics()
    await touch('touchMove', [{ id: 1, x: 300, y: 420 }])
    await frame()
    await finish()
    await wait(60)
    const afterHold = await metrics()
    near(afterHold.scrollTop, held.scrollTop, 1, 'C5 remaining finger no pan')
    near(
      afterHold.scrollLeft,
      held.scrollLeft,
      1,
      'C5 remaining finger no scroll'
    )
    report.cases.push({
      case: 'C5',
      holdMenu: holdToolbar,
      selectionUI,
      hostCancels: (await counts()).hostCancels,
      blockedScale: Number(
        (blockedAfter.scale - blockedBefore.scale).toFixed(4)
      )
    })
  }

  // ---- C6 清理与换书 ----
  {
    const start = await hardReset()
    const marker = start.anchor
    assert(marker, 'C6 marker missing')
    const startScale = start.scale
    const startScroll = start.scrollTop
    await gesture(pairs(marker, 80), pairs(marker, 160))
    await frame()
    assert((await metrics()).scale > startScale, 'C6 pinch in progress')
    await finish('touchCancel')
    const cancelled = await metrics()
    near(cancelled.scale, startScale, 0.001, 'C6 cancel restores scale')
    near(cancelled.scrollTop, startScroll, 2, 'C6 cancel restores position')

    // 取消后的首个点击不被抑制。
    await page.evaluate(() => {
      window.__clickProbe = 0
      document
        .querySelector('.hamster-reader__pdf-viewer-container')
        .addEventListener('click', () => {
          window.__clickProbe += 1
        })
    })
    await page.mouse.click(
      cancelled.anchor?.x ?? 200,
      cancelled.anchor?.y ?? 300
    )
    await frame()
    assert(
      (await page.evaluate(() => window.__clickProbe)) === 1,
      'C6 first click after cancel is delivered'
    )

    // 正常捏合结束后的首个点击仍被抑制。
    await pinchTo(marker, 80, 160)
    await page.evaluate(() => {
      window.__clickProbe = 0
    })
    await tapAt(200, 300)
    await frame()
    assert(
      (await page.evaluate(() => window.__clickProbe)) === 0,
      'C6 first click after pinch is suppressed'
    )
    await wait(600)
    await tapAt(150, 240)
    await frame()
    assert(
      (await page.evaluate(() => window.__clickProbe)) === 1,
      'C6 click delivered after suppression window'
    )

    // 同实例换源（不重挂）：旧手势状态清理，新文档回到基准。
    const center = { x: 190, y: 300 }
    const alive = pairs(center, 140)
    await gesture(pairs(center, 80), alive)
    const scroller = await page
      .locator('.hamster-reader__pdf-viewer-container')
      .elementHandle()
    await page.evaluate(() =>
      window.pdfPinchHarness.swapSameInstance('secondary')
    )
    await page.waitForFunction(
      () =>
        window.pdfPinchHarness.metrics().pages.length === 2 &&
        window.pdfPinchHarness.metrics().scale > 0
    )
    await frame()
    const swapped = await metrics()
    const sameScroller = await scroller.evaluate(
      (element) =>
        element ===
        document.querySelector('.hamster-reader__pdf-viewer-container')
    )
    assert.equal(sameScroller, true, 'C6 swap retains scroller')
    const newPair = pairs({ x: 190, y: 400 }, 80).map((point) => ({
      ...point,
      id: point.id + 2
    }))
    await touch('touchStart', [...alive, ...newPair])
    await touch('touchMove', [
      ...pairs(center, 220),
      { ...newPair[0], x: 70 },
      { ...newPair[1], x: 310 }
    ])
    await frame()
    near(
      (await metrics()).scale,
      swapped.scale,
      0.001,
      'C6 old batch survives source change'
    )
    await finish()
    await pinchTo(center, 80, 160)
    near(
      (await metrics()).scale,
      swapped.scale * 2,
      0.02,
      'C6 fresh batch on replacement'
    )
    near(swapped.scrollLeft, 0, 2, 'C6 same-instance swap horizontal baseline')
    assert.equal(swapped.touchAction, 'pan-x pan-y', 'C6 swap touch-action')
    assert.equal(swapped.transform, '', 'C6 swap clears transform')
    near(swapped.scale, start.scale, 0.02, 'C6 swap returns to fit baseline')
    await page.evaluate(() =>
      window.pdfPinchHarness.swapSameInstance('primary')
    )
    await page.waitForFunction(
      () => window.pdfPinchHarness.metrics().pages.length === 3
    )

    // 触摸中途切工具：手势结束、触摸策略恢复，后续触点不改倍率。
    await hardReset()
    const midTool = await metrics()
    await touch('touchStart', pairs(midTool.anchor, 80))
    await touch('touchMove', pairs(midTool.anchor, 140))
    await frame()
    const duringTool = await metrics()
    assert(
      duringTool.scale > midTool.scale,
      'C6 pinch active before tool switch'
    )
    await page.evaluate(() => window.pdfPinchHarness.setTool('drawing'))
    await frame()
    const afterTool = await metrics()
    assert.equal(
      afterTool.touchAction,
      'pan-x pan-y',
      'C6 tool switch resets touch-action'
    )
    await touch('touchMove', pairs(midTool.anchor, 220))
    await touch('touchStart', [...pairs(midTool.anchor, 220), newPair[0]])
    await touch('touchMove', [...pairs(midTool.anchor, 150), newPair[0]])
    await frame()
    near(
      (await metrics()).scale,
      afterTool.scale,
      0.001,
      'C6 tool switch stops in-flight pinch'
    )
    await finish()
    await page.evaluate(() => window.pdfPinchHarness.setTool('text-selection'))

    // 触摸中途切分栏：旧控制器卸载不报错。
    const midMode = await hardReset()
    await touch('touchStart', pairs(midMode.anchor, 80))
    await touch('touchMove', pairs(midMode.anchor, 140))
    await frame()
    const modeGen = await generation()
    await page.evaluate(() => window.pdfPinchHarness.setMode('dual'))
    await page.waitForFunction(
      (before) =>
        window.pdfPinchHarness.generation() > before &&
        document.querySelectorAll('.hamster-reader__pdf-viewer-container')
          .length === 2,
      modeGen
    )
    await finish()
    await wait(200)
    const backGen = await generation()
    await page.evaluate(() => window.pdfPinchHarness.setMode('single'))
    await page.waitForFunction((before) => {
      const list = document.querySelectorAll(
        '.hamster-reader__pdf-viewer-container'
      )
      return (
        window.pdfPinchHarness.generation() > before &&
        list.length === 1 &&
        list[0].querySelectorAll('.page').length === 3
      )
    }, backGen)
    report.cases.push({
      case: 'C6',
      sameScroller,
      cancelledScale: cancelled.scale,
      touchAction: swapped.touchAction
    })
  }

  // ---- C7 跨栏各一指不配对 ----
  {
    await hardReset()
    const dualGen = await generation()
    await page.evaluate(() => window.pdfPinchHarness.setMode('dual'))
    await page.waitForFunction((before) => {
      const list = document.querySelectorAll(
        '.hamster-reader__pdf-viewer-container'
      )
      return (
        window.pdfPinchHarness.generation() > before &&
        list.length === 2 &&
        [...list].every((item) => item.querySelectorAll('.page').length === 3)
      )
    }, dualGen)
    await frame()
    const center = (column) =>
      page.evaluate((col) => {
        const container = document.querySelectorAll(
          '.hamster-reader__pdf-viewer-container'
        )[col]
        const box = container
          .querySelectorAll('.page')[1]
          .getBoundingClientRect()
        return { x: box.left + box.width / 2, y: box.top + box.height / 2 }
      }, column)
    const left = await center(0)
    const right = await center(1)
    const beforeLeft = await metrics(0)
    const beforeRight = await metrics(1)
    await touch('touchStart', [
      { id: 1, x: left.x, y: left.y },
      { id: 2, x: right.x, y: right.y }
    ])
    for (let step = 1; step <= 4; step++) {
      await touch('touchMove', [
        { id: 1, x: left.x - step * 10, y: left.y },
        { id: 2, x: right.x + step * 10, y: right.y }
      ])
      await frame()
    }
    near(
      (await metrics(0)).scale,
      beforeLeft.scale,
      0.001,
      'C7 left column unaffected by cross-column finger'
    )
    near(
      (await metrics(1)).scale,
      beforeRight.scale,
      0.001,
      'C7 right column unaffected by cross-column finger'
    )
    await finish()
    const singleGen = await generation()
    await page.evaluate(() => window.pdfPinchHarness.setMode('single'))
    await page.waitForFunction((before) => {
      const list = document.querySelectorAll(
        '.hamster-reader__pdf-viewer-container'
      )
      return (
        window.pdfPinchHarness.generation() > before &&
        list.length === 1 &&
        list[0].querySelectorAll('.page').length === 3
      )
    }, singleGen)
    report.cases.push({ case: 'C7', columns: 2 })
  }

  // ---- C8 三指批次释放 ----
  {
    await hardReset()
    const start = await metrics()
    const center = start.anchor
    const ring = (radius) => [
      { id: 1, x: center.x - radius, y: center.y },
      { id: 2, x: center.x + radius, y: center.y },
      { id: 3, x: center.x, y: center.y + radius }
    ]
    await touch('touchStart', ring(40))
    for (let step = 1; step <= 6; step++) {
      await touch('touchMove', ring(40 + step * 20))
      await frame()
    }
    assert(
      (await metrics()).scale > start.scale,
      'C8 three-finger pinch scales'
    )
    await touch('touchEnd', [])
    await frame()
    const released = await metrics()
    assert.equal(released.touchAction, 'none', 'C8 zoomed touch-action none')
    const beforePan = released.scrollTop
    await touch('touchStart', [{ id: 1, x: 200, y: 500 }])
    for (let step = 1; step <= 5; step++)
      await touch('touchMove', [{ id: 1, x: 200, y: 500 - step * 20 }])
    await finish()
    await wait(80)
    assert(
      (await metrics()).scrollTop > beforePan + 10,
      'C8 batched release leaves no stale ownership'
    )
    report.cases.push({ case: 'C8', scale: (await metrics()).scale })
  }

  // ---- C9 真实矩形工具草稿让位 ----
  {
    await hardReset()
    await page.evaluate(() => window.pdfPinchHarness.resetCounters())
    await page.evaluate(() => window.pdfPinchHarness.setTool('rect-selection'))
    await frame()
    const start = await metrics()
    const marker = start.anchor
    assert(marker, 'C9 marker missing')
    // 鼠标指针画框：真实矩形工具草稿。
    await page.mouse.move(marker.x, marker.y)
    await page.mouse.down()
    for (let step = 1; step <= 3; step++) {
      await page.mouse.move(marker.x + step * 12, marker.y + step * 12)
      await frame()
    }
    await page.waitForSelector('.hamster-reader__pdf-rect-draft')
    // 第二指捏合接管：草稿取消，不提交矩形。
    await touch('touchStart', [
      { id: 1, x: marker.x + 36, y: marker.y + 36 },
      { id: 2, x: marker.x + 116, y: marker.y + 36 }
    ])
    for (let step = 1; step <= 6; step++) {
      await touch('touchMove', [
        { id: 1, x: marker.x + 36 - step * 10, y: marker.y + 36 },
        { id: 2, x: marker.x + 116 + step * 10, y: marker.y + 36 }
      ])
      await frame()
    }
    await finish()
    await page.mouse.up()
    const draft = await page.evaluate(
      () => document.querySelectorAll('.hamster-reader__pdf-rect-draft').length
    )
    assert.equal(draft, 0, 'C9 pinch cancels rect draft')
    assert.equal((await counts()).rects, 0, 'C9 no rect committed')
    assert(
      (await metrics()).scale > start.scale + 0.05,
      'C9 pinch takes over rect tool'
    )
    await page.evaluate(() => window.pdfPinchHarness.setTool('text-selection'))
    report.cases.push({ case: 'C9', rects: (await counts()).rects })
  }

  // ---- C10 真实绘图草稿让位 ----
  {
    await hardReset()
    await page.evaluate(() => window.pdfPinchHarness.resetCounters())
    await page.evaluate(() => window.pdfPinchHarness.setTool('drawing'))
    await page.waitForSelector('.hamster-reader__drawing-layer')
    await frame()
    const start = await metrics()
    const marker = start.anchor
    assert(marker, 'C10 marker missing')
    // 正向对照：鼠标画一笔会提交一次改动。
    await page.mouse.move(marker.x, marker.y)
    await page.mouse.down()
    for (let step = 1; step <= 5; step++) {
      await page.mouse.move(marker.x + step * 10, marker.y + step * 6)
      await frame()
    }
    await page.mouse.up()
    await wait(50)
    const positive = await counts()
    assert(positive.paintings >= 1, 'C10 single-finger stroke commits')
    // 起笔后第二指接管：草稿取消，不提交。
    await page.evaluate(() => window.pdfPinchHarness.resetCounters())
    const start2 = await metrics()
    await page.mouse.move(start2.anchor.x, start2.anchor.y)
    await page.mouse.down()
    for (let step = 1; step <= 2; step++) {
      await page.mouse.move(
        start2.anchor.x + step * 8,
        start2.anchor.y + step * 8
      )
      await frame()
    }
    await touch('touchStart', [
      { id: 1, x: start2.anchor.x + 16, y: start2.anchor.y + 16 },
      { id: 2, x: start2.anchor.x + 96, y: start2.anchor.y + 16 }
    ])
    for (let step = 1; step <= 6; step++) {
      await touch('touchMove', [
        { id: 1, x: start2.anchor.x + 16 - step * 10, y: start2.anchor.y + 16 },
        { id: 2, x: start2.anchor.x + 96 + step * 10, y: start2.anchor.y + 16 }
      ])
      await frame()
    }
    await finish()
    await page.mouse.up()
    await wait(80)
    assert.equal(
      (await counts()).paintings,
      0,
      'C10 pinch cancels in-flight drawing stroke'
    )
    assert(
      (await metrics()).scale > start2.scale + 0.05,
      'C10 pinch takes over drawing tool'
    )
    await page.evaluate(() => window.pdfPinchHarness.setTool('text-selection'))
    await hardReset()
    await page.evaluate(() => window.pdfPinchHarness.setTool('drawing'))
    await page.waitForSelector('.hamster-reader__drawing-layer')
    const stroke = async () => {
      await touch('touchStart', [{ id: 1, ...marker }])
      await touch('touchMove', [{ id: 1, x: marker.x + 16, y: marker.y + 8 }])
      await frame()
    }
    await stroke()
    await finish()
    const touchPositive = (await counts()).paintings
    assert.equal(touchPositive, 1, 'C10 a CDP touch stroke commits once')
    await page.evaluate(() => window.pdfPinchHarness.resetCounters())
    await stroke()
    const mid = { x: marker.x + 56, y: marker.y + 8 }
    await gesture(pairs(mid, 80), pairs(mid, 160))
    await finish()
    assert.equal(
      (await counts()).paintings,
      0,
      'C10 second finger cancels touch stroke'
    )
    assert(
      (await metrics()).scale > start.scale + 0.05,
      'C10 touch pinch owns drawing'
    )
    report.cases.push({
      case: 'C10',
      positivePaintings: positive.paintings,
      touchPositive,
      touchCancelled: (await counts()).paintings
    })
  }

  // ---- C11 侧栏宿主拖拽：阻塞/可取消标记 ----
  {
    await hardReset()
    const start = await metrics()
    const marker = start.anchor
    // 阻塞标记：捏合让位。
    await page.evaluate(() => window.pdfPinchHarness.markHost(true))
    await pinchTo(marker, 80, 160)
    near((await metrics()).scale, start.scale, 0.001, 'C11 block marker owns')
    await page.evaluate(() => window.pdfPinchHarness.clearHostMark())

    // 可取消标记：捏合接管并派发取消事件。
    await page.evaluate(() => window.pdfPinchHarness.resetCounters())
    await page.evaluate(() => window.pdfPinchHarness.listenMarkerCancel())
    await page.evaluate(() => window.pdfPinchHarness.markHost(false))
    await pinchTo(marker, 80, 160)
    const after = await metrics()
    assert(after.scale > start.scale + 0.05, 'C11 cancel marker yields')
    assert(
      (await counts()).markerCancels >= 1,
      'C11 cancel marker notified pdf-input-cancel'
    )
    assert.equal(
      await page.evaluate(
        () =>
          document
            .querySelector('[data-testid="host-drag"]')
            ?.getAttribute('data-pdf-input-claim') ?? null
      ),
      null,
      'C11 cancel marker attribute cleared'
    )
    await page.evaluate(() => window.pdfPinchHarness.clearHostMark())
    report.cases.push({
      case: 'C11',
      markerCancels: (await counts()).markerCancels
    })
  }

  // ---- C12 受控倍率：回声去重与外部变更结算 ----
  {
    await hardReset()
    // 底栏 zoom 菜单驱动宿主侧受控 scale；metrics.scale 取 DOM 宽度，
    // 含裁切系数，因此以 100% 的 DOM 宽度为 unit 做相对断言。
    const beforeUnit = (await metrics()).scale
    const selectZoom = async (label) => {
      await page.getByTestId('tool-bottom-bar-layout-zoom').click()
      await page.getByRole('menuitem', { name: label, exact: true }).click()
      await frame()
    }
    await selectZoom('100%')
    await page.waitForFunction((base) => {
      const scale = window.pdfPinchHarness.metrics().scale
      return Math.abs(scale - base) > 0.01
    }, beforeUnit)
    const start = await metrics()
    const unit = start.scale
    await pinchTo({ x: 190, y: 250 }, 80, 160)
    const zoomed = await metrics()
    near(zoomed.scale, unit * 2, unit * 0.02, 'C12 pinch from explicit scale')
    // 手势结束后的宿主重渲染（受控 scale 仍是旧值）不得改变倍率或基准。
    await page.evaluate(() => window.pdfPinchHarness.resetCounters())
    await wait(120)
    near(
      (await metrics()).scale,
      zoomed.scale,
      unit * 0.001,
      'C12 delayed echo ignored'
    )
    await pinchTo({ x: 190, y: 320 }, 80, 160)
    near(
      (await metrics()).scale,
      unit * 3,
      unit * 0.02,
      'C12 baseline kept after echo'
    )

    // 真实外部修改：结算手势并作为新基准。
    await selectZoom('50%')
    await page.waitForFunction((target) => {
      return Math.abs(window.pdfPinchHarness.metrics().scale - target) <= 0.01
    }, unit / 2)
    await pinchTo({ x: 190, y: 320 }, 80, 160)
    near(
      (await metrics()).scale,
      unit,
      unit * 0.02,
      'C12 external change rebases'
    )
    await selectZoom('适配宽度')
    await hardReset(3, '?viewer')
    await page.evaluate(() => window.pdfPinchHarness.setScale(1))
    await frame()
    const mid = { x: 190, y: 300 }
    await gesture(pairs(mid, 80), pairs(mid, 160))
    const gestureScale = (await metrics()).scale
    const echoes = await page.evaluate(() =>
      window.pdfPinchHarness
        .scaleEchoes()
        .filter((value) => value > 1 && value < 2)
    )
    assert(echoes.length >= 3, 'C12 distinct intermediate notices')
    await page.evaluate(() => window.pdfPinchHarness.setScale(0.5))
    await frame()
    near((await metrics()).scale, gestureScale, 0.01, 'C12 command deferred')
    await page.evaluate((v) => window.pdfPinchHarness.setScale(v), echoes[0])
    await frame()
    await finish()
    const commandScale = (await metrics()).scale
    near(commandScale, unit / 2, 0.01, 'C12 pending command survives echo')
    for (const value of echoes.slice(1, 4).reverse()) {
      await frame()
      await page.evaluate((v) => window.pdfPinchHarness.setScale(v), value)
      await frame()
      near((await metrics()).scale, commandScale, 0.001, 'C12 multi-frame echo')
    }
    const same = echoes[1]
    await page.evaluate((v) => window.pdfPinchHarness.setScale(v, true), same)
    await frame()
    const explicit = (await metrics()).scale
    near(
      explicit,
      same * unit,
      0.01,
      'C12 revision disambiguates identical prop'
    )
    report.cases.push({
      case: 'C12',
      unit: Number(unit.toFixed(3)),
      gestureScale,
      commandScale,
      echoes,
      explicit
    })
  }

  // C12: delayed numeric feedback from a preceding pinch, without a revision.
  {
    await hardReset(3, '?viewer')
    const setScale = (value) =>
      page.evaluate((v) => window.pdfPinchHarness.setScale(v), value)
    await setScale(1)
    await frame()
    const center = { x: 190, y: 260 }
    await gesture(pairs(center, 80), pairs(center, 160), 5)
    await finish()
    const firstScale = (await metrics()).scale
    const firstEcho = await page.evaluate(() =>
      window.pdfPinchHarness.scaleEchoes().at(-1)
    )
    near(firstEcho, 2, 0.001, 'C12 first pinch published 2x')
    await gesture(pairs(center, 80), pairs(center, 104), 4)
    const secondScale = (await metrics()).scale
    assert(secondScale > firstScale + 0.1, 'C12 second pinch changes scale')
    await setScale(firstEcho)
    await frame()
    const held = (await metrics()).scale
    await finish()
    await wait(200)
    const released = (await metrics()).scale
    const acrossPinches = { firstEcho, firstScale, secondScale, held, released }
    console.log('C12 across pinches', JSON.stringify(acrossPinches))
    near(held, secondScale, 0.01, 'C12 previous pinch echo during hold')
    near(released, secondScale, 0.01, 'C12 previous pinch echo after release')

    // Deliver a different prop so the expired value below is a fresh update.
    const latest = await page.evaluate(() =>
      window.pdfPinchHarness.scaleEchoes().at(-1)
    )
    await setScale(latest)
    await frame()
    await wait(3100)
    await setScale(firstEcho)
    await frame()
    const afterExpiry = (await metrics()).scale
    near(
      afterExpiry,
      firstScale,
      0.01,
      'C12 expired echo is an external command'
    )
    report.cases.push({
      case: 'C12 across pinches',
      ...acrossPinches,
      afterExpiry
    })
  }

  // ---- C13 进度门控：暂停 / 结束 / 取消 / 跨页 ----
  {
    const start = await hardReset(3, '?viewer')
    const marker = start.anchor
    await page.evaluate(() => window.pdfPinchHarness.clearSamples())
    await touch('touchStart', pairs(marker, 80))
    for (let step = 1; step <= 3; step++) {
      await touch('touchMove', pairs(marker, 80 + step * 20))
      await frame()
      await wait(180)
      const midSamples = await samples()
      assert.equal(
        midSamples.length,
        0,
        'C13 no progress samples during active gesture'
      )
    }
    await finish()
    await wait(400)
    await page.evaluate(() =>
      document
        .querySelector('.hamster-reader__pdf-viewer-container')
        .dispatchEvent(new Event('scrollend'))
    )
    await frame()
    const afterEnd = await samples()
    assert.equal(afterEnd.length, 1, 'C13 exactly one viewer report after end')
    assert.equal(afterEnd.at(-1).page, 2, 'C13 settled report stays on page 2')

    // 取消：回到手势前位置，仍只上报一次稳定锚点。
    const beforeCancel = await metrics()
    await page.evaluate(() => window.pdfPinchHarness.clearSamples())
    await touch('touchStart', pairs(beforeCancel.anchor, 80))
    await touch('touchMove', pairs(beforeCancel.anchor, 150))
    await frame()
    await wait(150)
    assert.equal(
      (await samples()).length,
      0,
      'C13 no samples mid-cancel gesture'
    )
    await finish('touchCancel')
    await wait(400)
    const afterCancel = await samples()
    assert.deepEqual(
      afterCancel,
      afterEnd,
      'C13 exactly one report at restored percentage'
    )
    {
      assert.equal(
        afterCancel.at(-1).page,
        beforeCancel.pages.findIndex(
          (box) => box.top <= 320 && box.top + box.height > 320
        ) + 1,
        'C13 cancel report matches restored page'
      )
    }

    // 跨页：在中缝处捏合，结束时按稳定页面上报。
    await page.evaluate(() => {
      const container = document.querySelector(
        '.hamster-reader__pdf-viewer-container'
      )
      const pages = container.querySelectorAll('.page')
      container.scrollTop = pages[1].offsetTop + pages[1].offsetHeight - 100
    })
    await frame()
    const gap = await page.evaluate(() => {
      const container = document.querySelector(
        '.hamster-reader__pdf-viewer-container'
      )
      const box = container.getBoundingClientRect()
      return { x: box.left + box.width / 2, y: box.top + box.height / 2 }
    })
    await page.evaluate(() => window.pdfPinchHarness.clearSamples())
    assert(
      (await metrics()).pages[1].top < 0 && (await metrics()).pages[2].top > 0,
      'C13 viewport starts on page 2'
    )
    await gesture(pairs(gap, 80), pairs({ x: gap.x, y: 60 }, 160))
    await finish()
    await wait(400)
    const cross = await samples()
    assert.equal(cross.length, 1, 'C13 cross-page viewer report count')
    assert.equal(cross[0].page, 3, 'C13 anchor advanced to page 3')
    const visiblePage =
      (await page.evaluate(() => {
        const container = document.querySelector(
          '.hamster-reader__pdf-viewer-container'
        )
        const center =
          container.getBoundingClientRect().top + container.clientHeight / 2
        const pages = [...container.querySelectorAll('.page')]
        const hit = pages.findIndex((item) => {
          const rect = item.getBoundingClientRect()
          return rect.top <= center && center <= rect.top + rect.height
        })
        if (hit >= 0) return hit
        const next = pages.findIndex(
          (item) => item.getBoundingClientRect().top >= center
        )
        return next >= 0 ? next : pages.length - 1
      })) + 1
    assert(
      Math.abs(cross.at(-1).page - visiblePage) <= 1,
      `C13 cross-page report page ${cross.at(-1).page} near visible ${visiblePage}`
    )
    report.cases.push({
      case: 'C13',
      afterEnd: afterEnd.length,
      afterCancel: afterCancel.length,
      restored: afterCancel[0],
      crossCount: cross.length,
      crossPage: cross.at(-1).page
    })
  }

  // ---- C14 无滚动轴不产生阻尼位移 ----
  {
    await hardReset()
    const compactGen = await generation()
    await page.evaluate(() => window.pdfPinchHarness.setDoc('compact'))
    await page.waitForFunction(
      (before) =>
        window.pdfPinchHarness.generation() > before &&
        window.pdfPinchHarness.metrics().pages.length === 1,
      compactGen
    )
    await page
      .locator('.pdfViewer .page .textLayer span', {
        hasText: 'COMPACT ANCHOR'
      })
      .waitFor()
    await frame()
    const start = await metrics()
    const marker = await page.evaluate(() => {
      const page = document.querySelector('.pdfViewer .page')
      const box = page.getBoundingClientRect()
      return { x: box.left + box.width / 2, y: box.top + box.height / 2 }
    })
    await gesture(pairs(marker, 80), pairs(marker, 160))
    await finish()
    const zoomed = await metrics()
    assert(zoomed.scale > start.scale * 1.5, 'C14 compact zoomed')
    assert(
      zoomed.scrollHeight - zoomed.clientHeight <= 1,
      'C14 vertical axis still unscrollable'
    )
    const center = { x: marker.x, y: marker.y }
    await touch('touchStart', pairs(center, 100))
    for (let step = 1; step <= 8; step++)
      await touch(
        'touchMove',
        pairs({ x: center.x, y: center.y + step * 20 }, 100)
      )
    await frame()
    const dragged = await metrics()
    await finish()
    assert.equal(
      dragged.transform,
      '',
      'C14 damped translate must stay off unscrollable axis'
    )
    near(dragged.scrollTop, 0, 1, 'C14 unscrollable axis clamped')
    const primaryGen = await generation()
    await page.evaluate(() => window.pdfPinchHarness.setDoc('primary'))
    await page.waitForFunction(
      (before) =>
        window.pdfPinchHarness.generation() > before &&
        window.pdfPinchHarness.metrics().pages.length === 3,
      primaryGen
    )
    report.cases.push({ case: 'C14', transform: dragged.transform })
  }

  // ---- C15 长按菜单在单指下可用（对照） ----
  {
    await hardReset()
    const start = await metrics()
    const marker = start.anchor
    await touch('touchStart', [{ id: 1, x: marker.x, y: marker.y }])
    await wait(700)
    // 手指未抬起时选中态会抑制 popover（touchSelectionPressed），抬手后再断言。
    await finish()
    await frame()
    await wait(200)
    const selected = await page.evaluate(() => ({
      popover: document.querySelectorAll('.hsn-selection-popover').length,
      preview: document.querySelectorAll(
        '.hamster-reader__pdf-selection-preview'
      ).length,
      handles: document.querySelectorAll('.hamster-reader__engine-handle')
        .length
    }))
    assert(
      selected.popover + selected.preview + selected.handles > 0,
      `C15 single-finger long press still selects: ${JSON.stringify(selected)}`
    )
    const handle = await page
      .locator('.hamster-reader__engine-handle')
      .last()
      .boundingBox()
    const owner = {
      id: 3,
      x: handle.x + handle.width / 2,
      y: handle.y + handle.height / 2
    }
    const body = { x: 190, y: 400 }
    const dragging = page.locator('[data-pdf-handle-dragging]')
    await touch('touchStart', [owner])
    assert.equal(await dragging.count(), 1, 'C15 handle owns drag')
    await touch('touchMove', [{ ...owner, x: owner.x + 4 }])
    await touch('touchStart', [
      { ...owner, x: owner.x + 4 },
      pairs(body, 80)[0]
    ])
    await touch('touchStart', [
      { ...owner, x: owner.x + 4 },
      ...pairs(body, 80)
    ])
    await touch('touchMove', [
      { ...owner, x: owner.x + 12 },
      ...pairs(body, 200)
    ])
    await frame()
    assert.equal(
      await dragging.count(),
      1,
      'C15 third finger preserves active handle'
    )
    near((await metrics()).scale, start.scale, 0.001, 'C15 handle has priority')
    await finish()
    assert.equal(await dragging.count(), 0, 'C15 owner releases claim')
    await pinchTo(body, 80, 160)
    assert(
      (await metrics()).scale > start.scale + 0.05,
      'C15 next gesture recovers'
    )
    await page.evaluate(() => window.getSelection()?.removeAllRanges())
    report.cases.push({
      case: 'C15',
      selected,
      thirdFingerScale: start.scale,
      recoveredScale: (await metrics()).scale
    })
  }

  // The fixture is 600 PDF points, or 800 CSS px at PDF.js scale 1.
  {
    await page.setViewportSize({ width: 1000, height: 720 })
    const waitForPages = (count, width, pageIndex = 0) =>
      page.waitForFunction(
        ({ count, width, pageIndex }) => {
          const pages = document.querySelectorAll('.pdfViewer .page')
          return (
            pages.length === count &&
            Math.abs(pages[pageIndex].getBoundingClientRect().width - width) <=
              1
          )
        },
        { count, width, pageIndex }
      )
    const wide = await hardReset(3, '?persistence&width=960')
    near(wide.pages[0].width, 800, 1, '120% fit starts at 100%')
    const initial = await hardReset(3, '?persistence&width=640')
    near(initial.pages[0].width, 640, 1, '80% fit starts at 80%')
    await pinchTo(initial.anchor, 80, 120)
    const zoomed = await metrics()
    near(zoomed.pages[0].width, 960, 1, 'pinch applies 120% absolute zoom')
    const saved = await page
      .waitForFunction(() => {
        const progress = JSON.parse(
          sessionStorage.getItem('pdf-progress:primary') ?? '{}'
        ).layoutReadingProgress
        return progress?.pdfZoom?.scale > 1 ? progress : undefined
      })
      .then((handle) => handle.jsonValue())
    await page.evaluate(() =>
      window.pdfPinchHarness.swapSameInstance('secondary')
    )
    await waitForPages(2, 640)
    near(
      (await metrics()).pages[0].width,
      640,
      1,
      'another PDF gets its own initial zoom'
    )
    await page.evaluate(() =>
      window.pdfPinchHarness.swapSameInstance('primary')
    )
    await waitForPages(3, zoomed.pages[1].width, 1)
    near(
      (await metrics()).pages[1].width,
      zoomed.pages[1].width,
      1,
      'switching back restores zoom'
    )
    await page.reload()
    await waitForPages(3, zoomed.pages[1].width, 1)
    near(
      (await metrics()).pages[1].width,
      zoomed.pages[1].width,
      1,
      'reload restores zoom'
    )
    await page.waitForFunction(
      (scrollTop) =>
        Math.abs(window.pdfPinchHarness.metrics().scrollTop - scrollTop) <= 2,
      zoomed.scrollTop
    )
    report.cases.push({
      case: 'HAM-439 saved zoom',
      widePageWidth: wide.pages[0].width,
      initialPageWidth: initial.pages[0].width,
      reopenedPageWidth: (await metrics()).pages[1].width,
      saved
    })

    await page.evaluate(() => sessionStorage.removeItem('pdf-progress:primary'))
    const withoutProgress = await hardReset(3, '?persistence&width=640')
    near(
      withoutProgress.pages[0].width,
      640,
      1,
      'initial width before late progress'
    )
    await page.evaluate(() =>
      window.pdfPinchHarness.setLayoutProgress({
        pageNumber: 2,
        verticalPercentage: 40,
        pdfZoom: { scale: 1.2, baseline: 0.8 }
      })
    )
    const restored = await page
      .waitForFunction(() => {
        const container = document.querySelector(
          '.hamster-reader__pdf-viewer-container'
        )
        const target = container?.querySelector(
          '.pdfViewer .page[data-page-number="2"]'
        )
        if (!target) return undefined
        const box = target.getBoundingClientRect()
        const top = container.getBoundingClientRect().top + container.clientTop
        const verticalPercentage = (100 * (top - box.top)) / box.height
        return Math.abs(box.width - 960) <= 1 &&
          Math.abs(verticalPercentage - 40) < 0.15
          ? { width: box.width, verticalPercentage }
          : undefined
      })
      .then((handle) => handle.jsonValue())
    report.cases.push({
      case: 'HAM-439 late progress',
      restored
    })

    await page.evaluate(() => sessionStorage.removeItem('pdf-progress:primary'))
    const beforeFailure = await hardReset(3, '?persistence&width=640')
    const invalidProgress = {
      pageNumber: 2,
      textId: 'missing',
      text: 'missing',
      offset: 100000,
      pdfZoom: { scale: 1.2, baseline: 0.6 }
    }
    await page.evaluate(
      (progress) => window.pdfPinchHarness.setLayoutProgress(progress),
      invalidProgress
    )
    await page
      .getByRole('alert')
      .getByText('文字位置无法定位，原数据已保留')
      .waitFor()
    const afterFailure = await metrics()
    near(
      afterFailure.pages[1].width,
      beforeFailure.pages[1].width,
      1,
      'failed restore rolls back page width'
    )
    near(
      afterFailure.scrollTop,
      beforeFailure.scrollTop,
      1,
      'failed restore rolls back vertical scroll'
    )
    near(
      afterFailure.scrollLeft,
      beforeFailure.scrollLeft,
      1,
      'failed restore rolls back horizontal scroll'
    )
    await pinchTo({ x: 320, y: 300 }, 80, 320)
    const clampedWidth = (await metrics()).pages[1].width
    near(
      clampedWidth,
      1920,
      2,
      'failed restore preserves the original gesture baseline'
    )
    report.cases.push({
      case: 'HAM-439 invalid late text anchor',
      beforeWidth: beforeFailure.pages[1].width,
      restoredWidth: afterFailure.pages[1].width,
      restoredScrollTop: afterFailure.scrollTop,
      clampedWidth
    })

    await page.addInitScript(() =>
      sessionStorage.removeItem('pdf-progress:primary')
    )
    const stable = await hardReset(3, '?persistence&width=640')
    near(stable.pages[1].width, 640, 1, 'stable width before active wheel')
    const during = await page.evaluate(async (progress) => {
      const container = document.querySelector(
        '.hamster-reader__pdf-viewer-container'
      )
      const bounds = container.getBoundingClientRect()
      container.dispatchEvent(
        new WheelEvent('wheel', {
          bubbles: true,
          cancelable: true,
          ctrlKey: true,
          deltaY: -100,
          clientX: bounds.left + 360,
          clientY: bounds.top + 380
        })
      )
      // Read after the zoom frame and send progress before wheel idle.
      await new Promise(requestAnimationFrame)
      const active = container.hasAttribute('data-pdf-zooming')
      const { scrollTop, scrollLeft, pages } = window.pdfPinchHarness.metrics()
      window.pdfPinchHarness.setLayoutProgress(progress)
      return { active, width: pages[1].width, scrollTop, scrollLeft }
    }, invalidProgress)
    assert(during.active, 'wheel gesture is active before late progress')
    assert(during.width > stable.pages[1].width, 'wheel changes page width')
    assert.notEqual(
      during.scrollTop,
      stable.scrollTop,
      'wheel changes vertical scroll'
    )
    assert.notEqual(
      during.scrollLeft,
      stable.scrollLeft,
      'wheel changes horizontal scroll'
    )
    await page
      .getByRole('alert')
      .getByText('文字位置无法定位，原数据已保留')
      .waitFor()
    const rolledBack = await metrics()
    near(
      rolledBack.pages[1].width,
      stable.pages[1].width,
      1,
      'failed restore rolls back active wheel page width'
    )
    near(
      rolledBack.scrollTop,
      stable.scrollTop,
      1,
      'failed restore rolls back active wheel vertical scroll'
    )
    near(
      rolledBack.scrollLeft,
      stable.scrollLeft,
      1,
      'failed restore rolls back active wheel horizontal scroll'
    )
    report.cases.push({
      case: 'HAM-439 invalid late text anchor during wheel zoom',
      stable: {
        width: stable.pages[1].width,
        scrollTop: stable.scrollTop,
        scrollLeft: stable.scrollLeft
      },
      during,
      rolledBack: {
        width: rolledBack.pages[1].width,
        scrollTop: rolledBack.scrollTop,
        scrollLeft: rolledBack.scrollLeft
      }
    })
  }

  // ---- C18 放大后单指惯性滚动与横向平移 ----
  {
    await page.setViewportSize({ width: 420, height: 720 })
    const swipe = async (from, to, steps = 4) => {
      await touch('touchStart', [{ id: 1, ...from }])
      for (let step = 1; step <= steps; step++) {
        const ratio = step / steps
        await touch('touchMove', [
          {
            id: 1,
            x: from.x + (to.x - from.x) * ratio,
            y: from.y + (to.y - from.y) * ratio
          }
        ])
        await wait(12)
      }
      await touch('touchEnd', [])
    }

    const start = await hardReset()
    const baseline = start.scale
    const marker = start.anchor
    assert(marker, 'C18 marker missing')
    await pinchTo(marker, 80, 160)
    const zoomed = await metrics()
    near(zoomed.scale / baseline, 2, 0.02, 'C18 zoomed 2x')
    assert.equal(zoomed.touchAction, 'none', 'C18 zoomed touch-action none')

    const before = zoomed.scrollTop
    await swipe({ x: 200, y: 500 }, { x: 200, y: 320 }, 6)
    await frame()
    const released = await metrics()
    assert(
      released.scrollTop > before + 10,
      `C18 zoomed drag scrolls (${before} -> ${released.scrollTop})`
    )
    await wait(350)
    const later = await metrics()
    assert(
      later.scrollTop > released.scrollTop + 20,
      `C18 zoomed inertia continues (${released.scrollTop} -> ${later.scrollTop})`
    )
    await wait(1300)
    const settled = await metrics()
    assert.equal(settled.transform, '', 'C18 inertia settles cleanly')

    const horizontalBefore = settled.scrollLeft
    await touch('touchStart', [{ id: 1, x: 280, y: 360 }])
    for (let step = 1; step <= 4; step++) {
      await touch('touchMove', [{ id: 1, x: 280 - step * 30, y: 360 }])
      await frame()
    }
    const duringHorizontal = await metrics()
    await finish()
    assert(
      duringHorizontal.scrollLeft > horizontalBefore + 30,
      `C18 zoomed horizontal pan still works (${horizontalBefore} -> ${duringHorizontal.scrollLeft})`
    )
    await wait(1000)

    await hardReset()
    const baseBefore = (await metrics()).scrollTop
    await swipe({ x: 200, y: 500 }, { x: 200, y: 320 }, 6)
    await frame()
    const baseReleased = await metrics()
    await wait(350)
    const baseLater = await metrics()
    assert(
      baseLater.scrollTop > baseReleased.scrollTop + 20,
      `C18 baseline inertia continues (${baseReleased.scrollTop} -> ${baseLater.scrollTop})`
    )
    report.cases.push({
      case: 'C18',
      zoomed: {
        before,
        released: released.scrollTop,
        later: later.scrollTop,
        horizontalBefore,
        horizontalDuring: duringHorizontal.scrollLeft
      },
      baseline: {
        before: baseBefore,
        released: baseReleased.scrollTop,
        later: baseLater.scrollTop
      }
    })
  }

  // ---- C19 放大后起步跟随与惯性中再次拖动 ----
  {
    const installTrace = async () => {
      await page.evaluate(() => {
        const container = document.querySelector(
          '.hamster-reader__pdf-viewer-container'
        )
        if (!window.__c19) {
          const state = {
            pointers: [],
            scrolls: [],
            down: null,
            downTop: 0
          }
          window.__c19 = state
          document.addEventListener(
            'pointerdown',
            (event) => {
              if (event.pointerType !== 'touch') return
              state.down = {
                x: event.clientX,
                y: event.clientY,
                t: performance.now()
              }
              state.downTop = container.scrollTop
            },
            { capture: true, passive: true }
          )
          document.addEventListener(
            'pointermove',
            (event) => {
              if (event.pointerType !== 'touch') return
              state.pointers.push({
                t: performance.now(),
                x: event.clientX,
                y: event.clientY
              })
            },
            { capture: true, passive: true }
          )
          container.addEventListener(
            'scroll',
            () => {
              state.scrolls.push({
                t: performance.now(),
                top: container.scrollTop
              })
            },
            { passive: true }
          )
        }
        window.__c19.pointers = []
        window.__c19.scrolls = []
        window.__c19.down = null
        window.__c19.downTop = container.scrollTop
      })
    }
    const readTrace = () => page.evaluate(() => ({ ...window.__c19 }))
    const dragTiming = (trace) => {
      const down = trace.down
      assert(down, 'C19 pointerdown missing')
      const move = trace.pointers.find(
        (point) => point.x !== down.x || point.y !== down.y
      )
      assert(move, 'C19 first pointer displacement missing')
      const scroll = trace.scrolls.find(
        (entry) =>
          entry.t >= move.t && Math.abs(entry.top - trace.downTop) > 0.5
      )
      assert(scroll, 'C19 first scroll after displacement missing')
      return {
        firstDisplacement: {
          t: move.t,
          dx: move.x - down.x,
          dy: move.y - down.y
        },
        firstScroll: {
          t: scroll.t,
          top: scroll.top,
          delta: scroll.top - trace.downTop
        },
        delay: Number((scroll.t - move.t).toFixed(1))
      }
    }
    const stepDrag = async (from, to, steps = 5, strict = true) => {
      await installTrace()
      await touch('touchStart', [{ id: 1, ...from }])
      for (let step = 1; step <= steps; step++) {
        const ratio = step / steps
        await touch('touchMove', [
          {
            id: 1,
            x: from.x + (to.x - from.x) * ratio,
            y: from.y + (to.y - from.y) * ratio
          }
        ])
        if (step < steps) await wait(20)
      }
      await touch('touchEnd', [])
      const trace = await readTrace()
      const timing = dragTiming(trace)
      if (strict) {
        assert(
          timing.delay <= 50,
          `C19 first displacement to scroll took ${timing.delay}ms`
        )
        const expected = -timing.firstDisplacement.dy
        near(
          timing.firstScroll.delta,
          expected,
          2,
          'C19 first scroll follows first displacement without jump'
        )
      }
      return timing
    }

    const start = await hardReset()
    const baseline = start.scale
    const marker = start.anchor
    assert(marker, 'C19 marker missing')
    await pinchTo(marker, 80, 160)
    const zoomed = await metrics()
    near(zoomed.scale / baseline, 2, 0.02, 'C19 zoomed 2x')
    await page.evaluate(() => {
      const container = document.querySelector(
        '.hamster-reader__pdf-viewer-container'
      )
      container.scrollTop = 300
      container.scrollLeft = 80
    })
    await frame()

    const drags = []
    for (let index = 0; index < 3; index++) {
      let inertiaDelta = 0
      if (index > 0) {
        const beforeWait = (await metrics()).scrollTop
        await wait(40)
        const duringInertia = (await metrics()).scrollTop
        inertiaDelta = duringInertia - beforeWait
        assert(
          inertiaDelta > 1,
          `C19 inertia still active before drag ${index + 1} (${beforeWait} -> ${duringInertia})`
        )
      }
      const timing = await stepDrag({ x: 200, y: 460 }, { x: 200, y: 420 }, 5)
      drags.push({ ...timing, inertiaDelta })
    }

    await hardReset()
    await page.evaluate(() => {
      const container = document.querySelector(
        '.hamster-reader__pdf-viewer-container'
      )
      container.scrollTop = 300
      container.scrollLeft = 0
    })
    await frame()
    const baselineTiming = await stepDrag(
      { x: 200, y: 460 },
      { x: 200, y: 420 },
      5,
      false
    )
    report.cases.push({
      case: 'C19',
      zoomedDrags: drags,
      baseline: baselineTiming
    })
  }

  // ---- C20 惯性期间通过页码/锚点入口跳转 ----
  {
    const setupInertia = async () => {
      await hardReset(3, '?viewer')
      const start = await metrics()
      const marker = start.anchor
      assert(marker, 'C20 marker missing')
      await pinchTo(marker, 80, 160)
      const zoomed = await metrics()
      near(zoomed.scale / start.scale, 2, 0.02, 'C20 zoomed 2x')
      await page.evaluate(() => {
        const container = document.querySelector(
          '.hamster-reader__pdf-viewer-container'
        )
        container.scrollTop = 1300
        container.scrollLeft = 80
      })
      await frame()
      await touch('touchStart', [{ id: 1, x: 200, y: 520 }])
      for (let step = 1; step <= 4; step++) {
        await touch('touchMove', [{ id: 1, x: 200, y: 520 - step * 50 }])
        await wait(8)
      }
      await touch('touchEnd', [])
      await wait(20)
      const first = await metrics()
      await wait(40)
      const second = await metrics()
      assert(
        second.scrollTop > first.scrollTop + 5,
        `C20 inertia active before navigation (${first.scrollTop} -> ${second.scrollTop})`
      )
      return { first: first.scrollTop, second: second.scrollTop }
    }

    const pageInertia = await setupInertia()
    await page.evaluate(() => window.pdfPinchHarness.scrollToPage(1))
    await frame()
    const pageNav0 = await metrics()
    await wait(80)
    const pageNav80 = await metrics()
    await wait(300)
    const pageNav380 = await metrics()
    assert(
      Math.abs(pageNav0.scrollTop) <= 2 &&
        Math.abs(pageNav80.scrollTop) <= 2 &&
        Math.abs(pageNav380.scrollTop) <= 2,
      `C20 page navigation stays at target (${pageNav0.scrollTop}, ${pageNav80.scrollTop}, ${pageNav380.scrollTop})`
    )
    near(pageNav380.pages[0].top, 0, 2, 'C20 page 1 visible at top')

    const anchorInertia = await setupInertia()
    await page.evaluate(() =>
      window.pdfPinchHarness.scrollToAnchor({
        pageNumber: 1,
        verticalPercentage: 50
      })
    )
    await frame()
    const anchorNav0 = await metrics()
    await wait(80)
    const anchorNav80 = await metrics()
    await wait(300)
    const anchorNav380 = await metrics()
    const expectedAnchorTop = -anchorNav380.pages[0].height / 2
    near(
      anchorNav80.pages[0].top,
      expectedAnchorTop,
      3,
      'C20 anchor settles on target page midpoint'
    )
    near(
      anchorNav380.pages[0].top,
      expectedAnchorTop,
      3,
      'C20 anchor stays on target page midpoint'
    )
    near(
      anchorNav380.scrollTop,
      anchorNav80.scrollTop,
      1,
      'C20 anchor scrollTop stays stable'
    )
    report.cases.push({
      case: 'C20',
      page: {
        inertiaBefore: pageInertia,
        scroll0: pageNav0.scrollTop,
        scroll80: pageNav80.scrollTop,
        scroll380: pageNav380.scrollTop,
        page1Top: pageNav380.pages[0].top
      },
      anchor: {
        inertiaBefore: anchorInertia,
        scroll0: anchorNav0.scrollTop,
        scroll80: anchorNav80.scrollTop,
        scroll380: anchorNav380.scrollTop,
        page1Top80: anchorNav80.pages[0].top,
        page1Top380: anchorNav380.pages[0].top,
        expectedTop: expectedAnchorTop
      }
    })
  }

  // ---- C21 拖回按下点当帧与松手后回到起点 ----
  {
    await hardReset(3, '?viewer')
    const startMetrics = await metrics()
    const marker = startMetrics.anchor
    assert(marker, 'C21 marker missing')
    await pinchTo(marker, 80, 160)
    await page.evaluate(() => {
      const container = document.querySelector(
        '.hamster-reader__pdf-viewer-container'
      )
      container.scrollTop = 1200
      container.scrollLeft = 60
    })
    await frame()
    const start = (await metrics()).scrollTop
    const from = { x: 200, y: 480 }
    await touch('touchStart', [{ id: 1, ...from }])
    for (let step = 1; step <= 5; step++) {
      await touch('touchMove', [{ id: 1, x: 200, y: from.y - step * 8 }])
      await wait(16)
    }
    const up = (await metrics()).scrollTop
    for (let step = 1; step <= 5; step++) {
      await touch('touchMove', [{ id: 1, x: 200, y: from.y - 40 + step * 8 }])
      await wait(16)
    }
    const backImmediate = (await metrics()).scrollTop
    await wait(140)
    const backHold = (await metrics()).scrollTop
    await touch('touchEnd', [])
    await wait(80)
    const afterRelease = await metrics()
    near(up, start + 40, 2, 'C21 drag up moves page')
    near(backImmediate, start, 1, 'C21 drag back restores start same frame')
    near(backHold, start, 1, 'C21 held at start keeps position')
    near(afterRelease.scrollTop, start, 1, 'C21 release keeps start position')
    assert.equal(afterRelease.transform, '', 'C21 release clears transform')
    report.cases.push({
      case: 'C21',
      start,
      up,
      backImmediate,
      backHold,
      afterRelease: afterRelease.scrollTop
    })
  }

  // ---- C22 斜向甩动：越界轴回弹时另一轴继续惯性 ----
  {
    await hardReset(3, '?viewer')
    const startMetrics = await metrics()
    const marker = startMetrics.anchor
    assert(marker, 'C22 marker missing')
    await pinchTo(marker, 80, 160)
    await page.evaluate(() => {
      const container = document.querySelector(
        '.hamster-reader__pdf-viewer-container'
      )
      container.scrollTop = 1200
      container.scrollLeft = 0
    })
    await frame()
    const from = { x: 80, y: 480 }
    await touch('touchStart', [{ id: 1, ...from }])
    for (let step = 1; step <= 6; step++) {
      const ratio = step / 6
      await touch('touchMove', [
        { id: 1, x: from.x + 120 * ratio, y: from.y - 160 * ratio }
      ])
      await wait(12)
    }
    const release = await metrics()
    await touch('touchEnd', [])
    await wait(60)
    const mid = await metrics()
    await wait(280)
    const end = await metrics()
    await wait(800)
    const settled = await metrics()
    await wait(100)
    const settledAfter = await metrics()
    const parseX = (transform) => {
      const match = /translate3d\((-?[\d.]+)px/.exec(transform)
      return match ? Number(match[1]) : 0
    }
    const releaseX = parseX(release.transform)
    const midX = parseX(mid.transform)
    assert(releaseX > 5, `C22 left-edge overscroll exists (${releaseX})`)
    assert(mid.transform !== '', 'C22 rebound still animating at 60ms')
    assert(midX > 1, `C22 rebound offset visible at 60ms (${midX})`)
    assert(midX < releaseX, `C22 rebound decays (${releaseX} -> ${midX})`)
    assert(
      mid.scrollTop > release.scrollTop + 10,
      `C22 vertical inertia continues during rebound (${release.scrollTop} -> ${mid.scrollTop})`
    )
    assert.equal(end.transform, '', 'C22 rebound clears by 340ms')
    assert.equal(end.scrollLeft, 0, 'C22 left boundary stays at 0')
    near(settledAfter.scrollTop, settled.scrollTop, 1, 'C22 both axes settle')
    report.cases.push({
      case: 'C22',
      release: {
        top: release.scrollTop,
        left: release.scrollLeft,
        transform: release.transform,
        x: releaseX
      },
      mid60: {
        top: mid.scrollTop,
        left: mid.scrollLeft,
        transform: mid.transform,
        x: midX
      },
      end: { top: end.scrollTop, transform: end.transform },
      settledTop: settled.scrollTop,
      settledAfterTop: settledAfter.scrollTop
    })
  }

  // ---- C23 回弹与纵向惯性中轻点正文 ----
  {
    await hardReset(3, '?viewer')
    const startMetrics = await metrics()
    const marker = startMetrics.anchor
    assert(marker, 'C23 marker missing')
    await pinchTo(marker, 80, 160)
    await page.evaluate(() => {
      const container = document.querySelector(
        '.hamster-reader__pdf-viewer-container'
      )
      container.scrollTop = 1200
      container.scrollLeft = 0
    })
    await frame()
    const from = { x: 80, y: 480 }
    await touch('touchStart', [{ id: 1, ...from }])
    for (let step = 1; step <= 6; step++) {
      const ratio = step / 6
      await touch('touchMove', [
        { id: 1, x: from.x + 120 * ratio, y: from.y - 160 * ratio }
      ])
      await wait(12)
    }
    await touch('touchEnd', [])
    await wait(40)
    const m1 = await metrics()
    await wait(30)
    const m2 = await metrics()
    const parseX = (transform) => {
      const match = /translate3d\((-?[\d.]+)px/.exec(transform)
      return match ? Number(match[1]) : 0
    }
    assert(
      m2.transform !== '' && parseX(m2.transform) > 1,
      `C23 horizontal rebound active before tap (${m2.transform})`
    )
    assert(
      m2.scrollTop > m1.scrollTop + 1,
      `C23 vertical inertia running before tap (${m1.scrollTop} -> ${m2.scrollTop})`
    )
    const point = await page.evaluate(() => {
      const container = document.querySelector(
        '.hamster-reader__pdf-viewer-container'
      )
      const bounds = container.getBoundingClientRect()
      let fallback = null
      for (const span of document.querySelectorAll(
        '.pdfViewer .page .textLayer span'
      )) {
        const text = span.textContent?.trim()
        const box = span.getBoundingClientRect()
        if (!text || box.width < 2 || box.height < 2) continue
        const left = Math.max(box.left, bounds.left)
        const right = Math.min(box.right, bounds.right)
        const top = Math.max(box.top, bounds.top)
        const bottom = Math.min(box.bottom, bounds.bottom)
        if (right - left < 8 || bottom - top < 2) continue
        const candidate = {
          x: (left + right) / 2,
          y: (top + bottom) / 2,
          text
        }
        if (top >= bounds.top + 20 && bottom <= bounds.bottom - 20)
          return candidate
        fallback ??= candidate
      }
      return fallback
    })
    assert(point, 'C23 visible text point missing')
    await page.evaluate(() => {
      const container = document.querySelector(
        '.hamster-reader__pdf-viewer-container'
      )
      window.__c23TapTop = null
      document.addEventListener(
        'pointerdown',
        (event) => {
          if (event.pointerType === 'touch' && window.__c23TapTop === null)
            window.__c23TapTop = container.scrollTop
        },
        { capture: true, once: true }
      )
    })
    await touch('touchStart', [{ id: 1, ...point }])
    await frame()
    const held0 = await metrics()
    await wait(140)
    const held1 = await metrics()
    await touch('touchEnd', [])
    await frame()
    const released = await metrics()
    await wait(350)
    const settled = await metrics()
    await wait(400)
    const stable = await metrics()
    const tapTop = await page.evaluate(() => window.__c23TapTop)
    assert(tapTop !== null, 'C23 pointerdown not observed')
    near(held0.scrollTop, tapTop, 1, 'C23 press stops vertical inertia')
    near(held1.scrollTop, tapTop, 1, 'C23 hold keeps vertical position')
    near(released.scrollTop, tapTop, 1, 'C23 release keeps vertical position')
    near(settled.scrollTop, tapTop, 1, 'C23 settled vertical position')
    near(stable.scrollTop, tapTop, 1, 'C23 stable vertical position')
    assert.equal(
      settled.transform,
      '',
      `C23 rebound clears after tap (${settled.transform})`
    )
    assert.equal(stable.transform, '', 'C23 rebound stays cleared')
    assert.equal(settled.scrollLeft, 0, 'C23 horizontal offset returns to 0')
    assert.equal(stable.scrollLeft, 0, 'C23 horizontal offset stays 0')
    report.cases.push({
      case: 'C23',
      beforeTap: {
        m1: {
          top: m1.scrollTop,
          transform: m1.transform,
          x: parseX(m1.transform)
        },
        m2: {
          top: m2.scrollTop,
          transform: m2.transform,
          x: parseX(m2.transform)
        },
        target: { x: point.x, y: point.y, text: point.text }
      },
      held: {
        tapTop,
        top0: held0.scrollTop,
        top1: held1.scrollTop,
        transform0: held0.transform,
        transform1: held1.transform
      },
      afterRelease: {
        top: released.scrollTop,
        transform: released.transform
      },
      settled: {
        top: settled.scrollTop,
        transform: settled.transform,
        scrollLeft: settled.scrollLeft
      },
      stable: {
        top: stable.scrollTop,
        transform: stable.transform,
        scrollLeft: stable.scrollLeft
      }
    })
  }

  assert.deepEqual(errors, [], `page errors: ${errors.join('; ')}`)
  console.log(JSON.stringify(report, null, 2))
  console.log('PASS C1–C23 pdf pinch zoom (Chromium CDP touch)')
} finally {
  await browser?.close()
  await server.close()
}
