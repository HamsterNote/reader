import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Reader } from '../../src/index'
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

type Metrics = {
  scale: number
  scrollLeft: number
  scrollTop: number
  clientWidth: number
  clientHeight: number
  scrollWidth: number
  scrollHeight: number
  touchAction: string
  transform: string
  visualViewportScale: number
  anchor: { x: number; y: number } | null
  pages: { left: number; top: number; width: number; height: number }[]
}

function markerCenter(text: string, pageIndex: number) {
  const pages = document.querySelectorAll<HTMLElement>('.pdfViewer .page')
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

function metrics(): Metrics {
  const container = document.querySelector<HTMLElement>(
    '.hamster-reader__pdf-viewer-container'
  )
  const content = document.querySelector<HTMLElement>(
    '.hamster-reader__pdf-viewer-container > .pdfViewer'
  )
  if (!container || !content) throw new Error('missing pdf container')
  const pages = Array.from(
    document.querySelectorAll<HTMLElement>('.pdfViewer .page')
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
    clientHeight: container.clientHeight,
    scrollWidth: container.scrollWidth,
    scrollHeight: container.scrollHeight,
    touchAction: container.style.touchAction,
    transform: content.style.transform,
    visualViewportScale: window.visualViewport?.scale ?? 1,
    anchor: markerCenter('ANCHOR2', 1),
    pages
  }
}

function Harness() {
  const [doc, setDoc] = useState<'primary' | 'secondary'>('primary')
  const [key, setKey] = useState(0)
  control.setDoc = (value) => {
    setDoc(value)
    setKey((current) => current + 1)
  }
  control.reset = () => setKey((current) => current + 1)
  return (
    <div style={{ width: 380, height: 640, position: 'relative' }}>
      <div style={{ position: 'absolute', inset: 0, height: '100%' }}>
        <Reader
          key={`${doc}-${key}`}
          engineSource={{
            format: 'pdf',
            data: doc === 'primary' ? primary : secondary,
            workerSrc: workerUrl
          }}
          renderMode='layout'
          isPdf
        />
      </div>
    </div>
  )
}

declare global {
  interface Window {
    pdfPinchHarness: {
      metrics: () => Metrics
      ready: boolean
      swap: () => void
      restore: () => void
      reset: () => void
    }
  }
}

const control: {
  setDoc: (value: 'primary' | 'secondary') => void
  reset: () => void
} = {
  setDoc: () => undefined,
  reset: () => undefined
}

createRoot(document.getElementById('root')!).render(<Harness />)

window.pdfPinchHarness = {
  metrics,
  ready: true,
  swap: () => control.setDoc('secondary'),
  restore: () => control.setDoc('primary'),
  reset: () => control.reset()
}
