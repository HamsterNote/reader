/**
 * HAM-414：PDF Layout 自研双指缩放控制器。
 *
 * 只调用 PDF.js 的 scale 渲染能力（写 currentScale），自己识别触点、
 * 计算锚点/平移/回弹与 1× 落点。PDF.js 内建的触控缩放入口在
 * PdfDocumentViewer 里已关闭（supportsPinchToZoom: false），浏览器自身的
 * 双指缩放由容器的 touch-action 阻断。
 */

import {
  PDF_PINCH_OVERSCROLL_LIMIT,
  PDF_PINCH_REBOUND_MS,
  clamp,
  clampToSafeViewport,
  dampedOverscroll,
  isAtBaseline,
  pinchTargetScale,
  reboundOffset
} from './pdfPinchGeometry'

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
  getSafeInsets?: () => { top: number; bottom: number }
  isEnabled?: () => boolean
  onGestureStateChange?: (active: boolean) => void
  reducedMotion?: () => boolean
}

type Point = { x: number; y: number }

type Anchor = {
  pageNumber: number
  /** 原页 PDF 坐标，跨比例/旋转/裁切保持可定位。 */
  x: number
  y: number
}

type PinchState = {
  ids: [number, number]
  startDistance: number
  currentDistance: number
  startScale: number
  baseline: number
  anchor: Anchor
  startScroll: Point
  lastMid: Point
  targetScale: number
}

type PanState = {
  id: number
  start: Point
  startScroll: Point
  moved: boolean
}

const TOUCH_ACTION_BASE = 'pan-x pan-y'
const TOUCH_ACTION_ZOOMED = 'none'
const PAN_THRESHOLD = 6
const CLICK_SUPPRESS_MS = 500

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
const midpoint = (a: Point, b: Point): Point => ({
  x: (a.x + b.x) / 2,
  y: (a.y + b.y) / 2
})
const toPoint = (touch: Touch): Point => ({
  x: touch.clientX,
  y: touch.clientY
})

function touchById(list: TouchList, id: number): Touch | null {
  for (let index = 0; index < list.length; index++) {
    const touch = list[index]
    if (touch && touch.identifier === id) return touch
  }
  return null
}

/**
 * 找到中点下的原页点：中点落在页间距或空白时，取最近的可见页面，
 * 并把页内坐标夹进该页矩形；同距按阅读顺序（较小页码）。
 */
function resolveAnchor(
  viewer: PdfPinchViewer,
  mid: Point
): Anchor | null {
  const candidates: { pageNumber: number; view: PdfPinchPageView }[] = []
  const push = (index: number) => {
    const view = viewer.getPageView(index)
    if (!view || view.div.style.display === 'none') return
    if (view.div.getBoundingClientRect().width <= 0) return
    candidates.push({ pageNumber: index + 1, view })
  }
  const current = viewer.currentPageNumber
  for (let offset = -2; offset <= 2; offset++) {
    const page = current + offset
    if (page >= 1 && page <= viewer.pagesCount) push(page - 1)
  }
  if (!candidates.length) {
    for (let index = 0; index < viewer.pagesCount; index++) push(index)
  }
  let best: (typeof candidates)[number] | null = null
  let bestLocal: Point = { x: 0, y: 0 }
  let bestScore = Infinity
  for (const candidate of candidates) {
    const rect = candidate.view.div.getBoundingClientRect()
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
  const [x, y] = best.view.viewport.convertToPdfPoint(bestLocal.x, bestLocal.y)
  return { pageNumber: best.pageNumber, x: x!, y: y! }
}

export type PdfPinchZoomController = {
  readonly isActive: () => boolean
  readonly cancel: () => void
  readonly reset: () => void
  readonly dispose: () => void
}

export function createPdfPinchZoom(
  options: PdfPinchZoomOptions
): PdfPinchZoomController {
  const { container, content } = options

  let pinch: PinchState | null = null
  let pan: PanState | null = null
  let consumedUntilIdle = false
  let overscroll: Point = { x: 0, y: 0 }
  let reboundFrame = 0
  let pinchFrame = 0
  let touchAction: string | null = null
  let active = false
  let clickSuppressUntil = 0

  const viewer = () => options.getViewer()
  const baseline = () => Math.max(0.0001, options.getBaseline())
  const safeInsets = () => options.getSafeInsets?.() ?? { top: 0, bottom: 0 }
  const reducedMotion = () => options.reducedMotion?.() ?? false
  const enabled = () => options.isEnabled?.() ?? true

  const setActive = (next: boolean) => {
    if (active === next) return
    active = next
    options.onGestureStateChange?.(next)
  }

  const setTransform = (x: number, y: number) => {
    content.style.transform =
      x || y ? `translate3d(${x}px, ${y}px, 0)` : ''
  }

  const applyOverscroll = (left: number, top: number) => {
    overscroll = { x: dampedOverscroll(left), y: dampedOverscroll(top) }
    setTransform(overscroll.x, overscroll.y)
  }

  const stopRebound = () => {
    if (reboundFrame) cancelAnimationFrame(reboundFrame)
    reboundFrame = 0
  }

  const settleOverscroll = () => {
    stopRebound()
    const from = { ...overscroll }
    if (!from.x && !from.y) return
    if (reducedMotion()) {
      overscroll = { x: 0, y: 0 }
      setTransform(0, 0)
      return
    }
    const started = performance.now()
    const step = (now: number) => {
      const elapsed = now - started
      setTransform(
        reboundOffset(from.x, elapsed, PDF_PINCH_REBOUND_MS),
        reboundOffset(from.y, elapsed, PDF_PINCH_REBOUND_MS)
      )
      if (elapsed < PDF_PINCH_REBOUND_MS) {
        reboundFrame = requestAnimationFrame(step)
      } else {
        reboundFrame = 0
        overscroll = { x: 0, y: 0 }
        setTransform(0, 0)
      }
    }
    reboundFrame = requestAnimationFrame(step)
  }

  const maxScroll = () => ({
    left: Math.max(0, container.scrollWidth - container.clientWidth),
    top: Math.max(0, container.scrollHeight - container.clientHeight)
  })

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

  const syncTouchAction = () => {
    const current = viewer()?.currentScale ?? 0
    const next =
      current > baseline() * 1.001 ? TOUCH_ACTION_ZOOMED : TOUCH_ACTION_BASE
    if (touchAction === next) return
    touchAction = next
    container.style.touchAction = next
  }

  const pinScale = (state: PinchState, mid: Point) => {
    const pdfViewer = viewer()
    if (!pdfViewer) return
    const pageView = pdfViewer.getPageView(state.anchor.pageNumber - 1)
    if (!pageView) return
    const rect = pageView.div.getBoundingClientRect()
    const [vx, vy] = pageView.viewport.convertToViewportPoint(
      state.anchor.x,
      state.anchor.y
    )
    scrollTo(
      container.scrollLeft + rect.left + vx! - mid.x,
      container.scrollTop + rect.top + vy! - mid.y
    )
  }

  const applyPinch = () => {
    const state = pinch
    const pdfViewer = viewer()
    if (!state || !pdfViewer) return
    const target = pinchTargetScale(
      state.startScale,
      state.startDistance,
      state.currentDistance,
      state.baseline
    )
    state.targetScale = target
    if (Math.abs(pdfViewer.currentScale - target) > 0.0005)
      pdfViewer.currentScale = target
    pinScale(state, state.lastMid)
    syncTouchAction()
  }

  const schedulePinch = () => {
    if (pinchFrame) return
    pinchFrame = requestAnimationFrame(() => {
      pinchFrame = 0
      applyPinch()
    })
  }

  const cancelPinchFrame = () => {
    if (pinchFrame) cancelAnimationFrame(pinchFrame)
    pinchFrame = 0
  }

  const landBaseline = (state: PinchState) => {
    const pdfViewer = viewer()
    if (!pdfViewer) return
    // 缩回 1×：恢复基准横向对齐（页宽基准时滚动原点即对齐点）。
    container.scrollLeft = 0
    const pageView = pdfViewer.getPageView(state.anchor.pageNumber - 1)
    if (!pageView) return
    const rect = pageView.div.getBoundingClientRect()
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
    container.scrollTop = clamp(container.scrollTop + rect.top + vy! - targetY, 0, max.top)
    overscroll = { x: 0, y: 0 }
    setTransform(0, 0)
  }

  const finishPinch = (cancelled: boolean) => {
    const state = pinch
    pinch = null
    cancelPinchFrame()
    if (!state) return
    const pdfViewer = viewer()
    if (cancelled) {
      // 系统取消：回到手势开始前的稳定倍率与位置。
      if (
        pdfViewer &&
        Math.abs(pdfViewer.currentScale - state.startScale) > 0.0005
      )
        pdfViewer.currentScale = state.startScale
      const max = maxScroll()
      container.scrollLeft = clamp(state.startScroll.x, 0, max.left)
      container.scrollTop = clamp(state.startScroll.y, 0, max.top)
      overscroll = { x: 0, y: 0 }
      setTransform(0, 0)
    } else if (isAtBaseline(state.targetScale, state.baseline)) {
      landBaseline(state)
    }
    syncTouchAction()
    setActive(false)
    if (!cancelled) settleOverscroll()
    clickSuppressUntil = performance.now() + CLICK_SUPPRESS_MS
  }

  const beginPinch = (first: Touch, second: Touch): boolean => {
    const pdfViewer = viewer()
    if (!pdfViewer || !enabled()) return false
    // 已接管的选区手柄/宿主拖拽优先完成当前序列。
    if (
      container.closest('[data-pdf-handle-dragging]') ||
      container.ownerDocument.querySelector('[data-pdf-handle-dragging]')
    )
      return false
    const mid = midpoint(toPoint(first), toPoint(second))
    const anchor = resolveAnchor(pdfViewer, mid)
    if (!anchor) return false
    stopRebound()
    pan = null
    const startDistance = Math.max(
      1,
      distance(toPoint(first), toPoint(second))
    )
    pinch = {
      ids: [first.identifier, second.identifier],
      startDistance,
      currentDistance: startDistance,
      startScale: pdfViewer.currentScale,
      baseline: baseline(),
      anchor,
      startScroll: { x: container.scrollLeft, y: container.scrollTop },
      lastMid: mid,
      targetScale: pdfViewer.currentScale
    }
    overscroll = { x: 0, y: 0 }
    setTransform(0, 0)
    setActive(true)
    syncTouchAction()
    return true
  }

  const beginPan = (touch: Touch, target: EventTarget | null) => {
    const pdfViewer = viewer()
    if (!pdfViewer || !enabled()) return
    if (pdfViewer.currentScale <= baseline() * 1.001) return
    const element = target instanceof Element ? target : null
    if (
      element?.closest(
        'a, button, input, textarea, [contenteditable], .annotationLayer, [data-pdf-handle-hit-target]'
      )
    )
      return
    if (container.ownerDocument.querySelector('[data-pdf-handle-dragging]'))
      return
    pan = {
      id: touch.identifier,
      start: toPoint(touch),
      startScroll: { x: container.scrollLeft, y: container.scrollTop },
      moved: false
    }
  }

  const prevent = (event: Event) => {
    if (event.cancelable) event.preventDefault()
  }

  const onTouchStart = (event: TouchEvent) => {
    if (consumedUntilIdle && event.touches.length <= 1) {
      prevent(event)
      return
    }
    if (event.touches.length >= 2) {
      const first = event.touches[0]!
      const second = event.touches[1]!
      if (!pinch && beginPinch(first, second)) prevent(event)
      else if (pinch) prevent(event)
      return
    }
    const touch = event.touches[0]
    if (touch && !pinch) beginPan(touch, event.target)
  }

  const onTouchMove = (event: TouchEvent) => {
    if (pinch) {
      const first = touchById(event.touches, pinch.ids[0])
      const second = touchById(event.touches, pinch.ids[1])
      if (!first || !second) return
      prevent(event)
      pinch.lastMid = midpoint(toPoint(first), toPoint(second))
      pinch.currentDistance = distance(toPoint(first), toPoint(second))
      schedulePinch()
      return
    }
    if (pan) {
      const touch = touchById(event.touches, pan.id)
      if (!touch) return
      const point = toPoint(touch)
      const dx = point.x - pan.start.x
      const dy = point.y - pan.start.y
      if (!pan.moved && Math.hypot(dx, dy) < PAN_THRESHOLD) return
      pan.moved = true
      prevent(event)
      clickSuppressUntil = performance.now() + CLICK_SUPPRESS_MS
      scrollTo(pan.startScroll.x - dx, pan.startScroll.y - dy)
    }
  }

  const onTouchEnd = (event: TouchEvent) => {
    if (pinch) {
      const first = touchById(event.touches, pinch.ids[0])
      const second = touchById(event.touches, pinch.ids[1])
      if (first && second) return
      // 剩余触点被消费至全部抬起：不触发平移、点击或翻页。
      consumedUntilIdle = event.touches.length > 0
      finishPinch(false)
      return
    }
    if (pan) {
      const touch = touchById(event.touches, pan.id)
      if (!touch) {
        const moved = pan.moved
        pan = null
        if (moved) settleOverscroll()
        if (event.touches.length > 0) consumedUntilIdle = true
      }
    }
    if (event.touches.length === 0) consumedUntilIdle = false
  }

  const onTouchCancel = () => {
    cancelPinchFrame()
    if (pinch) finishPinch(true)
    else {
      pan = null
      settleOverscroll()
    }
    consumedUntilIdle = false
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
  container.addEventListener('click', onClickCapture, true)

  return {
    isActive: () => active,
    cancel: () => {
      cancelPinchFrame()
      if (pinch) finishPinch(true)
      stopRebound()
      overscroll = { x: 0, y: 0 }
      setTransform(0, 0)
    },
    reset: () => {
      // 文档/模式切换：旧手势不再更新界面。
      cancelPinchFrame()
      pinch = null
      pan = null
      consumedUntilIdle = false
      setActive(false)
      stopRebound()
      overscroll = { x: 0, y: 0 }
      setTransform(0, 0)
      syncTouchAction()
    },
    dispose: () => {
      container.removeEventListener('touchstart', onTouchStart)
      container.removeEventListener('touchmove', onTouchMove)
      container.removeEventListener('touchend', onTouchEnd)
      container.removeEventListener('touchcancel', onTouchCancel)
      container.removeEventListener('click', onClickCapture, true)
      stopRebound()
      cancelPinchFrame()
      container.style.removeProperty('touch-action')
      content.style.removeProperty('transform')
    }
  }
}

export { PDF_PINCH_OVERSCROLL_LIMIT }
