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
  getSafeInsets?: () => { top: number; bottom: number }
  isEnabled?: () => boolean
  /** 阅读态才允许自研单指平移，正文工具态交给工具自己处理。 */
  isPanEnabled?: () => boolean
  /** 手势接管时取消未提交的正文草稿（绘图等没有 DOM 认领的输入）。 */
  cancelPendingInputs?: () => void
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
  readonly cancel: () => void
  readonly reset: () => void
  readonly dispose: () => void
}

export function createPdfPinchZoom(
  options: PdfPinchZoomOptions
): PdfPinchZoomController {
  const { container, content } = options
  // 页面测量会被 content 上的临时位移影响，统一在这里记录当前位移。
  let overscroll: Point = { x: 0, y: 0 }

  let pinch: PinchState | null = null
  let pan: PanState | null = null
  // 本容器接管过的触点；全部抬起前不再开启新会话。
  const ownedIds = new Set<number>()
  let consumed = false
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
  const panEnabled = () => options.isPanEnabled?.() ?? true
  const readerRoot = () => container.closest('.hamster-reader') ?? container

  const setActive = (next: boolean) => {
    if (active === next) return
    active = next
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
    if (pinch || pan || reboundFrame) return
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

  const pinScale = (state: PinchState, mid: Point) => {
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

  /** 抬指与最后一帧落在同一帧时，先应用已收到的移动再结束。 */
  const flushPinchFrame = () => {
    if (!pinchFrame || !pinch) return
    cancelPinchFrame()
    applyPinch()
  }

  const landBaseline = (state: PinchState) => {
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

  const finishPinch = (cancelled: boolean) => {
    const state = pinch
    if (!state) return
    if (!cancelled) flushPinchFrame()
    pinch = null
    cancelPinchFrame()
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
    } else if (isAtBaseline(state.targetScale, state.baseline)) {
      landBaseline(state)
    }
    syncTouchAction()
    if (cancelled) clickSuppressUntil = 0
    else clickSuppressUntil = performance.now() + CLICK_SUPPRESS_MS
    settleOverscroll()
  }

  const beginPinch = (first: Touch, second: Touch): boolean => {
    const pdfViewer = viewer()
    if (!pdfViewer || !enabled()) return false
    // 进行中的显式拖拽（本栏手柄/宿主拖拽）优先完成当前序列。
    if (hasBlockingPdfInputClaim(readerRoot())) return false
    const mid = midpoint(toPoint(first), toPoint(second))
    const anchor = resolveAnchor(pdfViewer, mid)
    if (!anchor) return false
    // 已确定接管，取消其它输入：矩形/绘图草稿、手柄与宿主拖拽。
    cancelBodyInputs()
    stopRebound()
    pan = null
    const startDistance = Math.max(1, distance(toPoint(first), toPoint(second)))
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
    clearOverscroll()
    setActive(true)
    syncTouchAction()
    return true
  }

  const beginPan = (touch: Touch, target: EventTarget | null) => {
    const pdfViewer = viewer()
    if (!pdfViewer || !enabled() || !panEnabled()) return
    if (pdfViewer.currentScale <= baseline() * 1.001) return
    if (hasBlockingPdfInputClaim(readerRoot())) return
    const element = target instanceof Element ? target : null
    if (
      element?.closest(
        'a, button, input, textarea, [contenteditable], .annotationLayer, [data-pdf-handle-hit-target]'
      )
    )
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

  const onTouchStart = (event: TouchEvent) => {
    // A replaced page can take its terminal event off-DOM. Reconcile with
    // live contacts before adding the new ones, including recycled IDs.
    const started = Array.from(event.changedTouches)
    for (const id of ownedIds)
      if (!touchById(event.touches, id) || touchById(started, id))
        ownedIds.delete(id)
    if (!ownedIds.size) consumed = false
    ownChangedTouches(event)
    const targets = containerTouches(event)
    if (consumed) {
      if (targets.length) prevent(event)
      return
    }
    if (pinch) {
      if (targets.length >= 2) prevent(event)
      return
    }
    if (targets.length >= 2) {
      const first = targets[0]!
      const second = targets[1]!
      if (beginPinch(first, second)) prevent(event)
      return
    }
    const touch = targets[0]
    if (touch && !pan && ownedIds.size === 1) beginPan(touch, event.target)
  }

  const onTouchMove = (event: TouchEvent) => {
    if (pinch) {
      const targets = containerTouches(event)
      const first = touchById(targets, pinch.ids[0])
      const second = touchById(targets, pinch.ids[1])
      if (!first || !second) return
      prevent(event)
      pinch.lastMid = midpoint(toPoint(first), toPoint(second))
      pinch.currentDistance = distance(toPoint(first), toPoint(second))
      schedulePinch()
      return
    }
    if (pan) {
      const touch = touchById(containerTouches(event), pan.id)
      if (!touch) return
      // 自研平移接管后不能再让浏览器原生滚动叠加位移。
      prevent(event)
      const point = toPoint(touch)
      const dx = point.x - pan.start.x
      const dy = point.y - pan.start.y
      if (!pan.moved && Math.hypot(dx, dy) < PAN_THRESHOLD) return
      pan.moved = true
      setActive(true)
      clickSuppressUntil = performance.now() + CLICK_SUPPRESS_MS
      scrollTo(pan.startScroll.x - dx, pan.startScroll.y - dy)
    }
  }

  const onTouchEnd = (event: TouchEvent) => {
    releaseChangedTouches(event)
    if (pinch) {
      const targets = containerTouches(event)
      const first = touchById(targets, pinch.ids[0])
      const second = touchById(targets, pinch.ids[1])
      if (first && second) return
      finishPinch(false)
      // 剩余触点被消费至全部抬起：不触发平移、点击或翻页。
      consumed = ownedIds.size > 0
      return
    }
    if (pan) {
      if (!touchById(containerTouches(event), pan.id)) {
        const moved = pan.moved
        pan = null
        if (moved) settleOverscroll()
        consumed = ownedIds.size > 0
      }
    }
    if (ownedIds.size === 0) consumed = false
  }

  const onTouchCancel = (event: TouchEvent) => {
    releaseChangedTouches(event)
    cancelPinchFrame()
    if (pinch) finishPinch(true)
    else if (pan) cancelPan(true)
    else settleOverscroll()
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
  container.addEventListener('click', onClickCapture, true)

  return {
    isActive: () => active,
    syncTouchAction,
    cancel: () => {
      cancelPinchFrame()
      if (pinch) finishPinch(true)
      else if (pan) cancelPan(true)
      stopRebound()
      clearOverscroll()
      clickSuppressUntil = 0
      setActive(false)
    },
    reset: () => {
      // 文档/模式/栏切换：旧手势不再更新界面，显式恢复触摸策略。
      cancelPinchFrame()
      pinch = null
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
