/**
 * PDF.js 页面画布渲染计数（HAM-278 设备取证）。
 *
 * 原生 PDFKit 路径下，页面由 PDFKit 绘制；同一进程里仍有一个 WKWebView
 * 承担 canonical 文字与自绘 Popover（pdfjs 只做文字提取）。本计数只统计
 * pdfjs 真正提交页面画布渲染的次数，用 0 证明「页面没有走 Web 渲染」，
 * 而不是「没有采集」。队列时间只用于诊断。
 */

export type PageRenderCensus = {
  /** PDF.js 开始的页面画布绘制次数。 */
  readonly pageCanvasRenders: number
  /** 去重后的页面号，升序；只保留最近 32 个便于日志阅读。 */
  readonly pages: readonly number[]
  readonly lastRenderAt: number | null
}

const MAX_TRACKED_PAGES = 32

let pageCanvasRenders = 0
let lastRenderAt: number | null = null
let firstRenderAt: number | null = null
let pages = new Set<number>()

/** 由 PDF.js 渲染队列在真正提交页面渲染时调用。 */
export function recordPageCanvasRender(pageNumber: number): void {
  pageCanvasRenders += 1
  const renderedAt = Date.now()
  firstRenderAt ??= renderedAt
  lastRenderAt = renderedAt
  pages.add(pageNumber)
  if (pages.size > MAX_TRACKED_PAGES) {
    pages = new Set([...pages].slice(-MAX_TRACKED_PAGES))
  }
}

export function pageRenderCensus(): PageRenderCensus {
  return {
    pageCanvasRenders,
    pages: [...pages].sort((left, right) => left - right),
    lastRenderAt
  }
}

export function resetPageRenderCensus(): void {
  pageCanvasRenders = 0
  lastRenderAt = null
  firstRenderAt = null
  pages = new Set()
}

/** 宿主 → Web：请求一次页面画布渲染计数（普通消息，不走桥协议）。 */
export const PAGE_RENDER_CENSUS_REQUEST = 'page-render-census-request'
/** Web → 宿主：回传计数结果。 */
export const PAGE_RENDER_CENSUS = 'page-render-census'

export function pageRenderCensusRequest(requestId?: string): string {
  return JSON.stringify({ type: PAGE_RENDER_CENSUS_REQUEST, requestId })
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * 解析 Web 侧回传的计数消息；不是该消息时返回 null，调用方继续走桥协议。
 * 字段做白名单拷贝：宿主日志只允许计数与页面号。
 */
export function parsePageRenderCensusMessage(
  raw: string
): Record<string, unknown> | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  if (!isRecord(parsed) || parsed['type'] !== PAGE_RENDER_CENSUS) return null
  const renders = parsed['pageCanvasRenders']
  if (typeof renders !== 'number' || !Number.isFinite(renders)) return null
  const pages = Array.isArray(parsed['pages'])
    ? parsed['pages'].filter(
        (page): page is number => typeof page === 'number' && page > 0
      )
    : []
  return {
    pageCanvasRenders: renders,
    pages,
    ...(typeof parsed['lastRenderAt'] === 'number'
      ? { lastRenderAt: parsed['lastRenderAt'] }
      : {}),
    ...(typeof parsed['firstRenderAt'] === 'number'
      ? { firstRenderAt: parsed['firstRenderAt'] }
      : {}),
    ...(typeof parsed['paintCandidateAt'] === 'number'
      ? { paintCandidateAt: parsed['paintCandidateAt'] }
      : {}),
    ...(typeof parsed['pageNumber'] === 'number'
      ? { pageNumber: parsed['pageNumber'] }
      : {}),
    ...(typeof parsed['sampledAtMs'] === 'number'
      ? { sampledAtMs: parsed['sampledAtMs'] }
      : {}),
    ...(typeof parsed['surfaceTimeOriginMs'] === 'number'
      ? { surfaceTimeOriginMs: parsed['surfaceTimeOriginMs'] }
      : {}),
    pdfViewerMounted: parsed['pdfViewerMounted'] === true,
    pdfViewerCanvasNodes:
      typeof parsed['pdfViewerCanvasNodes'] === 'number'
        ? parsed['pdfViewerCanvasNodes']
        : 0,
    ...(typeof parsed['requestId'] === 'string'
      ? { requestId: parsed['requestId'] }
      : {})
  }
}

/** Web 侧构造回包：计数取自本页面内真实的 render 调用。 */
export function pageRenderCensusReply(
  requestId?: string,
  paint?: { pageNumber: number; paintCandidateAt: number }
): string {
  const census = pageRenderCensus()
  return JSON.stringify({
    type: PAGE_RENDER_CENSUS,
    ...(requestId ? { requestId } : {}),
    pageCanvasRenders: census.pageCanvasRenders,
    pages: census.pages,
    firstRenderAt,
    lastRenderAt: census.lastRenderAt,
    sampledAtMs: performance.now(),
    surfaceTimeOriginMs: performance.timeOrigin,
    ...paint,
    pdfViewerMounted: document.querySelector('.pdfViewer') !== null,
    pdfViewerCanvasNodes: document.querySelectorAll('.pdfViewer canvas').length
  })
}

type VisibleCanvas = {
  canvas: HTMLCanvasElement
  // Visible rectangle in CSS pixels relative to the canvas.
  area: { x: number; y: number; width: number; height: number }
}

declare global {
  interface Window {
    __READER_S14_PDF_PAINT__?: (pageNumber: number) => void
  }
}

export function visiblePdfCanvas(
  canvas: HTMLCanvasElement,
  viewport: { left: number; top: number; right: number; bottom: number }
): VisibleCanvas | undefined {
  const box = canvas.getBoundingClientRect()
  const left = Math.max(box.left, viewport.left, 0)
  const top = Math.max(box.top, viewport.top, 0)
  const right = Math.min(box.right, viewport.right, window.innerWidth)
  const bottom = Math.min(box.bottom, viewport.bottom, window.innerHeight)
  if (right <= left || bottom <= top) return undefined
  return {
    canvas,
    area: {
      x: left - box.left,
      y: top - box.top,
      width: right - left,
      height: bottom - top
    }
  }
}

function hasPdfInk({ canvas, area }: VisibleCanvas): boolean {
  if (!canvas.isConnected || !canvas.width || !canvas.height) return false
  if (getComputedStyle(canvas).visibility !== 'visible') return false
  const box = canvas.getBoundingClientRect()
  if (!box.width || !box.height) return false
  // Small, one-off readback for the capture build. Include the visible
  // portion only, so an offscreen page or ink below the fold cannot qualify.
  const sample = document.createElement('canvas')
  sample.width = 128
  sample.height = 128
  const context = sample.getContext('2d', { willReadFrequently: true })
  if (!context) return false
  const scaleX = canvas.width / box.width
  const scaleY = canvas.height / box.height
  context.drawImage(
    canvas,
    area.x * scaleX,
    area.y * scaleY,
    area.width * scaleX,
    area.height * scaleY,
    0,
    0,
    sample.width,
    sample.height
  )
  const pixels = context.getImageData(0, 0, sample.width, sample.height).data
  for (let i = 0; i < pixels.length; i += 4) {
    if (
      pixels[i + 3]! > 0 &&
      Math.min(pixels[i]!, pixels[i + 1]!, pixels[i + 2]!) < 248
    )
      return true
  }
  return false
}

export function observeFirstPdfPaint(
  visibleCanvas: (pageNumber: number) => VisibleCanvas | undefined,
  report: (pageNumber: number) => void
) {
  const completed = new Set<number>()
  let frame: number | undefined
  let reported = false
  const inspect = () => {
    frame = undefined
    if (document.visibilityState !== 'visible') return
    for (const pageNumber of completed) {
      const visible = visibleCanvas(pageNumber)
      if (!visible || !hasPdfInk(visible)) continue
      reported = true
      completed.clear()
      report(pageNumber)
      break
    }
  }
  return {
    rendered(pageNumber: number) {
      if (reported) return
      completed.add(pageNumber)
      // The first rAF precedes paint. Give the browser a paint opportunity
      // before inspecting. The device compositor frame is measured separately.
      frame ??= requestAnimationFrame(() => {
        frame = requestAnimationFrame(inspect)
      })
    },
    reset() {
      if (frame !== undefined) cancelAnimationFrame(frame)
      frame = undefined
      reported = false
      completed.clear()
    }
  }
}
