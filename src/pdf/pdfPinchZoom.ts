/**
 * PDF Layout 缩放控制器（触摸、修饰键滚轮与 Safari 触控板）。
 *
 * 只调用 PDF.js 的 scale 渲染能力（写 currentScale），自己识别触点、
 * 计算锚点/平移/回弹与 1× 落点。PDF.js 内建的触控缩放入口在
 * PdfDocumentViewer 里已关闭（supportsPinchToZoom: false），浏览器自身的
 * 双指缩放由容器的 touch-action 阻断。
 */

import {
  PDF_PINCH_FLING_WINDOW_MS,
  PDF_PINCH_OVERSCROLL_LIMIT,
  PDF_PINCH_REBOUND_MS,
  clamp,
  clampToSafeViewport,
  dampedOverscroll,
  flingDistance,
  flingStopped,
  flingVelocityAfter,
  isAtBaseline,
  panReleaseVelocity,
  pinchScaleBounds,
  pinchTargetScale,
  reboundOffset
} from './pdfPinchGeometry'
import {
  cancelMarkedInputClaims,
  cancelPdfInputClaims,
  hasBlockingPdfInputClaim
} from './pdfInputClaims'

type ViewportLike = {
  convertToPdfPoint: (x: number, y: number) => number[]
  convertToViewportPoint: (x: number, y: number) => number[]
}

export type PdfPinchPageView = {
  div: HTMLElement
  viewport: ViewportLike
}

export type PdfPinchViewer = {
  currentScale: number
  pagesCount: number
  currentPageNumber: number
  getPageView: (index: number) => PdfPinchPageView | null | undefined
}

export type PdfPinchZoomOptions = {
  container: HTMLElement
  content: HTMLElement
  getViewer: () => PdfPinchViewer | null
  /** 当前文档/视口/裁切下的 1× 基准比例。 */
  getBaseline: () => number
  getFitScale?: () => number | undefined
  getSafeInsets?: () => { top: number; bottom: number }
  isEnabled?: () => boolean
  /** 阅读态才允许自研单指平移，正文工具态交给工具自己处理。 */
  isPanEnabled?: () => boolean
  /** 手势接管时取消未提交的正文草稿（绘图等没有 DOM 认领的输入）。 */
  cancelPendingInputs?: () => void
  onGestureStateChange?: (active: boolean) => void
  onZoomStateChange?: (active: boolean) => void
  reducedMotion?: () => boolean
}

type Point = { x: number; y: number }

type Anchor = {
  pageNumber: number
  /** 原页 PDF 坐标，跨比例/旋转/裁切保持可定位。 */
  x: number
  y: number
}

type TrackpadPosition = { point: Point; at: number }
type TrackpadWheel = TrackpadPosition & { startScale: number }

type ZoomInput =
  | { type: 'touch'; ids: [number, number]; startDistance: number }
  | { type: 'wheel'; anchorPoint: Point; trackpadWheel: TrackpadWheel | null }
  | {
      type: 'gesture'
      startFactor: number
      scaleBeforeTrackpadWheel?: number
    }

type ZoomState = {
  input: ZoomInput
  startScale: number
  baseline: number
  fitScale: number
  anchor: Anchor
  startScroll: Point
  lastMid: Point
  targetScale: number
}

type PanState = {
  id: number
  start: Point
  startScroll: Point
  /** 已达到拖动阈值：抑制点击并按松手速度续滚。 */
  moved: boolean
  /** 已跟随过一次触点位移。 */
  followed: boolean
  samples: { x: number; y: number; at: number }[]
}

type InertiaState = {
  frame: number
  position: Point
  velocity: Point
  /** 松手时已越界轴的阻尼位移，随惯性一起按 250ms 回弹。 */
  rebound: Point
  lastTime: number
  startedAt: number
}

const TOUCH_ACTION_BASE = 'pan-x pan-y'
const TOUCH_ACTION_ZOOMED = 'none'
const PAN_THRESHOLD = 6
const CLICK_SUPPRESS_MS = 500
const WHEEL_IDLE_MS = 160
const WHEEL_LINE_PIXELS = 16
const WHEEL_SCALE_PER_PIXEL = 0.004
const TRACKPAD_PAIR_MS = 48
const TRACKPAD_PAIR_RADIUS = 12

type TrackpadGestureEvent = MouseEvent & { scale: number }

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
const matchesTrackpadWheel = (
  sample: TrackpadPosition,
  point: Point,
  at: number
) =>
  at - sample.at <= TRACKPAD_PAIR_MS &&
  distance(sample.point, point) <= TRACKPAD_PAIR_RADIUS
const midpoint = (a: Point, b: Point): Point => ({
  x: (a.x + b.x) / 2,
  y: (a.y + b.y) / 2
})
const toPoint = (touch: Touch): Point => ({
  x: touch.clientX,
  y: touch.clientY
})
const toPointerPoint = (event: PointerEvent): Point => ({
  x: event.clientX,
  y: event.clientY
})

/** 推进单轴惯性位移并夹取边界，越界轴速度归零。 */
function advanceFlingAxis(
  position: number,
  velocity: number,
  limit: number,
  elapsedMs: number
) {
  let nextPosition = position + flingDistance(velocity, elapsedMs)
  let nextVelocity = flingVelocityAfter(velocity, elapsedMs)
  if (nextPosition <= 0) {
    nextPosition = 0
    if (nextVelocity < 0) nextVelocity = 0
  } else if (nextPosition >= limit) {
    nextPosition = limit
    if (nextVelocity > 0) nextVelocity = 0
  }
  return { position: nextPosition, velocity: nextVelocity }
}

const wheelDeltaPixels = (event: WheelEvent, pageHeight: number) => {
  const mode = event.deltaMode
  if (mode === WheelEvent.DOM_DELTA_LINE)
    return event.deltaY * WHEEL_LINE_PIXELS
  if (mode === WheelEvent.DOM_DELTA_PAGE) return event.deltaY * pageHeight
  return event.deltaY
}

function touchById(
  list: TouchList | readonly Touch[],
  id: number
): Touch | null {
  for (let index = 0; index < list.length; index++) {
    const touch = list[index]
    if (touch && touch.identifier === id) return touch
  }
  return null
}

export type PdfPinchZoomController = {
  readonly isActive: () => boolean
  readonly syncTouchAction: () => void
  readonly cancelInertia: () => void
  readonly cancel: () => void
  readonly reset: () => void
  readonly dispose: () => void
}

export function createPdfPinchZoom(
  options: PdfPinchZoomOptions
): PdfPinchZoomController {
  const { container, content } = options
  const doc = container.ownerDocument
  // 页面测量会被 content 上的临时位移影响，统一在这里记录当前位移。
  let overscroll: Point = { x: 0, y: 0 }

  let zoom: ZoomState | null = null
  let pan: PanState | null = null
  let inertia: InertiaState | null = null
  // 本容器接管过的触点；全部抬起前不再开启新会话。
  const ownedIds = new Set<number>()
  let consumed = false
  let reboundFrame = 0
  let zoomFrame = 0
  let finishAfterFrame = false
  let wheelTimer: ReturnType<typeof setTimeout> | undefined
  let trackpadTail: TrackpadPosition | null = null
  let controlHeld = false
  let touchAction: string | null = null
  let active = false
  let zooming = false
  let clickSuppressUntil = 0

  const viewer = () => options.getViewer()
  const baseline = () => Math.max(0.0001, options.getBaseline())
  const safeInsets = () => options.getSafeInsets?.() ?? { top: 0, bottom: 0 }
  const reducedMotion = () => options.reducedMotion?.() ?? false
  const enabled = () => options.isEnabled?.() ?? true
  const panEnabled = () => options.isPanEnabled?.() ?? true
  const readerRoot = () => container.closest('.hamster-reader') ?? container

  const setActive = (next: boolean) => {
    if (active === next) return
    active = next
    if (!next && zooming) {
      zooming = false
      options.onZoomStateChange?.(false)
    }
    options.onGestureStateChange?.(next)
  }

  const setTransform = (x: number, y: number) => {
    overscroll = { x, y }
    content.style.transform = x || y ? `translate3d(${x}px, ${y}px, 0)` : ''
  }

  /** 去掉 content 临时位移后的页面布局矩形（锚点必须用布局坐标）。 */
  const pageRect = (view: PdfPinchPageView) => {
    const rect = view.div.getBoundingClientRect()
    return {
      left: rect.left - overscroll.x,
      top: rect.top - overscroll.y,
      right: rect.right - overscroll.x,
      bottom: rect.bottom - overscroll.y,
      width: rect.width,
      height: rect.height
    }
  }

  const maxScroll = () => ({
    left: Math.max(0, container.scrollWidth - container.clientWidth),
    top: Math.max(0, container.scrollHeight - container.clientHeight)
  })

  /**
   * 越界只产生受阻位移：拖动方向与页面偏移一致（负号），且仅限
   * 可滚动轴与放大态；1×/不可滚动的轴不产生位移。
   */
  const applyOverscroll = (excessLeft: number, excessTop: number) => {
    const max = maxScroll()
    const scale = viewer()?.currentScale ?? 0
    const zoomed = scale > baseline() * 1.001
    setTransform(
      zoomed && max.left > 0.5 ? -dampedOverscroll(excessLeft) : 0,
      zoomed && max.top > 0.5 ? -dampedOverscroll(excessTop) : 0
    )
  }

  const clearOverscroll = () => {
    setTransform(0, 0)
  }

  const stopRebound = () => {
    if (reboundFrame) cancelAnimationFrame(reboundFrame)
    reboundFrame = 0
  }

  const endGestureIfIdle = () => {
    if (zoom || pan || inertia || reboundFrame) return
    setActive(false)
  }

  const settleOverscroll = () => {
    stopRebound()
    const from = { ...overscroll }
    if (!from.x && !from.y) {
      clearOverscroll()
      endGestureIfIdle()
      return
    }
    if (reducedMotion()) {
      clearOverscroll()
      endGestureIfIdle()
      return
    }
    const started = performance.now()
    const step = (now: number) => {
      const elapsed = now - started
      setTransform(
        reboundOffset(from.x, elapsed, PDF_PINCH_REBOUND_MS),
        reboundOffset(from.y, elapsed, PDF_PINCH_REBOUND_MS)
      )
      // Finish when the remaining translation is below a rendered subpixel.
      if (Math.max(Math.abs(overscroll.x), Math.abs(overscroll.y)) >= 1 / 64) {
        reboundFrame = requestAnimationFrame(step)
      } else {
        reboundFrame = 0
        // 回弹期间 overscroll 仍代表实际位移，结束时归零。
        setTransform(0, 0)
        endGestureIfIdle()
      }
    }
    reboundFrame = requestAnimationFrame(step)
  }

  /** 写入滚动并记录越界量；越界只产生阻尼位移，不越出内容边界。 */
  const scrollTo = (left: number, top: number) => {
    const max = maxScroll()
    const nextLeft = clamp(left, 0, max.left)
    const nextTop = clamp(top, 0, max.top)
    if (Math.abs(container.scrollLeft - nextLeft) > 0.01)
      container.scrollLeft = nextLeft
    if (Math.abs(container.scrollTop - nextTop) > 0.01)
      container.scrollTop = nextTop
    applyOverscroll(left - nextLeft, top - nextTop)
  }

  const stopInertia = () => {
    if (inertia) cancelAnimationFrame(inertia.frame)
    inertia = null
  }

  /** 显式页码/锚点定位前结束惯性、回弹与残余阻尼位移。 */
  const cancelInertia = () => {
    if (zoom || pan) return
    const hadOverscroll = overscroll.x !== 0 || overscroll.y !== 0
    if (!inertia && !reboundFrame && !hadOverscroll) {
      endGestureIfIdle()
      return
    }
    stopInertia()
    stopRebound()
    clearOverscroll()
    endGestureIfIdle()
  }

  /** 单指平移松手后的惯性滚动：可滚动轴续滚，已越界轴同步回弹。 */
  const startFling = (state: PanState) => {
    const now = performance.now()
    const raw = panReleaseVelocity(state.samples, now)
    if (reducedMotion() || flingStopped(raw)) {
      settleOverscroll()
      return
    }
    const bounds = maxScroll()
    const position = { x: container.scrollLeft, y: container.scrollTop }
    const velocity = { ...raw }
    if (position.x <= 0 && velocity.x < 0) velocity.x = 0
    if (position.x >= bounds.left && velocity.x > 0) velocity.x = 0
    if (position.y <= 0 && velocity.y < 0) velocity.y = 0
    if (position.y >= bounds.top && velocity.y > 0) velocity.y = 0
    if (flingStopped(velocity)) {
      settleOverscroll()
      return
    }
    const rebound = reducedMotion() ? { x: 0, y: 0 } : { ...overscroll }
    if (velocity.x !== 0) rebound.x = 0
    if (velocity.y !== 0) rebound.y = 0
    stopInertia()
    stopRebound()
    setActive(true)
    inertia = {
      frame: 0,
      position,
      velocity,
      rebound,
      lastTime: now,
      startedAt: now
    }
    const step = (time: number) => {
      const current = inertia
      if (!current) return
      const elapsed = Math.min(32, Math.max(0, time - current.lastTime))
      current.lastTime = time
      const limits = maxScroll()
      const axisX = advanceFlingAxis(
        current.position.x,
        current.velocity.x,
        limits.left,
        elapsed
      )
      const axisY = advanceFlingAxis(
        current.position.y,
        current.velocity.y,
        limits.top,
        elapsed
      )
      const next = { x: axisX.position, y: axisY.position }
      const nextVelocity = flingStopped({
        x: axisX.velocity,
        y: axisY.velocity
      })
        ? { x: 0, y: 0 }
        : { x: axisX.velocity, y: axisY.velocity }
      current.position = next
      current.velocity = nextVelocity
      // 直接写滚动，不用 scrollTo：避免清掉另一轴仍在进行的阻尼回弹。
      if (Math.abs(container.scrollLeft - next.x) > 0.01)
        container.scrollLeft = next.x
      if (Math.abs(container.scrollTop - next.y) > 0.01)
        container.scrollTop = next.y
      const reboundElapsed = time - current.startedAt
      const offsetX = reboundOffset(
        current.rebound.x,
        reboundElapsed,
        PDF_PINCH_REBOUND_MS
      )
      const offsetY = reboundOffset(
        current.rebound.y,
        reboundElapsed,
        PDF_PINCH_REBOUND_MS
      )
      setTransform(offsetX, offsetY)
      const reboundActive =
        reboundElapsed < PDF_PINCH_REBOUND_MS &&
        (Math.abs(offsetX) >= 1 / 64 || Math.abs(offsetY) >= 1 / 64)
      const velocityDone =
        flingStopped(nextVelocity) || time - current.startedAt > 2000
      if (velocityDone && !reboundActive) {
        inertia = null
        setTransform(0, 0)
        endGestureIfIdle()
        return
      }
      current.frame = requestAnimationFrame(step)
    }
    inertia.frame = requestAnimationFrame(step)
  }

  const syncTouchAction = () => {
    const current = viewer()?.currentScale ?? 0
    const next =
      current > baseline() * 1.001 ? TOUCH_ACTION_ZOOMED : TOUCH_ACTION_BASE
    if (touchAction === next) return
    touchAction = next
    container.style.touchAction = next
  }

  /** 双指接管：取消正文工具的未提交草稿与拖拽认领。 */
  const cancelBodyInputs = () => {
    const root = readerRoot()
    cancelPdfInputClaims(root)
    cancelMarkedInputClaims(root)
    options.cancelPendingInputs?.()
  }

  /**
   * 找到中点下的原页点：中点落在页间距或空白时，取最近的可见页面，
   * 并把页内坐标夹进该页矩形；同距按阅读顺序（较小页码）。
   */
  const resolveAnchor = (
    pdfViewer: PdfPinchViewer,
    mid: Point
  ): Anchor | null => {
    const candidates: { pageNumber: number; view: PdfPinchPageView }[] = []
    const push = (index: number) => {
      const view = pdfViewer.getPageView(index)
      if (!view || view.div.style.display === 'none') return
      if (view.div.getBoundingClientRect().width <= 0) return
      candidates.push({ pageNumber: index + 1, view })
    }
    const current = pdfViewer.currentPageNumber
    for (let offset = -2; offset <= 2; offset++) {
      const page = current + offset
      if (page >= 1 && page <= pdfViewer.pagesCount) push(page - 1)
    }
    if (!candidates.length) {
      for (let index = 0; index < pdfViewer.pagesCount; index++) push(index)
    }
    let best: (typeof candidates)[number] | null = null
    let bestLocal: Point = { x: 0, y: 0 }
    let bestScore = Infinity
    for (const candidate of candidates) {
      const rect = pageRect(candidate.view)
      const dx = Math.max(rect.left - mid.x, 0, mid.x - rect.right)
      const dy = Math.max(rect.top - mid.y, 0, mid.y - rect.bottom)
      const score = dx * dx + dy * dy
      if (score < bestScore) {
        bestScore = score
        best = candidate
        bestLocal = {
          x: clamp(mid.x - rect.left, 0, rect.width),
          y: clamp(mid.y - rect.top, 0, rect.height)
        }
      }
    }
    if (!best) return null
    const [x, y] = best.view.viewport.convertToPdfPoint(
      bestLocal.x,
      bestLocal.y
    )
    return { pageNumber: best.pageNumber, x: x!, y: y! }
  }

  const pinScale = (state: ZoomState, mid: Point) => {
    const pdfViewer = viewer()
    if (!pdfViewer) return
    const pageView = pdfViewer.getPageView(state.anchor.pageNumber - 1)
    if (!pageView) return
    const rect = pageRect(pageView)
    const [vx, vy] = pageView.viewport.convertToViewportPoint(
      state.anchor.x,
      state.anchor.y
    )
    scrollTo(
      container.scrollLeft + rect.left + vx! - mid.x,
      container.scrollTop + rect.top + vy! - mid.y
    )
  }

  const applyZoom = () => {
    const state = zoom
    const pdfViewer = viewer()
    if (!state || !pdfViewer) return
    const { input, lastMid, targetScale } = state
    if (
      input.type === 'wheel' &&
      (input.anchorPoint.x !== lastMid.x || input.anchorPoint.y !== lastMid.y)
    ) {
      state.anchor = resolveAnchor(pdfViewer, lastMid) ?? state.anchor
      input.anchorPoint = lastMid
    }
    if (Math.abs(pdfViewer.currentScale - targetScale) > 0.0005) {
      if (!zooming) {
        zooming = true
        options.onZoomStateChange?.(true)
      }
      pdfViewer.currentScale = targetScale
    }
    pinScale(state, state.lastMid)
    syncTouchAction()
  }

  const scheduleZoom = () => {
    if (zoomFrame) return
    zoomFrame = requestAnimationFrame(() => {
      zoomFrame = 0
      applyZoom()
      if (finishAfterFrame) finishZoom(false)
    })
  }

  const cancelZoomFrame = () => {
    if (zoomFrame) cancelAnimationFrame(zoomFrame)
    zoomFrame = 0
    finishAfterFrame = false
  }

  const clearWheelTimer = () => {
    clearTimeout(wheelTimer)
    wheelTimer = undefined
  }

  const landBaseline = (state: ZoomState) => {
    const pdfViewer = viewer()
    if (!pdfViewer) return
    container.scrollLeft = 0
    const pageView = pdfViewer.getPageView(state.anchor.pageNumber - 1)
    if (!pageView) {
      clearOverscroll()
      return
    }
    const rect = pageRect(pageView)
    const [, vy] = pageView.viewport.convertToViewportPoint(
      state.anchor.x,
      state.anchor.y
    )
    const box = container.getBoundingClientRect()
    const insets = safeInsets()
    const safeTop = box.top + container.clientTop + insets.top
    const safeBottom = box.bottom - insets.bottom
    const targetY = clampToSafeViewport(state.lastMid.y, safeTop, safeBottom)
    const max = maxScroll()
    container.scrollTop = clamp(
      container.scrollTop + rect.top + vy! - targetY,
      0,
      max.top
    )
    clearOverscroll()
  }

  const cancelPan = (restore: boolean) => {
    stopInertia()
    const state = pan
    pan = null
    if (restore && state) {
      const max = maxScroll()
      container.scrollLeft = clamp(state.startScroll.x, 0, max.left)
      container.scrollTop = clamp(state.startScroll.y, 0, max.top)
    }
    clearOverscroll()
    endGestureIfIdle()
  }

  const finishZoom = (cancelled: boolean) => {
    const state = zoom
    if (!state) return
    // The next input can arrive before the current zoom's last frame.
    if (!cancelled && zoomFrame) applyZoom()
    zoom = null
    cancelZoomFrame()
    clearWheelTimer()
    const pdfViewer = viewer()
    if (cancelled) {
      // 系统取消：回到手势开始前的稳定倍率与位置，且不抑制下一次点击。
      if (
        pdfViewer &&
        Math.abs(pdfViewer.currentScale - state.startScale) > 0.0005
      )
        pdfViewer.currentScale = state.startScale
      const max = maxScroll()
      container.scrollLeft = clamp(state.startScroll.x, 0, max.left)
      container.scrollTop = clamp(state.startScroll.y, 0, max.top)
      clearOverscroll()
    } else if (
      isAtBaseline(state.targetScale, state.baseline) ||
      isAtBaseline(
        state.targetScale,
        pinchScaleBounds(state.baseline, state.fitScale).min
      )
    ) {
      landBaseline(state)
    }
    syncTouchAction()
    if (cancelled) clickSuppressUntil = 0
    else if (state.input.type === 'touch')
      clickSuppressUntil = performance.now() + CLICK_SUPPRESS_MS
    settleOverscroll()
  }

  const beginZoom = (mid: Point, input: ZoomInput): boolean => {
    const pdfViewer = viewer()
    if (!pdfViewer || !enabled()) return false
    // 进行中的显式拖拽（本栏手柄/宿主拖拽）优先完成当前序列。
    if (hasBlockingPdfInputClaim(readerRoot())) return false
    const anchor = resolveAnchor(pdfViewer, mid)
    if (!anchor) return false
    // 已确定接管，取消其它输入：矩形/绘图草稿、手柄与宿主拖拽。
    cancelBodyInputs()
    stopInertia()
    stopRebound()
    pan = null
    const baseScale = baseline()
    zoom = {
      input,
      startScale: pdfViewer.currentScale,
      baseline: baseScale,
      fitScale: options.getFitScale?.() ?? baseScale,
      anchor,
      startScroll: { x: container.scrollLeft, y: container.scrollTop },
      lastMid: mid,
      targetScale: pdfViewer.currentScale
    }
    clearOverscroll()
    setActive(true)
    syncTouchAction()
    return true
  }

  const beginPan = (event: PointerEvent) => {
    const pdfViewer = viewer()
    if (!pdfViewer || !enabled() || !panEnabled()) return
    if (pdfViewer.currentScale <= baseline() * 1.001) return
    if (hasBlockingPdfInputClaim(readerRoot())) return
    const element = event.target instanceof Element ? event.target : null
    if (
      element?.closest(
        'a, button, input, textarea, [contenteditable], .annotationLayer, [data-pdf-handle-hit-target]'
      )
    )
      return
    stopInertia()
    const point = toPointerPoint(event)
    pan = {
      id: event.pointerId,
      start: point,
      startScroll: { x: container.scrollLeft, y: container.scrollTop },
      moved: false,
      followed: false,
      samples: [{ ...point, at: performance.now() }]
    }
    // 惯性被打断时残余越界回弹转为独立回弹；轻点松手后仍会收尾归零。
    if (overscroll.x || overscroll.y) settleOverscroll()
  }

  const prevent = (event: Event) => {
    if (event.cancelable) event.preventDefault()
  }

  const finishDesktopZoom = () => {
    if (zoomFrame) finishAfterFrame = true
    else finishZoom(false)
  }

  const onControlKey = (event: KeyboardEvent) => {
    if (event.key === 'Control') controlHeld = event.ctrlKey
  }

  const onWindowBlur = () => {
    controlHeld = false
    trackpadTail = null
  }

  const trackpadSample = (
    event: WheelEvent,
    point: Point
  ): TrackpadPosition | null => {
    // Trackpad-generated Ctrl+wheel carries ctrlKey without a Control keydown.
    if (
      controlHeld ||
      !event.ctrlKey ||
      event.metaKey ||
      event.deltaMode !== WheelEvent.DOM_DELTA_PIXEL ||
      !event.deltaY
    )
      return null
    return { point, at: performance.now() }
  }

  const isCompanionWheel = (sample: TrackpadPosition) => {
    if (zoom?.input.type === 'gesture' && !finishAfterFrame)
      return distance(zoom.lastMid, sample.point) <= TRACKPAD_PAIR_RADIUS
    return (
      trackpadTail !== null &&
      matchesTrackpadWheel(trackpadTail, sample.point, sample.at)
    )
  }

  const onWheel = (event: WheelEvent) => {
    if (event.defaultPrevented) return
    if (!event.ctrlKey && !event.metaKey) {
      // Complete the 1x landing before native scrolling moves the document.
      if (zoom?.input.type === 'wheel') finishZoom(false)
      trackpadTail = null
      return
    }
    if (zoom?.input.type === 'touch' || ownedIds.size) return
    const mid = { x: event.clientX, y: event.clientY }
    const sample = trackpadSample(event, mid)
    if (sample && isCompanionWheel(sample)) {
      prevent(event)
      return
    }
    const delta = wheelDeltaPixels(event, container.clientHeight)
    if (!Number.isFinite(delta) || !delta) return
    if (zoom?.input.type === 'gesture') finishZoom(false)
    trackpadTail = null
    if (
      !zoom &&
      !beginZoom(mid, {
        type: 'wheel',
        anchorPoint: mid,
        trackpadWheel: null
      })
    )
      return
    const state = zoom!
    prevent(event)
    state.lastMid = mid
    if (state.input.type === 'wheel') {
      // Restart pairing at the latest Ctrl-only sequence, carrying any
      // independent wheel input already queued in this frame.
      const startScale =
        state.input.trackpadWheel?.startScale ?? state.targetScale
      state.input.trackpadWheel = sample ? { ...sample, startScale } : null
    }
    // Clamp every input so reversing at a limit takes effect immediately.
    state.targetScale = pinchTargetScale(
      state.targetScale,
      1,
      Math.exp(-delta * WHEEL_SCALE_PER_PIXEL),
      state.baseline,
      state.fitScale
    )
    finishAfterFrame = false
    scheduleZoom()
    clearWheelTimer()
    wheelTimer = setTimeout(finishDesktopZoom, WHEEL_IDLE_MS)
  }

  const onGestureStart = (event: Event) => {
    if (event.defaultPrevented || ownedIds.size) return
    const { clientX: x, clientY: y, scale } = event as TrackpadGestureEvent
    if (!Number.isFinite(x) || !Number.isFinite(y)) return
    const mid = { x, y }
    const wheel = zoom?.input.type === 'wheel' ? zoom.input.trackpadWheel : null
    const input: ZoomInput = {
      type: 'gesture',
      startFactor: Number.isFinite(scale) && scale > 0 ? scale : 1
    }
    trackpadTail = null
    if (
      zoom?.input.type === 'wheel' &&
      wheel &&
      matchesTrackpadWheel(wheel, mid, performance.now())
    ) {
      // Safari's first wheel sample may precede gesturestart. Keep the
      // original scale so the absolute GestureEvent scale replaces it.
      const pdfViewer = viewer()
      if (pdfViewer) zoom.anchor = resolveAnchor(pdfViewer, mid) ?? zoom.anchor
      clearWheelTimer()
      input.scaleBeforeTrackpadWheel = wheel.startScale
      zoom.input = input
      zoom.lastMid = mid
      zoom.targetScale = wheel.startScale
      finishAfterFrame = false
      scheduleZoom()
    } else {
      if (zoom?.input.type === 'wheel' || finishAfterFrame) finishZoom(false)
      if (zoom || !beginZoom(mid, input)) return
    }
    prevent(event)
  }

  const onGestureChange = (event: Event) => {
    const state = zoom
    if (state?.input.type !== 'gesture' || finishAfterFrame) return
    prevent(event)
    const { clientX: x, clientY: y, scale } = event as TrackpadGestureEvent
    if (!Number.isFinite(scale) || scale <= 0) return
    if (Number.isFinite(x) && Number.isFinite(y)) state.lastMid = { x, y }
    state.targetScale = pinchTargetScale(
      state.input.scaleBeforeTrackpadWheel ?? state.startScale,
      state.input.startFactor,
      scale,
      state.baseline,
      state.fitScale
    )
    scheduleZoom()
  }

  const onGestureEnd = (event: Event) => {
    if (zoom?.input.type !== 'gesture' || finishAfterFrame) return
    prevent(event)
    // The first companion wheel can arrive after gestureend.
    trackpadTail = { point: zoom.lastMid, at: performance.now() }
    finishDesktopZoom()
  }

  const insideContainer = (touch: Touch | undefined) =>
    !!touch && touch.target instanceof Node && container.contains(touch.target)

  // 只能按触点自身目标判断归属：targetTouches 是按事件 target 拆分的，
  // 两指落在同一容器内不同子元素时会各看到 1 个，无法配对。
  const containerTouches = (event: TouchEvent) =>
    Array.from(event.touches).filter((touch) => ownedIds.has(touch.identifier))

  const ownChangedTouches = (event: TouchEvent) => {
    for (let index = 0; index < event.changedTouches.length; index++) {
      const touch = event.changedTouches[index]
      if (touch && insideContainer(touch)) ownedIds.add(touch.identifier)
    }
  }

  const releaseChangedTouches = (event: TouchEvent) => {
    for (let index = 0; index < event.changedTouches.length; index++) {
      const touch = event.changedTouches[index]
      if (touch) ownedIds.delete(touch.identifier)
    }
  }

  const beginTouchZoom = (event: TouchEvent, first: Touch, second: Touch) => {
    if (
      beginZoom(midpoint(toPoint(first), toPoint(second)), {
        type: 'touch',
        ids: [first.identifier, second.identifier],
        startDistance: Math.max(1, distance(toPoint(first), toPoint(second)))
      })
    )
      prevent(event)
  }

  const onTouchStart = (event: TouchEvent) => {
    const hadInertia = inertia !== null
    stopInertia()
    if (hadInertia && !pan && !zoom) settleOverscroll()
    // A replaced page can take its terminal event off-DOM. Reconcile with
    // live contacts before adding the new ones, including recycled IDs.
    const started = Array.from(event.changedTouches)
    for (const id of ownedIds)
      if (!touchById(event.touches, id) || touchById(started, id))
        ownedIds.delete(id)
    if (!ownedIds.size) consumed = false
    ownChangedTouches(event)
    const targets = containerTouches(event)
    if (targets.length && zoom && zoom.input.type !== 'touch') finishZoom(true)
    if (consumed) {
      if (targets.length) prevent(event)
      endGestureIfIdle()
      return
    }
    if (zoom) {
      if (targets.length >= 2) prevent(event)
      endGestureIfIdle()
      return
    }
    if (targets.length >= 2) {
      beginTouchZoom(event, targets[0]!, targets[1]!)
      return
    }
    endGestureIfIdle()
  }

  const onTouchMove = (event: TouchEvent) => {
    const state = zoom
    if (state?.input.type === 'touch') {
      const targets = containerTouches(event)
      const first = touchById(targets, state.input.ids[0])
      const second = touchById(targets, state.input.ids[1])
      if (!first || !second) return
      prevent(event)
      state.lastMid = midpoint(toPoint(first), toPoint(second))
      state.targetScale = pinchTargetScale(
        state.startScale,
        state.input.startDistance,
        distance(toPoint(first), toPoint(second)),
        state.baseline,
        state.fitScale
      )
      scheduleZoom()
      return
    }
    if (pan) {
      // 平移由 pointermove 驱动（避免 touchmove 起步被浏览器 slop 吞掉），
      // touchmove 这里只负责阻止浏览器原生滚动叠加位移。
      prevent(event)
    }
  }

  const onTouchEnd = (event: TouchEvent) => {
    releaseChangedTouches(event)
    const input = zoom?.input
    if (input?.type === 'touch') {
      const targets = containerTouches(event)
      const first = touchById(targets, input.ids[0])
      const second = touchById(targets, input.ids[1])
      if (first && second) return
      finishZoom(false)
      // 剩余触点被消费至全部抬起：不触发平移、点击或翻页。
      consumed = ownedIds.size > 0
      return
    }
    if (ownedIds.size === 0) consumed = false
  }

  const onPointerDown = (event: PointerEvent) => {
    if (event.pointerType !== 'touch') return
    if (zoom || consumed || pan || ownedIds.size > 0) return
    beginPan(event)
  }

  const onPointerMove = (event: PointerEvent) => {
    const state = pan
    if (!state || event.pointerId !== state.id) return
    const point = toPointerPoint(event)
    const now = performance.now()
    state.samples.push({ ...point, at: now })
    state.samples = state.samples.filter(
      (sample) => sample.at >= now - PDF_PINCH_FLING_WINDOW_MS
    )
    const dx = point.x - state.start.x
    const dy = point.y - state.start.y
    if (!dx && !dy) {
      // 拖回按下点：已经开始跟随的平移仍需把起点坐标写回当帧。
      if (state.followed) scrollTo(state.startScroll.x, state.startScroll.y)
      return
    }
    if (reboundFrame) stopRebound()
    if (!state.followed) {
      state.followed = true
      setActive(true)
    }
    scrollTo(state.startScroll.x - dx, state.startScroll.y - dy)
    if (!state.moved && Math.hypot(dx, dy) >= PAN_THRESHOLD) {
      state.moved = true
    }
    if (state.moved) clickSuppressUntil = now + CLICK_SUPPRESS_MS
  }

  const onPointerEnd = (event: PointerEvent) => {
    const state = pan
    if (!state || event.pointerId !== state.id) return
    pan = null
    if (state.moved) {
      startFling(state)
      return
    }
    // 未达拖动阈值：按点击处理，恢复起步时的滚动位置。
    if (state.followed) {
      const limits = maxScroll()
      container.scrollLeft = clamp(state.startScroll.x, 0, limits.left)
      container.scrollTop = clamp(state.startScroll.y, 0, limits.top)
      settleOverscroll()
      return
    }
    // 轻点取消惯性：残余回弹若已转入独立帧则让其收尾，否则开始收尾。
    if (reboundFrame) endGestureIfIdle()
    else settleOverscroll()
  }

  const onPointerCancel = (event: PointerEvent) => {
    if (pan && event.pointerId === pan.id) cancelPan(true)
  }

  const onTouchCancel = (event: TouchEvent) => {
    releaseChangedTouches(event)
    stopInertia()
    if (zoom?.input.type === 'touch') finishZoom(true)
    else if (pan) cancelPan(true)
    else if (!zoom) settleOverscroll()
    clickSuppressUntil = 0
    if (ownedIds.size === 0) consumed = false
  }

  const onClickCapture = (event: MouseEvent) => {
    if (performance.now() < clickSuppressUntil) {
      event.preventDefault()
      event.stopPropagation()
    }
  }

  // touch-action 基座：允许滚动平移，禁止浏览器双指缩放。
  touchAction = TOUCH_ACTION_BASE
  container.style.touchAction = TOUCH_ACTION_BASE

  container.addEventListener('touchstart', onTouchStart, { passive: false })
  container.addEventListener('touchmove', onTouchMove, { passive: false })
  container.addEventListener('touchend', onTouchEnd)
  container.addEventListener('touchcancel', onTouchCancel)
  container.addEventListener('pointerdown', onPointerDown)
  container.addEventListener('pointermove', onPointerMove)
  container.addEventListener('pointerup', onPointerEnd)
  container.addEventListener('pointercancel', onPointerCancel)
  container.addEventListener('wheel', onWheel, { passive: false })
  container.addEventListener('gesturestart', onGestureStart, { passive: false })
  container.addEventListener('gesturechange', onGestureChange, {
    passive: false
  })
  container.addEventListener('gestureend', onGestureEnd, { passive: false })
  container.addEventListener('click', onClickCapture, true)
  doc.addEventListener('keydown', onControlKey, true)
  doc.addEventListener('keyup', onControlKey, true)
  doc.defaultView?.addEventListener('blur', onWindowBlur)

  return {
    isActive: () => active,
    syncTouchAction,
    cancelInertia,
    cancel: () => {
      if (zoom) finishZoom(true)
      else if (pan) cancelPan(true)
      stopInertia()
      trackpadTail = null
      stopRebound()
      clearOverscroll()
      clickSuppressUntil = 0
      setActive(false)
    },
    reset: () => {
      // 文档/模式/栏切换：旧手势不再更新界面，显式恢复触摸策略。
      stopInertia()
      cancelZoomFrame()
      clearWheelTimer()
      trackpadTail = null
      zoom = null
      pan = null
      consumed = ownedIds.size > 0
      clickSuppressUntil = 0
      setActive(false)
      stopRebound()
      clearOverscroll()
      touchAction = TOUCH_ACTION_BASE
      container.style.touchAction = TOUCH_ACTION_BASE
    },
    dispose: () => {
      stopInertia()
      container.removeEventListener('touchstart', onTouchStart)
      container.removeEventListener('touchmove', onTouchMove)
      container.removeEventListener('touchend', onTouchEnd)
      container.removeEventListener('touchcancel', onTouchCancel)
      container.removeEventListener('pointerdown', onPointerDown)
      container.removeEventListener('pointermove', onPointerMove)
      container.removeEventListener('pointerup', onPointerEnd)
      container.removeEventListener('pointercancel', onPointerCancel)
      container.removeEventListener('wheel', onWheel)
      container.removeEventListener('gesturestart', onGestureStart)
      container.removeEventListener('gesturechange', onGestureChange)
      container.removeEventListener('gestureend', onGestureEnd)
      container.removeEventListener('click', onClickCapture, true)
      doc.removeEventListener('keydown', onControlKey, true)
      doc.removeEventListener('keyup', onControlKey, true)
      doc.defaultView?.removeEventListener('blur', onWindowBlur)
      stopRebound()
      cancelZoomFrame()
      clearWheelTimer()
      container.style.removeProperty('touch-action')
      content.style.removeProperty('transform')
    }
  }
}

export { PDF_PINCH_OVERSCROLL_LIMIT }
