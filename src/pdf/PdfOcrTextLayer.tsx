import type { IntermediateText } from '@hamster-note/types'
import {
  isNativeOcrPageProvider,
  projectNormalizedOcrBlock
} from '../bridge/ocrPage'
import type { ReaderExtraOcr } from '../types/readerOcr'
import { IntermediateDocumentPageContent } from '../components/IntermediateDocumentViewer/IntermediateDocumentPageContent'
import type { PageViewport } from './pdfjsRuntime'

export function PdfOcrTextLayer({
  texts,
  pageNumber,
  offset,
  viewport,
  scaleOneViewport,
  extraOCR,
  debug
}: {
  texts: readonly IntermediateText[]
  pageNumber: number
  offset: number
  viewport: PageViewport
  scaleOneViewport: PageViewport
  extraOCR?: ReaderExtraOcr
  debug?: boolean
}) {
  const project = (x: number, y: number) => {
    const [px, py] = scaleOneViewport.convertToPdfPoint(x, y)
    return viewport.convertToViewportPoint(px, py)
  }
  const [x, y] = project(0, 0)
  const [xx, xy] = project(1, 0)
  const [yx, yy] = project(0, 1)
  const offsets = new Map<IntermediateText, number>()
  const nativeOcr = isNativeOcrPageProvider(extraOCR)
  const displayed = texts.map((text) => ({
    ...(nativeOcr
      ? projectNormalizedOcrBlock(
          text,
          scaleOneViewport.width,
          scaleOneViewport.height
        )
      : text),
    color: debug ? 'rgba(0, 0, 0, 0.5)' : 'transparent'
  }))
  for (const text of displayed) {
    offsets.set(text, offset)
    offset += text.content.length
  }
  return (
    <div
      className={nativeOcr ? 'hamster-reader__pdf-ocr-text-layer' : undefined}
      data-testid={`pdf-ocr-page-${pageNumber}`}
      style={{
        position: 'absolute',
        left: 0,
        top: 0,
        width: scaleOneViewport.width,
        height: scaleOneViewport.height,
        transformOrigin: '0 0',
        transform: `matrix(${xx - x}, ${xy - y}, ${yx - x}, ${yy - y}, ${x}, ${y})`,
        pointerEvents: 'none',
        zIndex: 2
      }}
    >
      <IntermediateDocumentPageContent
        pageNumber={pageNumber}
        texts={[]}
        paragraphs={[]}
        useFlowLayout={false}
        images={[]}
        baseImageSource={undefined}
        ocrTexts={displayed}
        fitOcrTextBox={nativeOcr}
        setTextRef={(text) => (element) => {
          if (!element) return
          element.dataset.selectionStartOffset = String(offsets.get(text))
          element.style.pointerEvents = 'auto'
          element.style.userSelect = nativeOcr ? '' : 'text'
          element.style.outline = debug ? '1px solid red' : ''
        }}
      />
    </div>
  )
}
