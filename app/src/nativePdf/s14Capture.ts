import { readerPdfModule } from '../../modules/reader-pdf'
import { s14CaptureEnabled } from '../../../src/nativePdf/diagnostics'
import { useState } from 'react'
import { randomUUID } from 'expo-crypto'

export function useS14ScrollCapture(request: (id: string) => void) {
  const [run, setRun] = useState<string>()
  return {
    active: run !== undefined,
    toggle() {
      if (run !== undefined) {
        request(`s14-scroll-${run}-end`)
        setRun(undefined)
        return
      }
      const id = randomUUID()
      request(`s14-scroll-${id}-start`)
      setRun(id)
    }
  }
}

export function logS14Census(
  renderer: 'web' | 'pdfkit',
  sessionId: string,
  census: Record<string, unknown>
): void {
  if (!s14CaptureEnabled) return
  const { requestId, paintCandidateAt } = census
  const isScroll =
    typeof requestId === 'string' && requestId.startsWith('s14-scroll-')
  if (!isScroll && typeof paintCandidateAt !== 'number') return
  const message = `reader-pdf-page-render-census ${JSON.stringify({
    renderer,
    sessionId,
    requestId,
    sampledAtMs: census.sampledAtMs,
    surfaceTimeOriginMs: census.surfaceTimeOriginMs,
    pageCanvasRenders: census.pageCanvasRenders,
    pdfViewerCanvasNodes: census.pdfViewerCanvasNodes,
    pageNumber: census.pageNumber,
    paintCandidateAt,
    firstQueuedAt: census.firstRenderAt,
    runtimeTimeOriginMs: globalThis.performance?.timeOrigin
  })}`
  readerPdfModule?.logS14Capture?.(message)
}
