import { Button } from '@hamster-note/components'
import type { ReaderHighlightDragHandoff } from '../../types/highlightDrag'
import { PdfTextSelectionControls } from '../../pdf/PdfTextSelectionControls'
import { createPdfOutlineSessionState, PdfOutline } from '../../pdf/PdfOutline'
import type { PdfOutlineSessionState } from '../../pdf/PdfOutline'
import { openPdfOutlineDocument } from '../../pdf/pdfOutlineDocument'
import type { PDFDocumentProxy } from '../../pdf/pdfjsRuntime'
import { RangeMagnifierProvider } from './RangeMagnifier'
import { releasePdfTextPage } from '../../pdf/pdfTextModeDocument'
import { usePdfTextSelectionGeometry } from '../../pdf/usePdfTextSelectionGeometry'
import type { ReaderEngineSource } from '../../types/engineSource'
import { PdfTextReadingControls } from '../../pdf/PdfTextReadingControls'
import { ReadingMask } from '../reading/ReadingMask'
import { useReadingViewport } from '../reading/useReadingViewport'
import { scrollIntoViewIfAttached } from '../scrollIntoViewIfAttached'
import { usePdfTextPagination } from '../../pdf/usePdfTextPagination'
import {
  createFlowTextReadiness,
  isClampedFlowTargetVisible
} from '../reading/flowTextReadiness'
import type { CSSProperties } from 'react'
import type {
  LinkedSelectionData,
  LinkedSelectionRange,
  SelectionRange,
  SelectionRef
} from '@hamster-note/selection'
import { Selection as HamsterSelection } from '@hamster-note/selection'
import type {
  IntermediateContent,
  IntermediateDocument,
  IntermediateDocumentSerialized,
  IntermediateImage,
  IntermediateParagraph,
  IntermediateText
} from '@hamster-note/types'
import type { Virtualizer } from '@tanstack/react-virtual'
import { useVirtualizer } from '@tanstack/react-virtual'
import type {
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
  ReactNode,
  Ref,
  RefObject
} from 'react'
import {
  useCallback,
  useContext,
  useEffect,
  useId,
  useImperativeHandle,
  useMemo,
  useRef,
  useState
} from 'react'
import {
  AnnotationHistoryContext,
  PdfAnnotationHistoryContext
} from '../Reader/useAnnotationHistory'

import type { ReaderFontScale } from '../../types/fontScale'
import type {
  ReaderBookmark,
  ReaderTextAnchor,
  ReaderTextReadingProgress
} from '../../types/readerData'
import type {
  ReaderHighlightPopover,
  ReaderLinkedSelectionData,
  ReaderMousePosition,
  ReaderSelectionOverlayRectType,
  ReaderSelectionRange,
  ReaderSelectionRef
} from '../../types/selection'

import { PopoverPortal } from '../PopoverPortal'
import {
  buildSelectionPayload,
  type ReaderSelectedTextSegment,
  textElementRecords
} from '../selection/selectionPayloadSerializer'
import { summarizeHighlightRanges, traceHighlight } from './highlightDebug'
import { IntermediateDocumentTextPageContent } from './IntermediateDocumentTextPageContent'
import type {
  ReaderPageRange,
  ReaderReadingPositionHandle,
  ReaderTextSelectionDetail
} from './IntermediateDocumentViewer'
import {
  getPageContentEntries,
  getRuntimeDocument,
  getVisiblePageNumbers,
  isIntermediateImage,
  isIntermediateText
} from './IntermediateDocumentViewer'
import { resolveHiddenPageNumbers } from './pageDisplay'
import { getPagePreloadWindow } from './pagePreloadWindow'
import {
  canonicalizePdfSelectionRanges,
  combinePdfTextSelectionGroups,
  restorePdfTextSelection
} from './pdfSelectionOffsets'
import {
  getSelectionGroup,
  replaceSelectionGroup
} from '../selection/selectionGroups'
import { deriveLayoutSelectionRange } from './layoutHighlightAdapter'
import { releaseSourceTextGeometry } from './sourceTextGeometry'
import { parsePublicPageId } from './rangeJumpHelpers'
import type { IntermediateDocumentRenderTimingCallback } from './renderTiming'
import {
  areRuntimeLinkedTransientsEqual,
  buildRuntimeLinkedSelectionData,
  extractRuntimeLinkedTransient,
  mapRuntimeLinkedDataToPublic,
  mapRuntimeRangeToPublic,
  type RuntimeLinkedSelectionTransient,
  runtimePageSelectionId
} from './selectionAdapter'
import { PageBrowser } from './PageBrowser'
import { ReadingProgress } from './ReadingProgress'
import {
  findTopTextAnchor,
  findTextAnchorAtOrBelow,
  getActiveBookmarkKey,
  getBookmarkKey,
  getTextAnchorKey,
  hasAnchorableText,
  isTextBookmark,
  resolveTextAnchorElement,
  resolveBookmarkNavigationHandler,
  type TextAnchorElementRecord
} from './textAnchor'
import { useDerivedTextSelectionRanges } from './useDerivedTextSelectionRanges'
import { useHighlightDrag } from './useHighlightDrag'
import type { LazyPageQueueConfig } from './useLazyPageQueue'
import { useLazyPageQueue } from './useLazyPageQueue'
import { useReadingProgressActivity } from './useReadingProgressActivity'

function useTextReadingViewport(
  props: IntermediateDocumentTextViewerProps,
  root: HTMLElement | null,
  controlsRef: RefObject<HTMLDivElement | null>
) {
  return useReadingViewport({
    root,
    controlsRef,
    enabled: Boolean(props.isPdf),
    bottomInset: props.containMarginBottom ?? props.containMarginY ?? 0,
    topInset: props.containMarginTop ?? props.containMarginY ?? 0,
    horizontalInset: props.containMarginX ?? 0
  })
}

function getSessionLoadedPages(
  active: IntermediateDocument | null,
  current: IntermediateDocument | null,
  activePages: string,
  currentPages: string,
  loaded: Map<number, IntermediateText[]>
) {
  return active === current && activePages === currentPages
    ? loaded
    : EMPTY_LOADED_PAGES
}

function getRenderedTextItems(
  isPdf: boolean,
  pdfItems: ReturnType<typeof getPdfVirtualItems>,
  scrollItems: ReturnType<
    Virtualizer<HTMLDivElement, HTMLElement>['getVirtualItems']
  >
) {
  return isPdf ? pdfItems : scrollItems
}

function getPdfVirtualItems(
  pages: readonly number[],
  page: number,
  key: string
) {
  const index = pages.indexOf(page)
  return index < 0 ? [] : [{ key, index, start: 0 }]
}

function getTextReadingClasses(isPdf: boolean) {
  return {
    shell: `hamster-reader__intermediate-text-shell${isPdf ? ' hamster-reader__pdf-text-shell' : ''}`,
    viewport: isPdf ? 'hamster-reader__pdf-text-viewport' : ''
  }
}

function getTextPageSelectionOptions(isPdf: boolean, showMagnifier: boolean) {
  return {
    renderHandle: isPdf ? () => null : undefined,
    showSelectionMagnifier: isPdf ? false : showMagnifier
  }
}

function emptyPdfText(isPdf: boolean, texts: IntermediateText[] | undefined) {
  return isPdf && texts && !texts.some((text) => text.content.trim())
}

function managedTextPopover(
  active: boolean,
  draft: ReactNode,
  saved: ReactNode
) {
  return active ? draft : saved
}

function getTextSpacerStyle(
  isPdf: boolean,
  viewportHeight: number,
  scrollHeight: number
) {
  return { height: isPdf ? viewportHeight : scrollHeight }
}

function getTextViewportStyle(
  props: IntermediateDocumentTextViewerProps,
  viewport: { width: number; height: number; bottomInset: number }
): CSSProperties {
  const style: CSSProperties = {
    paddingLeft: props.containMarginX,
    paddingRight: props.containMarginX,
    paddingTop: props.containMarginTop ?? props.containMarginY,
    paddingBottom: props.containMarginBottom ?? props.containMarginY
  }
  if (props.isPdf)
    Object.assign(style, {
      paddingBottom: viewport.bottomInset,
      '--pdf-text-width': `${viewport.width}px`,
      '--pdf-text-height': `${viewport.height}px`
    })
  return style
}

/**
 * 文本模式下每页的初始高度估计值（px）。
 *
 * 在真实测量前，`useVirtualizer` 用此值计算占位高度与可见范围。
 * 选用 800px：与常见 A4 文本页（约 1100px 物理高度，去 padding 后接近 800px）
 * 一致，且与 layout 模式默认页尺寸（595×842）的量级接近，保证首次渲染范围
 * 稳定。`measureElement` 挂载后会用实际 DOM 高度替换该估计值。
 */
const TEXT_PAGE_ESTIMATED_HEIGHT = 800

const DEFAULT_TEXT_PAGE_UNLOAD_DELAY_MS = 5000

const EMPTY_LOADED_PAGES = new Map<number, unknown>()

const EMPTY_SELECTION_RANGES: SelectionRange[] = []

const TEXT_PAGE_FALLBACK_SIZE = { width: 595, height: 842 } as const

const EMPTY_TEXT_PAGE_IMAGES = new Map<number, string>()

const handleTextPageBrowserVisibilityChange = () => {}

type TextReadingProgressSnapshot = ReaderTextReadingProgress

type TextAnchorRestoreRequest = {
  readonly token: number
  readonly documentGeneration: number
  readonly anchorKey: string
  readonly source: 'bookmark' | 'restore'
}

type PendingTextAnchorRestore = {
  readonly anchor: ReaderTextAnchor
  readonly request: TextAnchorRestoreRequest
}

function getTextReadingProgressKey(
  progress: TextReadingProgressSnapshot
): string {
  return progress.anchor
    ? getTextAnchorKey(progress.anchor)
    : `${progress.currentPageNumber}:page:${progress.verticalPercentage ?? 0}`
}

function useDocumentGeneration(
  runtimeDocument: object | null,
  pageNumbersKey: string
): number {
  const scopeRef = useRef({ runtimeDocument, pageNumbersKey, generation: 0 })
  if (
    scopeRef.current.runtimeDocument !== runtimeDocument ||
    scopeRef.current.pageNumbersKey !== pageNumbersKey
  ) {
    scopeRef.current = {
      runtimeDocument,
      pageNumbersKey,
      generation: scopeRef.current.generation + 1
    }
  }
  return scopeRef.current.generation
}

function useInvalidateRestoreRequest(
  controlledProgressIdentity: string,
  activeRestoreRequestRef: RefObject<TextAnchorRestoreRequest | null>,
  restoreRequestTokenRef: RefObject<number>
): void {
  const previousIdentityRef = useRef(controlledProgressIdentity)
  if (previousIdentityRef.current === controlledProgressIdentity) return

  previousIdentityRef.current = controlledProgressIdentity
  if (
    activeRestoreRequestRef.current?.anchorKey !== controlledProgressIdentity
  ) {
    restoreRequestTokenRef.current += 1
    activeRestoreRequestRef.current = null
  }
}

function useDocumentGenerationChange(
  documentGeneration: number,
  onChange: () => void
): void {
  const appliedGenerationRef = useRef(documentGeneration)
  useEffect(() => {
    if (appliedGenerationRef.current === documentGeneration) return
    appliedGenerationRef.current = documentGeneration
    onChange()
  }, [documentGeneration, onChange])
}

function resolveRequestedTextReadingProgress(
  progress: ReaderTextReadingProgress | undefined,
  pageNumbers: readonly number[]
): ReaderTextReadingProgress | null {
  const pageNumber = progress?.currentPageNumber
  if (typeof pageNumber !== 'number' || !pageNumbers.includes(pageNumber)) {
    return null
  }
  const anchor =
    progress?.anchor?.pageNumber === pageNumber ? progress.anchor : undefined
  return anchor
    ? { currentPageNumber: pageNumber, anchor }
    : {
        currentPageNumber: pageNumber,
        ...(progress?.verticalPercentage === undefined
          ? {}
          : { verticalPercentage: progress.verticalPercentage })
      }
}

function getRequestedProgressIdentity(
  progress: ReaderTextReadingProgress | null
): string {
  return progress ? getTextReadingProgressKey(progress) : ''
}

function getInitialTextReadingProgress(
  persistedProgress: ReaderTextReadingProgress | undefined,
  pageNumbers: readonly number[]
): TextReadingProgressSnapshot {
  const currentPageNumber =
    persistedProgress &&
    pageNumbers.includes(persistedProgress.currentPageNumber)
      ? persistedProgress.currentPageNumber
      : (pageNumbers[0] ?? 0)
  const anchor = persistedProgress?.anchor
  if (anchor?.pageNumber === currentPageNumber) {
    return { currentPageNumber, anchor }
  }
  return {
    currentPageNumber,
    ...(persistedProgress?.verticalPercentage === undefined
      ? {}
      : { verticalPercentage: persistedProgress.verticalPercentage })
  }
}

const DISABLED_ANNOTATION_HISTORY_STATUS = {
  enabled: false,
  canUndo: false,
  canRedo: false,
  pastCount: 0,
  futureCount: 0
} as const

type PendingLinkedHighlightOperation = ReadonlySet<string>

function useSelectionScope(
  runtimeDocument: IntermediateDocument | null,
  pageNumbersKey: string
): symbol {
  const scopeRef = useRef({
    runtimeDocument,
    pageNumbersKey,
    value: Symbol('intermediate-document-text-selection-scope')
  })
  if (
    scopeRef.current.runtimeDocument !== runtimeDocument ||
    scopeRef.current.pageNumbersKey !== pageNumbersKey
  ) {
    scopeRef.current = {
      runtimeDocument,
      pageNumbersKey,
      value: Symbol('intermediate-document-text-selection-scope')
    }
  }
  return scopeRef.current.value
}

function syncLastActiveRange(
  lastActiveRangeRef: React.MutableRefObject<LinkedSelectionRange | null>,
  scopeRef: React.MutableRefObject<symbol>,
  selectionScope: symbol,
  activeRange: LinkedSelectionRange | null | undefined
): void {
  if (scopeRef.current !== selectionScope) {
    scopeRef.current = selectionScope
    lastActiveRangeRef.current = activeRange ?? null
  } else if (activeRange) {
    lastActiveRangeRef.current = activeRange
  }
}

const getEffectiveTextMaxLoadedPages = (
  configuredMaxLoadedPages: number | undefined,
  protectedPageCount: number
) => {
  if (configuredMaxLoadedPages === Infinity) return Infinity
  if (
    typeof configuredMaxLoadedPages === 'number' &&
    Number.isFinite(configuredMaxLoadedPages) &&
    configuredMaxLoadedPages > 0
  ) {
    return Math.max(configuredMaxLoadedPages, protectedPageCount)
  }

  return Math.max(5, protectedPageCount)
}

const getTextContentEntries = async (
  page: unknown
): Promise<IntermediateContent[]> => getPageContentEntries(page)

const getElementFromSelectionNode = (node: Node | null): Element | null => {
  if (!node) return null
  return node instanceof Element ? node : node.parentElement
}

const getRuntimeSelectionIdFromSelectionNode = (
  node: Node | null,
  runtimePageSelectionId: (pageNumber: number) => string
): string | null => {
  const element = getElementFromSelectionNode(node)
  if (!element) return null

  const selectionContainer = element.closest('.hsn-selection-container')
  if (selectionContainer instanceof HTMLElement) {
    const selectionId = selectionContainer.dataset.selectionId
    if (selectionId) return selectionId
  }

  const pageContainer = element.closest(
    '.hamster-reader__intermediate-text-page'
  )
  if (!(pageContainer instanceof HTMLElement)) return null

  const pageSelectionId = pageContainer.dataset.selectionId
  if (pageSelectionId) return pageSelectionId

  const pageNumber = Number(pageContainer.dataset.pageNumber)
  return Number.isFinite(pageNumber) ? runtimePageSelectionId(pageNumber) : null
}

function findTouchedRangeIdByPoint(
  linkedData: LinkedSelectionData,
  clientX: number,
  clientY: number,
  selectionContainers: HTMLElement[]
): string | null {
  for (const range of linkedData.items) {
    const rectType =
      range.overlayRectType ?? linkedData.overlayRectType ?? 'percent'
    const touchedRange = Object.entries(range.rectsBySelectionId).some(
      ([selectionId, rects]) => {
        const container = selectionContainers.find(
          (element) => element.dataset.selectionId === selectionId
        )
        if (!container) return false

        // Text page 负责公开 runtime selection id，而 Selection 内层容器负责
        // 百分比 overlay 的实际坐标系；二者在真实浏览器中边界并不相同。
        const overlayContainer = container.matches(
          '.hamster-reader__intermediate-text-page'
        )
          ? (container.querySelector<HTMLElement>('.hsn-selection-container') ??
            container)
          : container
        const bounds = overlayContainer.getBoundingClientRect()
        if (bounds.width <= 0 || bounds.height <= 0) return false

        const localX =
          rectType === 'percent'
            ? ((clientX - bounds.left) / bounds.width) * 100
            : ((clientX - bounds.left) / bounds.width) *
              (overlayContainer.clientWidth || bounds.width)
        const localY =
          rectType === 'percent'
            ? ((clientY - bounds.top) / bounds.height) * 100
            : ((clientY - bounds.top) / bounds.height) *
              (overlayContainer.clientHeight || bounds.height)
        return rects.some(
          (rect) =>
            localX >= rect.x &&
            localX <= rect.x + rect.width &&
            localY >= rect.y &&
            localY <= rect.y + rect.height
        )
      }
    )
    if (touchedRange) return range.id
  }

  return null
}

function completeHighlightPointerUp(
  event: ReactPointerEvent<HTMLDivElement>,
  finishHighlightDrag: (event: ReactPointerEvent<HTMLDivElement>) => boolean,
  finishTouchTap: (event: ReactPointerEvent<HTMLDivElement>) => void
): void {
  if (!finishHighlightDrag(event)) finishTouchTap(event)
}

function getHighlightDragClassNames(
  suppressNativeSelection: boolean,
  activePointerType: string | null,
  managedTextEditing: boolean
): string[] {
  const classNames: string[] = []
  if (managedTextEditing)
    classNames.push('hamster-reader__managed-text-editing')
  if (suppressNativeSelection) {
    classNames.push(
      'hamster-reader__intermediate-document-viewer--suppress-native-selection'
    )
  }
  if (activePointerType !== null) {
    classNames.push(
      'hamster-reader__intermediate-document-viewer--highlight-dragging'
    )
  }
  return classNames
}

function isPointOnHighlightElement(
  rootElement: Element,
  clientX: number,
  clientY: number
): boolean {
  return Array.from(
    rootElement.querySelectorAll(
      '.hsn-selection-rect--highlight, .hsn-selection-rect--selected, .hsn-selection-percent-rect-highlight'
    )
  ).some((element) => {
    const rect = element.getBoundingClientRect()
    return (
      clientX >= rect.left &&
      clientX <= rect.right &&
      clientY >= rect.top &&
      clientY <= rect.bottom
    )
  })
}

interface TouchTapStart {
  pointerId: number
  clientX: number
  clientY: number
  moved: boolean
}

function shouldIgnoreTouchPointerUp(
  touchStart: TouchTapStart | null,
  event: ReactPointerEvent<HTMLDivElement>,
  linkedData: LinkedSelectionData
): boolean {
  return (
    !touchStart ||
    touchStart.moved ||
    event.pointerType !== 'touch' ||
    event.pointerId !== touchStart.pointerId ||
    Math.abs(event.clientX - touchStart.clientX) > 4 ||
    Math.abs(event.clientY - touchStart.clientY) > 4 ||
    Boolean(linkedData.activeRange) ||
    Boolean(linkedData.draggingRange) ||
    Boolean(linkedData.selectingText)
  )
}

function shouldIgnoreTouchPointerDown(
  event: ReactPointerEvent<HTMLDivElement>
): boolean {
  return event.pointerType !== 'touch' || !event.isPrimary
}

function resolveTextRangeTargetPageNumber(
  range: ReaderSelectionRange
): number | null {
  const startPageNumber = parsePublicPageId(range.start.selectionId)
  if (startPageNumber !== null) return startPageNumber

  for (const selectionId of Object.keys(range.rectsBySelectionId)) {
    const rectPageNumber = parsePublicPageId(selectionId)
    if (rectPageNumber !== null) return rectPageNumber
  }

  return parsePublicPageId(range.end.selectionId)
}

function useTouchTapSelection(
  runtimeLinkedDataRef: React.MutableRefObject<LinkedSelectionData>,
  handlePageLinkedSelectRange: (id: string | null) => void,
  managedTouchClicks: boolean
) {
  const touchTapStartRef = useRef<TouchTapStart | null>(null)
  const touchClickRef = useRef<{ x: number; y: number } | null>(null)

  const handleTouchPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      touchClickRef.current = null
      if (shouldIgnoreTouchPointerDown(event)) {
        touchTapStartRef.current = null
        return
      }

      touchTapStartRef.current = {
        pointerId: event.pointerId,
        clientX: event.clientX,
        clientY: event.clientY,
        moved: false
      }
    },
    []
  )

  const handleTouchPointerMove = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      const touchStart = touchTapStartRef.current
      if (
        touchStart &&
        event.pointerId === touchStart.pointerId &&
        (Math.abs(event.clientX - touchStart.clientX) > 4 ||
          Math.abs(event.clientY - touchStart.clientY) > 4)
      ) {
        touchStart.moved = true
      }
    },
    []
  )

  const handleTouchPointerUp = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      const touchStart = touchTapStartRef.current
      touchTapStartRef.current = null
      if (
        shouldIgnoreTouchPointerUp(
          touchStart,
          event,
          runtimeLinkedDataRef.current
        )
      ) {
        return
      }

      const target = event.target
      if (
        target instanceof Element &&
        target.closest(
          '.hsn-selection-popover, .hsn-selection-handle, button, a, input, textarea, select, option, label, summary, details, [role="button"], [contenteditable="true"]'
        )
      ) {
        return
      }

      touchClickRef.current = { x: event.clientX, y: event.clientY }
      const linkedData = runtimeLinkedDataRef.current
      const selectionContainers = Array.from(
        event.currentTarget.querySelectorAll<HTMLElement>(
          '.hamster-reader__intermediate-text-page[data-selection-id], .hsn-selection-container[data-selection-id]'
        )
      )
      const touchedRangeId = findTouchedRangeIdByPoint(
        linkedData,
        event.clientX,
        event.clientY,
        selectionContainers
      )
      if (touchedRangeId) {
        if (touchedRangeId !== linkedData.selectedRangeId) {
          handlePageLinkedSelectRange(touchedRangeId)
        }
        return
      }

      const touchedHighlight = isPointOnHighlightElement(
        event.currentTarget,
        event.clientX,
        event.clientY
      )
      if (!touchedHighlight) {
        handlePageLinkedSelectRange(null)
      }
    },
    [handlePageLinkedSelectRange, runtimeLinkedDataRef]
  )

  const handleTouchPointerCancel = useCallback(() => {
    touchTapStartRef.current = null
    touchClickRef.current = null
  }, [])

  const handleTouchClickCapture = useCallback(
    (event: ReactMouseEvent<HTMLDivElement>) => {
      const point = touchClickRef.current
      touchClickRef.current = null
      // The touch tap was already handled on pointerup. The dependency's
      // following click would toggle that same highlight a second time.
      if (
        point &&
        Math.abs(event.clientX - point.x) <= 4 &&
        Math.abs(event.clientY - point.y) <= 4
      )
        event.preventDefault()
    },
    []
  )

  return {
    handleTouchPointerDown,
    handleTouchPointerMove,
    handleTouchPointerUp,
    handleTouchPointerCancel,
    handleTouchClickCapture: managedTouchClicks
      ? handleTouchClickCapture
      : undefined
  }
}

function useSelectionHighlight(
  pageNumbers: number[],
  runtimePageSelectionId: (pageNumber: number) => string,
  selectionRefsByRuntimeIdRef: React.MutableRefObject<
    Map<string, SelectionRef>
  >,
  runtimeLinkedDataRef: React.MutableRefObject<LinkedSelectionData>,
  lastActiveRangeRef: React.MutableRefObject<LinkedSelectionRange | null>,
  beginLinkedHighlightOperation: () => PendingLinkedHighlightOperation,
  handleLinkedDataChange: (data: LinkedSelectionData) => void,
  handleLinkedSelect: (range: LinkedSelectionRange) => void,
  handleLinkedSelectRange: (id: string | null) => void,
  schedulePendingLinkedHighlightCleanup: (
    operation: PendingLinkedHighlightOperation
  ) => void
) {
  const getFirstVisibleSelectionRef = useCallback(() => {
    for (const pageNumber of pageNumbers) {
      const selectionId = runtimePageSelectionId(pageNumber)
      const selectionRef = selectionRefsByRuntimeIdRef.current.get(selectionId)
      if (selectionRef) return selectionRef
    }

    return undefined
  }, [pageNumbers, runtimePageSelectionId, selectionRefsByRuntimeIdRef])

  const getActiveSelectionOwnerRef = useCallback(() => {
    const activeSelection = window.getSelection()
    if (!activeSelection || activeSelection.isCollapsed) return undefined

    const ownerSelectionIds = [
      getRuntimeSelectionIdFromSelectionNode(
        activeSelection.anchorNode,
        runtimePageSelectionId
      ),
      getRuntimeSelectionIdFromSelectionNode(
        activeSelection.focusNode,
        runtimePageSelectionId
      )
    ]

    for (const selectionId of ownerSelectionIds) {
      if (!selectionId) continue

      const selectionRef = selectionRefsByRuntimeIdRef.current.get(selectionId)
      if (selectionRef) return selectionRef
    }

    return ownerSelectionIds.some(Boolean) ? null : undefined
  }, [runtimePageSelectionId, selectionRefsByRuntimeIdRef])

  const getActiveLinkedRangeOwnerRef = useCallback(() => {
    const activeRange = runtimeLinkedDataRef.current.activeRange
    if (!activeRange) return undefined

    const ownerSelectionIds = [
      activeRange.start.selectionId,
      activeRange.end.selectionId
    ]

    for (const selectionId of ownerSelectionIds) {
      const selectionRef = selectionRefsByRuntimeIdRef.current.get(selectionId)
      if (selectionRef) return selectionRef
    }

    return null
  }, [runtimeLinkedDataRef, selectionRefsByRuntimeIdRef])

  const getActiveSelectionRef = useCallback(() => {
    const ownerSelectionRef = getActiveSelectionOwnerRef()
    const linkedRangeOwnerSelectionRef =
      ownerSelectionRef === undefined
        ? getActiveLinkedRangeOwnerRef()
        : ownerSelectionRef
    return linkedRangeOwnerSelectionRef === undefined
      ? getFirstVisibleSelectionRef()
      : linkedRangeOwnerSelectionRef
  }, [
    getActiveLinkedRangeOwnerRef,
    getActiveSelectionOwnerRef,
    getFirstVisibleSelectionRef
  ])

  const highlightSelection = useCallback(() => {
    const operation = beginLinkedHighlightOperation()
    const currentActiveRange = runtimeLinkedDataRef.current.activeRange ?? null
    const activeRange = currentActiveRange ?? lastActiveRangeRef.current
    const activeSelectionRef = getActiveSelectionRef()
    const nativeSelectionText = window.getSelection()?.toString() ?? ''
    const directActiveRange =
      nativeSelectionText.length === 0 && Boolean(activeRange)

    try {
      if (directActiveRange && activeRange) {
        if (
          runtimeLinkedDataRef.current.items.some(
            (item) => item.id === activeRange.id
          )
        ) {
          lastActiveRangeRef.current = null
          if (currentActiveRange) {
            const nextLinkedData = {
              ...runtimeLinkedDataRef.current,
              selectedRangeId: activeRange.id,
              activeRange: null
            }
            runtimeLinkedDataRef.current = nextLinkedData
            handleLinkedDataChange(nextLinkedData)
          }
          return
        }

        const nextLinkedData = {
          ...runtimeLinkedDataRef.current,
          items: [...runtimeLinkedDataRef.current.items, activeRange],
          selectedRangeId: activeRange.id,
          activeRange: null
        }
        lastActiveRangeRef.current = null
        runtimeLinkedDataRef.current = nextLinkedData
        handleLinkedDataChange(nextLinkedData)
        handleLinkedSelect(activeRange)
        handleLinkedSelectRange(activeRange.id)
        return
      }

      if (nativeSelectionText.length > 0) {
        lastActiveRangeRef.current = null
      }
      activeSelectionRef?.highlight()
    } finally {
      schedulePendingLinkedHighlightCleanup(operation)
    }
  }, [
    beginLinkedHighlightOperation,
    getActiveSelectionRef,
    handleLinkedDataChange,
    handleLinkedSelect,
    handleLinkedSelectRange,
    lastActiveRangeRef,
    runtimeLinkedDataRef,
    schedulePendingLinkedHighlightCleanup
  ])

  return { highlightSelection }
}

/**
 * 文本渲染模式下 `IntermediateDocumentTextViewer` 的 props。
 *
 * 与 {@link IntermediateDocumentViewerProps} 相比，文本模式只接受以下子集：
 * - 文档输入：`document` / `serializedDocument` / `className`
 * - 页面范围与懒加载队列：`pageRange`、`initialLoadedPages`、
 *   `pageLoadConcurrency`、`pageLoadEnterDelayMs`、`pagePreloadRadius`、`pageUnloadDelayMs`、
 *   `maxLoadedPages`
 * - 旧版文本选择回调：`onTextSelectionChange`、`onTextSelectionEnd`、
 *   `onSelectText`
 * - 渲染计时回调：`onIntermediateDocumentRenderTiming`
 * - linked selection 公开 props：当前由 Reader text branch 透传到此边界，
 *   后续文本 viewer 的 linked selection 状态机接入时会消费这些值。
 *
 * 文本模式不经过 `VirtualPaper`，因此不接受任何缩放、交互模式、矩形框选或
 * 绘制相关 props；页面浏览侧栏则与布局模式共用书签和文本高亮数据。
 */
import {
  readingBounds,
  trackReadingPress,
  type ReadingAction
} from '../reading/tapZones'

type PdfOutlineLoader = () => Promise<PDFDocumentProxy | null>

type AcquiredPdfOutlineDocument = {
  readonly document: PDFDocumentProxy
  readonly dispose?: () => Promise<void>
}

async function acquirePdfOutlineDocument(
  source: ReaderEngineSource,
  loadDocument: PdfOutlineLoader | undefined,
  signal: AbortSignal
): Promise<AcquiredPdfOutlineDocument | null> {
  if (loadDocument) {
    const outlineDocument = await loadDocument()
    return outlineDocument ? { document: outlineDocument } : null
  }
  const handle = await openPdfOutlineDocument(source, { signal })
  return {
    document: handle.document,
    dispose: () => handle.dispose()
  }
}

type PdfOutlineSession =
  | { readonly status: 'idle' | 'loading' }
  | { readonly status: 'ready'; readonly document: PDFDocumentProxy }
  | { readonly status: 'error' }

function PdfTextOutlinePanel({
  active,
  source,
  loadDocument,
  currentPageNumber,
  pageNumbers,
  sessionState,
  onNavigate
}: {
  readonly active: boolean
  readonly source: ReaderEngineSource
  readonly loadDocument?: PdfOutlineLoader
  readonly currentPageNumber?: number | null
  readonly pageNumbers: readonly number[]
  readonly sessionState: PdfOutlineSessionState
  readonly onNavigate: (pageNumber: number) => void
}) {
  const [attempt, setAttempt] = useState(0)
  const [session, setSession] = useState<PdfOutlineSession>({
    status: 'idle'
  })

  useEffect(() => {
    if (!active) {
      setSession({ status: 'idle' })
      return
    }
    const controller = new AbortController()
    let current = true
    let owned: AcquiredPdfOutlineDocument | null = null
    setSession({ status: 'loading' })
    acquirePdfOutlineDocument(source, loadDocument, controller.signal)
      .then((acquired) => {
        if (!current) {
          acquired?.dispose?.().catch(() => undefined)
          return
        }
        if (!acquired) {
          setSession({ status: 'error' })
          return
        }
        owned = acquired
        setSession({ status: 'ready', document: acquired.document })
      })
      .catch(() => {
        if (current && !controller.signal.aborted)
          setSession({ status: 'error' })
      })
    return () => {
      current = false
      controller.abort()
      if (owned) {
        const acquired = owned
        owned = null
        acquired.dispose?.().catch(() => undefined)
      }
    }
  }, [active, attempt, loadDocument, source])

  if (!active) return null
  if (session.status === 'ready') {
    return (
      <PdfOutline
        document={session.document}
        isActive={active}
        currentPageNumber={currentPageNumber}
        pageNumbers={pageNumbers}
        sessionState={sessionState}
        onNavigate={onNavigate}
      />
    )
  }
  if (session.status === 'error') {
    return (
      <div role='alert'>
        <p>目录加载失败，请重试。</p>
        <Button
          size='small'
          type='button'
          onClick={() => setAttempt((value) => value + 1)}
        >
          重试
        </Button>
      </div>
    )
  }
  return <p role='status'>正在打开 PDF 目录…</p>
}

export type IntermediateDocumentTextViewerProps = {
  chromeVisible?: boolean
  onToggleChrome?: () => void
  readonly onEngineReady?: () => void
  readonly onEngineError?: (error: Error) => void
  document?: IntermediateDocument | IntermediateDocumentSerialized | null
  isEpub?: boolean
  /** 当前文档是否为 PDF；文本模式据此启用基于 box 的段落重建。 */
  isPdf?: boolean
  pdfSource?: ReaderEngineSource
  onRequestLayout?: () => void
  /** 已序列化的中间文档；与 `document` 二选一，文本模式同样支持。 */
  serializedDocument?: IntermediateDocumentSerialized | null
  className?: string
  fontScale?: ReaderFontScale
  /** 文本滚动视口的水平内容安全边距。 */
  containMarginX?: number
  /** 文本滚动视口的顶部内容安全边距。 */
  containMarginTop?: number
  /** 文本滚动视口的底部内容安全边距。 */
  containMarginBottom?: number
  /** @deprecated 请分别使用 containMarginTop / containMarginBottom。 */
  containMarginY?: number
  /** 是否显示页面、文本高亮和书签侧栏。 */
  showPageBrowser?: boolean
  /** 页面浏览侧栏被左滑关闭时触发。 */
  onPageBrowserClose?: () => void
  /** 页面浏览侧栏主题色。 */
  themeColor?: string
  /**
   * 显式深色主题；未提供时翻页控件跟随系统偏好。与 layout 模式、默认底栏
   * 共用 Reader 的主题 API。
   */
  darkMode?: boolean
  /** 每个文本高亮对应的评论数量。 */
  commentCountByRangeId?: Readonly<Record<string, number>>
  onOpenHighlightComments?: (id: string) => void
  /** @internal Reports the viewer's canonical highlight ranges to the comment sidebar. */
  onCommentRangesChange?: (ranges: readonly ReaderSelectionRange[]) => void
  /** container 顶部文字对应的精确书签。 */
  bookmarks?: readonly ReaderBookmark[]
  /** 添加或删除指定文字锚点书签。 */
  onToggleBookmark?: (bookmark: ReaderBookmark) => void
  /** @deprecated 请使用 bookmarks。 */
  bookmarkedPageNumbers?: readonly number[]
  /** @deprecated 请使用 onToggleBookmark。 */
  onTogglePageBookmark?: (pageNumber: number) => void
  /** 受控的 Text Mode 当前阅读页。 */
  textReadingProgress?: ReaderTextReadingProgress
  /** 当前阅读页变化时触发。 */
  onTextReadingProgressChange?: (next: ReaderTextReadingProgress) => void
  onTextAnchorChange?: (anchor: ReaderTextAnchor | undefined) => void
  readingPositionRef?: Ref<ReaderReadingPositionHandle>
  pageRange?: ReaderPageRange
  /** 需要从文本阅读流中排除的 1-based 页码或公开 PageId。 */
  hiddenPages?: readonly (number | string)[]
  /** 初始立即加载的页数，默认 `1`。 */
  initialLoadedPages?: number
  /** 并发加载页数上限，默认 `3`。 */
  pageLoadConcurrency?: number
  /** 页面进入可加载窗口后、发起加载前的延迟（毫秒），默认 `500`。 */
  pageLoadEnterDelayMs?: number
  /** 可见页前后预加载的页数，默认前后各 `3` 页。 */
  pagePreloadRadius?: number
  /** 页面离开可加载窗口后、卸载内容的延迟（毫秒），默认 `5000`。 */
  pageUnloadDelayMs?: number
  /** 最大并发已加载页数，超出后触发懒淘汰。 */
  maxLoadedPages?: number
  onTextSelectionChange?: (
    text: IntermediateText,
    detail: ReaderTextSelectionDetail
  ) => void
  onTextSelectionEnd?: (
    text: IntermediateText,
    detail: ReaderTextSelectionDetail
  ) => void
  onSelectText?: (
    selection: Selection,
    segments: ReaderSelectedTextSegment[],
    extractedText: string
  ) => void
  /** intermediate-document 渲染阶段计时回调。 */
  onIntermediateDocumentRenderTiming?: IntermediateDocumentRenderTimingCallback
  /** 受控 linked selection ranges；文本模式状态机接入后用于渲染已有高亮。 */
  ranges?: ReaderSelectionRange[]
  /** 非受控 linked selection 初始 ranges；文本模式状态机接入后用于初始化内部高亮。 */
  defaultRanges?: ReaderSelectionRange[]
  /** 受控选中 range id；文本模式状态机接入后用于高亮选中态与 popover ownership。 */
  selectedRangeId?: string | null
  /** 非受控初始选中 range id；文本模式状态机接入后用于初始化选中态。 */
  defaultSelectedRangeId?: string | null
  /** 用户确认新文本 range 时触发；文本模式状态机接入后会发送公开 page-N range。 */
  onSelect?: (range: ReaderSelectionRange) => void
  /** linked selection 数据变化时触发；文本模式状态机接入后会发送公开 page-N 数据。 */
  onLinkedDataChange?: (next: ReaderLinkedSelectionData) => void
  /** linked selection 选中新 range 时触发；文本模式状态机接入后会发送公开 page-N range。 */
  onLinkedSelect?: (range: ReaderSelectionRange) => void
  /** linked range 被拖拽更新时触发；文本模式状态机接入后会发送公开 page-N range。 */
  onLinkedUpdateRange?: (range: ReaderSelectionRange) => void
  /** linked selected range id 变化时触发；文本模式状态机接入后会发送公开 range id。 */
  onLinkedSelectRange?: (id: string | null) => void
  /** 公开 selected range id 变化回调；文本模式状态机接入后与 linked 选择同步触发。 */
  onSelectRange?: (id: string | null) => void
  /** 公开 range 更新回调；文本模式状态机接入后与 linked 更新同步触发。 */
  onUpdateRange?: (range: ReaderSelectionRange) => void
  onRemoveRange?: (id: string) => void
  onRemoveRect?: (id: string) => void
  /** linked selection 手势开始回调；文本模式状态机接入后由 Selection 包装层触发。 */
  onSelectionStart?: (
    mousePos: ReaderMousePosition,
    selection: Selection
  ) => void
  /** linked selection 手势结束回调；文本模式状态机接入后由 Selection 包装层触发。 */
  onSelectionEnd?: (mousePos: ReaderMousePosition, selection: Selection) => void
  /** 高亮确认回调；文本模式状态机接入后由 highlight/autoHighlight 触发。 */
  onHighlight?: (range: ReaderSelectionRange) => void
  /** 鼠标拖动高亮或触摸长按高亮进入拖动状态时触发，每次手势仅触发一次。 */
  highlightDragHandoff?: ReaderHighlightDragHandoff
  onDragHighlight?: (highlight: ReaderSelectionRange) => void
  /** linked selection 高亮颜色；文本模式状态机接入后传给 Selection 包装层。 */
  highlightColor?: string
  /** linked selection 活跃选区颜色；文本模式状态机接入后传给 Selection 包装层。 */
  selectionColor?: string
  /** 是否启用选区端点放大镜，默认 false。 */
  showSelectionMagnifier?: boolean
  /** 活跃选区 popover；文本模式状态机接入后传给 Selection 包装层。 */
  selectionPopover?: ReactNode
  /** 已存在高亮 popover；文本模式状态机接入后按当前高亮解析。 */
  highlightPopover?: ReaderHighlightPopover
  /** 默认高亮 popover 的评论入口；文本模式状态机接入后由 popover 按需调用。 */
  onCommentHighlight?: (
    highlight: ReaderSelectionRange
  ) => Promise<ReaderSelectionRange>
  /** 自动确认高亮开关；文本模式状态机接入后在 selection end 时消费。 */
  autoHighlight?: boolean
  /** Reader 公开 selection ref；文本模式状态机接入后暴露 highlight/clear/scrollToRange。 */
  selectionRef?: Ref<ReaderSelectionRef>
  /** overlay 矩形坐标类型；文本模式状态机接入后传给 Selection 包装层。 */
  overlayRectType?: ReaderSelectionOverlayRectType
  /** Popover 使用相对定位（absolute）相对于容器，而非 fixed 相对于 window */
  popoverRelative?: boolean
}

/**
 * `intermediate-document` 文本渲染模式的查看器。
 *
 * 文本模式使用 `@tanstack/react-virtual` 的原生滚动虚拟化，只渲染当前
 * 可见视口内的页面 DOM（`overscan: 0`）。与 layout 模式（`VirtualPaper` +
 * 全量外壳）不同，文本模式：
 * - 不挂载 `VirtualPaper`，也不渲染 `.virtual-paper-wrapper`；
 * - 不为每个页码渲染占位 DOM，仅渲染虚拟范围命中页；
 * - 解析文档与过滤页码时复用 layout 模式的 {@link getRuntimeDocument} /
 *   {@link getVisiblePageNumbers} 纯函数，避免逻辑分叉。
 *
 * 当前页面内容由 {@link IntermediateDocumentTextPageContent} 渲染，以普通文档流
 * 绘制 `IntermediateText` 条目（含 `isEOL` 换行），不渲染图片 / OCR / 底图。
 *
 * @param props 文本模式 props（见 {@link IntermediateDocumentTextViewerProps}）
 */
export function IntermediateDocumentTextViewer(
  props: IntermediateDocumentTextViewerProps
) {
  const load = props.pdfSource?.loadTextDocument
  return load ? (
    <DeferredPdfTextViewer {...props} load={load} />
  ) : (
    <TextViewer {...props} />
  )
}

function DeferredPdfTextViewer(
  props: IntermediateDocumentTextViewerProps & {
    load: () => Promise<IntermediateDocument>
  }
) {
  const { load, onEngineError } = props
  const onError = useRef(onEngineError)
  onError.current = onEngineError
  const [result, setResult] = useState<{
    load: typeof load
    document?: IntermediateDocument
    error?: Error
  }>()
  useEffect(() => {
    let active = true
    load().then(
      (document) => {
        if (active) setResult({ load, document })
      },
      (cause) => {
        if (!active) return
        const error = cause instanceof Error ? cause : new Error(String(cause))
        setResult({ load, error })
        onError.current?.(error)
      }
    )
    return () => {
      active = false
    }
  }, [load])
  if (result?.load !== load) return <div role='status'>正在加载文字…</div>
  if (result.error) return <div role='alert'>{result.error.message}</div>
  return <TextViewer {...props} document={result.document} />
}

function chromeBlocksReadingInput(
  visible: boolean | undefined,
  toggle: (() => void) | undefined
) {
  return Boolean(visible && toggle)
}

function shouldTrackReadingPress(
  root: HTMLDivElement | null,
  isPdf: boolean
): root is HTMLDivElement {
  return root !== null && isPdf
}

function shouldApplyReadingAction(
  action: ReadingAction | null,
  blocked: boolean
): action is ReadingAction {
  return Boolean(action && !blocked)
}

function runPdfReadingAction(
  zone: ReadingAction,
  ready: boolean,
  busy: boolean,
  toggleChrome: (() => void) | undefined,
  turn: (next: boolean) => void
) {
  if (!ready || busy) return
  if (zone === 'toggle') toggleChrome?.()
  else turn(zone === 'next')
}

// eslint-disable-next-line sonarjs/cognitive-complexity -- Keep the viewer's session assembly cohesive; behavior is covered by focused tests.
function TextViewer(props: IntermediateDocumentTextViewerProps) {
  const {
    document,
    isEpub = false,
    isPdf = false,
    serializedDocument,
    className,
    fontScale,
    containMarginTop,
    containMarginBottom,
    containMarginY,
    showPageBrowser = false,
    onPageBrowserClose,
    themeColor,
    commentCountByRangeId,
    onOpenHighlightComments,
    onCommentRangesChange,
    bookmarks,
    onToggleBookmark,
    bookmarkedPageNumbers,
    onTogglePageBookmark,
    textReadingProgress,
    onTextReadingProgressChange,
    onTextAnchorChange,
    readingPositionRef,
    pageRange,
    hiddenPages,
    initialLoadedPages = 1,
    pageLoadConcurrency = 3,
    pageLoadEnterDelayMs = 500,
    pagePreloadRadius = 3,
    pageUnloadDelayMs = DEFAULT_TEXT_PAGE_UNLOAD_DELAY_MS,
    maxLoadedPages,
    ranges,
    defaultRanges,
    selectedRangeId,
    defaultSelectedRangeId,
    onSelect,
    onLinkedDataChange,
    onLinkedSelect,
    onLinkedUpdateRange,
    onLinkedSelectRange,
    onSelectRange,
    onUpdateRange,
    onRemoveRange,
    onRemoveRect,
    onSelectionStart,
    onSelectionEnd,
    onHighlight,
    highlightDragHandoff,
    onDragHighlight,
    highlightColor,
    selectionColor,
    showSelectionMagnifier = true,
    selectionPopover,
    highlightPopover,
    onCommentHighlight,
    autoHighlight,
    selectionRef,
    overlayRectType = 'percent',
    popoverRelative
  } = props

  // 原生滚动容器 ref —— useVirtualizer 通过 getScrollElement 读取其几何尺寸。
  const paginationControlsRef = useRef<HTMLDivElement>(null)
  const pdfEnqueueRef = useRef<(page: number) => void>(() => {})
  const pdfClearDraftRef = useRef<(preserveSelected?: boolean) => void>(
    () => {}
  )
  const [pdfLoadErrors, setPdfLoadErrors] = useState<ReadonlySet<number>>(
    new Set()
  )
  // Compatibility viewers have no PDF pagination controller; page load
  // rejections must still be observed by readiness and progress flush.
  const [flowLoadErrors, setFlowLoadErrors] = useState<ReadonlySet<number>>(
    new Set()
  )
  const pdfNavigationRef = useRef<ReturnType<
    typeof usePdfTextPagination
  > | null>(null)
  // Official PDF.js document behind the text-mode index; the outline panel
  // opens it on demand and reuses layout-mode jump logic.
  const loadPdfOutlineDocument = isPdf
    ? props.pdfSource?.loadPdfDocument
    : undefined
  const pdfOutlineSource = isPdf ? props.pdfSource : undefined
  // 折叠集合与校正页缓存挂在当前阅读会话上：目录隐藏时 PdfOutline 会
  // 卸载并释放自有 PDF 代理，但同一本书再次打开目录时仍恢复这些状态。
  const pdfOutlineSessionsRef = useRef(
    new WeakMap<ReaderEngineSource, PdfOutlineSessionState>()
  )
  const pdfOutlineSession = useMemo(() => {
    if (!pdfOutlineSource) return undefined
    let session = pdfOutlineSessionsRef.current.get(pdfOutlineSource)
    if (!session) {
      session = createPdfOutlineSessionState()
      pdfOutlineSessionsRef.current.set(pdfOutlineSource, session)
    }
    return session
  }, [pdfOutlineSource])
  const flowReadinessRef = useRef<ReturnType<
    typeof createFlowTextReadiness
  > | null>(null)
  const scrollContainerRef = useRef<HTMLDivElement>(null)
  const [viewerRootElement, setViewerRootElement] =
    useState<HTMLDivElement | null>(null)
  const popoverContainerRef = useRef<HTMLElement | null>(null)
  const activeDocumentRef = useRef<IntermediateDocument | null>(null)
  const activePageNumbersKeyRef = useRef('')
  const isMountedRef = useRef(false)
  const loadingPagesRef = useRef(new Set<number>())
  const unloadTimersRef = useRef(
    new Map<number, ReturnType<typeof setTimeout>>()
  )
  const preloadEnterTimersRef = useRef(
    new Map<number, ReturnType<typeof setTimeout>>()
  )
  const previousPreloadPageNumbersRef = useRef(new Set<number>())
  const textsByPageNumberRef = useRef(new Map<number, IntermediateText[]>())
  const imagesByPageNumberRef = useRef(new Map<number, IntermediateImage[]>())
  const orderedContentByPageNumberRef = useRef(
    new Map<number, IntermediateContent[]>()
  )

  // 选择追踪：镜像 layout 模式 — scrollContainer 既做滚动又做 viewer root
  const viewerRootRef = scrollContainerRef

  const setScrollRootRef = useCallback((element: HTMLDivElement | null) => {
    scrollContainerRef.current = element
    setViewerRootElement(element)
  }, [])

  // textElementsRef: key = text.id — 仅注册已挂载的可见文本 span
  const textElementsRef = useRef<
    Map<string, TextAnchorElementRecord<IntermediateText>>
  >(new Map())

  // 选择作用域 id（useId 保证多实例不冲突），写入每页 data-selection-id
  const scopeId = useId()
  const getRuntimePageSelectionId = useCallback(
    (pageNumber: number) => runtimePageSelectionId(scopeId, pageNumber),
    [scopeId]
  )

  const lazyQueueConfigRef = useRef<LazyPageQueueConfig>({
    initialLoadedPages,
    pageLoadConcurrency,
    pageLoadEnterDelayMs,
    pageUnloadDelayMs
  })
  lazyQueueConfigRef.current = {
    initialLoadedPages,
    pageLoadConcurrency,
    pageLoadEnterDelayMs,
    pageUnloadDelayMs
  }

  const [textsByPageNumber, setTextsByPageNumber] = useState(
    () => new Map<number, IntermediateText[]>()
  )
  const [paragraphsByPageNumber, setParagraphsByPageNumber] = useState(
    () => new Map<number, IntermediateParagraph[]>()
  )
  const [imagesByPageNumber, setImagesByPageNumber] = useState(
    () => new Map<number, IntermediateImage[]>()
  )
  const [orderedContentByPageNumber, setOrderedContentByPageNumber] = useState(
    () => new Map<number, IntermediateContent[]>()
  )
  textsByPageNumberRef.current = textsByPageNumber
  useEffect(
    () => () => {
      for (const texts of textsByPageNumberRef.current.values()) {
        releaseSourceTextGeometry(texts)
      }
    },
    [document, serializedDocument]
  )
  imagesByPageNumberRef.current = imagesByPageNumber
  orderedContentByPageNumberRef.current = orderedContentByPageNumber

  // 解析 runtime document，复用 layout 模式的同一份纯函数。
  // 文档缺失（null/undefined）时返回 null。
  const runtimeDocument = useMemo(
    () => getRuntimeDocument(document ?? serializedDocument),
    [document, serializedDocument]
  )

  // 从 runtimeDocument.pageNumbers 经 pageRange 过滤得到可见页码列表。
  // getVisiblePageNumbers 对无效 range 返回 []，与 layout 模式语义一致。
  const pageNumbers = useMemo(() => {
    const allPageNumbers = runtimeDocument?.pageNumbers ?? []
    const hiddenPageNumbers = resolveHiddenPageNumbers(hiddenPages)
    return getVisiblePageNumbers(allPageNumbers, pageRange).filter(
      (pageNumber) => !hiddenPageNumbers.has(pageNumber)
    )
  }, [hiddenPages, runtimeDocument, pageRange])
  const pageNumbersKey = useMemo(() => pageNumbers.join(','), [pageNumbers])
  const documentGeneration = useDocumentGeneration(
    runtimeDocument,
    pageNumbersKey
  )
  const getVirtualPageKey = useCallback(
    (pageNumber: number) => `${documentGeneration}:${pageNumber}`,
    [documentGeneration]
  )

  const selectionScope = useSelectionScope(runtimeDocument, pageNumbersKey)

  const isRangesControlled = ranges !== undefined
  const [internalRanges, setInternalRanges] = useState<ReaderSelectionRange[]>(
    () => defaultRanges ?? []
  )
  const [readingProgress, setReadingProgress] =
    useState<TextReadingProgressSnapshot>(() =>
      getInitialTextReadingProgress(textReadingProgress, pageNumbers)
    )
  const [fallbackBookmarkKey, setFallbackBookmarkKey] = useState<string>()
  const readingProgressRef =
    useRef<TextReadingProgressSnapshot>(readingProgress)
  readingProgressRef.current = readingProgress
  const readingProgressPageRef = useRef(readingProgress.currentPageNumber)
  const lastObservedProgressKeyRef = useRef(
    textReadingProgress ? getTextReadingProgressKey(readingProgress) : ''
  )
  const lastLocallyEmittedProgressKeyRef = useRef('')
  const usesNativeScrollEndRef = useRef(false)
  const nativeScrollPendingRef = useRef(false)
  const suppressProgrammaticProgressRef = useRef(false)
  const isInitialProgressRestorePendingRef = useRef(
    textReadingProgress !== undefined
  )
  const restoredProgressPageRef = useRef<number | null>(null)
  const restoredProgressAnchorKeyRef = useRef<string | null>(null)
  const restoreRequestTokenRef = useRef(0)
  const committedBookmarkRequestTokenRef = useRef<number | null>(null)
  const activeRestoreRequestRef = useRef<TextAnchorRestoreRequest | null>(null)
  const requestedProgress = resolveRequestedTextReadingProgress(
    textReadingProgress,
    pageNumbers
  )
  const controlledProgressIdentity =
    getRequestedProgressIdentity(requestedProgress)
  useInvalidateRestoreRequest(
    controlledProgressIdentity,
    activeRestoreRequestRef,
    restoreRequestTokenRef
  )
  const pendingTextAnchorRef = useRef<PendingTextAnchorRestore | null>(null)
  const progressDocumentGenerationRef = useRef(documentGeneration)
  progressDocumentGenerationRef.current = documentGeneration
  const restoreAttemptCleanupRef = useRef<(() => void) | null>(null)
  const anchorMeasurementRef = useRef<{
    readonly itemKey: string
    readonly anchor: ReaderTextAnchor
    readonly request: TextAnchorRestoreRequest
  } | null>(null)
  const alignTextAnchorRef = useRef<
    | ((anchor: ReaderTextAnchor, request: TextAnchorRestoreRequest) => boolean)
    | null
  >(null)
  const textNavigationGenerationRef = useRef(0)
  useDocumentGenerationChange(documentGeneration, () => {
    progressDocumentGenerationRef.current = documentGeneration
    restoreAttemptCleanupRef.current?.()
    restoreAttemptCleanupRef.current = null
    textNavigationGenerationRef.current += 1
    restoreRequestTokenRef.current += 1
    committedBookmarkRequestTokenRef.current = null
    activeRestoreRequestRef.current = null
    anchorMeasurementRef.current = null
    pendingTextAnchorRef.current = null
    textElementsRef.current.clear()
    restoredProgressPageRef.current = null
    restoredProgressAnchorKeyRef.current = null
    lastLocallyEmittedProgressKeyRef.current = ''
    suppressProgrammaticProgressRef.current = false
    setFallbackBookmarkKey(undefined)
    const nextProgress = getInitialTextReadingProgress(
      textReadingProgress,
      pageNumbers
    )
    readingProgressPageRef.current = nextProgress.currentPageNumber
    readingProgressRef.current = nextProgress
    lastObservedProgressKeyRef.current = textReadingProgress
      ? getTextReadingProgressKey(nextProgress)
      : ''
    isInitialProgressRestorePendingRef.current =
      textReadingProgress !== undefined
    setReadingProgress(nextProgress)
    onTextAnchorChange?.(undefined)
  })
  const {
    isActive: isReadingProgressMoving,
    signalActivity: signalReadingProgressActivity
  } = useReadingProgressActivity()
  const captureCurrentTextAnchor = useCallback(
    (scanBelow: boolean = false) => {
      if (isPdf) {
        const position = pdfNavigationRef.current?.capturePosition()
        return position && isTextBookmark(position) ? position : undefined
      }
      const viewport = scrollContainerRef.current
      if (!viewport) return undefined

      return (
        (scanBelow ? findTextAnchorAtOrBelow : findTopTextAnchor)(
          viewport,
          textElementsRef.current,
          textsByPageNumberRef.current,
          { topInset: containMarginTop ?? containMarginY }
        ) ?? undefined
      )
    },
    [containMarginTop, containMarginY, isPdf]
  )
  const captureReadingProgress = useCallback(() => {
    if (isInitialProgressRestorePendingRef.current) return undefined
    if (suppressProgrammaticProgressRef.current) return undefined
    const anchor = captureCurrentTextAnchor()
    if (!anchor) return undefined

    const nextProgress = {
      currentPageNumber: anchor.pageNumber,
      anchor
    } satisfies ReaderTextReadingProgress
    onTextAnchorChange?.(anchor)
    const nextKey = getTextReadingProgressKey(nextProgress)
    setFallbackBookmarkKey(undefined)
    readingProgressPageRef.current = anchor.pageNumber
    readingProgressRef.current = nextProgress
    setReadingProgress((current) =>
      getTextReadingProgressKey(current) === nextKey ? current : nextProgress
    )
    if (lastObservedProgressKeyRef.current === nextKey) return anchor

    lastObservedProgressKeyRef.current = nextKey
    lastLocallyEmittedProgressKeyRef.current = nextKey
    onTextReadingProgressChange?.(nextProgress)
    return anchor
  }, [
    captureCurrentTextAnchor,
    onTextAnchorChange,
    onTextReadingProgressChange
  ])
  useImperativeHandle(
    readingPositionRef,
    () => ({
      captureTextAnchor: () => captureCurrentTextAnchor(true),
      captureAndPublish: () => {
        captureReadingProgress()
      },
      captureReadingPosition: () =>
        isPdf
          ? pdfNavigationRef.current?.capturePosition()
          : captureCurrentTextAnchor(true),
      captureModeSwitchResult: () => {
        if (pdfNavigationRef.current?.failed) return { status: 'failed' }
        const position = pdfNavigationRef.current?.capturePosition()
        return position ? { status: 'ready', position } : { status: 'pending' }
      },
      waitForStable: () =>
        isPdf
          ? (pdfNavigationRef.current?.whenStable() ?? Promise.resolve())
          : (flowReadinessRef.current?.waitForStable() ??
            Promise.reject(new Error('Text document is not ready')))
    }),
    [captureCurrentTextAnchor, captureReadingProgress, isPdf]
  )

  const cancelRestoreAttempt = useCallback(() => {
    restoreAttemptCleanupRef.current?.()
    restoreAttemptCleanupRef.current = null
  }, [])

  const cancelTextAnchorRestore = useCallback(() => {
    cancelRestoreAttempt()
    textNavigationGenerationRef.current += 1
    restoreRequestTokenRef.current += 1
    activeRestoreRequestRef.current = null
    anchorMeasurementRef.current = null
    pendingTextAnchorRef.current = null
  }, [cancelRestoreAttempt])

  const releaseProgrammaticSuppression = useCallback(() => {
    cancelTextAnchorRestore()
    isInitialProgressRestorePendingRef.current = false
    suppressProgrammaticProgressRef.current = false
  }, [cancelTextAnchorRestore])

  useEffect(() => {
    if (isPdf || !viewerRootElement) return
    const viewerWindow = viewerRootElement.ownerDocument.defaultView
    const usesNativeScrollEnd = 'onscrollend' in viewerRootElement
    usesNativeScrollEndRef.current = usesNativeScrollEnd
    let frameId: number | null = null
    const handleUserKeyDown = (event: globalThis.KeyboardEvent) => {
      if (
        event.key === 'ArrowDown' ||
        event.key === 'ArrowUp' ||
        event.key === 'PageDown' ||
        event.key === 'PageUp' ||
        event.key === 'Home' ||
        event.key === 'End' ||
        event.key === ' '
      ) {
        releaseProgrammaticSuppression()
      }
    }
    const handleScroll = () => {
      signalReadingProgressActivity()
      if (usesNativeScrollEnd) {
        nativeScrollPendingRef.current = true
        if (frameId !== null && viewerWindow) {
          viewerWindow.cancelAnimationFrame(frameId)
          frameId = null
        }
        return
      }
      if (!viewerWindow) {
        captureReadingProgress()
        return
      }
      if (frameId !== null) viewerWindow.cancelAnimationFrame(frameId)
      frameId = viewerWindow.requestAnimationFrame(captureReadingProgress)
    }
    const handleScrollEnd = () => {
      nativeScrollPendingRef.current = false
      captureReadingProgress()
      const fallbackProgress = readingProgressRef.current
      const fallbackKey = getTextReadingProgressKey(fallbackProgress)
      if (
        !suppressProgrammaticProgressRef.current &&
        lastObservedProgressKeyRef.current !== fallbackKey
      ) {
        lastObservedProgressKeyRef.current = fallbackKey
        lastLocallyEmittedProgressKeyRef.current = fallbackKey
        onTextReadingProgressChange?.(fallbackProgress)
      }
    }

    viewerRootElement.addEventListener('scroll', handleScroll, {
      passive: true
    })
    if (usesNativeScrollEnd) {
      viewerRootElement.addEventListener('scrollend', handleScrollEnd, {
        passive: true
      })
    }
    viewerRootElement.addEventListener(
      'wheel',
      releaseProgrammaticSuppression,
      { passive: true }
    )
    viewerRootElement.addEventListener(
      'touchstart',
      releaseProgrammaticSuppression,
      { passive: true }
    )
    viewerRootElement.addEventListener(
      'pointerdown',
      releaseProgrammaticSuppression
    )
    viewerRootElement.addEventListener('keydown', handleUserKeyDown)
    return () => {
      viewerRootElement.removeEventListener('scroll', handleScroll)
      if (usesNativeScrollEnd) {
        viewerRootElement.removeEventListener('scrollend', handleScrollEnd)
      }
      usesNativeScrollEndRef.current = false
      nativeScrollPendingRef.current = false
      viewerRootElement.removeEventListener(
        'wheel',
        releaseProgrammaticSuppression
      )
      viewerRootElement.removeEventListener(
        'touchstart',
        releaseProgrammaticSuppression
      )
      viewerRootElement.removeEventListener(
        'pointerdown',
        releaseProgrammaticSuppression
      )
      viewerRootElement.removeEventListener('keydown', handleUserKeyDown)
      if (frameId !== null && viewerWindow) {
        viewerWindow.cancelAnimationFrame(frameId)
      }
    }
  }, [
    isPdf,
    captureReadingProgress,
    onTextReadingProgressChange,
    releaseProgrammaticSuppression,
    signalReadingProgressActivity,
    viewerRootElement
  ])
  const restoreInitialReadingProgress = useCallback(
    (instance: Virtualizer<HTMLDivElement, HTMLElement>) => {
      if (textReadingProgress?.anchor) return

      const requestedPageNumber = textReadingProgress?.currentPageNumber
      if (requestedPageNumber === undefined) return

      const requestedPageIndex = pageNumbers.indexOf(requestedPageNumber)
      const scrollElement = instance.scrollElement
      if (requestedPageIndex < 0 || !scrollElement) return
      if (scrollElement.clientHeight <= 0) return

      const currentItem = instance.getVirtualItemForOffset(
        instance.scrollOffset ?? 0
      )
      const currentPageNumber =
        pageNumbers[currentItem?.index ?? 0] ?? pageNumbers[0] ?? 0
      readingProgressPageRef.current = requestedPageNumber
      const requestedProgress = { currentPageNumber: requestedPageNumber }
      readingProgressRef.current = requestedProgress
      setReadingProgress(requestedProgress)
      restoredProgressPageRef.current = requestedPageNumber
      suppressProgrammaticProgressRef.current = true
      if (
        currentPageNumber === requestedPageNumber ||
        isClampedFlowTargetVisible(scrollElement, requestedPageNumber)
      ) {
        isInitialProgressRestorePendingRef.current = false
        return
      }
      instance.scrollToIndex(requestedPageIndex, {
        align: 'start',
        behavior: 'auto'
      })
    },
    [pageNumbers, textReadingProgress]
  )
  const handleVirtualizerChange = useCallback(
    (instance: Virtualizer<HTMLDivElement, HTMLElement>, sync: boolean) => {
      if (isPdf) return
      if (isInitialProgressRestorePendingRef.current) {
        restoreInitialReadingProgress(instance)
        return
      }

      const scrollOffset = instance.scrollOffset ?? 0
      const currentItem = instance.getVirtualItemForOffset(scrollOffset)
      const currentPageNumber =
        pageNumbers[currentItem?.index ?? 0] ?? pageNumbers[0] ?? 0

      if (sync || currentPageNumber !== readingProgressPageRef.current) {
        signalReadingProgressActivity()
      }
      if (sync && usesNativeScrollEndRef.current) {
        nativeScrollPendingRef.current = true
      }
      const previousPageNumber = readingProgressPageRef.current
      readingProgressPageRef.current = currentPageNumber

      setReadingProgress((current) => {
        if (current.currentPageNumber === currentPageNumber) {
          return current
        }
        return { currentPageNumber }
      })
      if (currentPageNumber !== previousPageNumber) {
        const nextProgress = { currentPageNumber }
        const nextKey = getTextReadingProgressKey(nextProgress)
        readingProgressRef.current = nextProgress
        if (
          !suppressProgrammaticProgressRef.current &&
          !nativeScrollPendingRef.current &&
          lastObservedProgressKeyRef.current !== nextKey
        ) {
          lastObservedProgressKeyRef.current = nextKey
          lastLocallyEmittedProgressKeyRef.current = nextKey
          onTextReadingProgressChange?.(nextProgress)
        }
      }
    },
    [
      isPdf,
      onTextReadingProgressChange,
      pageNumbers,
      restoreInitialReadingProgress,
      signalReadingProgressActivity
    ]
  )
  // TanStack Virtual 虚拟化器：count = pageNumbers.length，
  // estimateSize 用稳定的 800px 直到 measureElement 测得真实高度，
  // getItemKey 直接用真实页码（稳定 key，避免页码/索引错位），
  // overscan: 0 严格保证只渲染可见视口内的页面 DOM。
  // measureElement 选项：无文本页只渲染很矮的 "Page N" 占位内容，不能把
  // 这个临时高度写回虚拟化器，否则累计总高度会持续塌缩并把全部页面拉进
  // 可视范围。有文本内容后 ResizeObserver 会再次测量并写入真实高度。
  const virtualizer = useVirtualizer({
    enabled: !isPdf,
    count: pageNumbers.length,
    getScrollElement: () => scrollContainerRef.current,
    estimateSize: () => TEXT_PAGE_ESTIMATED_HEIGHT,
    getItemKey: (index) => getVirtualPageKey(pageNumbers[index] ?? index),
    overscan: 0,
    onChange: handleVirtualizerChange,
    measureElement: (el) => {
      if (el.getAttribute('data-page-measurable') !== 'true') {
        return TEXT_PAGE_ESTIMATED_HEIGHT
      }
      const measured = el.getBoundingClientRect().height
      const pendingMeasurement = anchorMeasurementRef.current
      const pageNumber = Number(el.getAttribute('data-page-number'))
      const itemKey = getVirtualPageKey(pageNumber)
      if (
        measured > 0 &&
        pendingMeasurement?.request.documentGeneration ===
          progressDocumentGenerationRef.current &&
        pendingMeasurement.itemKey === itemKey
      ) {
        anchorMeasurementRef.current = null
        globalThis.queueMicrotask(() => {
          alignTextAnchorRef.current?.(
            pendingMeasurement.anchor,
            pendingMeasurement.request
          )
        })
      }
      return measured > 0 ? measured : TEXT_PAGE_ESTIMATED_HEIGHT
    }
  })

  const readingViewport = useTextReadingViewport(
    props,
    viewerRootElement,
    paginationControlsRef
  )
  const pdfPagination = usePdfTextPagination({
    onReady: props.onEngineReady,
    onError: props.onEngineError,
    enabled: isPdf,
    generation: documentGeneration,
    root: viewerRootElement,
    pages: pageNumbers,
    progress: textReadingProgress,
    loaded: getSessionLoadedPages(
      activeDocumentRef.current,
      runtimeDocument,
      activePageNumbersKeyRef.current,
      pageNumbersKey,
      textsByPageNumber
    ),
    errors: pdfLoadErrors,
    width: readingViewport.layoutWidth,
    height: readingViewport.layoutHeight,
    layoutKey: fontScale,
    enqueue: (page) => pdfEnqueueRef.current(page),
    onTurn: (preserveSelected) => pdfClearDraftRef.current(preserveSelected),
    onCommit: (next, publish) => {
      isInitialProgressRestorePendingRef.current = false
      readingProgressPageRef.current = next.currentPageNumber
      readingProgressRef.current = next
      setReadingProgress((current) =>
        getTextReadingProgressKey(current) === getTextReadingProgressKey(next)
          ? current
          : next
      )
      onTextAnchorChange?.(next.anchor)
      const key = getTextReadingProgressKey(next)
      if (publish && lastLocallyEmittedProgressKeyRef.current !== key) {
        lastLocallyEmittedProgressKeyRef.current = key
        lastObservedProgressKeyRef.current = key
        onTextReadingProgressChange?.(next)
      }
    }
  })
  pdfNavigationRef.current = pdfPagination
  const virtualItems = getRenderedTextItems(
    isPdf,
    getPdfVirtualItems(
      pageNumbers,
      pdfPagination.pageNumber,
      getVirtualPageKey(pdfPagination.pageNumber)
    ),
    virtualizer.getVirtualItems()
  )
  const handleReadingProgressSeekPage = useCallback(
    (pageNumber: number, source: 'restore' | 'user' = 'user') => {
      if (isPdf) {
        pdfNavigationRef.current?.navigate(
          pageNumber,
          undefined,
          source === 'user'
        )
        return
      }
      const pageIndex = pageNumbers.indexOf(pageNumber)
      if (pageIndex < 0) return
      if (source === 'user') releaseProgrammaticSuppression()
      const nextProgress = { currentPageNumber: pageNumber }
      const nextKey = getTextReadingProgressKey(nextProgress)
      readingProgressPageRef.current = pageNumber
      readingProgressRef.current = nextProgress
      setReadingProgress(nextProgress)
      setFallbackBookmarkKey(undefined)
      suppressProgrammaticProgressRef.current = true
      if (source === 'user' && lastObservedProgressKeyRef.current !== nextKey) {
        lastObservedProgressKeyRef.current = nextKey
        lastLocallyEmittedProgressKeyRef.current = nextKey
        onTextReadingProgressChange?.(nextProgress)
      }
      virtualizer.scrollToIndex(pageIndex, {
        align: 'start',
        behavior: 'auto'
      })
    },
    [
      isPdf,
      onTextReadingProgressChange,
      pageNumbers,
      releaseProgrammaticSuppression,
      virtualizer
    ]
  )
  const pdfTextOutline = useMemo(
    () =>
      pdfOutlineSource && pdfOutlineSession
        ? (isActive: boolean) => (
            <PdfTextOutlinePanel
              active={isActive}
              source={pdfOutlineSource}
              loadDocument={loadPdfOutlineDocument}
              currentPageNumber={readingProgress.currentPageNumber}
              pageNumbers={pageNumbers}
              sessionState={pdfOutlineSession}
              onNavigate={handleReadingProgressSeekPage}
            />
          )
        : undefined,
    [
      handleReadingProgressSeekPage,
      loadPdfOutlineDocument,
      pageNumbers,
      pdfOutlineSession,
      pdfOutlineSource,
      readingProgress.currentPageNumber
    ]
  )
  const visiblePageNumbers = useMemo(
    () =>
      virtualItems
        .map((item) => pageNumbers[item.index])
        .filter(
          (pageNumber): pageNumber is number => typeof pageNumber === 'number'
        ),
    [virtualItems, pageNumbers]
  )
  const visiblePageNumberSet = useMemo(
    () => new Set(visiblePageNumbers),
    [visiblePageNumbers]
  )
  const pageSizesByPageNumber = useMemo(
    () =>
      new Map(
        pageNumbers.map((pageNumber) => [pageNumber, TEXT_PAGE_FALLBACK_SIZE])
      ),
    [pageNumbers]
  )
  const textLayoutKey = `${pdfPagination.revision}:${fontScale ?? 'default'}:${Array.from(
    textsByPageNumber.keys()
  ).join(',')}:${Array.from(imagesByPageNumber.keys()).join(
    ','
  )}:${visiblePageNumbers.join(',')}`
  const storedRanges = isRangesControlled ? ranges : internalRanges
  useEffect(() => {
    onCommentRangesChange?.(storedRanges)
  }, [onCommentRangesChange, storedRanges])
  const storedRangesRef = useRef<ReaderSelectionRange[]>(storedRanges)
  storedRangesRef.current = storedRanges
  const derivedRanges = useDerivedTextSelectionRanges({
    ranges: storedRanges,
    root: viewerRootElement,
    pageNumbers,
    overlayRectType,
    layoutKey: textLayoutKey
  })
  const effectiveRanges = combinePdfTextSelectionGroups(
    derivedRanges,
    viewerRootElement,
    isPdf
  )
  const effectiveRangesRef = useRef<ReaderSelectionRange[]>(effectiveRanges)
  effectiveRangesRef.current = effectiveRanges
  const lastTextGeometryTraceRef = useRef('')
  useEffect(() => {
    const detail = {
      mode: 'text',
      isEpub,
      layoutKey: textLayoutKey,
      hasRoot: viewerRootElement !== null,
      pageNumbers,
      visiblePageNumbers,
      storedRanges: summarizeHighlightRanges(storedRanges),
      effectiveRanges: summarizeHighlightRanges(effectiveRanges)
    }
    const signature = JSON.stringify(detail)
    if (lastTextGeometryTraceRef.current === signature) return
    lastTextGeometryTraceRef.current = signature
    traceHighlight('text.geometry', detail)
  }, [
    effectiveRanges,
    isEpub,
    pageNumbers,
    storedRanges,
    textLayoutKey,
    viewerRootElement,
    visiblePageNumbers
  ])
  const pendingLinkedHighlightOperationRef =
    useRef<PendingLinkedHighlightOperation | null>(null)
  const emittedLinkedSelectRangeIdsRef = useRef(new Set<string>())
  const emittedLinkedHighlightRangeIdsRef = useRef(new Set<string>())
  const pendingLinkedHighlightScopeRef = useRef(selectionScope)
  if (pendingLinkedHighlightScopeRef.current !== selectionScope) {
    pendingLinkedHighlightScopeRef.current = selectionScope
    pendingLinkedHighlightOperationRef.current = null
    emittedLinkedSelectRangeIdsRef.current.clear()
    emittedLinkedHighlightRangeIdsRef.current.clear()
  }

  const isSelectedRangeIdControlled = selectedRangeId !== undefined
  const [internalSelectedRangeId, setInternalSelectedRangeId] = useState<
    string | null
  >(defaultSelectedRangeId ?? null)
  const effectiveSelectedRangeId = isSelectedRangeIdControlled
    ? (selectedRangeId ?? null)
    : internalSelectedRangeId
  const selectedHighlight = useMemo(
    () =>
      effectiveSelectedRangeId
        ? (getSelectionGroup(storedRanges, effectiveSelectedRangeId)[0] ?? null)
        : null,
    [effectiveSelectedRangeId, storedRanges]
  )
  const [managedTextEditing, setManagedTextEditing] = useState(false)
  const [selectionGesture, setSelectionGesture] = useState<{
    readonly scope: symbol
    readonly active: boolean
  }>(() => ({ scope: selectionScope, active: false }))
  const selectionGestureActive =
    selectionGesture.scope === selectionScope && selectionGesture.active
  const resettingPdfTextSelectionRef = useRef(false)
  const [commentingRangeId, setCommentingRangeId] = useState<string | null>(
    null
  )

  const [runtimeLinkedTransientState, setRuntimeLinkedTransientState] =
    useState<{
      readonly scope: symbol
      readonly transient: RuntimeLinkedSelectionTransient
    }>(() => ({ scope: selectionScope, transient: {} }))
  const runtimeLinkedTransient =
    runtimeLinkedTransientState.scope === selectionScope
      ? runtimeLinkedTransientState.transient
      : {}
  const runtimeLinkedData = useMemo(
    () =>
      buildRuntimeLinkedSelectionData({
        scopeId,
        ranges: effectiveRanges,
        selectedRangeId: isPdf
          ? (getSelectionGroup(storedRanges, effectiveSelectedRangeId)[0]?.id ??
            effectiveSelectedRangeId)
          : effectiveSelectedRangeId,
        pageNumbers,
        overlayRectType,
        transient: runtimeLinkedTransient
      }),
    [
      effectiveRanges,
      effectiveSelectedRangeId,
      overlayRectType,
      pageNumbers,
      runtimeLinkedTransient,
      scopeId,
      isPdf,
      storedRanges
    ]
  )
  const runtimeLinkedDataRef = useRef(runtimeLinkedData)
  runtimeLinkedDataRef.current = runtimeLinkedData
  const lastActiveRangeRef = useRef<LinkedSelectionRange | null>(
    runtimeLinkedData.activeRange ?? null
  )
  const lastActiveRangeScopeRef = useRef(selectionScope)
  syncLastActiveRange(
    lastActiveRangeRef,
    lastActiveRangeScopeRef,
    selectionScope,
    runtimeLinkedData.activeRange
  )
  const popoverOwnerRuntimeId = useMemo(() => {
    if (!selectedHighlight || !runtimeLinkedData.selectedRangeId) {
      return null
    }

    const selectedRuntimeRange = runtimeLinkedData.items.find(
      (range) => range.id === selectedHighlight.id
    )
    return selectedRuntimeRange ? selectedRuntimeRange.start.selectionId : null
  }, [
    runtimeLinkedData.items,
    runtimeLinkedData.selectedRangeId,
    selectedHighlight
  ])

  const preloadPageNumbers = useMemo(() => {
    const window = getPagePreloadWindow(
      pageNumbers,
      visiblePageNumbers,
      pagePreloadRadius
    )
    if (!isPdf) return window
    const active = pdfPagination.pageNumber
    const ordered = window.sort(
      (a, b) => Math.abs(a - active) - Math.abs(b - active)
    )
    const cap =
      typeof maxLoadedPages === 'number' && maxLoadedPages > 0
        ? maxLoadedPages
        : 5
    return ordered.slice(0, cap)
  }, [
    pageNumbers,
    pagePreloadRadius,
    visiblePageNumbers,
    isPdf,
    pdfPagination.pageNumber,
    maxLoadedPages
  ])
  const preloadPageNumberSet = useMemo(
    () => new Set(preloadPageNumbers),
    [preloadPageNumbers]
  )

  const cancelPreloadEnter = useCallback((pageNumber: number) => {
    const timer = preloadEnterTimersRef.current.get(pageNumber)
    if (!timer) {
      return
    }
    clearTimeout(timer)
    preloadEnterTimersRef.current.delete(pageNumber)
  }, [])

  const clearAllPreloadEnterTimers = useCallback(() => {
    preloadEnterTimersRef.current.forEach((timer) => {
      clearTimeout(timer)
    })
    preloadEnterTimersRef.current.clear()
  }, [])

  const schedulePreloadEnter = useCallback((pageNumber: number) => {
    if (preloadEnterTimersRef.current.has(pageNumber)) {
      return
    }
    const timer = setTimeout(() => {
      preloadEnterTimersRef.current.delete(pageNumber)
      if (!isMountedRef.current) {
        return
      }
      lazyPageQueueRef.current.enqueuePage(pageNumber)
    }, lazyQueueConfigRef.current.pageLoadEnterDelayMs)
    preloadEnterTimersRef.current.set(pageNumber, timer)
  }, [])

  const clearUnloadTimer = useCallback((pageNumber: number) => {
    const timer = unloadTimersRef.current.get(pageNumber)
    if (!timer) {
      return
    }
    clearTimeout(timer)
    unloadTimersRef.current.delete(pageNumber)
  }, [])

  const clearAllUnloadTimers = useCallback(() => {
    unloadTimersRef.current.forEach((timer) => {
      clearTimeout(timer)
    })
    unloadTimersRef.current.clear()
  }, [])

  const applyLoadedPageLimit = useCallback(
    (loadedTexts: Map<number, IntermediateText[]>) => {
      const cap = getEffectiveTextMaxLoadedPages(
        maxLoadedPages,
        preloadPageNumberSet.size
      )
      if (!Number.isFinite(cap) || loadedTexts.size <= cap) {
        return loadedTexts
      }

      const nextTexts = new Map(loadedTexts)
      for (const pageNumber of nextTexts.keys()) {
        if (nextTexts.size <= cap) {
          break
        }
        if (!preloadPageNumberSet.has(pageNumber)) {
          releaseSourceTextGeometry(nextTexts.get(pageNumber))
          nextTexts.delete(pageNumber)
          if (isPdf) releasePdfTextPage(runtimeDocument, pageNumber)
          clearUnloadTimer(pageNumber)
        }
      }
      return nextTexts
    },
    [
      clearUnloadTimer,
      maxLoadedPages,
      preloadPageNumberSet,
      isPdf,
      runtimeDocument
    ]
  )

  const getContentWithPdfGeometry = usePdfTextSelectionGeometry(
    isPdf ? props.pdfSource : undefined,
    getTextContentEntries
  )
  const lazyPageQueue = useLazyPageQueue(lazyQueueConfigRef, runtimeDocument, {
    mode: 'text',
    activeDocumentRef,
    isMountedRef,
    loadingPagesRef,
    getPageContentEntries: getContentWithPdfGeometry,
    isIntermediateText,
    isIntermediateImage,
    callbacks: {
      onPageLoaded: ({ pageNumber, texts, images, paragraphs, content }) => {
        if (isPdf)
          setPdfLoadErrors((current) => {
            const next = new Set(current)
            next.delete(pageNumber)
            return next
          })
        else
          setFlowLoadErrors((current) => {
            if (!current.has(pageNumber)) return current
            const next = new Set(current)
            next.delete(pageNumber)
            return next
          })
        clearUnloadTimer(pageNumber)
        setParagraphsByPageNumber((currentParagraphs) => {
          const nextParagraphs = new Map(currentParagraphs)
          nextParagraphs.set(pageNumber, paragraphs)
          return nextParagraphs
        })
        setImagesByPageNumber((currentImages) => {
          const nextImages = new Map(currentImages)
          nextImages.set(pageNumber, images)
          return nextImages
        })
        setOrderedContentByPageNumber((currentContent) => {
          const nextContent = new Map(currentContent)
          nextContent.set(pageNumber, content)
          return nextContent
        })
        setTextsByPageNumber((currentTexts) => {
          const nextTexts = new Map(currentTexts)
          nextTexts.set(pageNumber, texts)
          return applyLoadedPageLimit(nextTexts)
        })
      },
      onPageError: (pageNumber) => {
        if (isPdf) {
          setPdfLoadErrors((current) => new Set(current).add(pageNumber))
          return
        }
        setFlowLoadErrors((current) => new Set(current).add(pageNumber))
        clearUnloadTimer(pageNumber)
        setParagraphsByPageNumber((currentParagraphs) => {
          const nextParagraphs = new Map(currentParagraphs)
          nextParagraphs.set(pageNumber, [])
          return nextParagraphs
        })
        setImagesByPageNumber((currentImages) => {
          const nextImages = new Map(currentImages)
          nextImages.set(pageNumber, [])
          return nextImages
        })
        setOrderedContentByPageNumber((currentContent) => {
          const nextContent = new Map(currentContent)
          nextContent.set(pageNumber, [])
          return nextContent
        })
        setTextsByPageNumber((currentTexts) => {
          const nextTexts = new Map(currentTexts)
          nextTexts.set(pageNumber, [])
          return applyLoadedPageLimit(nextTexts)
        })
      },
      isPageLoaded: (pageNumber) => textsByPageNumberRef.current.has(pageNumber)
    }
  })

  const lazyPageQueueRef = useRef(lazyPageQueue)
  lazyPageQueueRef.current = lazyPageQueue
  pdfEnqueueRef.current = lazyPageQueue.enqueuePage

  const alignTextAnchor = useCallback(
    (anchor: ReaderTextAnchor, request: TextAnchorRestoreRequest): boolean => {
      const activeRequest = activeRestoreRequestRef.current
      if (
        activeRequest?.token !== request.token ||
        request.documentGeneration !== progressDocumentGenerationRef.current ||
        request.anchorKey !== getTextAnchorKey(anchor)
      ) {
        return false
      }
      const viewport = scrollContainerRef.current
      if (!viewport) return false
      const element = resolveTextAnchorElement(
        anchor,
        textElementsRef.current,
        textsByPageNumberRef.current
      )
      if (!element) return false

      const itemKey = getVirtualPageKey(anchor.pageNumber)
      if (!virtualizer.itemSizeCache.has(itemKey)) {
        anchorMeasurementRef.current = {
          itemKey,
          anchor,
          request
        }
      } else {
        anchorMeasurementRef.current = null
      }
      const viewportRect = viewport.getBoundingClientRect()
      const elementRect = element.getBoundingClientRect()
      viewport.scrollTo({
        behavior: 'auto',
        top: viewport.scrollTop + elementRect.top - viewportRect.top
      })
      restoreAttemptCleanupRef.current?.()
      restoreAttemptCleanupRef.current = null
      pendingTextAnchorRef.current = null
      isInitialProgressRestorePendingRef.current = false
      restoredProgressAnchorKeyRef.current = getTextAnchorKey(anchor)
      const nextProgress = {
        currentPageNumber: anchor.pageNumber,
        anchor
      } satisfies ReaderTextReadingProgress
      readingProgressPageRef.current = anchor.pageNumber
      readingProgressRef.current = nextProgress
      setReadingProgress(nextProgress)
      setFallbackBookmarkKey(undefined)
      if (
        request.source === 'bookmark' &&
        committedBookmarkRequestTokenRef.current !== request.token
      ) {
        committedBookmarkRequestTokenRef.current = request.token
        const nextKey = getTextReadingProgressKey(nextProgress)
        lastObservedProgressKeyRef.current = nextKey
        lastLocallyEmittedProgressKeyRef.current = nextKey
        onTextReadingProgressChange?.(nextProgress)
      }
      return true
    },
    [getVirtualPageKey, onTextReadingProgressChange, virtualizer]
  )
  alignTextAnchorRef.current = alignTextAnchor

  const scrollToTextAnchor = useCallback(
    (anchor: ReaderTextAnchor, source: 'bookmark' | 'restore' = 'bookmark') => {
      if (isPdf) {
        pdfNavigationRef.current?.navigate(
          anchor.pageNumber,
          anchor,
          source === 'bookmark'
        )
        return
      }
      const pageIndex = pageNumbers.indexOf(anchor.pageNumber)
      if (pageIndex < 0) return

      cancelTextAnchorRestore()
      const documentGeneration = progressDocumentGenerationRef.current
      const request = {
        token: restoreRequestTokenRef.current + 1,
        documentGeneration,
        anchorKey: getTextAnchorKey(anchor),
        source
      } satisfies TextAnchorRestoreRequest
      restoreRequestTokenRef.current = request.token
      activeRestoreRequestRef.current = request
      isInitialProgressRestorePendingRef.current = true
      suppressProgrammaticProgressRef.current = true
      setFallbackBookmarkKey(
        source === 'bookmark' ? getTextAnchorKey(anchor) : undefined
      )
      clearUnloadTimer(anchor.pageNumber)
      pendingTextAnchorRef.current = { anchor, request }
      if (!textsByPageNumberRef.current.has(anchor.pageNumber)) {
        lazyPageQueueRef.current.enqueuePage(anchor.pageNumber)
      }
      virtualizer.scrollToIndex(pageIndex, {
        align: 'start',
        behavior: 'auto'
      })
      const loadedTexts = textsByPageNumberRef.current.get(anchor.pageNumber)
      if (loadedTexts && !hasAnchorableText(loadedTexts)) {
        cancelTextAnchorRestore()
        isInitialProgressRestorePendingRef.current = false
        restoredProgressAnchorKeyRef.current = null
        restoredProgressPageRef.current = anchor.pageNumber
        const fallbackProgress = { currentPageNumber: anchor.pageNumber }
        readingProgressPageRef.current = anchor.pageNumber
        readingProgressRef.current = fallbackProgress
        setReadingProgress(fallbackProgress)
        setFallbackBookmarkKey(getTextAnchorKey(anchor))
        if (source === 'bookmark') {
          const persistedProgress = {
            currentPageNumber: anchor.pageNumber,
            anchor
          }
          const nextKey = getTextReadingProgressKey(persistedProgress)
          lastObservedProgressKeyRef.current = nextKey
          lastLocallyEmittedProgressKeyRef.current = nextKey
          onTextReadingProgressChange?.(persistedProgress)
        }
        return
      }
      if (alignTextAnchor(anchor, request)) return

      const viewerWindow = scrollContainerRef.current?.ownerDocument.defaultView
      if (!viewerWindow) {
        const timerId = globalThis.setTimeout(() => {
          alignTextAnchor(anchor, request)
        }, 0)
        restoreAttemptCleanupRef.current = () =>
          globalThis.clearTimeout(timerId)
        return
      }
      let secondFrameId: number | null = null
      let timerId: number | null = null
      const firstFrameId = viewerWindow.requestAnimationFrame(() => {
        if (
          documentGeneration !== progressDocumentGenerationRef.current ||
          alignTextAnchor(anchor, request)
        ) {
          return
        }
        secondFrameId = viewerWindow.requestAnimationFrame(() => {
          alignTextAnchor(anchor, request)
        })
        timerId = viewerWindow.setTimeout(() => {
          alignTextAnchor(anchor, request)
        }, 0)
      })
      restoreAttemptCleanupRef.current = () => {
        viewerWindow.cancelAnimationFrame(firstFrameId)
        if (secondFrameId !== null) {
          viewerWindow.cancelAnimationFrame(secondFrameId)
        }
        if (timerId !== null) viewerWindow.clearTimeout(timerId)
      }
    },
    [
      alignTextAnchor,
      cancelTextAnchorRestore,
      clearUnloadTimer,
      onTextReadingProgressChange,
      pageNumbers,
      virtualizer,
      isPdf
    ]
  )

  const scrollToBookmark = useCallback(
    (bookmark: ReaderBookmark) => {
      if (isTextBookmark(bookmark)) {
        scrollToTextAnchor(bookmark)
        return
      }

      const pageIndex = pageNumbers.indexOf(bookmark.pageNumber)
      if (pageIndex < 0) return
      if (isPdf) {
        pdfNavigationRef.current?.navigate(
          bookmark.pageNumber,
          undefined,
          true,
          false,
          bookmark.verticalPercentage
        )
        return
      }
      handleReadingProgressSeekPage(bookmark.pageNumber)
      setFallbackBookmarkKey(getBookmarkKey(bookmark))
      const verticalRatio =
        Math.min(100, Math.max(0, bookmark.verticalPercentage)) / 100
      if (isPdf) return
      const viewerWindow = scrollContainerRef.current?.ownerDocument.defaultView
      viewerWindow?.requestAnimationFrame(() => {
        const viewport = scrollContainerRef.current
        const pageElement = viewerRootElement?.querySelector<HTMLElement>(
          `[data-testid="intermediate-text-page-${bookmark.pageNumber}"]`
        )
        if (!viewport || !pageElement) return
        viewport.scrollTop +=
          pageElement.getBoundingClientRect().height * verticalRatio
      })
    },
    [
      handleReadingProgressSeekPage,
      pageNumbers,
      scrollToTextAnchor,
      viewerRootElement,
      isPdf
    ]
  )

  const { onTextSelectionChange, onTextSelectionEnd, onSelectText } = props

  // setTextRef: 柯里化回调 (text, pageNumber) => (element) => void
  // 与 layout 模式完全兼容。element 非 null 注册，null 卸载。
  const setTextRef = useCallback(
    (text: IntermediateText, pageNumber: number) =>
      (element: HTMLSpanElement | null) => {
        if (element) {
          textElementsRef.current.set(text.id, { text, pageNumber, element })
          textElementRecords.set(element, { text, pageNumber })
        } else {
          textElementsRef.current.delete(text.id)
        }
      },
    []
  )

  useEffect(() => {
    const pendingRestore = pendingTextAnchorRef.current
    if (
      pendingRestore &&
      textsByPageNumber.has(pendingRestore.anchor.pageNumber)
    ) {
      const { anchor, request } = pendingRestore
      const loadedTexts = textsByPageNumber.get(anchor.pageNumber)
      if (loadedTexts && !hasAnchorableText(loadedTexts)) {
        const source = request.source
        cancelTextAnchorRestore()
        isInitialProgressRestorePendingRef.current = false
        restoredProgressAnchorKeyRef.current = null
        restoredProgressPageRef.current = anchor.pageNumber
        const fallbackProgress = {
          currentPageNumber: anchor.pageNumber
        }
        readingProgressPageRef.current = anchor.pageNumber
        readingProgressRef.current = fallbackProgress
        setReadingProgress(fallbackProgress)
        setFallbackBookmarkKey(getTextAnchorKey(anchor))
        if (source === 'bookmark') {
          const nextKey = getTextReadingProgressKey({
            currentPageNumber: anchor.pageNumber,
            anchor
          })
          lastObservedProgressKeyRef.current = nextKey
          lastLocallyEmittedProgressKeyRef.current = nextKey
          onTextReadingProgressChange?.({
            currentPageNumber: anchor.pageNumber,
            anchor
          })
        }
        return
      }
      alignTextAnchor(anchor, request)
    }
  }, [
    alignTextAnchor,
    cancelTextAnchorRestore,
    onTextReadingProgressChange,
    textsByPageNumber
  ])

  const restoreScrollReadingProgress = useCallback(() => {
    const requestedProgress = resolveRequestedTextReadingProgress(
      textReadingProgress,
      pageNumbers
    )
    if (!requestedProgress) {
      cancelTextAnchorRestore()
      isInitialProgressRestorePendingRef.current = false
      restoredProgressPageRef.current = null
      restoredProgressAnchorKeyRef.current = null
      pendingTextAnchorRef.current = null
      return
    }
    const requestedPageNumber = requestedProgress.currentPageNumber
    const requestedAnchor = requestedProgress.anchor
    const requestedKey = getTextReadingProgressKey(requestedProgress)
    lastObservedProgressKeyRef.current = requestedKey
    if (!requestedAnchor) {
      cancelTextAnchorRestore()
      restoredProgressAnchorKeyRef.current = null
      setFallbackBookmarkKey(undefined)
    } else {
      const pendingAnchor = pendingTextAnchorRef.current?.anchor
      if (
        pendingAnchor &&
        getTextAnchorKey(pendingAnchor) !== getTextAnchorKey(requestedAnchor)
      ) {
        cancelTextAnchorRestore()
      }
    }
    if (lastLocallyEmittedProgressKeyRef.current === requestedKey) {
      lastLocallyEmittedProgressKeyRef.current = ''
      isInitialProgressRestorePendingRef.current = false
      restoredProgressPageRef.current = requestedPageNumber
      restoredProgressAnchorKeyRef.current = requestedAnchor
        ? requestedKey
        : null
      return
    }

    if (requestedAnchor) {
      if (restoredProgressAnchorKeyRef.current === requestedKey) return
      readingProgressPageRef.current = requestedPageNumber
      readingProgressRef.current = requestedProgress
      setReadingProgress(requestedProgress)
      isInitialProgressRestorePendingRef.current = true
      restoredProgressPageRef.current = requestedPageNumber
      scrollToTextAnchor(requestedAnchor, 'restore')
      return
    }

    if (restoredProgressPageRef.current === requestedPageNumber) return
    if (!viewerRootElement || viewerRootElement.clientHeight <= 0) return
    const currentItem = virtualizer.getVirtualItemForOffset(
      virtualizer.scrollOffset ?? 0
    )
    const currentPageNumber =
      pageNumbers[currentItem?.index ?? 0] ?? pageNumbers[0] ?? 0
    readingProgressPageRef.current = requestedPageNumber
    readingProgressRef.current = requestedProgress
    setReadingProgress(requestedProgress)
    restoredProgressPageRef.current = requestedPageNumber
    suppressProgrammaticProgressRef.current = true
    if (currentPageNumber === requestedPageNumber) {
      isInitialProgressRestorePendingRef.current = false
      return
    }

    isInitialProgressRestorePendingRef.current = true
    handleReadingProgressSeekPage(requestedPageNumber, 'restore')
  }, [
    cancelTextAnchorRestore,
    handleReadingProgressSeekPage,
    pageNumbers,
    scrollToTextAnchor,
    textReadingProgress,
    viewerRootElement,
    virtualizer
  ])

  useEffect(() => {
    if (!isPdf) restoreScrollReadingProgress()
  }, [isPdf, restoreScrollReadingProgress])

  // A browser may clamp scrollToIndex without emitting another scroll event
  // when the final page already fits in the viewport. Recheck after measured
  // text commits, so restoration completes from geometry rather than a timer.
  useEffect(() => {
    if (isPdf || !viewerRootElement) return
    const frame =
      viewerRootElement.ownerDocument.defaultView!.requestAnimationFrame(() => {
        if (isInitialProgressRestorePendingRef.current)
          restoreInitialReadingProgress(virtualizer)
      })
    return () =>
      viewerRootElement.ownerDocument.defaultView!.cancelAnimationFrame(frame)
  }, [
    isPdf,
    viewerRootElement,
    textsByPageNumber,
    restoreInitialReadingProgress,
    virtualizer
  ])

  const flowState = useRef(() => ({
    loaded: false,
    restoring: true,
    error: undefined as Error | undefined
  }))
  flowState.current = () => {
    const page = readingProgressPageRef.current ?? pageNumbers[0]
    return {
      loaded: page !== undefined && textsByPageNumberRef.current.has(page),
      restoring: isInitialProgressRestorePendingRef.current,
      error:
        page !== undefined &&
        (pdfLoadErrors.has(page) || flowLoadErrors.has(page))
          ? new Error(`Text page ${page} failed to load`)
          : undefined
    }
  }
  const flowCallbacks = useRef(props)
  flowCallbacks.current = props
  useEffect(() => {
    if (isPdf || !viewerRootElement) return
    let cancelled = false
    const readiness = createFlowTextReadiness(viewerRootElement, () =>
      flowState.current()
    )
    flowReadinessRef.current = readiness
    readiness.waitForStable().then(
      () => {
        if (!cancelled) flowCallbacks.current.onEngineReady?.()
      },
      (error) => {
        if (!cancelled) flowCallbacks.current.onEngineError?.(error)
      }
    )
    return () => {
      cancelled = true
      readiness.dispose()
      if (flowReadinessRef.current === readiness)
        flowReadinessRef.current = null
    }
  }, [isPdf, viewerRootElement, documentGeneration])

  useEffect(() => {
    if (isPdf || textsByPageNumber.size === 0) return
    const viewerWindow = scrollContainerRef.current?.ownerDocument.defaultView
    if (!viewerWindow) {
      captureReadingProgress()
      return
    }
    const frameId = viewerWindow.requestAnimationFrame(captureReadingProgress)
    return () => viewerWindow.cancelAnimationFrame(frameId)
  }, [isPdf, captureReadingProgress, textsByPageNumber])

  const removeLoadedTextPage = useCallback((pageNumber: number) => {
    releasePdfTextPage(activeDocumentRef.current, pageNumber)
    releaseSourceTextGeometry(textsByPageNumberRef.current.get(pageNumber))
    setParagraphsByPageNumber((currentParagraphs) => {
      if (!currentParagraphs.has(pageNumber)) {
        return currentParagraphs
      }
      const nextParagraphs = new Map(currentParagraphs)
      nextParagraphs.delete(pageNumber)
      return nextParagraphs
    })
    setTextsByPageNumber((currentTexts) => {
      if (!currentTexts.has(pageNumber)) {
        return currentTexts
      }
      const nextTexts = new Map(currentTexts)
      nextTexts.delete(pageNumber)
      return nextTexts
    })
    setImagesByPageNumber((currentImages) => {
      if (!currentImages.has(pageNumber)) {
        return currentImages
      }
      const nextImages = new Map(currentImages)
      nextImages.delete(pageNumber)
      return nextImages
    })
    setOrderedContentByPageNumber((currentContent) => {
      if (!currentContent.has(pageNumber)) {
        return currentContent
      }
      const nextContent = new Map(currentContent)
      nextContent.delete(pageNumber)
      return nextContent
    })
  }, [])

  // getSelectionDetail: 镜像 layout 模式，但省略 over-broad 拒绝逻辑
  // （文本模式无页面背景图，不存在整页拖选误判）。
  // 仅聚焦已挂载可见文本。offscreen 页面卸载后 ref 自动删除，不会崩溃。
  const getSelectionDetail = useCallback(
    (selection: Selection): ReaderTextSelectionDetail | null => {
      if (!selection || selection.isCollapsed) return null

      const viewerRoot = viewerRootRef.current
      if (!viewerRoot) return null

      const anchorInViewer = viewerRoot.contains(selection.anchorNode)
      const focusInViewer = viewerRoot.contains(selection.focusNode)
      if (!anchorInViewer || !focusInViewer) return null

      const selectedElements: HTMLElement[] = []
      textElementsRef.current.forEach((_, id) => {
        const element = viewerRoot.querySelector(`[data-text-id="${id}"]`)
        if (
          element instanceof HTMLElement &&
          selection.containsNode(element, true)
        ) {
          selectedElements.push(element)
        }
      })

      if (selectedElements.length === 0) return null

      selectedElements.sort((a, b) => {
        const range = a.ownerDocument.createRange()
        range.setStartBefore(a)
        range.setEndBefore(b)
        const order = range.collapsed ? 1 : -1
        range.detach()
        return order
      })

      const firstElement = selectedElements[0]
      const firstTextId = firstElement.getAttribute('data-text-id')
      const firstPageNumber = Number(
        firstElement.getAttribute('data-page-number')
      )
      if (!firstTextId) return null

      const firstEntry = textElementsRef.current.get(firstTextId)
      if (!firstEntry) return null

      const texts = selectedElements.flatMap((el) => {
        const id = el.getAttribute('data-text-id')
        if (!id) return []
        const entry = textElementsRef.current.get(id)
        return entry ? [entry.text] : []
      })

      return {
        text: firstEntry.text,
        texts,
        selectedText: selection.toString(),
        pageNumber: firstPageNumber,
        selection
      }
    },
    []
  )

  // emitSelectionEnd: 镜像 layout 模式 — mouseup/touchend 时触发
  const emitSelectionEnd = useCallback(() => {
    if (!onTextSelectionEnd && !onSelectText) return

    const selection =
      viewerRootRef.current?.ownerDocument.defaultView?.getSelection?.() ?? null
    if (!selection) return

    const detail = getSelectionDetail(selection)
    if (!detail) return

    if (onTextSelectionEnd) {
      onTextSelectionEnd(detail.text, detail)
    }

    if (onSelectText) {
      // buildSelectionPayload 依赖 .hamster-reader__intermediate-document-viewer
      // class 在 viewer root 上（见 render）。offscreen 页面卸载后其 text 元素
      // 不在 DOM 中，自然不含在 segments 里 — 返回 null 是可接受的。
      const payload = buildSelectionPayload(selection)
      if (payload) {
        onSelectText(payload.selection, payload.segments, payload.extractedText)
      }
    }
  }, [onTextSelectionEnd, onSelectText, getSelectionDetail])

  const selectionRefsByRuntimeIdRef = useRef(new Map<string, SelectionRef>())
  const selectionRefSettersByRuntimeIdRef = useRef(
    new Map<string, (node: SelectionRef | null) => void>()
  )
  const syncForwardedSelectionRefRef = useRef<() => void>(() => {})

  const selectionRefForRuntimeId = useCallback((selectionId: string) => {
    let setSelectionRef =
      selectionRefSettersByRuntimeIdRef.current.get(selectionId)
    if (!setSelectionRef) {
      setSelectionRef = (node: SelectionRef | null) => {
        if (node) {
          selectionRefsByRuntimeIdRef.current.set(selectionId, node)
        } else {
          selectionRefsByRuntimeIdRef.current.delete(selectionId)
        }

        syncForwardedSelectionRefRef.current()
      }
      selectionRefSettersByRuntimeIdRef.current.set(
        selectionId,
        setSelectionRef
      )
    }

    return setSelectionRef
  }, [])

  const beginLinkedHighlightOperation =
    useCallback((): PendingLinkedHighlightOperation => {
      const operation = new Set(
        effectiveRangesRef.current.map((range) => range.id)
      )
      pendingLinkedHighlightOperationRef.current = operation
      return operation
    }, [])

  const schedulePendingLinkedHighlightCleanup = useCallback(
    (operation: PendingLinkedHighlightOperation) => {
      const cleanup = () => {
        if (pendingLinkedHighlightOperationRef.current === operation) {
          pendingLinkedHighlightOperationRef.current = null
        }
      }

      const viewerWindow = viewerRootRef.current?.ownerDocument.defaultView
      if (viewerWindow) {
        viewerWindow.setTimeout(cleanup, 0)
        return
      }

      globalThis.setTimeout(cleanup, 0)
    },
    []
  )

  const emitLinkedSelectOnce = useCallback(
    (range: ReaderSelectionRange) => {
      if (emittedLinkedSelectRangeIdsRef.current.has(range.id)) {
        return
      }

      emittedLinkedSelectRangeIdsRef.current.add(range.id)
      onSelect?.(range)
    },
    [onSelect]
  )

  const pdfHistoryHandoff = useContext(PdfAnnotationHistoryContext)
  const inheritedAnnotationHistory = useContext(AnnotationHistoryContext)
  const textAnnotationHistory = pdfHistoryHandoff
    ? inheritedAnnotationHistory
    : null
  const emitPendingLinkedHighlights = useCallback(
    (ranges: ReaderSelectionRange[]) => {
      const pendingOperation = pendingLinkedHighlightOperationRef.current
      if (!pendingOperation) return
      const added = ranges.filter((range) => !pendingOperation.has(range.id))
      if (added.length === 0) return
      pendingLinkedHighlightOperationRef.current = null
      const newRanges = added.filter(
        (range) => !emittedLinkedHighlightRangeIdsRef.current.has(range.id)
      )
      if (textAnnotationHistory && newRanges.length) {
        const present = textAnnotationHistory.getPresent()
        const addedIds = new Set(newRanges.map((range) => range.id))
        textAnnotationHistory.setCheckpoint(
          {
            ...present,
            ranges: [
              ...present.ranges.filter((range) => !addedIds.has(range.id)),
              ...newRanges
            ],
            selectedRangeId: newRanges[0]!.id
          },
          'highlight'
        )
      }
      for (const range of newRanges) {
        emittedLinkedHighlightRangeIdsRef.current.add(range.id)
        onHighlight?.(range)
      }
    },
    [onHighlight, textAnnotationHistory]
  )

  const toTextRanges = useCallback(
    (range: ReaderSelectionRange): ReaderSelectionRange[] => {
      if (!isPdf) return [{ ...range, rectsBySelectionId: {} }]
      const pageSizes = new Map(
        Array.from(textsByPageNumberRef.current.keys()).flatMap(
          (pageNumber) => {
            const size = runtimeDocument?.getPageSizeByPageNumber(pageNumber)
            return size
              ? [[pageNumber, { width: size.x, height: size.y }] as const]
              : []
          }
        )
      )
      const pageNumber = parsePublicPageId(range.start.selectionId)
      const canonicalText =
        pageNumber === null
          ? undefined
          : textsByPageNumberRef.current
              .get(pageNumber)
              ?.map((text) => text.content)
              .join('')
      return canonicalizePdfSelectionRanges(
        range,
        viewerRootRef.current,
        canonicalText
      ).map((canonicalRange) =>
        deriveLayoutSelectionRange({
          range: canonicalRange,
          textsByPageNumber: textsByPageNumberRef.current,
          pageSizesByPageNumber: pageSizes,
          overlayRectType
        })
      )
    },
    [isPdf, overlayRectType, runtimeDocument]
  )

  const handleLinkedDataChange = useCallback(
    (next: LinkedSelectionData, updatedRangeId?: string) => {
      const runtimePublicLinkedData = mapRuntimeLinkedDataToPublic(
        next,
        scopeId
      )
      const existingRanges = new Map(
        // Text-flow rectangles are display-only. Keep the stored Layout
        // geometry for unchanged annotations when forwarding linked state.
        storedRangesRef.current.map((range) => [range.id, range])
      )
      const activeRangeId = runtimePublicLinkedData.activeRange?.id
      const convertedItems = runtimePublicLinkedData.items.flatMap((range) => {
        const existingRange = existingRanges.get(range.id)
        if (
          existingRange &&
          range.id !== activeRangeId &&
          range.id !== updatedRangeId
        )
          return getSelectionGroup(storedRangesRef.current, existingRange.id)
        const converted = toTextRanges(range)
        // A failed edit conversion is not a removal. Full-snapshot hosts
        // must retain the saved group just like the update callback does.
        return converted.length || !existingRange
          ? converted
          : getSelectionGroup(storedRangesRef.current, existingRange.id)
      })
      const items = Array.from(
        new Map(convertedItems.map((range) => [range.id, range])).values()
      )
      const activeRange = runtimePublicLinkedData.activeRange
        ? (toTextRanges(runtimePublicLinkedData.activeRange)[0] ?? null)
        : runtimePublicLinkedData.activeRange
      const publicLinkedData: ReaderLinkedSelectionData = {
        ...runtimePublicLinkedData,
        items,
        activeRange
      }
      traceHighlight('text.callback.linked-data', {
        mode: 'text',
        isEpub,
        selectedRangeId: publicLinkedData.selectedRangeId,
        ranges: summarizeHighlightRanges(publicLinkedData.items)
      })

      const nextTransient = extractRuntimeLinkedTransient(next)
      setRuntimeLinkedTransientState((currentState) => {
        if (
          currentState.scope === selectionScope &&
          areRuntimeLinkedTransientsEqual(currentState.transient, nextTransient)
        ) {
          return currentState
        }
        return { scope: selectionScope, transient: nextTransient }
      })
      onLinkedDataChange?.(publicLinkedData)

      if (!isRangesControlled) {
        setInternalRanges(publicLinkedData.items)
      }

      if (!isSelectedRangeIdControlled) {
        setInternalSelectedRangeId(publicLinkedData.selectedRangeId)
      }

      emitPendingLinkedHighlights(publicLinkedData.items)
    },
    [
      emitPendingLinkedHighlights,
      isRangesControlled,
      isSelectedRangeIdControlled,
      onLinkedDataChange,
      isEpub,
      scopeId,
      selectionScope,
      toTextRanges
    ]
  )

  const handleLinkedSelect = useCallback(
    (range: LinkedSelectionRange) => {
      const publicRange = mapRuntimeRangeToPublic(range, scopeId)

      if (publicRange) {
        const textRanges = toTextRanges(publicRange)
        for (const textRange of textRanges) {
          traceHighlight('text.callback.select', {
            mode: 'text',
            isEpub,
            ranges: summarizeHighlightRanges([textRange])
          })
          onLinkedSelect?.(textRange)
          emitLinkedSelectOnce(textRange)
        }
        emitPendingLinkedHighlights(textRanges)
      }
    },
    [
      emitLinkedSelectOnce,
      emitPendingLinkedHighlights,
      onLinkedSelect,
      isEpub,
      scopeId,
      toTextRanges
    ]
  )

  const checkpointSavedGroup = useCallback(
    (id: string, replacement: readonly ReaderSelectionRange[]) => {
      if (!textAnnotationHistory) return
      const present = textAnnotationHistory.getPresent()
      const previous = getSelectionGroup(present.ranges, id)
      if (!previous.length) return
      const selected = present.selectedRangeId
      textAnnotationHistory.setCheckpoint(
        {
          ...present,
          ranges: replaceSelectionGroup(present.ranges, previous, replacement),
          selectedRangeId: previous.some((item) => item.id === selected)
            ? ((
                replacement.find((item) => item.id === selected) ??
                replacement[0]
              )?.id ?? null)
            : selected
        },
        replacement.length ? 'update-range' : 'clear'
      )
    },
    [textAnnotationHistory]
  )

  const removeSavedRange = useCallback(
    (id: string) => {
      if (!onRemoveRange || !textAnnotationHistory?.getStatus().enabled)
        return false
      const group = getSelectionGroup(storedRangesRef.current, id)
      if (!group.length) return false
      checkpointSavedGroup(id, [])
      if (!isRangesControlled)
        setInternalRanges((current) =>
          replaceSelectionGroup(current, group, [])
        )
      for (const range of group) onRemoveRange(range.id)
      return true
    },
    [
      checkpointSavedGroup,
      isRangesControlled,
      onRemoveRange,
      textAnnotationHistory
    ]
  )

  const handleLinkedUpdateRange = useCallback(
    (range: LinkedSelectionRange, publishLinkedData?: () => void) => {
      const publicRange = mapRuntimeRangeToPublic(range, scopeId)
      const textRanges = publicRange ? toTextRanges(publicRange) : []
      if (publicRange && textRanges.length)
        checkpointSavedGroup(publicRange.id, textRanges)
      publishLinkedData?.()

      if (publicRange && textRanges.length) {
        // A PDF selection may split into canonical fragments whose IDs change
        // as either endpoint moves. Hosts using the per-range callbacks upsert
        // updates; they also need removals for fragments no longer selected.
        const nextIds = new Set(textRanges.map((item) => item.id))
        for (const previous of getSelectionGroup(
          storedRangesRef.current,
          publicRange.id
        )) {
          if (!nextIds.has(previous.id)) onRemoveRange?.(previous.id)
        }
        if (!isRangesControlled) {
          setInternalRanges((currentRanges) => {
            const previousIds = new Set(
              getSelectionGroup(currentRanges, publicRange.id).map(
                (item) => item.id
              )
            )
            return currentRanges.flatMap((item) => {
              if (item.id === publicRange.id) return textRanges
              return previousIds.has(item.id) ? [] : [item]
            })
          })
        }
        for (const textRange of textRanges) {
          traceHighlight('text.callback.update', {
            mode: 'text',
            isEpub,
            ranges: summarizeHighlightRanges([textRange])
          })
          onLinkedUpdateRange?.(textRange)
          onUpdateRange?.(textRange)
        }
      }
    },
    [
      checkpointSavedGroup,
      isRangesControlled,
      isEpub,
      onLinkedUpdateRange,
      onRemoveRange,
      onUpdateRange,
      scopeId,
      toTextRanges
    ]
  )

  const handleLinkedSelectRange = useCallback(
    (id: string | null) => {
      if (
        isPdf &&
        id &&
        viewerRootRef.current &&
        getSelectionGroup(storedRangesRef.current, id).length > 1
      ) {
        const restored = restorePdfTextSelection(
          storedRangesRef.current,
          id,
          viewerRootRef.current
        )
        if (restored) {
          // Existing Text highlights use the linked overlay for selection.
          // Materialize the whole group only to build the source payload;
          // retaining a native range makes upstream treat it as a new draft.
          try {
            emitSelectionEnd()
          } finally {
            viewerRootRef.current.ownerDocument
              .getSelection()
              ?.removeAllRanges()
          }
        }
      }
      if (!isSelectedRangeIdControlled) {
        setInternalSelectedRangeId(id)
      }
      onLinkedSelectRange?.(id)
      onSelectRange?.(id)
    },
    [
      emitSelectionEnd,
      isPdf,
      isSelectedRangeIdControlled,
      onLinkedSelectRange,
      onSelectRange
    ]
  )

  const handlePageLinkedDataChange = useCallback(
    (next: LinkedSelectionData) => {
      if (resettingPdfTextSelectionRef.current) return
      runtimeLinkedDataRef.current = next
      if (next.activeRange) {
        lastActiveRangeRef.current = next.activeRange
      } else if (
        lastActiveRangeRef.current &&
        next.items.some((item) => item.id === lastActiveRangeRef.current?.id)
      ) {
        lastActiveRangeRef.current = null
      }
      handleLinkedDataChange(next)
    },
    [handleLinkedDataChange]
  )

  const handlePageLinkedSelectRange = useCallback(
    (id: string | null) => {
      if (id) setSelectionGesture({ scope: selectionScope, active: false })
      const currentData = runtimeLinkedDataRef.current
      if (currentData.selectedRangeId !== id) {
        handlePageLinkedDataChange({
          ...currentData,
          selectedRangeId: id
        })
      }
      handleLinkedSelectRange(id)
    },
    [handleLinkedSelectRange, handlePageLinkedDataChange, selectionScope]
  )

  const handleManagedPdfTextUpdateRange = useCallback(
    (range: LinkedSelectionRange) => {
      const current = runtimeLinkedDataRef.current
      const next = {
        ...current,
        items: current.items.map((item) =>
          item.id === range.id ? range : item
        )
      }
      // Match linked selection's saved-edit contract: publish the full
      // snapshot as well as the update notification. Otherwise controlled
      // hosts keep the old endpoints behind the temporary handle preview.
      runtimeLinkedDataRef.current = next
      handleLinkedUpdateRange(range, () =>
        handleLinkedDataChange(next, range.id)
      )
    },
    [handleLinkedDataChange, handleLinkedUpdateRange]
  )

  const {
    handleTouchPointerDown,
    handleTouchPointerMove,
    handleTouchPointerUp,
    handleTouchPointerCancel,
    handleTouchClickCapture
  } = useTouchTapSelection(
    runtimeLinkedDataRef,
    handlePageLinkedSelectRange,
    isPdf
  )

  const { highlightSelection } = useSelectionHighlight(
    pageNumbers,
    getRuntimePageSelectionId,
    selectionRefsByRuntimeIdRef,
    runtimeLinkedDataRef,
    lastActiveRangeRef,
    beginLinkedHighlightOperation,
    handlePageLinkedDataChange,
    handleLinkedSelect,
    handlePageLinkedSelectRange,
    schedulePendingLinkedHighlightCleanup
  )

  const scrollMountedTextPageIntoView = useCallback((pageNumber: number) => {
    const navigationGeneration = textNavigationGenerationRef.current + 1
    textNavigationGenerationRef.current = navigationGeneration
    const scrollIntoView = () => {
      if (textNavigationGenerationRef.current !== navigationGeneration) return
      const pageElement =
        scrollContainerRef.current?.querySelector<HTMLElement>(
          `[data-testid="intermediate-text-page-${pageNumber}"]`
        )
      scrollIntoViewIfAttached(pageElement, {
        block: 'center',
        inline: 'nearest'
      })
    }

    const viewerWindow = scrollContainerRef.current?.ownerDocument.defaultView
    if (viewerWindow) {
      viewerWindow.requestAnimationFrame(() => {
        if (textNavigationGenerationRef.current !== navigationGeneration) return
        viewerWindow.requestAnimationFrame(scrollIntoView)
        viewerWindow.setTimeout(scrollIntoView, 0)
      })
      return
    }

    globalThis.setTimeout(scrollIntoView, 0)
  }, [])

  const scrollToRange = useCallback(
    (rangeId: string) => {
      const range = isPdf
        ? getSelectionGroup(storedRangesRef.current, rangeId)[0]
        : effectiveRangesRef.current.find(
            (candidate) => candidate.id === rangeId
          )
      if (!range) return
      if (isPdf) {
        const pageNumber = parsePublicPageId(range.start.selectionId)
        if (pageNumber !== null)
          pdfNavigationRef.current?.navigate(
            pageNumber,
            {
              pageNumber,
              textId: '',
              text: range.text,
              offset: range.start.offset
            },
            true,
            true
          )
        return
      }

      const pageNumber = resolveTextRangeTargetPageNumber(range)
      if (pageNumber === null) return

      releaseProgrammaticSuppression()
      const pageIndex = pageNumbers.indexOf(pageNumber)
      if (pageIndex === -1) return

      clearUnloadTimer(pageNumber)
      if (!textsByPageNumberRef.current.has(pageNumber)) {
        lazyPageQueueRef.current.enqueuePage(pageNumber)
      }

      virtualizer.scrollToIndex(pageIndex, { align: 'center' })
      scrollMountedTextPageIntoView(pageNumber)
    },
    [
      isPdf,
      clearUnloadTimer,
      pageNumbers,
      releaseProgrammaticSuppression,
      scrollMountedTextPageIntoView,
      virtualizer
    ]
  )

  const clearSelections = useCallback(() => {
    lastActiveRangeRef.current = null
    selectionRefsByRuntimeIdRef.current.forEach((selectionRefEntry) => {
      selectionRefEntry.clear()
    })

    if (!isRangesControlled) {
      setInternalRanges([])
    }

    if (!isSelectedRangeIdControlled) {
      setInternalSelectedRangeId(null)
    }

    const nextLinkedData: LinkedSelectionData = {
      ...runtimeLinkedDataRef.current,
      items: [],
      selectedRangeId: null,
      activeRange: null
    }
    runtimeLinkedDataRef.current = nextLinkedData
    handleLinkedDataChange(nextLinkedData)
  }, [handleLinkedDataChange, isRangesControlled, isSelectedRangeIdControlled])

  pdfClearDraftRef.current = (preserveSelected) => {
    viewerRootElement?.ownerDocument.getSelection()?.removeAllRanges()
    lastActiveRangeRef.current = null
    setRuntimeLinkedTransientState({ scope: selectionScope, transient: {} })
    if (preserveSelected) return
    if (!isSelectedRangeIdControlled) setInternalSelectedRangeId(null)
    onSelectRange?.(null)
  }

  const publicSelectionRef = useMemo<ReaderSelectionRef>(
    () => ({
      highlight: highlightSelection,
      confirm: highlightSelection,
      confirmRect: () => {},
      clear: clearSelections,
      removeRange: removeSavedRange,
      scrollToRange,
      scrollToRect: () => {},
      undo: () => textAnnotationHistory?.undo().applied ?? false,
      redo: () => textAnnotationHistory?.redo().applied ?? false,
      canUndo: () => textAnnotationHistory?.getStatus().canUndo ?? false,
      canRedo: () => textAnnotationHistory?.getStatus().canRedo ?? false,
      getAnnotationHistoryState: () =>
        textAnnotationHistory?.getStatus() ??
        DISABLED_ANNOTATION_HISTORY_STATUS,
      scrollToPosition: ({ y }) => {
        scrollContainerRef.current?.scrollTo?.({ top: y, behavior: 'auto' })
      }
    }),
    [
      clearSelections,
      highlightSelection,
      removeSavedRange,
      scrollToRange,
      textAnnotationHistory
    ]
  )

  const syncForwardedSelectionRef = useCallback(() => {
    if (typeof selectionRef === 'function') {
      selectionRef(publicSelectionRef)
    } else if (selectionRef) {
      selectionRef.current = publicSelectionRef
    }
  }, [publicSelectionRef, selectionRef])

  syncForwardedSelectionRefRef.current = syncForwardedSelectionRef

  useEffect(() => {
    syncForwardedSelectionRef()
    return () => {
      if (typeof selectionRef === 'function') {
        selectionRef(null)
      } else if (selectionRef) {
        selectionRef.current = null
      }
    }
  }, [selectionRef, syncForwardedSelectionRef])

  const handleSelectionStart = useCallback(
    (mousePos: ReaderMousePosition, selection: Selection) => {
      setSelectionGesture({ scope: selectionScope, active: true })
      onSelectionStart?.(mousePos, selection)
    },
    [onSelectionStart, selectionScope]
  )

  const handleSelectionEnd = useCallback(
    (mousePos: ReaderMousePosition, selection: Selection) => {
      setSelectionGesture({ scope: selectionScope, active: false })
      onSelectionEnd?.(mousePos, selection)
    },
    [onSelectionEnd, selectionScope]
  )

  const handleSelectionEndWrap = useCallback(
    (mousePos: ReaderMousePosition, selection: Selection) => {
      if (autoHighlight) {
        highlightSelection()
      }
      handleSelectionEnd(mousePos, selection)
    },
    [autoHighlight, handleSelectionEnd, highlightSelection]
  )

  const selectionStartHandler = handleSelectionStart
  const selectionEndHandler = handleSelectionEndWrap

  const resolveHighlightDragTarget = useCallback(
    (clientX: number, clientY: number) => {
      const linkedData = runtimeLinkedDataRef.current
      if (
        [
          linkedData.activeRange,
          linkedData.draggingRange,
          linkedData.selectingText
        ].some(Boolean)
      ) {
        return null
      }
      const touchedRangeId = findTouchedRangeIdByPoint(
        linkedData,
        clientX,
        clientY,
        Array.from(
          viewerRootElement?.querySelectorAll<HTMLElement>(
            '.hamster-reader__intermediate-text-page[data-selection-id], .hsn-selection-container[data-selection-id]'
          ) ?? []
        )
      )
      return storedRanges.find((range) => range.id === touchedRangeId) ?? null
    },
    [storedRanges, viewerRootElement]
  )
  const {
    activePointerType: highlightDragPointerType,
    suppressNativeSelection,
    handleHighlightPointerDown,
    handleHighlightPointerMove,
    handleHighlightPointerUp,
    handleHighlightPointerCancel
  } = useHighlightDrag({
    viewerRootElement,
    resolveHighlight: resolveHighlightDragTarget,
    highlightDragHandoff,
    onDragHighlight
  })

  const onReadingTap = useRef<(zone: ReadingAction) => void>(() => {})
  const blocked = useRef<(event: MouseEvent) => boolean>(() => false)
  blocked.current = (event) =>
    Boolean(
      viewerRootElement?.ownerDocument.querySelector(
        `.hsn-selection-popover[data-selection-owner="${scopeId}"]`
      ) ||
      resolveHighlightDragTarget(event.clientX, event.clientY) ||
      runtimeLinkedDataRef.current.activeRange ||
      chromeBlocksReadingInput(props.chromeVisible, props.onToggleChrome)
    )
  onReadingTap.current = (zone) => {
    runPdfReadingAction(
      zone,
      pdfPagination.ready,
      pdfPagination.navigation.busy,
      props.onToggleChrome,
      (next) => pdfPagination.turn(next)
    )
  }
  useEffect(() => {
    const root = viewerRootElement
    if (!shouldTrackReadingPress(root, isPdf)) return
    // Selection and pane activation can rerender between pointerdown and click.
    const press = trackReadingPress(root, {
      bounds: () => {
        const paper = root.querySelector(
          '.hamster-reader__intermediate-text-spacer'
        )
        return paper && readingBounds(paper)
      },
      blocked: (event) => blocked.current(event),
      selectionRoot: root,
      swipe: (action) => onReadingTap.current(action)
    })
    const click = (event: MouseEvent) => {
      const action = press.consume(event)
      if (shouldApplyReadingAction(action, blocked.current(event))) {
        onReadingTap.current(action)
      }
    }
    root.addEventListener('click', click)
    return () => {
      root.removeEventListener('click', click)
      press.dispose()
    }
  }, [viewerRootElement, isPdf])

  const isExistingHighlightNativeStart = useCallback(
    (target: EventTarget | null, clientX: number, clientY: number) => {
      if (
        target instanceof Element &&
        target.closest(
          '.hsn-selection-popover, .hsn-selection-handle, button, a, input, textarea, [contenteditable="true"]'
        )
      )
        return false
      return resolveHighlightDragTarget(clientX, clientY) !== null
    },
    [resolveHighlightDragTarget]
  )

  useEffect(() => {
    const root = viewerRootElement
    if (!root) return
    const suppressTouchStart = (event: TouchEvent) => {
      if (event.touches.length !== 1) return
      const point = event.touches[0]
      if (
        !point ||
        !isExistingHighlightNativeStart(
          event.target,
          point.clientX,
          point.clientY
        )
      )
        return
      if (event.cancelable) event.preventDefault()
      event.stopPropagation()
    }
    root.addEventListener('touchstart', suppressTouchStart, {
      capture: true,
      passive: false
    })
    return () =>
      root.removeEventListener('touchstart', suppressTouchStart, true)
  }, [isExistingHighlightNativeStart, viewerRootElement])

  const suppressExistingHighlightMouseDown = useCallback(
    (event: ReactMouseEvent<HTMLDivElement>) => {
      if (
        event.button !== 0 ||
        !isExistingHighlightNativeStart(
          event.target,
          event.clientX,
          event.clientY
        )
      )
        return
      if (event.cancelable) event.preventDefault()
      event.stopPropagation()
    },
    [isExistingHighlightNativeStart]
  )

  const handleViewerPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      lastActiveRangeRef.current = null
      handleHighlightPointerDown(event)
      handleTouchPointerDown(event)
    },
    [handleHighlightPointerDown, handleTouchPointerDown]
  )

  const handleViewerPointerMove = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      handleHighlightPointerMove(event)
      handleTouchPointerMove(event)
    },
    [handleHighlightPointerMove, handleTouchPointerMove]
  )

  const handleViewerPointerUp = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      completeHighlightPointerUp(
        event,
        handleHighlightPointerUp,
        handleTouchPointerUp
      )
    },
    [handleHighlightPointerUp, handleTouchPointerUp]
  )

  const handleViewerPointerCancel = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      handleHighlightPointerCancel(event)
      handleTouchPointerCancel()
    },
    [handleHighlightPointerCancel, handleTouchPointerCancel]
  )

  const handleCommentHighlight = useCallback(() => {
    if (!selectedHighlight || !onCommentHighlight || commentingRangeId) return

    const highlight = selectedHighlight
    setCommentingRangeId(highlight.id)
    onCommentHighlight(highlight).then(
      () => {
        if (runtimeLinkedDataRef.current.selectedRangeId === highlight.id) {
          handlePageLinkedSelectRange(null)
        }
        setCommentingRangeId(null)
      },
      () => {
        setCommentingRangeId(null)
      }
    )
  }, [
    commentingRangeId,
    handlePageLinkedSelectRange,
    onCommentHighlight,
    selectedHighlight
  ])

  let resolvedHighlightPopover: ReactNode
  if (typeof highlightPopover === 'function') {
    resolvedHighlightPopover = selectedHighlight
      ? highlightPopover(selectedHighlight)
      : selectionPopover
  } else {
    resolvedHighlightPopover = highlightPopover ?? selectionPopover
  }
  const existingHighlightPopover =
    selectedHighlight && onCommentHighlight ? (
      <div className='hamster-reader__highlight-popover'>
        {resolvedHighlightPopover}
        <Button
          size='small'
          type='button'
          className='hamster-reader__highlight-comment-button'
          disabled={commentingRangeId !== null}
          onClick={handleCommentHighlight}
        >
          评论
        </Button>
      </div>
    ) : (
      resolvedHighlightPopover
    )

  useEffect(() => {
    popoverContainerRef.current = viewerRootElement
    return () => {
      popoverContainerRef.current = null
    }
  }, [viewerRootElement])

  // selectionchange → onTextSelectionChange
  useEffect(() => {
    if (!onTextSelectionChange) return

    const handleSelectionChange = () => {
      const selection =
        viewerRootRef.current?.ownerDocument.defaultView?.getSelection?.() ??
        null
      if (!selection) return

      const detail = getSelectionDetail(selection)
      if (detail) {
        onTextSelectionChange(detail.text, detail)
      }
    }

    globalThis.document.addEventListener(
      'selectionchange',
      handleSelectionChange
    )
    return () => {
      globalThis.document.removeEventListener(
        'selectionchange',
        handleSelectionChange
      )
    }
  }, [onTextSelectionChange, getSelectionDetail])

  // mouseup / touchend → emitSelectionEnd（与 layout 模式一致）
  useEffect(() => {
    const root = viewerRootRef.current
    if (!root) return

    root.addEventListener('mouseup', emitSelectionEnd)
    root.addEventListener('touchend', emitSelectionEnd)

    return () => {
      root.removeEventListener('mouseup', emitSelectionEnd)
      root.removeEventListener('touchend', emitSelectionEnd)
    }
  }, [emitSelectionEnd])

  useEffect(() => {
    isMountedRef.current = true
    return () => {
      isMountedRef.current = false
      cancelRestoreAttempt()
      anchorMeasurementRef.current = null
      clearAllPreloadEnterTimers()
      clearAllUnloadTimers()
      lazyPageQueueRef.current.cancelAll()
    }
  }, [cancelRestoreAttempt, clearAllPreloadEnterTimers, clearAllUnloadTimers])

  useEffect(() => {
    setPdfLoadErrors(new Set())
    setFlowLoadErrors(new Set())
    activeDocumentRef.current = runtimeDocument
    activePageNumbersKeyRef.current = pageNumbersKey
    previousPreloadPageNumbersRef.current = new Set()
    textsByPageNumberRef.current = new Map()
    imagesByPageNumberRef.current = new Map()
    orderedContentByPageNumberRef.current = new Map()
    textElementsRef.current.clear()
    setTextsByPageNumber(new Map())
    setParagraphsByPageNumber(new Map())
    setImagesByPageNumber(new Map())
    setOrderedContentByPageNumber(new Map())
    clearAllPreloadEnterTimers()
    clearAllUnloadTimers()
    lazyPageQueueRef.current.cancelAll()
  }, [
    runtimeDocument,
    pageNumbersKey,
    clearAllPreloadEnterTimers,
    clearAllUnloadTimers
  ])

  useEffect(() => {
    if (!runtimeDocument || preloadPageNumbers.length === 0) {
      return
    }

    const previousPreloadPages = previousPreloadPageNumbersRef.current
    const currentPreloadPages = new Set(preloadPageNumbers)
    const isInitialPreloadSet = previousPreloadPages.size === 0

    currentPreloadPages.forEach((pageNumber) => {
      clearUnloadTimer(pageNumber)
    })

    if (isInitialPreloadSet) {
      lazyPageQueueRef.current.cancelAll()
      lazyPageQueueRef.current.enqueueInitialPages(preloadPageNumbers)
      if (isPdf) lazyPageQueueRef.current.enqueuePage(pdfPagination.pageNumber)
      preloadPageNumbers.forEach((pageNumber) => {
        lazyPageQueueRef.current.enqueuePage(pageNumber)
      })
    } else {
      currentPreloadPages.forEach((pageNumber) => {
        if (!previousPreloadPages.has(pageNumber)) {
          if (isPdf && pageNumber === pdfPagination.pageNumber)
            lazyPageQueueRef.current.enqueuePage(pageNumber)
          else schedulePreloadEnter(pageNumber)
        }
      })
    }

    previousPreloadPages.forEach((pageNumber) => {
      if (currentPreloadPages.has(pageNumber)) {
        return
      }
      cancelPreloadEnter(pageNumber)
      if (!textsByPageNumberRef.current.has(pageNumber)) {
        return
      }
      if (unloadTimersRef.current.has(pageNumber)) {
        return
      }
      const timer = setTimeout(() => {
        unloadTimersRef.current.delete(pageNumber)
        if (
          !isMountedRef.current ||
          activeDocumentRef.current !== runtimeDocument
        ) {
          return
        }
        removeLoadedTextPage(pageNumber)
      }, lazyQueueConfigRef.current.pageUnloadDelayMs)
      unloadTimersRef.current.set(pageNumber, timer)
    })

    previousPreloadPageNumbersRef.current = currentPreloadPages
  }, [
    clearUnloadTimer,
    cancelPreloadEnter,
    removeLoadedTextPage,
    runtimeDocument,
    preloadPageNumbers,
    isPdf,
    pageNumbers,
    pdfPagination.pageNumber,
    schedulePreloadEnter
  ])

  useEffect(() => {
    setTextsByPageNumber((currentTexts) => applyLoadedPageLimit(currentTexts))
  }, [applyLoadedPageLimit])

  useEffect(() => {
    setParagraphsByPageNumber((currentParagraphs) => {
      const hasEvictedPage = Array.from(currentParagraphs.keys()).some(
        (pageNumber) => !textsByPageNumber.has(pageNumber)
      )
      if (!hasEvictedPage) {
        return currentParagraphs
      }

      return new Map(
        Array.from(currentParagraphs.entries()).filter(([pageNumber]) =>
          textsByPageNumber.has(pageNumber)
        )
      )
    })
  }, [textsByPageNumber])

  useEffect(() => {
    setImagesByPageNumber((currentImages) => {
      const hasEvictedPage = Array.from(currentImages.keys()).some(
        (pageNumber) => !textsByPageNumber.has(pageNumber)
      )
      if (!hasEvictedPage) {
        return currentImages
      }

      return new Map(
        Array.from(currentImages.entries()).filter(([pageNumber]) =>
          textsByPageNumber.has(pageNumber)
        )
      )
    })
  }, [textsByPageNumber])

  useEffect(() => {
    setOrderedContentByPageNumber((currentContent) => {
      const hasEvictedPage = Array.from(currentContent.keys()).some(
        (pageNumber) => !textsByPageNumber.has(pageNumber)
      )
      if (!hasEvictedPage) {
        return currentContent
      }

      return new Map(
        Array.from(currentContent.entries()).filter(([pageNumber]) =>
          textsByPageNumber.has(pageNumber)
        )
      )
    })
  }, [textsByPageNumber])

  // 文档标题用于无障碍标签；缺失时回退到静态文案。
  const title = runtimeDocument?.title
  const textClasses = getTextReadingClasses(isPdf)
  const pageSelectionOptions = getTextPageSelectionOptions(
    isPdf,
    showSelectionMagnifier
  )

  const captureBookmark = () =>
    isPdf ? pdfPagination.capturePosition() : readingProgress.anchor
  const canNavigateBookmark = (bookmark: ReaderBookmark) =>
    isPdf ? pageNumbers.includes(bookmark.pageNumber) : isTextBookmark(bookmark)
  const bookmarkToggleHandler = () => {
    if (!onToggleBookmark) return undefined
    return (bookmark: ReaderBookmark) => {
      if (bookmarks?.includes(bookmark)) onToggleBookmark(bookmark)
      else {
        const current = isPdf ? captureBookmark() : bookmark
        if (current) onToggleBookmark(current)
      }
    }
  }
  return (
    <RangeMagnifierProvider
      rootElement={viewerRootElement}
      source={selectionScope}
      enabled={showSelectionMagnifier}
    >
      <div className={textClasses.shell}>
        {
          <PdfTextReadingControls
            enabled={isPdf}
            page={pdfPagination.pageNumber}
            total={runtimeDocument?.pageNumbers.length ?? 0}
            navigation={pdfPagination.navigation}
            ready={pdfPagination.ready}
            diagnostics={pdfPagination.diagnostics}
            unlocatable={pdfPagination.unlocatable}
            empty={!pageNumbers.length}
            failed={pdfLoadErrors.has(pdfPagination.pageNumber)}
            onRetry={() => {
              setPdfLoadErrors((current) => {
                const next = new Set(current)
                next.delete(pdfPagination.pageNumber)
                return next
              })
              lazyPageQueueRef.current.enqueuePage(pdfPagination.pageNumber)
            }}
          />
        }
        {isPdf && props.chromeVisible && props.onToggleChrome && (
          <ReadingMask dismiss={props.onToggleChrome} />
        )}
        <PageBrowser
          outline={pdfTextOutline}
          isOpen={showPageBrowser}
          pageNumbers={pageNumbers}
          pageSizesByPageNumber={pageSizesByPageNumber}
          baseImagesByPageNumber={EMPTY_TEXT_PAGE_IMAGES}
          onPageVisibilityChange={handleTextPageBrowserVisibilityChange}
          onNavigateToPage={handleReadingProgressSeekPage}
          themeColor={themeColor}
          visiblePageNumbers={visiblePageNumberSet}
          containMarginTop={containMarginTop ?? containMarginY}
          containMarginBottom={containMarginBottom ?? containMarginY}
          ranges={effectiveRanges}
          selectedRangeId={effectiveSelectedRangeId}
          onSelectRange={handlePageLinkedSelectRange}
          onNavigateToRange={scrollToRange}
          onDeleteRange={
            onRemoveRange &&
            ((id) => {
              if (!removeSavedRange(id)) onRemoveRange(id)
            })
          }
          commentCountByRangeId={commentCountByRangeId}
          onOpenHighlightComments={onOpenHighlightComments}
          onDeleteRect={onRemoveRect}
          showPagesTab={false}
          bookmarks={bookmarks}
          currentBookmark={captureBookmark()}
          activeBookmarkKey={getActiveBookmarkKey(
            readingProgress.anchor,
            fallbackBookmarkKey,
            bookmarks
          )}
          onNavigateToBookmark={resolveBookmarkNavigationHandler(
            bookmarks,
            onToggleBookmark,
            scrollToBookmark
          )}
          isBookmarkNavigationEnabled={canNavigateBookmark}
          onToggleBookmark={bookmarkToggleHandler()}
          bookmarkedPageNumbers={bookmarkedPageNumbers}
          onTogglePageBookmark={onTogglePageBookmark}
          onClose={onPageBrowserClose}
        />
        {pageNumbers.length > 0 ? (
          <ReadingProgress
            mode='text'
            pageNumbers={pageNumbers}
            currentPageNumber={
              readingProgress.anchor?.pageNumber ??
              readingProgress.currentPageNumber
            }
            isMoving={isReadingProgressMoving}
            ranges={effectiveRanges}
            highlightColor={highlightColor}
            insetTop={containMarginTop ?? containMarginY}
            insetBottom={containMarginBottom ?? containMarginY}
            onSeekPage={handleReadingProgressSeekPage}
          />
        ) : null}
        <div
          ref={setScrollRootRef}
          role='document'
          aria-busy={
            isPdf
              ? !pdfPagination.ready || pdfPagination.navigation.busy
              : undefined
          }
          className={[
            // 文本模式 viewer 根：scoped class 提供原生滚动 + block 布局
            // （SCSS 中后于 layout 模式定义，覆盖 display:flex / overflow:hidden）
            'hamster-reader__intermediate-text-viewer',
            'hamster-reader__intermediate-text-scroll',
            textClasses.viewport,
            // 添加 layout 模式的 viewer class，使 buildSelectionPayload 的
            // getSelectionViewerRoot 能在文本模式下找到 viewer root — 不影响布局
            // 因为 SCSS .hamster-reader__intermediate-text-viewer / -text-scroll
            // 的 display:block / overflow:auto 在源码顺序上后于该 class，覆盖其
            // display:flex / overflow:hidden
            'hamster-reader__intermediate-document-viewer',
            ...getHighlightDragClassNames(
              suppressNativeSelection,
              highlightDragPointerType,
              managedTextEditing
            ),
            className
          ]
            .filter(Boolean)
            .join(' ')}
          data-testid='intermediate-document-text-viewer'
          data-title={title}
          style={getTextViewportStyle(props, readingViewport)}
          onMouseDownCapture={suppressExistingHighlightMouseDown}
          onPointerDownCapture={handleViewerPointerDown}
          onPointerMoveCapture={handleViewerPointerMove}
          onPointerUpCapture={handleViewerPointerUp}
          onPointerCancelCapture={handleViewerPointerCancel}
          onClickCapture={handleTouchClickCapture}
        >
          {/* 内部 spacer：高度 = 虚拟化器累计总高度（inline），CSS 提供 position:relative */}
          <div
            className='hamster-reader__intermediate-text-spacer'
            style={getTextSpacerStyle(
              isPdf,
              readingViewport.height,
              virtualizer.getTotalSize()
            )}
          >
            {/* 仅渲染虚拟范围内的页面，不渲染任何非可见页占位 DOM */}
            {virtualItems.map((virtualItem) => {
              const pageNumber = pageNumbers[virtualItem.index]
              if (typeof pageNumber !== 'number') {
                return null
              }

              const texts = textsByPageNumber.get(pageNumber)
              const paragraphs = paragraphsByPageNumber.get(pageNumber) ?? []
              const images = imagesByPageNumber.get(pageNumber) ?? []
              const orderedContent = orderedContentByPageNumber.get(pageNumber)
              const pageSelectionId = getRuntimePageSelectionId(pageNumber)
              const isPopoverOwner =
                popoverOwnerRuntimeId === null ||
                popoverOwnerRuntimeId === pageSelectionId
              const showPagePopover = !isPdf && isPopoverOwner
              const emptyPdfPage = emptyPdfText(isPdf, texts)
              const pagePopover = showPagePopover ? (
                <PopoverPortal
                  containerRef={popoverContainerRef}
                  selectionKind='selected'
                  visible={!managedTextEditing}
                  relative={popoverRelative}
                  topInset={containMarginTop ?? containMarginY ?? 0}
                >
                  {existingHighlightPopover}
                </PopoverPortal>
              ) : undefined
              const pageSelectionPopover = showPagePopover ? (
                <PopoverPortal
                  containerRef={popoverContainerRef}
                  selectionKind='active'
                  visible={!managedTextEditing}
                  relative={popoverRelative}
                  topInset={containMarginTop ?? containMarginY ?? 0}
                >
                  {selectionPopover}
                </PopoverPortal>
              ) : undefined
              return (
                <div
                  key={virtualItem.key}
                  ref={isPdf ? undefined : virtualizer.measureElement}
                  data-index={virtualItem.index}
                  data-page-measurable={
                    texts !== undefined &&
                    (texts.length > 0 || images.length > 0)
                  }
                  data-page-number={pageNumber}
                  data-selection-id={pageSelectionId}
                  data-testid={`intermediate-text-page-${pageNumber}`}
                  // SCSS .hamster-reader__intermediate-text-page 提供
                  // position:absolute / top:0 / left:0 / width:100% / padding:5px，
                  // 仅保留动态 transform（由 TanStack Virtual 计算）
                  className={`hamster-reader__intermediate-text-page${
                    !isPdf && virtualItem.index > 0
                      ? ' hamster-reader__intermediate-text-page--following'
                      : ''
                  }`}
                  style={{ transform: `translateY(${virtualItem.start}px)` }}
                >
                  {isPdf ? (
                    <div
                      aria-hidden='true'
                      className='hamster-reader__intermediate-text-page-marker'
                      data-testid={`pdf-text-page-marker-${pageNumber}`}
                    >
                      第 {pageNumber} 页
                    </div>
                  ) : null}
                  {emptyPdfPage ? (
                    <div
                      role='status'
                      className='hamster-reader__pdf-text-empty'
                    >
                      第 {pageNumber} 页没有可提取的文字
                      {props.onRequestLayout && (
                        <Button
                          size='small'
                          type='button'
                          onClick={props.onRequestLayout}
                        >
                          返回 Layout
                        </Button>
                      )}
                    </div>
                  ) : null}
                  {texts && !emptyPdfPage ? (
                    <HamsterSelection
                      selectionId={pageSelectionId}
                      linkedMode
                      linkedData={runtimeLinkedData}
                      onLinkedDataChange={handlePageLinkedDataChange}
                      onLinkedSelect={handleLinkedSelect}
                      onLinkedUpdateRange={handleLinkedUpdateRange}
                      onLinkedSelectRange={handlePageLinkedSelectRange}
                      ranges={EMPTY_SELECTION_RANGES}
                      selectedRangeId={effectiveSelectedRangeId}
                      onSelect={undefined}
                      onSelectRange={undefined}
                      onUpdateRange={undefined}
                      onSelectionStart={selectionStartHandler}
                      onSelectionEnd={selectionEndHandler}
                      onHighlight={undefined}
                      highlightColor={highlightColor}
                      selectionColor={selectionColor}
                      popover={pagePopover}
                      selectionPopover={pageSelectionPopover}
                      overlayRectType={overlayRectType}
                      tool='text'
                      {...pageSelectionOptions}
                      ref={selectionRefForRuntimeId(pageSelectionId)}
                    >
                      <IntermediateDocumentTextPageContent
                        key={virtualItem.key}
                        pageNumber={pageNumber}
                        texts={texts}
                        paragraphs={paragraphs}
                        images={images}
                        orderedContent={orderedContent}
                        isPdf={isPdf}
                        setTextRef={setTextRef}
                        fontScale={fontScale}
                      />
                    </HamsterSelection>
                  ) : (
                    <>Page {pageNumber}</>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      </div>
      {isPdf && !showPageBrowser && (
        <PdfTextSelectionControls
          root={viewerRootElement}
          data={runtimeLinkedData}
          color={highlightColor ?? '#ffc107'}
          popoverRelative={popoverRelative}
          selectionOwner={scopeId}
          topInset={containMarginTop ?? containMarginY ?? 0}
          onEditingChange={(editing) => {
            if (editing) {
              // The dependency keeps its own native draft even after the DOM
              // Selection is cleared. Retire that draft before managed edits;
              // otherwise its linked-data effect writes the old endpoints back
              // over our release commit. Keep the outer managed range intact.
              resettingPdfTextSelectionRef.current = true
              try {
                selectionRefsByRuntimeIdRef.current.forEach((ref) =>
                  ref.clear()
                )
              } finally {
                resettingPdfTextSelectionRef.current = false
              }
            }
            setManagedTextEditing(editing)
          }}
          onDraft={handlePageLinkedDataChange}
          onUpdate={handleManagedPdfTextUpdateRange}
        >
          {selectionGestureActive
            ? null
            : managedTextPopover(
                Boolean(runtimeLinkedData.activeRange),
                selectionPopover,
                existingHighlightPopover
              )}
        </PdfTextSelectionControls>
      )}
    </RangeMagnifierProvider>
  )
}
