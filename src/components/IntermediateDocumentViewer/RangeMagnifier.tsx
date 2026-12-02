import html2canvas from 'html2canvas'
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState
} from 'react'
import { createPortal } from 'react-dom'
import {
  renderFlowMagnifierText,
  clearFlowMagnifierText
} from './flowMagnifierText'
import {
  projectInsertionMarker,
  TEXT_LENS_BORDER_PX,
  TEXT_LENS_SIZE_PX,
  TEXT_LENS_MAGNIFICATION,
  TEXT_LENS_MARKER_WIDTH_PX,
  usesTouchMagnifier
} from './selectionInteraction'
import { magnifierCaptureSource } from './magnifierCaptureSource'
import { observeMagnifierViewport } from './magnifierViewport'
import {
  clearPdfMagnifierText,
  renderPdfMagnifierText,
  type PdfMagnifierFocus
} from './pdfMagnifierText'
import {
  resolveSnapshotMagnifierPosition,
  drawMagnifierSnapshot,
  type MagnifierPoint,
  type MagnifierSnapshot,
  resolveMagnifierPosition
} from './rangeMagnifierGeometry'

const SNAPSHOT_DEBOUNCE_MS = 100

function visibleRootBox(root: HTMLElement): DOMRect {
  const box = root.getBoundingClientRect()
  return new DOMRect(
    Math.max(0, box.left),
    Math.max(0, box.top),
    Math.max(0, Math.min(innerWidth, box.right) - Math.max(0, box.left)),
    Math.max(0, Math.min(innerHeight, box.bottom) - Math.max(0, box.top))
  )
}

function renderTextSession(
  text: HTMLElement | null,
  marker: HTMLElement | null,
  source: HTMLElement,
  focus: PdfMagnifierFocus,
  point: MagnifierPoint
) {
  if (text) {
    if (source.matches('.pdfViewer'))
      renderPdfMagnifierText(text, source, point, focus)
    else renderFlowMagnifierText(text, source, point)
  }
  if (!marker) return
  const projection = projectInsertionMarker(focus, point)
  marker.hidden = !projection
  marker.style.backgroundColor = focus.color
  if (!projection) return
  marker.style.left = `${projection.left}px`
  marker.style.top = `${projection.top}px`
  marker.style.height = `${projection.height}px`
}

export type { MagnifierPoint } from './rangeMagnifierGeometry'
export {
  resolveMagnifierPosition,
  resolveMagnifierSourceRect,
  resolveMagnifierSnapshotPoint
} from './rangeMagnifierGeometry'

interface RangeMagnifierController {
  readonly start: (
    source: HTMLElement,
    point: MagnifierPoint,
    pdf?: PdfMagnifierFocus,
    pointerType?: string
  ) => void
  readonly move: (point: MagnifierPoint, pdf?: PdfMagnifierFocus) => void
  readonly end: () => void
  readonly registerDragCleanup: (cleanup: () => void) => () => void
}

interface RangeMagnifierProviderProps {
  readonly children: ReactNode
  readonly enabled?: boolean
  readonly rootElement: HTMLElement | null
  readonly source?: unknown
  readonly pdfText?: boolean
}

const RangeMagnifierContext = createContext<RangeMagnifierController | null>(
  null
)

export const useRangeMagnifier = (): RangeMagnifierController | null =>
  useContext(RangeMagnifierContext)

export const RangeMagnifierProvider = ({
  children,
  enabled = true,
  rootElement,
  source
}: RangeMagnifierProviderProps) => {
  const lensRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const textRef = useRef<HTMLDivElement>(null)
  const setTextElement = useCallback((element: HTMLDivElement | null) => {
    if (textRef.current) {
      clearPdfMagnifierText(textRef.current)
      clearFlowMagnifierText(textRef.current)
    }
    textRef.current = element
  }, [])
  const markerRef = useRef<HTMLSpanElement>(null)
  const textSessionRef = useRef<{
    source: HTMLElement
    focus: PdfMagnifierFocus
  } | null>(null)
  const [textMode, setTextMode] = useState(false)
  const snapshotRef = useRef<MagnifierSnapshot | null>(null)
  const pointRef = useRef<MagnifierPoint | null>(null)
  const pageRef = useRef<HTMLElement | null>(null)
  const captureTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const captureGenerationRef = useRef(0)
  const dragCleanupsRef = useRef(new Set<() => void>())
  const viewportRef = useRef<ReturnType<
    typeof observeMagnifierViewport
  > | null>(null)

  useEffect(
    () => () => {
      for (const cleanup of dragCleanupsRef.current) cleanup()
      dragCleanupsRef.current.clear()
      viewportRef.current?.dispose()
      viewportRef.current = null
      if (captureTimerRef.current !== null)
        clearTimeout(captureTimerRef.current)
      captureGenerationRef.current += 1
    },
    []
  )

  const end = useCallback(() => {
    viewportRef.current?.dispose()
    viewportRef.current = null
    if (captureTimerRef.current !== null) {
      clearTimeout(captureTimerRef.current)
      captureTimerRef.current = null
    }
    captureGenerationRef.current += 1
    pageRef.current = null
    snapshotRef.current = null
    pointRef.current = null
    textSessionRef.current = null
    if (textRef.current) {
      clearPdfMagnifierText(textRef.current)
      clearFlowMagnifierText(textRef.current)
    }
    if (lensRef.current) lensRef.current.hidden = true
  }, [])

  useEffect(() => {
    end()
  }, [end, rootElement, source, enabled])

  useEffect(() => {
    const view = rootElement?.ownerDocument.defaultView
    view?.addEventListener('blur', end)
    return () => view?.removeEventListener('blur', end)
  }, [rootElement, end])

  const capture = useCallback(
    (page: HTMLElement) => {
      const captureGeneration = captureGenerationRef.current + 1
      captureGenerationRef.current = captureGeneration
      const source = page.getBoundingClientRect()
      const frame =
        page.ownerDocument.defaultView?.frameElement?.getBoundingClientRect()
      const sourceRect = new DOMRect(
        source.x + (frame?.x ?? 0),
        source.y + (frame?.y ?? 0),
        source.width,
        source.height
      )
      const deviceScale = page.ownerDocument.defaultView?.devicePixelRatio ?? 1
      const captureSource = magnifierCaptureSource(
        page,
        rootElement?.ownerDocument ?? page.ownerDocument
      )

      html2canvas(captureSource.element, {
        backgroundColor: null,
        ignoreElements: (element) =>
          element.classList.contains('hsn-selection-handle'),
        logging: false,
        scale: deviceScale,
        useCORS: true
      })
        .finally(captureSource.release)
        .then(
          (canvas) => {
            if (captureGenerationRef.current !== captureGeneration) return

            snapshotRef.current = { canvas, sourceRect }
            const currentPoint = pointRef.current
            const output = canvasRef.current
            if (currentPoint && output)
              drawMagnifierSnapshot(output, snapshotRef.current, currentPoint)
          },
          () => {
            if (captureGenerationRef.current === captureGeneration) end()
          }
        )
    },
    [end, rootElement]
  )

  const scheduleCapture = useCallback(() => {
    if (captureTimerRef.current !== null) clearTimeout(captureTimerRef.current)

    captureTimerRef.current = setTimeout(() => {
      captureTimerRef.current = null
      const page = pageRef.current
      if (page) capture(page)
    }, SNAPSHOT_DEBOUNCE_MS)
  }, [capture])

  const move = useCallback(
    (point: MagnifierPoint, pdf?: PdfMagnifierFocus) => {
      const lens = lensRef.current
      if (!lens || !rootElement || !pointRef.current) return

      pointRef.current = point
      if (textSessionRef.current && pdf) textSessionRef.current.focus = pdf
      const rootBox = textSessionRef.current
        ? viewportRef.current!.read()
        : visibleRootBox(rootElement)
      if (textSessionRef.current) {
        lens.hidden = rootBox.width <= 0 || rootBox.height <= 0
        if (lens.hidden) return
      }
      const relative = textSessionRef.current
        ? resolveMagnifierPosition(point, rootBox)
        : resolveSnapshotMagnifierPosition(point, rootBox)
      const position = { ...relative }
      if (textSessionRef.current) {
        // Managed handles and the text lens share a fixed stacking context.
        position.left += rootBox.left
        position.top += rootBox.top
        renderTextSession(
          textRef.current,
          markerRef.current,
          textSessionRef.current.source,
          textSessionRef.current.focus,
          point
        )
      }
      lens.style.left = `${position.left}px`
      lens.style.top = `${position.top}px`
      lens.dataset.placement = position.placement

      const snapshot = snapshotRef.current
      const canvas = canvasRef.current
      if (!textSessionRef.current && snapshot && canvas)
        drawMagnifierSnapshot(canvas, snapshot, point)

      if (pageRef.current) scheduleCapture()
    },
    [rootElement, scheduleCapture]
  )

  const start = useCallback(
    (
      source: HTMLElement,
      point: MagnifierPoint,
      pdf?: PdfMagnifierFocus,
      pointerType?: string
    ) => {
      const lens = lensRef.current
      if (
        pdf &&
        (!enabled || !rootElement || !usesTouchMagnifier(pointerType ?? ''))
      ) {
        end()
        return
      }
      end()
      pointRef.current = point
      if (pdf && lens) {
        textSessionRef.current = {
          source: source.closest<HTMLElement>('.pdfViewer') ?? source,
          focus: pdf
        }
        pointRef.current = point
        viewportRef.current = observeMagnifierViewport(rootElement!, () => {
          if (pointRef.current) move(pointRef.current)
        })
        setTextMode(true)
        lens.hidden = false
        move(point, pdf)
        return
      }
      setTextMode(false)
      const page = source.closest<HTMLElement>(
        '.hamster-reader__intermediate-page, .hamster-reader__intermediate-text-page, .pdfViewer .page, [data-engine-page]'
      )
      const captureSource =
        page ??
        (source.ownerDocument.defaultView?.frameElement
          ? source
          : source.querySelector<HTMLElement>('.pdfViewer .page'))
      if (!lens || !captureSource) return

      if (captureTimerRef.current !== null) {
        clearTimeout(captureTimerRef.current)
        captureTimerRef.current = null
      }
      snapshotRef.current = null
      pageRef.current = null
      lens.hidden = false
      move(point)
      pageRef.current = captureSource
      capture(captureSource)
    },
    [capture, move, end, enabled, rootElement]
  )

  const registerDragCleanup = useCallback((cleanup: () => void) => {
    dragCleanupsRef.current.add(cleanup)
    return () => dragCleanupsRef.current.delete(cleanup)
  }, [])

  useLayoutEffect(() => {
    if (textMode && textSessionRef.current && pointRef.current) {
      move(pointRef.current, textSessionRef.current.focus)
    }
  }, [textMode, move])

  const controller = useMemo<RangeMagnifierController>(
    () => ({ start, move, end, registerDragCleanup }),
    [end, move, registerDragCleanup, start]
  )

  const portalHost = textMode ? rootElement?.ownerDocument.body : rootElement

  return enabled ? (
    <RangeMagnifierContext.Provider value={controller}>
      {children}
      {portalHost
        ? createPortal(
            <div
              ref={lensRef}
              className='hamster-reader__range-magnifier'
              data-text={textMode ? 'true' : undefined}
              data-testid='range-magnifier'
              aria-hidden='true'
              style={
                textMode
                  ? {
                      width: TEXT_LENS_SIZE_PX,
                      height: TEXT_LENS_SIZE_PX,
                      outline: `${TEXT_LENS_BORDER_PX}px solid white`,
                      outlineOffset: -TEXT_LENS_BORDER_PX
                    }
                  : undefined
              }
              hidden
            >
              <canvas ref={canvasRef} hidden={textMode} />
              <div
                ref={setTextElement}
                className='hamster-reader__range-magnifier-text'
                hidden={!textMode}
                style={{ transform: `scale(${TEXT_LENS_MAGNIFICATION})` }}
              />
              <span
                ref={markerRef}
                style={
                  textMode ? { width: TEXT_LENS_MARKER_WIDTH_PX } : undefined
                }
                className='hamster-reader__range-magnifier-marker'
              />
            </div>,
            portalHost
          )
        : null}
    </RangeMagnifierContext.Provider>
  ) : (
    children
  )
}
