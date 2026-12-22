import { useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Reader } from '../../src/index'
import {
  PdfDocumentViewer,
  type PdfDocumentViewerProps,
  type PdfDocumentViewerRef
} from '../../src/pdf/PdfDocumentViewer'
import { claimPdfInput } from '../../src/pdf/pdfInputClaims'
import type { ReaderData, ReaderPageTool } from '../../src/index'
import '../../src/styles/index.scss'
import workerUrl from 'pdfjs-dist/build/pdf.worker.mjs?url'

type Line = { text: string; x: number; y: number; size?: number }
type PageSpec = {
  width: number
  height: number
  rotate?: number
  lines: Line[]
}

const escapeText = (value: string) => value.replace(/([\\()])/g, '\\$1')

function buildPdf(pages: PageSpec[]): Uint8Array {
  const objects: string[] = []
  const pageObjectNumbers: number[] = []
  const fontNumber = 3 + pages.length * 2
  pages.forEach((page, index) => {
    const pageNumber = 3 + index * 2
    const contentNumber = pageNumber + 1
    pageObjectNumbers.push(pageNumber)
    const stream = page.lines
      .map((line) => {
        const size = line.size ?? 14
        return `BT /F1 ${size} Tf 1 0 0 1 ${line.x} ${line.y} Tm (${escapeText(line.text)}) Tj ET`
      })
      .join('\n')
    objects[pageNumber - 1] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${page.width} ${page.height}]` +
      (page.rotate ? ` /Rotate ${page.rotate}` : '') +
      ` /Resources << /Font << /F1 ${fontNumber} 0 R >> >> /Contents ${contentNumber} 0 R >>`
    objects[contentNumber - 1] =
      `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`
  })
  objects[0] = '<< /Type /Catalog /Pages 2 0 R >>'
  const kids = pageObjectNumbers.map((number) => `${number} 0 R`).join(' ')
  objects[1] = `<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`
  objects[fontNumber - 1] =
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'

  let result = '%PDF-1.4\n'
  const offsets: number[] = [0]
  objects.forEach((object, index) => {
    offsets.push(result.length)
    result += `${index + 1} 0 obj\n${object}\nendobj\n`
  })
  const xref = result.length
  result += `xref\n0 ${offsets.length}\n0000000000 65535 f \n${offsets
    .slice(1)
    .map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`)
    .join(
      ''
    )}trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`
  return new TextEncoder().encode(result)
}

const rows = (startY: number, count: number) =>
  Array.from({ length: count }, (_, index) => ({
    text: `Row ${index + 1} lorem ipsum dolor sit amet consectetur`,
    x: 60,
    y: startY - index * 34,
    size: 14
  }))

const primary = buildPdf([
  {
    width: 600,
    height: 800,
    lines: [
      { text: 'PAGE ONE MARKER', x: 60, y: 720, size: 20 },
      ...rows(660, 10)
    ]
  },
  {
    width: 600,
    height: 800,
    lines: [
      { text: 'ANCHOR2', x: 190, y: 402, size: 18 },
      ...rows(720, 8),
      ...rows(340, 8)
    ]
  },
  {
    width: 600,
    height: 800,
    rotate: 90,
    lines: [{ text: 'ROT3 ANCHOR', x: 80, y: 620, size: 20 }, ...rows(560, 10)]
  }
])

const secondary = buildPdf([
  {
    width: 600,
    height: 800,
    lines: [{ text: 'SECOND DOC ONE', x: 60, y: 720, size: 18 }]
  },
  {
    width: 600,
    height: 800,
    lines: [{ text: 'SECOND DOC TWO', x: 60, y: 720, size: 18 }]
  }
])

// 单页矮文档：放大 2× 后纵向仍无可滚动范围（用于无滚动轴阻尼断言）。
const compact = buildPdf([
  {
    width: 600,
    height: 200,
    lines: [{ text: 'COMPACT ANCHOR', x: 60, y: 120, size: 18 }, ...rows(80, 2)]
  }
])

type DocName = 'primary' | 'secondary' | 'compact'

const docs: Record<DocName, Uint8Array> = { primary, secondary, compact }

type Metrics = {
  scale: number
  scrollLeft: number
  scrollTop: number
  clientWidth: number
  clientLeft: number
  clientHeight: number
  scrollWidth: number
  scrollHeight: number
  touchAction: string
  transform: string
  visualViewportScale: number
  anchor: { x: number; y: number } | null
  pages: { left: number; top: number; width: number; height: number }[]
}

function containerAt(column = 0) {
  return document.querySelectorAll<HTMLElement>(
    '.hamster-reader__pdf-viewer-container'
  )[column]
}

function markerCenter(text: string, pageIndex: number, column = 0) {
  const container = containerAt(column)
  if (!container) return null
  const pages = container.querySelectorAll<HTMLElement>('.pdfViewer .page')
  const page = pages[pageIndex]
  if (!page) return null
  for (const span of page.querySelectorAll<HTMLElement>('.textLayer span')) {
    if (!span.textContent?.includes(text)) continue
    const box = span.getBoundingClientRect()
    if (!box.width || !box.height) continue
    return { x: box.left + box.width / 2, y: box.top + box.height / 2 }
  }
  return null
}

function metrics(column = 0): Metrics {
  const container = containerAt(column)
  const content = container?.querySelector<HTMLElement>('.pdfViewer')
  if (!container || !content) throw new Error('missing pdf container')
  const pages = Array.from(
    container.querySelectorAll<HTMLElement>('.pdfViewer .page')
  ).map((page) => {
    const rect = page.getBoundingClientRect()
    return {
      left: rect.left,
      top: rect.top,
      width: rect.width,
      height: rect.height
    }
  })
  const first = pages[0]
  return {
    scale: first ? first.width / 600 : 0,
    scrollLeft: container.scrollLeft,
    scrollTop: container.scrollTop,
    clientWidth: container.clientWidth,
    clientLeft: container.getBoundingClientRect().left + container.clientLeft,
    clientHeight: container.clientHeight,
    scrollWidth: container.scrollWidth,
    scrollHeight: container.scrollHeight,
    touchAction: container.style.touchAction,
    transform: content.style.transform,
    visualViewportScale: window.visualViewport?.scale ?? 1,
    anchor: markerCenter('ANCHOR2', 1, column),
    pages
  }
}

const sampleLog: { page: number; percentage: number }[] = []
const annotationSample = {
  ranges: [
    {
      id: 'zoom-highlight',
      text: 'marker',
      createdAt: 1,
      overlayRectType: 'px',
      start: { selectionId: 'page-2', offset: 0 },
      end: { selectionId: 'page-2', offset: 6 },
      rectsBySelectionId: {
        'page-2': [{ x: 150, y: 360, width: 60, height: 14 }]
      }
    }
  ],
  rects: [
    {
      id: 'zoom-rect',
      selectionId: 'page-2',
      createdAt: 1,
      overlayRectType: 'px',
      start: { x: 140, y: 370 },
      end: { x: 225, y: 402 },
      rect: { x: 140, y: 370, width: 85, height: 32 }
    }
  ],
  pagePaintings: {
    'page-2': {
      schemaVersion: 3,
      documentRevision: 1,
      objects: [
        {
          kind: 'text',
          objectId: 'zoom-ink',
          objectRevision: 0,
          transform: { a: 1, b: 0, c: 0, d: 1, tx: 150, ty: 420 },
          transformRevision: 0,
          content: 'Ink',
          fontSize: 14,
          lineHeight: 20,
          color: '#123456',
          localBounds: { minX: 0, minY: 0, maxX: 40, maxY: 20 }
        }
      ]
    }
  }
} satisfies Pick<PdfDocumentViewerProps, 'ranges' | 'rects' | 'pagePaintings'>
const echoLog: number[] = []
let layoutProgressSaves = 0
let paintingObjectCount = 0
let renderGeneration = 0
const counters = {
  rects: 0,
  paintings: 0,
  hostCancels: 0,
  markerCancels: 0
}

function Harness() {
  renderGeneration += 1
  const query = new URLSearchParams(location.search)
  const viewerRef = useRef<PdfDocumentViewerRef>(null)
  const persistence = query.has('persistence')
  const singleWidth = persistence ? Number(query.get('width') ?? 640) : 380
  const readSaved = (name: DocName): ReaderData =>
    persistence
      ? JSON.parse(sessionStorage.getItem(`pdf-progress:${name}`) ?? '{}')
      : {}
  const [doc, setDoc] = useState<DocName>('primary')
  const [key, setKey] = useState(0)
  const [mode, setMode] = useState<'single' | 'dual'>('single')
  const [tool, setTool] = useState<ReaderPageTool>('text-selection')
  const [data, setData] = useState<ReaderData>(() => readSaved('primary'))
  const [scale, setScale] = useState<number | undefined>(undefined)
  const [revision, setRevision] = useState<number>()
  const hostClaim = useRef<(() => void) | null>(null)
  const scaleRef = useRef<number | null>(null)
  // 宿主必须提供稳定的 engineSource 身份，否则 PdfDocumentViewer 每次
  // 父级重渲染都会重置 1× 基准与手势状态。
  const engineSource = useMemo(
    () => ({
      format: 'pdf' as const,
      data: docs[doc],
      workerSrc: workerUrl
    }),
    [doc]
  )

  control.setDoc = (value) => {
    setDoc(value)
    if (persistence) setData(readSaved(value))
    setKey((current) => current + 1)
  }
  // 同实例换源：不换 key，验证旧手势在新文档上的清理。
  control.swapSameInstance = (value) => {
    setDoc(value)
    if (persistence) setData(readSaved(value))
  }
  control.reset = () => setKey((current) => current + 1)
  control.setLayoutProgress = (layoutReadingProgress) =>
    setData((current) => ({ ...current, layoutReadingProgress }))
  control.setMode = (value) => {
    setMode(value)
    setKey((current) => current + 1)
  }
  control.setTool = (value) => setTool(value)
  control.setScale = (value, explicit) => {
    setScale(value ?? undefined)
    if (explicit) setRevision((previous = 0) => previous + 1)
  }
  control.echoScale = () => {
    if (scaleRef.current !== null) setScale(scaleRef.current)
  }
  control.scrollToPage = (pageNumber) => {
    viewerRef.current?.scrollToPage(pageNumber)
  }
  control.scrollToAnchor = (anchor) =>
    viewerRef.current?.scrollToAnchor(anchor) ??
    Promise.reject(new Error('viewer handle missing'))
  const ensureHost = (): HTMLDivElement | null => {
    const roots = document.querySelectorAll<HTMLElement>('.hamster-reader')
    const root = roots[0]
    if (!root) return null
    const existing = root.querySelector<HTMLDivElement>(
      '[data-testid="host-drag"]'
    )
    if (existing) return existing
    const element = document.createElement('div')
    element.dataset.testid = 'host-drag'
    element.style.cssText =
      'position:absolute;left:0;bottom:0;width:80px;height:24px;background:#eee'
    root.appendChild(element)
    return element
  }
  control.claimHost = (blocking) => {
    hostClaim.current?.()
    hostClaim.current = null
    const element = ensureHost()
    if (!element) return
    element.setAttribute('data-pdf-input-claim', blocking ? 'block' : 'cancel')
    hostClaim.current = claimPdfInput(
      element,
      () => {
        counters.hostCancels += 1
      },
      { blocking }
    )
  }
  control.releaseHost = () => {
    hostClaim.current?.()
    hostClaim.current = null
  }
  control.markHost = (blocking) => {
    const element = ensureHost()
    if (!element) return
    element.setAttribute('data-pdf-input-claim', blocking ? 'block' : 'cancel')
  }
  control.clearHostMark = () => {
    ensureHost()?.removeAttribute('data-pdf-input-claim')
  }
  control.clearSamples = () => {
    sampleLog.length = 0
  }
  control.resetCounters = () => {
    counters.rects = 0
    counters.paintings = 0
    counters.hostCancels = 0
    counters.markerCancels = 0
  }
  control.listenMarkerCancel = () => {
    ensureHost()?.addEventListener('pdf-input-cancel', () => {
      counters.markerCancels += 1
    })
  }

  if (query.has('viewer')) {
    return (
      <div
        className='hamster-reader'
        style={{ position: 'relative', width: 380, height: 640 }}
      >
        <PdfDocumentViewer
          ref={viewerRef}
          {...(new URLSearchParams(location.search).has('annotations')
            ? annotationSample
            : {})}
          source={engineSource}
          workerSrc={workerUrl}
          scale={scale}
          scaleRevision={revision}
          fitWidth={scale === undefined}
          onScaleChange={(value) => echoLog.push(value)}
          onReadingPositionChange={(result) => {
            if (
              result.status !== 'ready' ||
              !('verticalPercentage' in result.position)
            ) {
              sampleLog.push({ page: 0, percentage: -1 })
              return
            }
            const { pageNumber, verticalPercentage } = result.position
            sampleLog.push({ page: pageNumber, percentage: verticalPercentage })
          }}
        />
      </div>
    )
  }
  const reader = (column: number, width: number) => (
    <div style={{ width, height: 640, position: 'relative' }}>
      <div style={{ position: 'absolute', inset: 0, height: '100%' }}>
        <Reader
          key={`${key}-${column}`}
          engineSource={engineSource}
          renderMode='layout'
          selectedTool={tool}
          scale={scale}
          data={data}
          onScaleChange={(next) => {
            scaleRef.current = next
            echoLog.push(next)
          }}
          onDataChange={(next) => {
            if (
              next.layoutReadingProgress &&
              next.layoutReadingProgress !== data.layoutReadingProgress
            )
              layoutProgressSaves++
            if (persistence) {
              sessionStorage.setItem(
                `pdf-progress:${doc}`,
                JSON.stringify(next)
              )
              setData(next)
            } else {
              // Existing gesture cases use independent zoom baselines after remount.
              const layoutReadingProgress = next.layoutReadingProgress
              const progress =
                layoutReadingProgress &&
                'verticalPercentage' in layoutReadingProgress
                  ? {
                      pageNumber: layoutReadingProgress.pageNumber,
                      verticalPercentage:
                        layoutReadingProgress.verticalPercentage
                    }
                  : layoutReadingProgress
              setData({ ...next, layoutReadingProgress: progress })
            }
          }}
          onCreateRect={() => {
            counters.rects += 1
          }}
          onPagePaintingsChange={(next) => {
            const total = Object.values(next).reduce(
              (sum, doc) =>
                sum +
                (doc && typeof doc === 'object' && 'objects' in doc
                  ? (doc.objects as unknown[]).length
                  : 0),
              0
            )
            if (total > paintingObjectCount) {
              counters.paintings += total - paintingObjectCount
              paintingObjectCount = total
            } else {
              paintingObjectCount = total
            }
          }}
          onAnnotationHistoryChange={(_next, detail) => {
            if (detail.source === 'reset') counters.paintings = 0
          }}
          isPdf
        />
      </div>
    </div>
  )

  return (
    <div style={{ position: 'relative' }}>
      <div style={{ display: 'flex' }}>
        {mode === 'single' ? (
          reader(0, singleWidth)
        ) : (
          <>
            {reader(0, 190)}
            {reader(1, 190)}
          </>
        )}
      </div>
    </div>
  )
}

declare global {
  interface Window {
    pdfPinchHarness: {
      metrics: (column?: number) => Metrics
      ready: boolean
      swap: () => void
      swapSameInstance: (doc: DocName) => void
      restore: () => void
      reset: () => void
      setMode: (mode: 'single' | 'dual') => void
      setTool: (tool: ReaderPageTool) => void
      claimHost: (blocking: boolean) => void
      releaseHost: () => void
      markHost: (blocking: boolean) => void
      clearHostMark: () => void
      listenMarkerCancel: () => void
      clearSamples: () => void
      resetCounters: () => void
      samples: () => { page: number; percentage: number }[]
      layoutProgressSaves: () => number
      counts: () => typeof counters
      setDoc: (doc: DocName) => void
      setLayoutProgress: (progress: ReaderData['layoutReadingProgress']) => void
      setScale: (scale: number | null, explicit?: boolean) => void
      echoScale: () => void
      scaleEchoes: () => number[]
      generation: () => number
      scrollToPage: (pageNumber: number) => void
      scrollToAnchor: (anchor: {
        pageNumber: number
        verticalPercentage: number
      }) => Promise<void>
    }
  }
}

const control: {
  setDoc: (value: DocName) => void
  setLayoutProgress: (progress: ReaderData['layoutReadingProgress']) => void
  swapSameInstance: (value: DocName) => void
  reset: () => void
  setMode: (value: 'single' | 'dual') => void
  setTool: (value: ReaderPageTool) => void
  claimHost: (blocking: boolean) => void
  releaseHost: () => void
  markHost: (blocking: boolean) => void
  clearHostMark: () => void
  listenMarkerCancel: () => void
  clearSamples: () => void
  resetCounters: () => void
  setScale: (value: number | null, explicit?: boolean) => void
  echoScale: () => void
  scrollToPage: (pageNumber: number) => void
  scrollToAnchor: (anchor: {
    pageNumber: number
    verticalPercentage: number
  }) => Promise<void>
} = {
  setDoc: () => undefined,
  setLayoutProgress: () => undefined,
  swapSameInstance: () => undefined,
  reset: () => undefined,
  setMode: () => undefined,
  setTool: () => undefined,
  claimHost: () => undefined,
  releaseHost: () => undefined,
  markHost: () => undefined,
  clearHostMark: () => undefined,
  listenMarkerCancel: () => undefined,
  clearSamples: () => undefined,
  resetCounters: () => undefined,
  setScale: () => undefined,
  echoScale: () => undefined,
  scrollToPage: () => undefined,
  scrollToAnchor: () => Promise.resolve()
}

createRoot(document.getElementById('root')!).render(<Harness />)

window.pdfPinchHarness = {
  metrics,
  ready: true,
  swap: () => control.setDoc('secondary'),
  swapSameInstance: (doc) => control.swapSameInstance(doc),
  restore: () => control.setDoc('primary'),
  reset: () => control.reset(),
  setMode: (mode) => control.setMode(mode),
  setTool: (tool) => control.setTool(tool),
  claimHost: (blocking) => control.claimHost(blocking),
  releaseHost: () => control.releaseHost(),
  markHost: (blocking) => control.markHost(blocking),
  clearHostMark: () => control.clearHostMark(),
  listenMarkerCancel: () => control.listenMarkerCancel(),
  clearSamples: () => control.clearSamples(),
  resetCounters: () => control.resetCounters(),
  samples: () => sampleLog.map((sample) => ({ ...sample })),
  layoutProgressSaves: () => layoutProgressSaves,
  counts: () => ({ ...counters }),
  setDoc: (doc) => control.setDoc(doc),
  setLayoutProgress: (progress) => control.setLayoutProgress(progress),
  setScale: (value, explicit) => control.setScale(value, explicit),
  echoScale: () => control.echoScale(),
  scaleEchoes: () => [...echoLog],
  generation: () => renderGeneration,
  scrollToPage: (pageNumber) => control.scrollToPage(pageNumber),
  scrollToAnchor: (anchor) => control.scrollToAnchor(anchor)
}
