import { Button, Icon, Loading } from '@hamster-note/components'
import type { ReaderHighlightDragHandoff } from '../types/highlightDrag'
import type {
  PaneToolbarLayout,
  ToolbarFileNavigationProps
} from '@hamster-note/painting/toolbar'
import { pdfHighlightFill } from '../pdf/pdfSelectionPaint'
import { removeHiddenPageNumbers } from '../pdf/hiddenPages'
import type { HiddenPageEntry } from '../pdf/hiddenPages'
import {
  normalizeBookmark,
  normalizePdfLayoutZoom,
  normalizeTextProgress,
  invalidStoredProgress,
  resolveReadingProgress
} from '../readingProgress'
import {
  AnnotationHistoryContext,
  PdfAnnotationHistoryContext,
  paintingContentKey,
  useAnnotationHistory
} from './Reader/useAnnotationHistory'
import { DrawingInputContext } from '../painting/DrawingInputContext'
import { DrawingDocumentContext } from '../painting/DrawingDocumentContext'
import {
  createPaintingSettings,
  withPaintingColor
} from '../painting/paintingSettings'
import type {
  LayeredEditorTool,
  EditorDocument,
  LayeredToolsSnapshot
} from '@hamster-note/painting/core'
import type { SelectionRange, SelectionRect } from '@hamster-note/selection'
import type {
  IntermediateDocument,
  IntermediateDocumentSerialized,
  IntermediateText
} from '@hamster-note/types'
import {
  type CSSProperties,
  type ReactNode,
  type Ref,
  lazy,
  Suspense,
  useCallback,
  useContext,
  useImperativeHandle,
  useEffect,
  useLayoutEffect,
  useId,
  useMemo,
  useRef,
  useState
} from 'react'
import type { PdfAnnotationHistory } from '../nativePdf/annotationController'

import type {
  ReaderComment,
  ReaderCommentsChangeHandler
} from '../types/comments'
import { getCommentCountByHighlightId } from '../comments'
import {
  CommentSidebar,
  type CommentSidebarTarget
} from './Reader/CommentSidebar'

import type { ReaderFontScale } from '../types/fontScale'
import type { ReaderEngineSource } from '../types/engineSource'
const EMPTY_READER_COMMENTS: readonly ReaderComment[] = []
const EngineDocumentViewer = lazy(() =>
  import('./EngineDocumentViewer').then((module) => ({
    default: module.EngineDocumentViewer
  }))
)
import type {
  ReaderBookmark,
  ReaderData,
  ReaderEdgeCrop,
  ReaderTextAnchor,
  ReaderTextReadingProgress,
  ReaderVirtualPaperState
} from '../types/readerData'
import type {
  ReaderColorOption,
  ReaderRenderMode
} from '../types/readerOptions'
import type {
  ReaderAnnotationHistoryChangeDetail,
  ReaderAnnotationHistoryOptions,
  ReaderAnnotationHistoryStatus,
  ReaderAnnotationHistoryValue,
  ReaderHighlightPopover,
  ReaderLinkedSelectionData,
  ReaderMousePosition,
  ReaderRectanglePopover,
  ReaderSelectionOverlayRectType,
  ReaderSelectionRange,
  ReaderSelectionRectangle,
  ReaderSelectionRef,
  ReaderSelectionTool
} from '../types/selection'
import {
  DefaultHighlightPopover,
  DefaultRectanglePopover,
  DefaultSelectionPopover
} from './DefaultPopover'
import type {
  ReaderExtraOcr,
  ReaderInteractionMode,
  ReaderOcrOptions,
  ReaderPageRange,
  ReaderReadingPositionHandle,
  ReaderSelectedTextSegment,
  ReaderTextSelectionDetail,
  ReaderTouchPanMode
} from './IntermediateDocumentViewer'
import { IntermediateDocumentViewer } from './IntermediateDocumentViewer'
import { IntermediateDocumentTextViewer } from './IntermediateDocumentViewer/IntermediateDocumentTextViewer'
import type { ReaderLayoutZoom } from './IntermediateDocumentViewer/nativeLayoutZoom'
import type { IntermediateDocumentRenderTimingCallback } from './IntermediateDocumentViewer/renderTiming'
import {
  getBookmarkKey,
  getTextAnchorKey,
  isTextBookmark
} from './IntermediateDocumentViewer/textAnchor'
import type {
  ReaderPagePaintingMap,
  ReaderPageRectSelectionMap,
  ReaderPageTextSelectionMap,
  ReaderPageTool
} from './Page'
import { DefaultBottomBar } from './Reader/DefaultBottomBar'
import {
  DEFAULT_BOTTOM_BAR_COLORS,
  getTranslucentColor
} from './Reader/defaultBottomBarConfig'
import { useBottomBarInset } from './Reader/useBottomBarInset'
import { useReadingProgressSaves } from './Reader/useLayoutReadingProgressSave'

export type { ReaderRenderMode } from '../types/readerOptions'

type ReaderDocumentInput =
  | IntermediateDocument
  | IntermediateDocumentSerialized
  | null
  | undefined

type ReaderPositionHandoff<T> = {
  readonly document: ReaderDocumentInput
  readonly replacedValueKey: string
  readonly value: T
}

function resolvePositionHandoff<T>(
  handoff: ReaderPositionHandoff<T> | null,
  document: ReaderDocumentInput,
  persistedValueKey: string,
  persistedValue: T | undefined
): T | undefined {
  return handoff !== null &&
    handoff.document === document &&
    handoff.replacedValueKey === persistedValueKey
    ? handoff.value
    : persistedValue
}

const getReaderTextProgressKey = (
  progress: ReaderTextReadingProgress | undefined
): string =>
  progress?.anchor
    ? getTextAnchorKey(progress.anchor)
    : `${progress?.currentPageNumber ?? ''}:page:${progress?.verticalPercentage ?? 0}`

const getReaderVirtualPaperKey = (
  virtualPaper: ReaderVirtualPaperState | undefined
): string => {
  if (!virtualPaper) return ''
  const anchorKey = virtualPaper.anchor
    ? getTextAnchorKey(virtualPaper.anchor)
    : ''
  return `${virtualPaper.x}:${virtualPaper.y}:${virtualPaper.scale}:${anchorKey}`
}

const getReaderBookmarkKey = (bookmark: ReaderBookmark | undefined): string =>
  bookmark ? getBookmarkKey(bookmark) : ''

const toTextReadingProgress = (
  position: ReaderBookmark
): ReaderTextReadingProgress => ({
  currentPageNumber: position.pageNumber,
  ...(isTextBookmark(position)
    ? { anchor: position }
    : { verticalPercentage: position.verticalPercentage })
})

type BottomBarHistoryContext = {
  readonly status: ReaderAnnotationHistoryStatus
  readonly renderMode: ReaderRenderMode
  readonly hasHistoryChangeHandler: boolean
  readonly hasControlledAnnotations: boolean
  readonly textHistoryEnabled: boolean
}

const resolveBottomBarHistoryStatus = ({
  status,
  renderMode,
  hasHistoryChangeHandler,
  hasControlledAnnotations,
  textHistoryEnabled
}: BottomBarHistoryContext): ReaderAnnotationHistoryStatus => {
  const commandsSupported =
    (renderMode === 'layout' || textHistoryEnabled) &&
    (hasHistoryChangeHandler || !hasControlledAnnotations)

  return {
    ...status,
    canUndo: status.canUndo && commandsSupported,
    canRedo: status.canRedo && commandsSupported
  }
}

export type ReaderProgressHandle = {
  readonly flush: () => Promise<void>
  readonly getData: () => ReaderData | undefined
  readonly getPdfAnnotationHistory?: () => PdfAnnotationHistory
}

export type ReaderProps = ToolbarFileNavigationProps & {
  /** Pane-local toolbar placement; explicit insets replace screen env insets. */
  layout?: PaneToolbarLayout
  /** Fired after engine layout and initial position restoration, including PDF text font/column layout. */
  onEngineReady?: () => void
  onEngineError?: (error: Error) => void
  /** Registers asynchronous engine cleanup with a container's release barrier. */
  onEngineDisposal?: (completion: Promise<void>) => void
  onReadingChromeVisibilityChange?: (visible: boolean, overlay: boolean) => void
  onPageBrowserOpenChange?: (open: boolean) => void
  /** 重新采集稳定进度并冲刷 Reader 保存队列；宿主仍须等待实际持久化确认。 */
  progressRef?: Ref<ReaderProgressHandle>
  document?: IntermediateDocument | IntermediateDocumentSerialized | null
  /** Native EPUB/PDF bytes can render without document; provide the compatibility index for derived PDF text mode. */
  engineSource?: ReaderEngineSource
  /** 宿主提供的受控加载进度；传入时在 Reader 容器内显示并暂时隐藏上传区。 */
  loadingProgress?: ReaderLoadingProgress | null
  /** 可持久化阅读数据的统一入口；其中字段优先于对应的旧版扁平 props。 */
  data?: ReaderData
  /** 阅读数据变化回调；回传带顶部文字锚点的阅读位置和精确书签。 */
  onDataChange?: (nextData: ReaderData) => void
  /** 边缘裁切编辑模式开关；开启后页面以未裁剪尺寸显示并展示可拖拽虚线。 */
  edgeCropEditing?: boolean
  /**
   * 用户点击"应用裁切"时触发。
   * pageNumber 为 null 表示应用到所有页面（更新 edgeCrop.all），
   * 非 null 表示仅应用到该页（更新 edgeCrop.pages[page-N]）。
   */
  onEdgeCropApply?: (pageNumber: number | null, crop: ReaderEdgeCrop) => void
  className?: string
  emptyText?: string
  onFileUpload?: (file: File) => void
  overscanPages?: number
  pageRange?: ReaderPageRange
  ocr?: boolean | ReaderOcrOptions
  /** OCR 开关变化回调；未传入 ocr 时 Reader 同时更新内部开关。 */
  onOcrChange?: (enabled: boolean) => void
  /** 自定义 OCR 实现；接收页面原尺寸 base64 图片并返回 IntermediatePage。 */
  extraOCR?: ReaderExtraOcr
  onOcrError?: (error: unknown, detail: { pageNumber: number }) => void
  /**
   * 受控 OCR 文本数据（pageNumber -> 文本列表，1-based）。
   * 已有数据的页不会重复发起 OCR；手动模式（ocr.pages）下仅展示列表内的页。
   */
  ocrTexts?: Readonly<Record<number, readonly IntermediateText[]>>
  /** 单页 OCR 完成回调，输出识别结果供宿主持久化 / 受控回传。 */
  onOcrTextsChange?: (pageNumber: number, texts: IntermediateText[]) => void
  /**
   * OCR 开发调试模式：开启后 OCR 文本以黑色 50% 透明度显示并加红色外框，
   * 便于核对识别位置与内容。仅影响渲染，不影响存储/回传的文本数据。
   */
  ocrDebug?: boolean
  renderMode?: ReaderRenderMode
  /**
   * 是否启用暗色阅读主题。
   * 未传时正文保持亮色，内置工具栏与 Popover 保留升级前的主题行为。
   */
  darkMode?: boolean
  /** 渲染模式变化回调；未受控时 Reader 同时更新内部模式。 */
  onRenderModeChange?: (mode: ReaderRenderMode) => void
  /** 当前文档是否为 EPUB；EPUB 的 Layout 高亮矩形只实时计算，不写入持久化数据。 */
  isEpub?: boolean
  /** 当前文档是否为 PDF；Text 模式会据此按文字 box 重建行与段落。 */
  isPdf?: boolean
  /** 可重排文档字号倍率；提供时按 `(原字号 / 16) * 倍率` rem 渲染。 */
  fontScale?: ReaderFontScale
  /** 字号倍率变化回调。仅在提供 fontScale、启用字号菜单时触发。 */
  onFontScaleChange?: (scale: ReaderFontScale) => void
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
  interactionMode?: ReaderInteractionMode
  touchPanMode?: ReaderTouchPanMode
  /** 触摸平移模式变化回调；未受控时 Reader 同时更新内部模式。 */
  onTouchPanModeChange?: (mode: ReaderTouchPanMode) => void
  /** 是否用 VirtualPaper 渲染版面模式；默认开启以保持库级兼容。 */
  useVirtualPaper?: boolean
  scale?: number
  defaultScale?: number
  onScaleChange?: (
    scale: number,
    detail: {
      source: 'wheel' | 'pinch'
      focalPoint?: { x: number; y: number }
    }
  ) => void
  minScale?: number
  maxScale?: number
  maxLoadedPages?: number
  ranges?: ReaderSelectionRange[]
  defaultRanges?: ReaderSelectionRange[]
  selectedRangeId?: string | null
  defaultSelectedRangeId?: string | null
  onSelect?: (range: ReaderSelectionRange) => void
  onLinkedDataChange?: (next: ReaderLinkedSelectionData) => void
  onLinkedSelect?: (range: ReaderSelectionRange) => void
  onLinkedUpdateRange?: (range: ReaderSelectionRange) => void
  onLinkedSelectRange?: (id: string | null) => void
  onSelectRange?: (id: string | null) => void
  onUpdateRange?: (range: ReaderSelectionRange) => void
  onSelectionStart?: (
    mousePos: ReaderMousePosition,
    selection: Selection
  ) => void
  onSelectionEnd?: (mousePos: ReaderMousePosition, selection: Selection) => void
  onHighlight?: (range: ReaderSelectionRange) => void
  /** 鼠标拖动高亮或触摸长按高亮进入拖动状态时触发，每次手势仅触发一次。 */
  highlightDragHandoff?: ReaderHighlightDragHandoff
  onDragHighlight?: (highlight: ReaderSelectionRange) => void
  /** 删除指定 range 的回调（供默认 highlightPopover 的删除按钮使用） */
  onRemoveRange?: (id: string) => void
  /** 全局高亮颜色变更回调（供默认 popover 的颜色选择器使用） */
  onHighlightColorChange?: (color: string) => void
  highlightColor?: string
  /** PDF preview uses the current toolbar highlightColor; other formats may override it here. */
  selectionColor?: string
  /** 是否启用 Selection 内置的选区端点放大镜，默认 true。 */
  showSelectionMagnifier?: boolean
  selectionPopover?: ReactNode
  highlightPopover?: ReaderHighlightPopover
  onCommentHighlight?: (
    highlight: ReaderSelectionRange
  ) => Promise<ReaderSelectionRange>
  onCommentRect?: (
    rectangle: ReaderSelectionRectangle
  ) => Promise<ReaderSelectionRectangle>
  autoHighlight?: boolean
  selectionRef?: Ref<ReaderSelectionRef>
  overlayRectType?: ReaderSelectionOverlayRectType
  tool?: ReaderSelectionTool
  rects?: ReaderSelectionRectangle[]
  selectedRectId?: string | null
  rectPopover?: ReaderRectanglePopover
  onCreateRect?: (rect: ReaderSelectionRectangle) => void
  onSelectRect?: (id: string | null) => void
  onUpdateRect?: (rect: ReaderSelectionRectangle) => void
  /** 删除指定矩形的回调（供默认 rectPopover 的删除按钮使用） */
  onRemoveRect?: (id: string) => void
  annotationHistory?: boolean | ReaderAnnotationHistoryOptions
  onAnnotationHistoryChange?: (
    next: ReaderAnnotationHistoryValue,
    detail: ReaderAnnotationHistoryChangeDetail
  ) => void
  initialLoadedPages?: number
  pageLoadConcurrency?: number
  pageLoadEnterDelayMs?: number
  /** 当前可见页前后预加载的页数，默认前后各 3 页。 */
  pagePreloadRadius?: number
  pageUnloadDelayMs?: number
  onIntermediateDocumentRenderTiming?: IntermediateDocumentRenderTimingCallback
  containMarginX?: number
  containMarginTop?: number
  containMarginBottom?: number
  /** @deprecated Use `containMarginTop` and `containMarginBottom`. */
  containMarginY?: number
  /** 是否显示页面浏览侧栏，布局与文本模式均支持，默认 false。 */
  showPageBrowser?: boolean
  /** 页面浏览侧栏被左滑关闭时触发。 */
  onPageBrowserClose?: () => void
  /** 主题色（CSS color），用于 page-browser 选中项的 outline。默认 '#2563eb'。 */
  themeColor?: string
  /** 每个 rangeId 对应的评论数量，传入 page-browser 高亮列表展示评论计数徽章。 */
  commentCountByRangeId?: Readonly<Record<string, number>>
  /** 每个 rectId 对应的评论数量，传入 page-browser 高亮列表展示评论计数徽章。 */
  commentCountByRectId?: Readonly<Record<string, number>>
  /** 受控评论数据；Reader 不内部修改，由 onCommentsChange 通知宿主更新。 */
  comments?: readonly ReaderComment[]
  /** 评论数据变更回调（库本身不修改评论；为宿主层预留的统一变更通道）。 */
  onCommentsChange?: ReaderCommentsChangeHandler
  /** Optional host error displayed in the comment sidebar, such as a failed load. */
  commentsError?: string
  /** 由宿主控制的精确文字书签。 */
  bookmarks?: readonly ReaderBookmark[]
  /** 添加或删除指定文字锚点书签。 */
  onToggleBookmark?: (bookmark: ReaderBookmark) => void
  /** @deprecated Use `bookmarks`. */
  bookmarkedPageNumbers?: readonly number[]
  /** @deprecated Use `onToggleBookmark`. */
  onTogglePageBookmark?: (pageNumber: number) => void
  onPageLoadStatusChange?: (loadedPageNumbers: number[]) => void
  selectedTool?: ReaderPageTool
  /** 页面工具变化回调；未受控时 Reader 同时更新内部工具。 */
  onSelectedToolChange?: (tool: ReaderPageTool) => void
  paintingTool?: LayeredEditorTool
  /** PaintingBoard 工具变化回调；未受控时 Reader 同时更新内部工具。 */
  onPaintingToolChange?: (tool: LayeredEditorTool) => void
  /** 绘制图形的描边颜色，默认取初始 colors 首项（缺省为 '#7d9ec0'）。 */
  drawingStrokeColor?: string
  colors?: readonly ReaderColorOption[]
  /** 绘图颜色变化回调；未受控时 Reader 同时更新内部颜色。 */
  onDrawingStrokeColorChange?: (color: string) => void
  pagePaintings?: ReaderPagePaintingMap
  defaultPagePaintings?: ReaderPagePaintingMap
  /** @deprecated Use the linked `ranges` API. */
  pageTextSelections?: ReaderPageTextSelectionMap
  /** @deprecated Use `defaultRanges`. */
  defaultPageTextSelections?: ReaderPageTextSelectionMap
  /** @deprecated Use the page-scoped `rects` API. */
  pageRectSelections?: ReaderPageRectSelectionMap
  /** @deprecated Initialize `rects` in the host. */
  defaultPageRectSelections?: ReaderPageRectSelectionMap
  onPagePaintingChange?: (
    pageId: string,
    nextValue: EditorDocument,
    nextPaintings: ReaderPagePaintingMap
  ) => void
  onPagePaintingsChange?: (nextPaintings: ReaderPagePaintingMap) => void
  /** @deprecated Use `onSelect` and `onUpdateRange`. */
  onPageTextSelectionsChange?: (
    pageId: string,
    nextSelections: readonly SelectionRange[],
    nextPageSelections: ReaderPageTextSelectionMap
  ) => void
  /** @deprecated Use `onCreateRect` and `onUpdateRect`. */
  onPageRectSelectionsChange?: (
    pageId: string,
    nextSelections: readonly SelectionRect[],
    nextPageSelections: ReaderPageRectSelectionMap
  ) => void
  /** Popover 使用相对定位（absolute）相对于容器，而非 fixed 相对于 window */
  popoverRelative?: boolean
  /**
   * 自定义底部栏；省略时使用内置底部栏，显式传 null 时关闭底部栏。
   * Reader 仅自动避让内置底部栏；自定义悬浮栏的遮挡应由宿主计入 containMarginBottom。
   */
  bottomBar?: ReactNode
  /** 是否挂载内置底栏的文件菜单，默认 true；不影响自定义 bottomBar 或文件导航数据。 */
  showFileSwitcher?: boolean
  /** 边缘裁切编辑状态变化回调；未受控时 Reader 同时更新内部状态。 */
  onEdgeCropEditingChange?: (editing: boolean) => void
}

export type ReaderLoadingProgress = {
  readonly label: string
  readonly current: number
  readonly total: number
}

export const SUPPORTED_UPLOAD_ACCEPT =
  '.pdf,application/pdf,.txt,text/plain,.docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document,.md,.markdown,text/markdown,text/x-markdown,.png,.jpg,.jpeg,.gif,.webp,.bmp,.svg,image/png,image/jpeg,image/gif,image/webp,image/bmp,image/svg+xml'

export const SUPPORTED_UPLOAD_COPY = 'PDF, TXT, DOCX, Markdown, and image'

const documentHasPages = (
  document:
    | IntermediateDocument
    | IntermediateDocumentSerialized
    | null
    | undefined
) => {
  if (!document) {
    return false
  }

  // Runtime .pages is a loading getter, not metadata. Check pageCount first
  // so mounting Reader does not extract and cache the entire document.
  if ('pageCount' in document) return document.pageCount > 0
  return document.pages.length > 0
}

interface UploadedFile {
  name: string
  size: number
  type: string
}

function getLinkedRanges(
  selectionsByPage: ReaderPageTextSelectionMap
): ReaderSelectionRange[] {
  return Object.entries(selectionsByPage).flatMap(([pageId, selections]) =>
    selections.map((selection) => ({
      id: selection.id,
      text: selection.text,
      start: { selectionId: pageId, offset: selection.start },
      end: { selectionId: pageId, offset: selection.end },
      createdAt: selection.createdAt,
      overlayRectType: selection.overlayRectType,
      rectsBySelectionId: { [pageId]: [...(selection.rects ?? [])] },
      markerStyle: selection.markerStyle,
      selectionStyle: selection.selectionStyle
    }))
  )
}

function getPageTextSelection(range: ReaderSelectionRange): SelectionRange {
  const pageId = range.start.selectionId
  return {
    id: range.id,
    text: range.text,
    start: range.start.offset,
    end: range.end.offset,
    createdAt: range.createdAt,
    overlayRectType: range.overlayRectType,
    rects: [...(range.rectsBySelectionId[pageId] ?? [])],
    markerStyle: range.markerStyle,
    selectionStyle: range.selectionStyle
  }
}

function getPageRects(
  selectionsByPage: ReaderPageRectSelectionMap
): ReaderSelectionRectangle[] {
  return Object.entries(selectionsByPage).flatMap(([pageId, selections]) =>
    selections.map((selection) => ({ ...selection, selectionId: pageId }))
  )
}

function resolveSelectionRanges(
  dataRanges: ReaderSelectionRange[] | undefined,
  ranges: ReaderSelectionRange[] | undefined,
  selectionsByPage: ReaderPageTextSelectionMap
): ReaderSelectionRange[] | undefined {
  return (
    dataRanges ??
    ranges ??
    (Object.keys(selectionsByPage).length > 0
      ? getLinkedRanges(selectionsByPage)
      : undefined)
  )
}

function resolveSelectionRectangles(
  dataRects: ReaderSelectionRectangle[] | undefined,
  rects: ReaderSelectionRectangle[] | undefined,
  selectionsByPage: ReaderPageRectSelectionMap
): ReaderSelectionRectangle[] | undefined {
  return (
    dataRects ??
    rects ??
    (Object.keys(selectionsByPage).length > 0
      ? getPageRects(selectionsByPage)
      : undefined)
  )
}

function hasDefinedValue(values: readonly unknown[]): boolean {
  return values.some((value) => value !== undefined)
}

function normalizeAnnotationHistoryOptions(
  annotationHistory: boolean | ReaderAnnotationHistoryOptions | undefined
): ReaderAnnotationHistoryOptions {
  if (annotationHistory === true) {
    return { enabled: true }
  }

  if (annotationHistory === false || annotationHistory === undefined) {
    return { enabled: false }
  }

  return {
    enabled: annotationHistory.enabled ?? true,
    resetKey: annotationHistory.resetKey
  }
}

interface ResolvedVerticalMargins {
  readonly top: number | undefined
  readonly bottom: number | undefined
  readonly legacy: number | undefined
}

interface BookmarkCapabilities {
  readonly usesPreciseBookmarks: boolean
  readonly canTogglePreciseBookmarks: boolean
}

function resolveBookmarkCapabilities({
  bookmarks,
  bookmarkedPageNumbers,
  hasPreciseToggle,
  hasPageToggle,
  hasDataChange
}: {
  readonly bookmarks: readonly ReaderBookmark[] | undefined
  readonly bookmarkedPageNumbers: readonly number[] | undefined
  readonly hasPreciseToggle: boolean
  readonly hasPageToggle: boolean
  readonly hasDataChange: boolean
}): BookmarkCapabilities {
  return {
    usesPreciseBookmarks:
      bookmarks !== undefined ||
      hasPreciseToggle ||
      (hasDataChange && bookmarkedPageNumbers === undefined && !hasPageToggle),
    canTogglePreciseBookmarks: hasPreciseToggle || hasDataChange
  }
}

function whenEnabled<Value>(enabled: boolean, value: Value): Value | undefined {
  return enabled ? value : undefined
}

function withSavedPdfZoom(position: ReaderBookmark, saved: unknown) {
  const pdfZoom = normalizePdfLayoutZoom(saved)
  return pdfZoom ? { ...position, pdfZoom } : position
}

function useReaderLayoutZoom(pdfSource: ReaderEngineSource | undefined) {
  const [command, setCommand] = useState<{
    source: ReaderEngineSource | undefined
    zoom: ReaderLayoutZoom | undefined
  }>({ source: pdfSource, zoom: undefined })
  if (command.source !== pdfSource)
    setCommand({ source: pdfSource, zoom: undefined })
  const [resolvedLayoutScale, setResolvedLayoutScale] = useState(1)
  const [layoutZoomRevision, setLayoutZoomRevision] = useState(0)
  const handleLayoutZoomChange = useCallback(
    (nextZoom: ReaderLayoutZoom) => {
      setCommand({ source: pdfSource, zoom: nextZoom })
      setLayoutZoomRevision((revision) => revision + 1)
      if (nextZoom !== 'fit-width') setResolvedLayoutScale(nextZoom)
    },
    [pdfSource]
  )
  const clearPdfZoomCommand = useCallback(() => {
    if (pdfSource) setCommand({ source: pdfSource, zoom: undefined })
  }, [pdfSource])

  const activeZoom = command.source === pdfSource ? command.zoom : undefined
  return {
    layoutZoom: pdfSource ? activeZoom : (activeZoom ?? 'fit-width'),
    layoutZoomRevision,
    resolvedLayoutScale,
    setResolvedLayoutScale,
    handleLayoutZoomChange,
    clearPdfZoomCommand
  }
}

function resolveBottomBarLayoutZoom(
  renderMode: ReaderRenderMode,
  useVirtualPaper: boolean,
  layoutZoom: number | 'fit-width'
): number | 'fit-width' | undefined {
  return renderMode === 'layout' && !useVirtualPaper ? layoutZoom : undefined
}

function toolbarSpace(layout: PaneToolbarLayout | undefined, inset: number) {
  return layout?.edge === 'top'
    ? { top: inset, bottom: 0 }
    : { top: 0, bottom: inset }
}
function toolbarLayoutStyle(
  layout: PaneToolbarLayout | undefined
): CSSProperties {
  return {
    '--reader-pagination-bottom': `${32 + (layout?.insets.bottom ?? 0)}px`,
    '--reader-toolbar-pagination-bottom': layout
      ? `${88 + layout.insets.bottom}px`
      : 'calc(88px + env(safe-area-inset-bottom, 0px))'
  } as CSSProperties
}

function resolveVerticalMargins(
  containMarginTop: number | undefined,
  containMarginBottom: number | undefined,
  containMarginY: number | undefined,
  bottomBarInset: number,
  mergeInsets = false,
  topBarInset = 0
): ResolvedVerticalMargins {
  if (bottomBarInset === 0 && topBarInset === 0) {
    return {
      top: containMarginTop,
      bottom: containMarginBottom,
      legacy: containMarginY
    }
  }

  return {
    top: Math.max(containMarginTop ?? containMarginY ?? 0, topBarInset),
    bottom: mergeInsets
      ? Math.max(containMarginBottom ?? containMarginY ?? 0, bottomBarInset)
      : (containMarginBottom ?? containMarginY ?? 0) + bottomBarInset,
    legacy: undefined
  }
}

function resolveLoadingProgress(
  progress: ReaderLoadingProgress | null | undefined
): { readonly label: string; readonly percent: number } | null {
  if (!progress) {
    return null
  }

  const ratio = progress.total > 0 ? progress.current / progress.total : 0
  return {
    label: progress.label,
    percent: Math.min(100, Math.max(0, ratio * 100))
  }
}

function viewerForSource(source: ReaderEngineSource | undefined) {
  return source ? EngineDocumentViewer : IntermediateDocumentViewer
}

function resolveHistoryDefaultRanges(
  enabled: boolean | undefined,
  controlled: ReaderSelectionRange[] | undefined,
  present: ReaderSelectionRange[],
  defaults: ReaderSelectionRange[] | undefined
) {
  return enabled && controlled === undefined ? present : defaults
}

type HiddenPagesRestoreUndo = {
  readonly previous: readonly HiddenPageEntry[]
  readonly next: readonly HiddenPageEntry[]
}

function sameHiddenPages(
  left: readonly HiddenPageEntry[],
  right: readonly HiddenPageEntry[]
) {
  return (
    left.length === right.length &&
    left.every((entry, index) => entry === right[index])
  )
}

type PdfRenderModeState = {
  readonly source: ReaderEngineSource | undefined
  readonly document: ReaderDocumentInput
  readonly mode: ReaderRenderMode
}

function resolvePdfRenderMode(
  actual: PdfRenderModeState,
  source: ReaderEngineSource | undefined,
  document: ReaderDocumentInput,
  requestedMode: ReaderRenderMode
) {
  const samePdfModeScope =
    actual.source === source && actual.document === document
  return {
    samePdfModeScope,
    resolvedRenderMode:
      source?.format === 'pdf' && samePdfModeScope ? actual.mode : requestedMode
  }
}

function resolveRawHighlightColor(
  highlightColor: string | undefined,
  internalHighlightColor: string | undefined,
  drawingStrokeColor: string
) {
  return (
    highlightColor ??
    internalHighlightColor ??
    getTranslucentColor(drawingStrokeColor)
  )
}

function readerTapZonesEnabled(
  source: ReaderEngineSource | undefined,
  isPdfDocument: boolean,
  renderMode: ReaderRenderMode
) {
  return source?.format === 'epub' || (isPdfDocument && renderMode === 'text')
}

function isPdfReaderDocument(
  isPdf: boolean | undefined,
  source: ReaderEngineSource | undefined
) {
  return isPdf || source?.format === 'pdf'
}

function readerBottomBarInsetEnabled(
  tapZonesEnabled: boolean,
  hasDocumentPages: boolean,
  bottomBarMissing: boolean
) {
  return !tapZonesEnabled && hasDocumentPages && bottomBarMissing
}

function readerUsesTextView(
  renderMode: ReaderRenderMode,
  source: ReaderEngineSource | undefined
) {
  return renderMode === 'text' && source?.format !== 'epub'
}

function readerHasDocumentPages(
  source: ReaderEngineSource | undefined,
  document: ReaderDocumentInput
) {
  return source !== undefined || documentHasPages(document)
}

function readerToolbarSpace(
  layout: PaneToolbarLayout | undefined,
  inset: number,
  tapZonesEnabled: boolean
) {
  return toolbarSpace(layout, tapZonesEnabled ? 0 : inset)
}

function resolveReaderTopMargin(
  tapZonesEnabled: boolean,
  layout: PaneToolbarLayout | undefined,
  fallback: number | undefined
) {
  return tapZonesEnabled && layout ? layout.insets.top : fallback
}

type ReaderChromeSession = {
  readonly source: ReaderEngineSource | undefined
  readonly document: ReaderDocumentInput
}

function sameReaderChromeSession(
  shown: ReaderChromeSession | null,
  source: ReaderEngineSource | undefined,
  document: ReaderDocumentInput
) {
  return Boolean(
    shown && shown.source === source && shown.document === document
  )
}

function nextReaderChrome(
  shown: ReaderChromeSession | null,
  source: ReaderEngineSource | undefined,
  document: ReaderDocumentInput
) {
  return sameReaderChromeSession(shown, source, document)
    ? null
    : { source, document }
}

function readerChromeVisible(
  enabled: boolean,
  shown: ReaderChromeSession | null,
  source: ReaderEngineSource | undefined,
  document: ReaderDocumentInput
) {
  return !enabled || sameReaderChromeSession(shown, source, document)
}

function resolveOverlayHeaderInset(
  enabled: boolean,
  visible: boolean,
  inset: number | undefined
) {
  return enabled && visible ? inset : undefined
}

function capturePdfModeSwitch(handle: ReaderReadingPositionHandle | null) {
  const result = handle?.captureModeSwitchResult?.()
  if (result) return result
  const position = handle?.captureModeSwitchPosition
    ? handle.captureModeSwitchPosition()
    : handle?.captureReadingPosition?.()
  if (position) return { status: 'ready' as const, position }
  return { status: 'pending' as const }
}

function readingPositionMessage(notice: 'pending' | 'failed') {
  return notice === 'failed'
    ? '阅读位置无法定位，请重试切换。'
    : '正在准备阅读位置，请稍候。'
}

// eslint-disable-next-line sonarjs/cognitive-complexity -- Session wiring stays together; focused unit and browser tests cover the behavior.
export function Reader({
  engineSource,
  document,
  loadingProgress,
  data,
  onDataChange,
  edgeCropEditing,
  onEdgeCropEditingChange,
  onEdgeCropApply,
  className,
  emptyText = 'No document',
  onFileUpload,
  overscanPages,
  pageRange,
  ocr,
  onOcrChange,
  extraOCR,
  onOcrError,
  ocrTexts,
  onOcrTextsChange,
  ocrDebug,
  renderMode,
  darkMode,
  onRenderModeChange,
  isEpub,
  isPdf,
  fontScale,
  onFontScaleChange,
  onTextSelectionChange,
  onTextSelectionEnd,
  onSelectText,
  useVirtualPaper: useVirtualPaperProp = true,
  scale,
  defaultScale,
  onScaleChange,
  minScale,
  maxScale,
  maxLoadedPages,
  interactionMode,
  touchPanMode,
  onTouchPanModeChange,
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
  onSelectionStart,
  onSelectionEnd,
  onHighlight,
  highlightDragHandoff,
  onDragHighlight,
  onRemoveRange,
  onHighlightColorChange,
  highlightColor,
  selectionColor,
  showSelectionMagnifier = true,
  selectionPopover,
  highlightPopover,
  onCommentHighlight,
  onCommentRect,
  autoHighlight,
  selectionRef,
  overlayRectType = 'percent',
  tool,
  rects,
  selectedRectId,
  rectPopover,
  onCreateRect,
  onSelectRect,
  onUpdateRect,
  onRemoveRect,
  annotationHistory,
  onAnnotationHistoryChange,
  initialLoadedPages,
  pageLoadConcurrency,
  pageLoadEnterDelayMs,
  pagePreloadRadius,
  pageUnloadDelayMs,
  onIntermediateDocumentRenderTiming,
  containMarginX,
  containMarginTop,
  containMarginBottom,
  containMarginY,
  showPageBrowser,
  onPageBrowserClose,
  themeColor,
  commentCountByRangeId,
  commentCountByRectId,
  comments,
  onCommentsChange,
  commentsError,
  bookmarks,
  onToggleBookmark,
  bookmarkedPageNumbers,
  onTogglePageBookmark,
  selectedTool,
  onSelectedToolChange,
  paintingTool,
  onPaintingToolChange,
  drawingStrokeColor,
  colors,
  onDrawingStrokeColorChange,
  pagePaintings,
  defaultPagePaintings,
  pageTextSelections,
  defaultPageTextSelections,
  pageRectSelections,
  defaultPageRectSelections,
  onPagePaintingChange,
  onPagePaintingsChange,
  onPageTextSelectionsChange,
  onPageRectSelectionsChange,
  onPageLoadStatusChange,
  popoverRelative,
  bottomBar,
  showFileSwitcher = true,
  progressRef,
  layout,
  files,
  currentFileKey,
  paneId,
  busy,
  onSelectFile,
  onRequestRemove,
  onEngineReady,
  onEngineError,
  onEngineDisposal,
  onReadingChromeVisibilityChange,
  onPageBrowserOpenChange
}: ReaderProps) {
  const [internalPageBrowser, setInternalPageBrowser] = useState(false)
  const pageBrowserOpen = showPageBrowser ?? internalPageBrowser
  const changePageBrowser = (open: boolean) => {
    setInternalPageBrowser(open)
    onPageBrowserOpenChange?.(open)
    if (!open) onPageBrowserClose?.()
  }
  useEffect(() => setInternalPageBrowser(false), [engineSource, document])
  const useVirtualPaper = !engineSource && useVirtualPaperProp
  const LayoutViewer = viewerForSource(engineSource)
  const [isDragging, setIsDragging] = useState(false)
  const [uploadedFile, setUploadedFile] = useState<UploadedFile | null>(null)
  const [internalPagePaintings, setInternalPagePaintings] =
    useState<ReaderPagePaintingMap>(defaultPagePaintings ?? {})
  const [internalPageTextSelections, setInternalPageTextSelections] =
    useState<ReaderPageTextSelectionMap>(defaultPageTextSelections ?? {})
  const [internalPageRectSelections, setInternalPageRectSelections] =
    useState<ReaderPageRectSelectionMap>(defaultPageRectSelections ?? {})
  const [internalRenderMode, setInternalRenderMode] =
    useState<ReaderRenderMode>('layout')
  const [readingPositionNotice, setReadingPositionNotice] = useState<
    'pending' | 'failed' | null
  >(null)
  const [layoutPositionHandoff, setLayoutPositionHandoff] =
    useState<ReaderPositionHandoff<ReaderVirtualPaperState> | null>(null)
  const [nativeLayoutPositionHandoff, setNativeLayoutPositionHandoff] =
    useState<ReaderPositionHandoff<ReaderBookmark> | null>(null)
  const [textPositionHandoff, setTextPositionHandoff] =
    useState<ReaderPositionHandoff<ReaderTextReadingProgress> | null>(null)
  const [internalOcrEnabled, setInternalOcrEnabled] = useState(false)
  const [internalTouchPanMode, setInternalTouchPanMode] =
    useState<ReaderTouchPanMode>('single-finger')
  const {
    layoutZoom,
    layoutZoomRevision,
    resolvedLayoutScale,
    setResolvedLayoutScale,
    handleLayoutZoomChange,
    clearPdfZoomCommand
  } = useReaderLayoutZoom(
    engineSource?.format === 'pdf' ? engineSource : undefined
  )
  const [internalEdgeCropEditing, setInternalEdgeCropEditing] = useState(false)
  const [internalSelectedTool, setInternalSelectedTool] =
    useState<ReaderPageTool>('text-selection')
  const [internalDrawingStrokeColor, setInternalDrawingStrokeColor] = useState(
    () => colors?.[0]?.color ?? DEFAULT_BOTTOM_BAR_COLORS[0].color
  )
  const [internalPaintingSettings, setInternalPaintingSettings] =
    useState<LayeredToolsSnapshot>(() => createPaintingSettings())
  const [internalHighlightColor, setInternalHighlightColor] = useState<string>()
  const [hiddenPagesRestoreUndo, setHiddenPagesRestoreUndo] =
    useState<HiddenPagesRestoreUndo | null>(null)
  const hiddenPagesUndoTimer = useRef<ReturnType<typeof setTimeout> | null>(
    null
  )
  const latestReaderData = useRef(data)
  latestReaderData.current = data
  const clearHiddenPagesRestoreUndo = useCallback(() => {
    if (hiddenPagesUndoTimer.current) clearTimeout(hiddenPagesUndoTimer.current)
    hiddenPagesUndoTimer.current = null
    setHiddenPagesRestoreUndo(null)
  }, [])
  const fileInputRef = useRef<HTMLInputElement>(null)
  const readerRootRef = useRef<HTMLDivElement>(null)
  const defaultBottomBarRef = useRef<HTMLDivElement>(null)
  const defaultSelectionRef = useRef<ReaderSelectionRef>(null)
  const currentTextAnchorRef = useRef<{
    readonly mode: ReaderRenderMode
    readonly document: ReaderDocumentInput
    readonly persistedValueKey: string
    readonly anchor: ReaderTextAnchor | undefined
  } | null>(null)
  const currentReadingPositionRef = useRef<{
    mode: ReaderRenderMode
    document: ReaderDocumentInput
    position: ReaderBookmark | undefined
  } | null>(null)
  const readingPositionHandleRef = useRef<ReaderReadingPositionHandle>(null)
  const currentVirtualPaperStateRef = useRef<{
    readonly document: ReaderDocumentInput
    readonly replacedValueKey: string
    readonly value: ReaderVirtualPaperState
  } | null>(null)
  const progressSaves = useReadingProgressSaves(
    engineSource ?? document,
    data,
    onDataChange
  )
  const scheduleLayoutReadingProgressSave = progressSaves.layout
  const scheduleTextReadingProgressSave = progressSaves.text
  const progressControl = useRef(progressSaves)
  progressControl.current = progressSaves
  const flushProgress = useCallback(async () => {
    const handle = readingPositionHandleRef.current
    const saves = progressControl.current
    await handle?.waitForStable?.()
    if (saves.resetKey !== progressControl.current.resetKey) return
    handle?.captureAndPublish?.()
    saves.flush()
  }, [])
  useEffect(() => {
    const hide = () => {
      if (window.document.visibilityState === 'hidden')
        flushProgress().catch(() => undefined)
    }
    const pagehide = () => {
      flushProgress().catch(() => undefined)
    }
    window.document.addEventListener('visibilitychange', hide)
    window.addEventListener('pagehide', pagehide)
    return () => {
      window.document.removeEventListener('visibilitychange', hide)
      window.removeEventListener('pagehide', pagehide)
    }
  }, [flushProgress])
  const resolvedPagePaintings =
    data?.pagePaintings ?? pagePaintings ?? internalPagePaintings
  const pagePaintingsRef = useRef(resolvedPagePaintings)
  pagePaintingsRef.current = resolvedPagePaintings
  const resolvedPageTextSelections =
    pageTextSelections ?? internalPageTextSelections
  const resolvedPageRectSelections =
    pageRectSelections ?? internalPageRectSelections
  const pageTextSelectionsRef = useRef(resolvedPageTextSelections)
  pageTextSelectionsRef.current = resolvedPageTextSelections
  const pageRectSelectionsRef = useRef(resolvedPageRectSelections)
  pageRectSelectionsRef.current = resolvedPageRectSelections
  const resolvedRanges = resolveSelectionRanges(
    data?.ranges,
    ranges,
    resolvedPageTextSelections
  )
  const resolvedRects = resolveSelectionRectangles(
    data?.rects,
    rects,
    resolvedPageRectSelections
  )
  const normalizedAnnotationHistory =
    normalizeAnnotationHistoryOptions(annotationHistory)
  const pdfHistoryHandoff = useContext(PdfAnnotationHistoryContext)
  const drawingInputs = useMemo(() => new Set<() => void>(), [])
  const cancelDrawingInputs = useCallback(() => {
    for (const cancel of drawingInputs) cancel()
  }, [drawingInputs])
  const applyHistoryPaintings = (next: ReaderAnnotationHistoryValue) => {
    setHistoryStatus(history.getStatus())
    if (next.pagePaintings === undefined) return
    pagePaintingsRef.current = next.pagePaintings
    if (data?.pagePaintings === undefined && pagePaintings === undefined)
      setInternalPagePaintings(next.pagePaintings)
  }
  const history = useAnnotationHistory({
    enabled: normalizedAnnotationHistory.enabled === true,
    initialHistory: pdfHistoryHandoff?.initial,
    initialValue: {
      ranges: resolvedRanges ?? defaultRanges ?? [],
      rects: resolvedRects ?? [],
      selectedRangeId: selectedRangeId ?? defaultSelectedRangeId ?? null,
      selectedRectId: selectedRectId ?? null,
      pagePaintings: resolvedPagePaintings
    },
    onChange: (next, detail) => {
      setHistoryStatus(detail.status)
      onAnnotationHistoryChange?.(next, detail)
    },
    beforeApply: cancelDrawingInputs,
    canApply: (target) =>
      (onAnnotationHistoryChange !== undefined ||
        (resolvedRanges === undefined &&
          resolvedRects === undefined &&
          data?.pagePaintings === undefined &&
          pagePaintings === undefined)) &&
      // The generic viewer retains its existing uncontrolled rectangle restriction.
      (engineSource !== undefined ||
        resolvedRects !== undefined ||
        target.rects.length === 0),
    onApply: applyHistoryPaintings
  })
  useImperativeHandle(
    progressRef,
    () => ({
      flush: flushProgress,
      getData: () => progressControl.current.getData(),
      getPdfAnnotationHistory: pdfHistoryHandoff
        ? history.getHistory
        : undefined
    }),
    [flushProgress, history, pdfHistoryHandoff]
  )
  const [historyStatus, setHistoryStatus] = useState(history.getStatus())
  useEffect(() => {
    setHistoryStatus((current) => ({
      ...current,
      enabled: normalizedAnnotationHistory.enabled ?? false
    }))
  }, [normalizedAnnotationHistory.enabled])
  const historyIdentity = useRef({
    enabled: normalizedAnnotationHistory.enabled,
    document,
    engineSource,
    resetKey: normalizedAnnotationHistory.resetKey
  })
  const externalHistoryKey = JSON.stringify({
    ranges: resolvedRanges,
    rects: resolvedRects,
    pagePaintings: resolvedPagePaintings
  })
  const lastHistoryInput = useRef(externalHistoryKey)
  useLayoutEffect(() => {
    const fileChanged =
      historyIdentity.current.document !== document ||
      historyIdentity.current.engineSource !== engineSource
    const identityChanged =
      historyIdentity.current.enabled !== normalizedAnnotationHistory.enabled ||
      fileChanged ||
      historyIdentity.current.resetKey !== normalizedAnnotationHistory.resetKey
    historyIdentity.current = {
      enabled: normalizedAnnotationHistory.enabled,
      document,
      engineSource,
      resetKey: normalizedAnnotationHistory.resetKey
    }
    if (!identityChanged && lastHistoryInput.current === externalHistoryKey)
      return
    lastHistoryInput.current = externalHistoryKey
    const current = history.getPresent()
    const next = {
      ...current,
      ranges:
        resolvedRanges ??
        (fileChanged ? (defaultRanges ?? []) : current.ranges),
      rects: resolvedRects ?? (fileChanged ? [] : current.rects),
      selectedRangeId:
        selectedRangeId ??
        (fileChanged
          ? (defaultSelectedRangeId ?? null)
          : current.selectedRangeId),
      selectedRectId:
        selectedRectId ?? (fileChanged ? null : current.selectedRectId),
      pagePaintings: fileChanged
        ? (data?.pagePaintings ?? pagePaintings ?? defaultPagePaintings ?? {})
        : resolvedPagePaintings
    }
    if (
      fileChanged &&
      data?.pagePaintings === undefined &&
      pagePaintings === undefined
    ) {
      pagePaintingsRef.current = next.pagePaintings
      setInternalPagePaintings(next.pagePaintings)
    }
    const sameContent =
      JSON.stringify(current.ranges) === JSON.stringify(next.ranges) &&
      JSON.stringify(current.rects) === JSON.stringify(next.rects) &&
      paintingContentKey(current.pagePaintings) ===
        paintingContentKey(next.pagePaintings)
    if (identityChanged) {
      cancelDrawingInputs()
      history.reset(next, 'reset')
    } else if (!sameContent) {
      // 宿主回传的受控快照可能经过持久化规范化（键顺序、默认字段），
      // 只要还是同一份文档就只同步当前值，保留 undo/redo 栈。
      history.syncSilent(next)
    }
  }, [
    document,
    engineSource,
    normalizedAnnotationHistory.resetKey,
    normalizedAnnotationHistory.enabled,
    data?.pagePaintings,
    pagePaintings,
    defaultPagePaintings,
    externalHistoryKey,
    history,
    cancelDrawingInputs,
    resolvedRanges,
    resolvedRects,
    resolvedPagePaintings,
    defaultRanges,
    selectedRangeId,
    defaultSelectedRangeId,
    selectedRectId
  ])
  const historyDefaultRanges = resolveHistoryDefaultRanges(
    normalizedAnnotationHistory.enabled,
    resolvedRanges,
    history.getPresent().ranges,
    defaultRanges
  )
  const requestedRenderMode =
    data?.renderMode ?? renderMode ?? internalRenderMode
  // Keep the source mounted until it can hand off a ready position, including
  // requests arriving through controlled props rather than the toolbar.
  const [pdfMode, setPdfMode] = useState(() => ({
    source: engineSource,
    document,
    mode: requestedRenderMode
  }))
  const { samePdfModeScope, resolvedRenderMode } = resolvePdfRenderMode(
    pdfMode,
    engineSource,
    document,
    requestedRenderMode
  )
  const pendingModeRequest = useRef<{
    mode: ReaderRenderMode
    external: boolean
  } | null>(null)
  const previousRenderModeRef = useRef(resolvedRenderMode)
  const completedModeHandoffRef = useRef<{
    readonly sourceMode: ReaderRenderMode
    readonly nextMode: ReaderRenderMode
  } | null>(null)
  const resolvedTextReadingProgress = resolvePositionHandoff(
    textPositionHandoff,
    document,
    getReaderTextProgressKey(data?.textReadingProgress),
    normalizeTextProgress(data?.textReadingProgress)
  )
  const resolvedVirtualPaperState = resolvePositionHandoff(
    layoutPositionHandoff,
    document,
    getReaderVirtualPaperKey(data?.virtualPaper),
    data?.virtualPaper
  )
  const resolvedLayoutReadingProgress = resolvePositionHandoff(
    nativeLayoutPositionHandoff,
    document,
    getReaderBookmarkKey(data?.layoutReadingProgress),
    normalizeBookmark(data?.layoutReadingProgress)
  )
  const resolvedOcr = ocr ?? internalOcrEnabled
  const resolvedOcrEnabled =
    resolvedOcr === true ||
    (typeof resolvedOcr === 'object' && resolvedOcr.enabled === true)
  const resolvedTouchPanMode = touchPanMode ?? internalTouchPanMode
  const resolvedEdgeCropEditing = edgeCropEditing ?? internalEdgeCropEditing
  useEffect(() => {
    clearHiddenPagesRestoreUndo()
  }, [engineSource, document, clearHiddenPagesRestoreUndo])
  useEffect(() => {
    if (!resolvedEdgeCropEditing) clearHiddenPagesRestoreUndo()
  }, [resolvedEdgeCropEditing, clearHiddenPagesRestoreUndo])
  useEffect(() => {
    if (!hiddenPagesRestoreUndo) return
    const actual = data?.hiddenPages ?? []
    if (
      !sameHiddenPages(actual, hiddenPagesRestoreUndo.previous) &&
      !sameHiddenPages(actual, hiddenPagesRestoreUndo.next)
    )
      clearHiddenPagesRestoreUndo()
  }, [data?.hiddenPages, hiddenPagesRestoreUndo, clearHiddenPagesRestoreUndo])
  useEffect(
    () => () => {
      if (hiddenPagesUndoTimer.current)
        clearTimeout(hiddenPagesUndoTimer.current)
    },
    []
  )
  const resolvedSelectedTool =
    data?.selectedTool ?? selectedTool ?? internalSelectedTool
  const resolvedDrawingStrokeColor =
    drawingStrokeColor ?? internalDrawingStrokeColor
  const resolvedPaintingTool =
    paintingTool ?? internalPaintingSettings.activeTool
  const resolvedPaintingSettings = useMemo<LayeredToolsSnapshot>(
    () =>
      withPaintingColor(
        internalPaintingSettings,
        resolvedDrawingStrokeColor,
        resolvedPaintingTool
      ),
    [internalPaintingSettings, resolvedDrawingStrokeColor, resolvedPaintingTool]
  )
  // 未主动选高亮色时跟随当前描边色；Text 底栏也使用该解析结果判定选中态。
  const rawHighlightColor = resolveRawHighlightColor(
    highlightColor,
    internalHighlightColor,
    resolvedDrawingStrokeColor
  )
  const isPdfDocument = isPdfReaderDocument(isPdf, engineSource)
  const tapZonesEnabled = readerTapZonesEnabled(
    engineSource,
    isPdfDocument,
    resolvedRenderMode
  )
  const [shownChrome, setShownChrome] = useState<{
    source: typeof engineSource
    document: typeof document
  } | null>(null)
  const chromeVisible = readerChromeVisible(
    tapZonesEnabled,
    shownChrome,
    engineSource,
    document
  )
  useLayoutEffect(() => {
    setShownChrome(null)
  }, [tapZonesEnabled, engineSource, document])
  useLayoutEffect(() => {
    onReadingChromeVisibilityChange?.(chromeVisible, tapZonesEnabled)
  }, [chromeVisible, tapZonesEnabled, onReadingChromeVisibilityChange])
  const toggleChrome = () => {
    setShownChrome((previous) =>
      nextReaderChrome(previous, engineSource, document)
    )
  }
  const overlayHeaderInset = resolveOverlayHeaderInset(
    tapZonesEnabled,
    chromeVisible,
    layout?.headerContentInset
  )
  const resolvedHighlightColor = pdfHighlightFill(
    rawHighlightColor,
    isPdfDocument
  )
  const resolvedSelectionColor =
    whenEnabled(isPdfDocument, resolvedHighlightColor) ?? selectionColor
  const hasDocumentPages = readerHasDocumentPages(engineSource, document)
  const bottomBarInset = useBottomBarInset({
    rootRef: readerRootRef,
    bottomBarRef: defaultBottomBarRef,
    // Changing mode can replace the toolbar host (the pagination wrapper).
    // Reconnect the observer instead of measuring the detached Layout toolbar.
    layoutKey: `${resolvedSelectedTool}:${resolvedRenderMode}:${JSON.stringify(layout)}`,
    edge: layout?.edge,
    enabled: readerBottomBarInsetEnabled(
      tapZonesEnabled,
      hasDocumentPages,
      bottomBar === undefined
    )
  })
  const occupied = readerToolbarSpace(layout, bottomBarInset, tapZonesEnabled)
  const overlayBottomToolbar =
    bottomBar === undefined && tapZonesEnabled && layout?.edge !== 'top'
      ? 64 + (layout?.insets.bottom ?? 0)
      : 0
  const commentBottomInset = chromeVisible
    ? Math.max(occupied.bottom, overlayBottomToolbar)
    : 0
  const resolvedVerticalMargins = resolveVerticalMargins(
    resolveReaderTopMargin(tapZonesEnabled, layout, containMarginTop),
    containMarginBottom,
    containMarginY,
    occupied.bottom,
    isPdfDocument,
    occupied.top
  )
  const bottomBarHistoryStatus = resolveBottomBarHistoryStatus({
    status: historyStatus,
    renderMode: resolvedRenderMode,
    textHistoryEnabled: pdfHistoryHandoff !== null,
    hasHistoryChangeHandler: onAnnotationHistoryChange !== undefined,
    hasControlledAnnotations: [
      resolvedRanges,
      resolvedRects,
      data?.pagePaintings ?? pagePaintings
    ].some((value) => value !== undefined)
  })
  const resolvedSelectionTool =
    tool ?? (resolvedSelectedTool === 'rect-selection' ? 'rect' : 'text')
  const resolvedBookmarkedPageNumbers =
    data?.bookmarkedPageNumbers ?? bookmarkedPageNumbers
  const resolvedBookmarks = data?.bookmarks ?? bookmarks
  const { usesPreciseBookmarks, canTogglePreciseBookmarks } =
    resolveBookmarkCapabilities({
      bookmarks: resolvedBookmarks,
      bookmarkedPageNumbers: resolvedBookmarkedPageNumbers,
      hasPreciseToggle: onToggleBookmark !== undefined,
      hasPageToggle: onTogglePageBookmark !== undefined,
      hasDataChange: onDataChange !== undefined
    })
  const usesPageTextSelectionCompatibility = hasDefinedValue([
    pageTextSelections,
    defaultPageTextSelections,
    onPageTextSelectionsChange
  ])
  const usesPageRectSelectionCompatibility = hasDefinedValue([
    pageRectSelections,
    defaultPageRectSelections,
    onPageRectSelectionsChange
  ])

  const handleSelectionRef = useCallback(
    (value: ReaderSelectionRef | null) => {
      defaultSelectionRef.current = value

      if (typeof selectionRef === 'function') {
        selectionRef(value)
      } else if (selectionRef) {
        selectionRef.current = value
      }
    },
    [selectionRef]
  )
  const popoverSelectionRef =
    selectionRef && typeof selectionRef !== 'function'
      ? selectionRef
      : defaultSelectionRef
  const resolvedSelectionRef =
    typeof selectionRef === 'function'
      ? handleSelectionRef
      : (selectionRef ?? defaultSelectionRef)

  const commentSidebarId = useId()
  const commentTrigger = useRef<HTMLButtonElement>(null)
  const commentOrigin = useRef<HTMLElement | null>(null)
  const [commentTarget, setCommentTarget] =
    useState<CommentSidebarTarget | null>(null)
  const [commentSession, setCommentSession] = useState(0)
  const commentScope = useRef(0)
  const [viewerCommentRanges, setViewerCommentRanges] = useState<
    readonly ReaderSelectionRange[] | undefined
  >()
  const draftingComment = useRef(false)
  const hasCommentSidebar =
    Boolean(onCommentsChange) || (comments !== undefined && !onCommentHighlight)
  const rangeCommentCounts = useMemo(
    () =>
      commentCountByRangeId ??
      (comments ? getCommentCountByHighlightId(comments) : undefined),
    [commentCountByRangeId, comments]
  )
  const commentHighlightText = useMemo(
    () =>
      new Map(
        (
          resolvedRanges ??
          viewerCommentRanges ??
          historyDefaultRanges ??
          []
        ).map((range) => [range.id, range.text])
      ),
    [resolvedRanges, viewerCommentRanges, historyDefaultRanges]
  )
  const closeComments = useCallback(() => setCommentTarget(null), [])
  useLayoutEffect(() => {
    closeComments()
    commentOrigin.current = null
    setCommentSession((session) => session + 1)
    return () => {
      commentScope.current += 1
    }
  }, [closeComments, currentFileKey, document, engineSource])

  const openComments = useCallback((target: CommentSidebarTarget) => {
    const active = readerRootRef.current?.ownerDocument.activeElement
    if (
      active instanceof HTMLElement &&
      !active.closest('.hamster-reader__comment-sidebar')
    )
      commentOrigin.current = readerRootRef.current?.contains(active)
        ? active
        : null
    setCommentTarget(target)
  }, [])
  const restoreCommentFocus = useCallback(() => {
    const origin = commentOrigin.current
    commentOrigin.current = null
    if (origin?.isConnected && !origin.closest('[inert]')) {
      origin.focus({ preventScroll: true })
      if (origin.ownerDocument.activeElement === origin) return
    }
    commentTrigger.current?.focus({ preventScroll: true })
  }, [])
  const openHighlightThread = useCallback(
    (id: string) => {
      openComments({ highlightId: id, focus: 'thread' })
    },
    [openComments]
  )
  const handleCommentSelection = useCallback(() => {
    draftingComment.current = true
    try {
      popoverSelectionRef.current?.highlight()
    } finally {
      draftingComment.current = false
    }
  }, [popoverSelectionRef])
  const handleHighlight = useCallback(
    (range: ReaderSelectionRange) => {
      onHighlight?.(range)
      if (draftingComment.current)
        openComments({ highlightId: range.id, focus: 'composer' })
    },
    [onHighlight, openComments]
  )

  const handoffPagePosition = useCallback(
    (
      position: Extract<ReaderBookmark, { verticalPercentage: number }>,
      nextMode: ReaderRenderMode,
      data: ReaderData | undefined
    ): ReaderData => {
      if (nextMode === 'text') {
        const textReadingProgress = toTextReadingProgress(position)
        setTextPositionHandoff({
          document,
          replacedValueKey: getReaderTextProgressKey(data?.textReadingProgress),
          value: textReadingProgress
        })
        return { ...data, textReadingProgress }
      }
      setNativeLayoutPositionHandoff({
        document,
        replacedValueKey: getReaderBookmarkKey(data?.layoutReadingProgress),
        value: position
      })
      return { ...data, layoutReadingProgress: position }
    },
    [document]
  )

  const captureHandoffPosition = useCallback(
    (sourceMode: ReaderRenderMode) => {
      const handle = readingPositionHandleRef.current
      if (sourceMode === resolvedRenderMode) {
        if (engineSource?.format === 'pdf' && handle?.captureModeSwitchPosition)
          return handle.captureModeSwitchPosition()
        return handle?.captureReadingPosition?.()
      }
      const captured = currentReadingPositionRef.current
      return captured?.mode === sourceMode && captured.document === document
        ? captured.position
        : undefined
    },
    [document, resolvedRenderMode, engineSource?.format]
  )

  const handoffReadingPosition = useCallback(
    (
      sourceMode: ReaderRenderMode,
      nextMode: ReaderRenderMode,
      handoff?: ReaderBookmark
    ): ReaderData => {
      progressControl.current.flush()
      const data = progressControl.current.getData()
      if (nextMode === sourceMode) return { ...data }
      const pagePosition = resolveReadingProgress(data ?? {}, sourceMode)
      if (
        !handoff &&
        engineSource?.format !== 'pdf' &&
        !useVirtualPaper &&
        pagePosition &&
        !('offset' in pagePosition)
      )
        return handoffPagePosition(pagePosition, nextMode, data)
      const currentTextAnchor = currentTextAnchorRef.current
      const sourcePersistedValueKey =
        sourceMode === 'layout'
          ? getReaderVirtualPaperKey(data?.virtualPaper)
          : getReaderTextProgressKey(data?.textReadingProgress)
      const currentAnchor =
        currentTextAnchor !== null &&
        currentTextAnchor.mode === sourceMode &&
        currentTextAnchor.document === document &&
        currentTextAnchor.persistedValueKey === sourcePersistedValueKey
          ? currentTextAnchor.anchor
          : undefined
      const sourceAnchor =
        currentAnchor ??
        (sourceMode === 'layout'
          ? resolvedVirtualPaperState?.anchor
          : resolvedTextReadingProgress?.anchor)

      const sourcePosition =
        handoff ??
        captureHandoffPosition(sourceMode) ??
        (engineSource?.format === 'pdf' ? undefined : sourceAnchor)

      if (nextMode === 'text') {
        if (!sourcePosition) {
          setTextPositionHandoff(null)
          return { ...data }
        }
        const textReadingProgress = toTextReadingProgress(sourcePosition)
        setTextPositionHandoff({
          document,
          replacedValueKey: getReaderTextProgressKey(data?.textReadingProgress),
          value: textReadingProgress
        })
        return { ...data, textReadingProgress }
      }

      if (!sourcePosition) {
        setLayoutPositionHandoff(null)
        setNativeLayoutPositionHandoff(null)
        return { ...data }
      }

      const layoutReadingProgress = withSavedPdfZoom(
        sourcePosition,
        data?.layoutReadingProgress?.pdfZoom
      )
      setNativeLayoutPositionHandoff({
        document,
        replacedValueKey: getReaderBookmarkKey(data?.layoutReadingProgress),
        value: layoutReadingProgress
      })
      const persistedVirtualPaperKey = getReaderVirtualPaperKey(
        data?.virtualPaper
      )
      const localVirtualPaper = resolvePositionHandoff(
        currentVirtualPaperStateRef.current,
        document,
        persistedVirtualPaperKey,
        undefined
      )
      const currentVirtualPaper = localVirtualPaper ??
        data?.virtualPaper ?? {
          x: 0,
          y: 0,
          scale: scale ?? defaultScale ?? 1
        }
      const virtualPaper = {
        ...currentVirtualPaper,
        anchor: isTextBookmark(sourcePosition) ? sourcePosition : undefined
      }
      setLayoutPositionHandoff({
        document,
        replacedValueKey: persistedVirtualPaperKey,
        value: virtualPaper
      })

      return useVirtualPaper
        ? { ...data, virtualPaper }
        : { ...data, layoutReadingProgress }
    },
    [
      data,
      engineSource?.format,
      resolvedRenderMode,
      captureHandoffPosition,
      defaultScale,
      document,
      handoffPagePosition,
      resolvedTextReadingProgress?.anchor,
      resolvedVirtualPaperState?.anchor,
      scale,
      useVirtualPaper
    ]
  )

  const commitRenderModeChange = useCallback(
    (nextMode: ReaderRenderMode, handoff: ReaderBookmark | undefined) => {
      pendingModeRequest.current = null
      setReadingPositionNotice(null)
      try {
        readingPositionHandleRef.current?.captureAndPublish?.()
      } catch {
        /* Keep the last stable position while navigation is pending. */
      }
      const capturedAnchor =
        readingPositionHandleRef.current?.captureTextAnchor()
      if (capturedAnchor) {
        currentTextAnchorRef.current = {
          mode: resolvedRenderMode,
          document,
          persistedValueKey:
            resolvedRenderMode === 'layout'
              ? getReaderVirtualPaperKey(data?.virtualPaper)
              : getReaderTextProgressKey(data?.textReadingProgress),
          anchor: capturedAnchor
        }
      }
      const nextData = handoffReadingPosition(
        resolvedRenderMode,
        nextMode,
        handoff
      )
      if (nextMode === 'text') clearPdfZoomCommand()
      completedModeHandoffRef.current = {
        sourceMode: resolvedRenderMode,
        nextMode
      }
      const uncontrolled =
        data?.renderMode === undefined && renderMode === undefined
      if (uncontrolled) {
        setInternalRenderMode(nextMode)
      }
      if (
        engineSource?.format === 'pdf' &&
        (nextMode === requestedRenderMode || uncontrolled)
      )
        setPdfMode({ source: engineSource, document, mode: nextMode })
      onDataChange?.({ ...nextData, renderMode: nextMode })
      onRenderModeChange?.(nextMode)

      if (nextMode === 'text' && resolvedEdgeCropEditing) {
        if (edgeCropEditing === undefined) setInternalEdgeCropEditing(false)
        onEdgeCropEditingChange?.(false)
      }
    },
    [
      edgeCropEditing,
      clearPdfZoomCommand,
      engineSource,
      data,
      document,
      handoffReadingPosition,
      onDataChange,
      onEdgeCropEditingChange,
      onRenderModeChange,
      renderMode,
      resolvedEdgeCropEditing,
      requestedRenderMode,
      resolvedRenderMode
    ]
  )
  const handleRenderModeChange = useCallback(
    (nextMode: ReaderRenderMode, external = false) => {
      const result =
        engineSource?.format === 'pdf'
          ? capturePdfModeSwitch(readingPositionHandleRef.current)
          : undefined
      const handoff = result?.status === 'ready' ? result.position : undefined
      if (engineSource?.format === 'pdf' && !handoff) {
        const status = result?.status === 'failed' ? 'failed' : 'pending'
        pendingModeRequest.current =
          status === 'pending' ? { mode: nextMode, external } : null
        setReadingPositionNotice(status)
        return
      }
      commitRenderModeChange(nextMode, handoff)
    },
    [engineSource, commitRenderModeChange]
  )
  const attemptModeRequest = useRef(handleRenderModeChange)
  attemptModeRequest.current = handleRenderModeChange
  const currentModeRequest = useRef(requestedRenderMode)
  currentModeRequest.current = requestedRenderMode
  useEffect(() => {
    if (readingPositionNotice !== 'pending') return
    let frame = 0
    const retry = () => {
      const request = pendingModeRequest.current
      if (
        !request ||
        (request.external && request.mode !== currentModeRequest.current)
      )
        return
      attemptModeRequest.current(request.mode, request.external)
      if (pendingModeRequest.current) frame = requestAnimationFrame(retry)
    }
    frame = requestAnimationFrame(retry)
    return () => cancelAnimationFrame(frame)
  }, [readingPositionNotice, engineSource, document])

  useLayoutEffect(() => {
    if (!samePdfModeScope) {
      pendingModeRequest.current = null
      completedModeHandoffRef.current = null
      setReadingPositionNotice(null)
      setPdfMode({ source: engineSource, document, mode: requestedRenderMode })
      return
    }
    if (engineSource?.format !== 'pdf') return
    if (requestedRenderMode === resolvedRenderMode) {
      if (pendingModeRequest.current?.external) {
        pendingModeRequest.current = null
        setReadingPositionNotice(null)
      }
      return
    }
    const completed = completedModeHandoffRef.current
    if (
      completed?.sourceMode === resolvedRenderMode &&
      completed.nextMode === requestedRenderMode
    ) {
      completedModeHandoffRef.current = null
      setPdfMode({ source: engineSource, document, mode: requestedRenderMode })
      return
    }
    handleRenderModeChange(requestedRenderMode, true)
  }, [
    engineSource,
    document,
    samePdfModeScope,
    requestedRenderMode,
    resolvedRenderMode,
    handleRenderModeChange
  ])
  const handleReadingPositionRef = useCallback(
    (handle: ReaderReadingPositionHandle | null) => {
      if (handle === null) {
        const position =
          engineSource?.format === 'pdf' &&
          readingPositionHandleRef.current?.captureModeSwitchPosition
            ? readingPositionHandleRef.current.captureModeSwitchPosition()
            : readingPositionHandleRef.current?.captureReadingPosition?.()
        currentReadingPositionRef.current = {
          mode: resolvedRenderMode,
          document,
          position
        }
        const capturedAnchor =
          readingPositionHandleRef.current?.captureTextAnchor()
        if (capturedAnchor) {
          currentTextAnchorRef.current = {
            mode: resolvedRenderMode,
            document,
            persistedValueKey:
              resolvedRenderMode === 'layout'
                ? getReaderVirtualPaperKey(data?.virtualPaper)
                : getReaderTextProgressKey(data?.textReadingProgress),
            anchor: capturedAnchor
          }
        }
      }
      readingPositionHandleRef.current = handle
    },
    [
      data?.textReadingProgress,
      data?.virtualPaper,
      document,
      engineSource?.format,
      resolvedRenderMode
    ]
  )

  useLayoutEffect(() => {
    const persistedTextProgressKey = getReaderTextProgressKey(
      data?.textReadingProgress
    )
    if (
      textPositionHandoff !== null &&
      (textPositionHandoff.document !== document ||
        textPositionHandoff.replacedValueKey !== persistedTextProgressKey)
    ) {
      setTextPositionHandoff(null)
    }

    const persistedVirtualPaperKey = getReaderVirtualPaperKey(
      data?.virtualPaper
    )
    if (
      layoutPositionHandoff !== null &&
      (layoutPositionHandoff.document !== document ||
        layoutPositionHandoff.replacedValueKey !== persistedVirtualPaperKey)
    ) {
      setLayoutPositionHandoff(null)
    }

    const persistedLayoutProgressKey = getReaderBookmarkKey(
      data?.layoutReadingProgress
    )
    if (
      nativeLayoutPositionHandoff !== null &&
      (nativeLayoutPositionHandoff.document !== document ||
        nativeLayoutPositionHandoff.replacedValueKey !==
          persistedLayoutProgressKey)
    ) {
      setNativeLayoutPositionHandoff(null)
    }
  }, [
    data?.layoutReadingProgress,
    data?.textReadingProgress,
    data?.virtualPaper,
    document,
    layoutPositionHandoff,
    nativeLayoutPositionHandoff,
    textPositionHandoff
  ])

  useLayoutEffect(() => {
    const previousMode = previousRenderModeRef.current
    previousRenderModeRef.current = resolvedRenderMode
    if (engineSource?.format === 'pdf') return
    if (previousMode === resolvedRenderMode) return
    const completedHandoff = completedModeHandoffRef.current
    completedModeHandoffRef.current = null
    if (
      completedHandoff?.sourceMode === previousMode &&
      completedHandoff.nextMode === resolvedRenderMode
    ) {
      return
    }
    handoffReadingPosition(previousMode, resolvedRenderMode)
  }, [handoffReadingPosition, resolvedRenderMode, engineSource?.format])

  const handleOcrChange = useCallback(
    (enabled: boolean) => {
      if (ocr === undefined) setInternalOcrEnabled(enabled)
      onOcrChange?.(enabled)
    },
    [ocr, onOcrChange]
  )

  const handleFontScaleChange = useCallback(
    (nextScale: ReaderFontScale) => onFontScaleChange?.(nextScale),
    [onFontScaleChange]
  )

  const handleTouchPanModeChange = useCallback(
    (nextMode: ReaderTouchPanMode) => {
      if (touchPanMode === undefined) setInternalTouchPanMode(nextMode)
      onTouchPanModeChange?.(nextMode)
    },
    [onTouchPanModeChange, touchPanMode]
  )

  const handleEdgeCropEditingChange = useCallback(
    (editing: boolean) => {
      if (!editing) clearHiddenPagesRestoreUndo()
      if (edgeCropEditing === undefined) setInternalEdgeCropEditing(editing)
      onEdgeCropEditingChange?.(editing)
    },
    [edgeCropEditing, onEdgeCropEditingChange, clearHiddenPagesRestoreUndo]
  )

  const handleEdgeCropHidePage = useCallback(
    (pageNumber: number) => {
      if (!onDataChange) return

      const current = latestReaderData.current
      const hiddenPages = current?.hiddenPages ?? []
      const pageId = `page-${pageNumber}`
      if (
        hiddenPages.some(
          (hiddenPage) => hiddenPage === pageNumber || hiddenPage === pageId
        )
      ) {
        return
      }
      clearHiddenPagesRestoreUndo()
      onDataChange({ ...current, hiddenPages: [...hiddenPages, pageNumber] })
    },
    [onDataChange, clearHiddenPagesRestoreUndo]
  )

  const handleHiddenPagesRestore = useCallback(
    (pageNumbers: readonly number[]) => {
      if (!onDataChange) return
      const current = latestReaderData.current
      const previous = current?.hiddenPages ?? []
      const next = removeHiddenPageNumbers(previous, pageNumbers)
      if (next.length === previous.length) return
      clearHiddenPagesRestoreUndo()
      setHiddenPagesRestoreUndo({ previous, next })
      onDataChange({ ...current, hiddenPages: next })
      hiddenPagesUndoTimer.current = setTimeout(() => {
        hiddenPagesUndoTimer.current = null
        setHiddenPagesRestoreUndo(null)
      }, 5000)
    },
    [onDataChange, clearHiddenPagesRestoreUndo]
  )

  const handleHiddenPagesRestoreUndo = useCallback(() => {
    if (!hiddenPagesRestoreUndo || !onDataChange) return
    const current = latestReaderData.current
    clearHiddenPagesRestoreUndo()
    onDataChange({ ...current, hiddenPages: hiddenPagesRestoreUndo.previous })
  }, [hiddenPagesRestoreUndo, onDataChange, clearHiddenPagesRestoreUndo])

  const handleSelectedToolChange = useCallback(
    (nextTool: ReaderPageTool) => {
      if (data?.selectedTool === undefined && selectedTool === undefined) {
        setInternalSelectedTool(nextTool)
      }
      onDataChange?.({ ...data, selectedTool: nextTool })
      onSelectedToolChange?.(nextTool)
      // 矩形选框或绘制工具 → 自动切换到双指模式，避免单指滑动干扰框选/绘制手势
      if (
        (nextTool === 'rect-selection' || nextTool === 'drawing') &&
        resolvedTouchPanMode !== 'two-finger'
      ) {
        handleTouchPanModeChange('two-finger')
      }
      // 文字选择工具 → 自动切换到单指模式，方便单指滚动浏览文本
      else if (
        nextTool === 'text-selection' &&
        resolvedTouchPanMode !== 'single-finger'
      ) {
        handleTouchPanModeChange('single-finger')
      }
    },
    [
      handleTouchPanModeChange,
      data,
      onDataChange,
      onSelectedToolChange,
      resolvedTouchPanMode,
      selectedTool
    ]
  )

  const handleDrawingStrokeColorChange = useCallback(
    (color: string) => {
      if (drawingStrokeColor === undefined) setInternalDrawingStrokeColor(color)
      onDrawingStrokeColorChange?.(color)
    },
    [drawingStrokeColor, onDrawingStrokeColorChange]
  )

  const handlePaintingSettingsChange = useCallback(
    (nextData: LayeredToolsSnapshot) => {
      setInternalPaintingSettings(nextData)

      if (nextData.activeTool !== resolvedPaintingTool) {
        onPaintingToolChange?.(nextData.activeTool)
      }
      if (
        nextData.settings.freehand.color !== undefined &&
        nextData.settings.freehand.color !== resolvedDrawingStrokeColor
      ) {
        handleDrawingStrokeColorChange(nextData.settings.freehand.color)
      }
    },
    [
      handleDrawingStrokeColorChange,
      onPaintingToolChange,
      resolvedDrawingStrokeColor,
      resolvedPaintingTool
    ]
  )

  const handleHighlightColorChange = useCallback(
    (color: string) => {
      if (highlightColor === undefined) setInternalHighlightColor(color)
      onHighlightColorChange?.(color)
    },
    [highlightColor, onHighlightColorChange]
  )

  const handleVirtualPaperTransformChangeEnd = useCallback(
    (virtualPaper: ReaderVirtualPaperState) => {
      currentVirtualPaperStateRef.current = {
        document,
        replacedValueKey: getReaderVirtualPaperKey(data?.virtualPaper),
        value: virtualPaper
      }
      onDataChange?.({ ...data, virtualPaper })
    },
    [data, document, onDataChange]
  )
  const handleTextAnchorChange = useCallback(
    (anchor: ReaderTextAnchor | undefined) => {
      currentTextAnchorRef.current = {
        mode: resolvedRenderMode,
        document,
        persistedValueKey:
          resolvedRenderMode === 'layout'
            ? getReaderVirtualPaperKey(data?.virtualPaper)
            : getReaderTextProgressKey(data?.textReadingProgress),
        anchor
      }
    },
    [
      data?.textReadingProgress,
      data?.virtualPaper,
      document,
      resolvedRenderMode
    ]
  )
  const handleLayoutReadingProgressChange = useCallback(
    (layoutReadingProgress: ReaderBookmark) => {
      currentTextAnchorRef.current = {
        mode: 'layout',
        document,
        persistedValueKey: getReaderVirtualPaperKey(data?.virtualPaper),
        anchor: isTextBookmark(layoutReadingProgress)
          ? layoutReadingProgress
          : undefined
      }
      if (onDataChange) {
        scheduleLayoutReadingProgressSave(layoutReadingProgress)
      }
    },
    [data, document, onDataChange, scheduleLayoutReadingProgressSave]
  )
  const handleTextReadingProgressChange = useCallback(
    (textReadingProgress: NonNullable<ReaderData['textReadingProgress']>) => {
      currentTextAnchorRef.current = {
        mode: 'text',
        document,
        persistedValueKey: getReaderTextProgressKey(data?.textReadingProgress),
        anchor: textReadingProgress.anchor
      }
      if (onDataChange) {
        scheduleTextReadingProgressSave(textReadingProgress)
      }
    },
    [
      data?.textReadingProgress,
      document,
      onDataChange,
      scheduleTextReadingProgressSave
    ]
  )
  const handleToggleBookmark = useCallback(
    (bookmark: ReaderBookmark) => {
      onToggleBookmark?.(bookmark)
      if (!onDataChange) return

      const bookmarkKey = getBookmarkKey(bookmark)
      const currentBookmarks = resolvedBookmarks ?? []
      const containsBookmark = currentBookmarks.some(
        (currentBookmark) => getBookmarkKey(currentBookmark) === bookmarkKey
      )
      const nextBookmarks = containsBookmark
        ? currentBookmarks.filter(
            (currentBookmark) => getBookmarkKey(currentBookmark) !== bookmarkKey
          )
        : [...currentBookmarks, bookmark]
      onDataChange({ ...data, bookmarks: nextBookmarks })
    },
    [data, onDataChange, onToggleBookmark, resolvedBookmarks]
  )

  const handleFile = useCallback(
    (file: File) => {
      const fileInfo: UploadedFile = {
        name: file.name,
        size: file.size,
        type: file.type
      }
      setUploadedFile(fileInfo)
      onFileUpload?.(file)
    },
    [onFileUpload]
  )

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    setIsDragging(true)
  }, [])

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    setIsDragging(false)
  }, [])

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault()
      e.stopPropagation()
      setIsDragging(false)

      const files = e.dataTransfer.files
      if (files.length > 0) {
        handleFile(files[0])
      }
    },
    [handleFile]
  )

  const handleClick = useCallback(() => {
    fileInputRef.current?.click()
  }, [])

  const handleInputChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const files = e.target.files
      if (files && files.length > 0) {
        handleFile(files[0])
      }
    },
    [handleFile]
  )

  const handlePagePaintingChange = useCallback(
    (pageId: string, nextValue: EditorDocument) => {
      if (
        paintingContentKey({
          [pageId]: pagePaintingsRef.current[pageId] ?? nextValue
        }) === paintingContentKey({ [pageId]: nextValue }) &&
        pagePaintingsRef.current[pageId] !== undefined
      )
        return
      if (nextValue.objects.length === 0 && !pagePaintingsRef.current[pageId])
        return
      const nextPaintings: ReaderPagePaintingMap = {
        ...pagePaintingsRef.current,
        [pageId]: nextValue
      }
      pagePaintingsRef.current = nextPaintings

      if (data?.pagePaintings === undefined && pagePaintings === undefined) {
        setInternalPagePaintings(nextPaintings)
      }

      // Publish the checkpoint before host callbacks can echo controlled props.
      history.setCheckpoint(
        { ...history.getPresent(), pagePaintings: nextPaintings },
        'drawing'
      )
      onPagePaintingChange?.(pageId, nextValue, nextPaintings)
      onPagePaintingsChange?.(nextPaintings)
    },
    [
      data?.pagePaintings,
      history,
      onPagePaintingChange,
      onPagePaintingsChange,
      pagePaintings
    ]
  )

  const handleSelect = useCallback(
    (range: ReaderSelectionRange) => {
      onSelect?.(range)
      if (
        !usesPageTextSelectionCompatibility ||
        range.start.selectionId !== range.end.selectionId
      ) {
        return
      }
      const pageId = range.start.selectionId
      const nextPageSelections = {
        ...pageTextSelectionsRef.current,
        [pageId]: [
          ...(pageTextSelectionsRef.current[pageId] ?? []),
          getPageTextSelection(range)
        ]
      }
      pageTextSelectionsRef.current = nextPageSelections
      if (pageTextSelections === undefined) {
        setInternalPageTextSelections(nextPageSelections)
      }
      onPageTextSelectionsChange?.(
        pageId,
        nextPageSelections[pageId],
        nextPageSelections
      )
    },
    [
      onPageTextSelectionsChange,
      onSelect,
      pageTextSelections,
      usesPageTextSelectionCompatibility
    ]
  )

  const handleUpdateRange = useCallback(
    (range: ReaderSelectionRange) => {
      onUpdateRange?.(range)
      if (
        !usesPageTextSelectionCompatibility ||
        range.start.selectionId !== range.end.selectionId
      ) {
        return
      }
      const pageId = range.start.selectionId
      const nextSelection = getPageTextSelection(range)
      const nextPageSelections = {
        ...pageTextSelectionsRef.current,
        [pageId]: (pageTextSelectionsRef.current[pageId] ?? []).map(
          (selection) =>
            selection.id === nextSelection.id ? nextSelection : selection
        )
      }
      pageTextSelectionsRef.current = nextPageSelections
      if (pageTextSelections === undefined) {
        setInternalPageTextSelections(nextPageSelections)
      }
      onPageTextSelectionsChange?.(
        pageId,
        nextPageSelections[pageId],
        nextPageSelections
      )
    },
    [
      onPageTextSelectionsChange,
      onUpdateRange,
      pageTextSelections,
      usesPageTextSelectionCompatibility
    ]
  )

  const handleCreateRect = useCallback(
    (rectangle: ReaderSelectionRectangle) => {
      onCreateRect?.(rectangle)
      if (!usesPageRectSelectionCompatibility || !rectangle.selectionId) return
      const pageId = rectangle.selectionId
      const nextPageSelections = {
        ...pageRectSelectionsRef.current,
        [pageId]: [...(pageRectSelectionsRef.current[pageId] ?? []), rectangle]
      }
      pageRectSelectionsRef.current = nextPageSelections
      if (pageRectSelections === undefined) {
        setInternalPageRectSelections(nextPageSelections)
      }
      onPageRectSelectionsChange?.(
        pageId,
        nextPageSelections[pageId],
        nextPageSelections
      )
    },
    [
      onCreateRect,
      onPageRectSelectionsChange,
      pageRectSelections,
      usesPageRectSelectionCompatibility
    ]
  )

  const handleUpdateRect = useCallback(
    (rectangle: ReaderSelectionRectangle) => {
      onUpdateRect?.(rectangle)
      if (!usesPageRectSelectionCompatibility || !rectangle.selectionId) return
      const pageId = rectangle.selectionId
      const nextPageSelections = {
        ...pageRectSelectionsRef.current,
        [pageId]: (pageRectSelectionsRef.current[pageId] ?? []).map(
          (selection) => (selection.id === rectangle.id ? rectangle : selection)
        )
      }
      pageRectSelectionsRef.current = nextPageSelections
      if (pageRectSelections === undefined) {
        setInternalPageRectSelections(nextPageSelections)
      }
      onPageRectSelectionsChange?.(
        pageId,
        nextPageSelections[pageId],
        nextPageSelections
      )
    },
    [
      onPageRectSelectionsChange,
      onUpdateRect,
      pageRectSelections,
      usesPageRectSelectionCompatibility
    ]
  )

  const formatFileSize = (bytes: number): string => {
    if (bytes < 1024) return `${bytes} B`
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  }

  const rootClassName = [
    'hamster-reader',
    'hn-theme',
    darkMode ? `hamster-reader--dark-${resolvedRenderMode}` : undefined,
    className
  ]
    .filter(Boolean)
    .join(' ')
  // New object ends any pending/owned gesture when the document, mode or tool changes.
  const sessionHighlightDragHandoff = useMemo(
    () => (highlightDragHandoff ? { ...highlightDragHandoff } : undefined),
    [
      highlightDragHandoff,
      document,
      engineSource,
      resolvedRenderMode,
      resolvedSelectedTool
    ]
  )
  const readerThemeStyle: CSSProperties & {
    '--hamster-reader-theme-color': string
  } = {
    '--hamster-reader-theme-color': themeColor ?? '#2563eb'
  }

  const handleDefaultCommentHighlight = useCallback(
    async (range: ReaderSelectionRange) => {
      const scope = commentScope.current
      const result = await onCommentHighlight?.(range)
      if (scope !== commentScope.current) return result ?? range
      if (hasCommentSidebar) {
        popoverSelectionRef.current?.clear()
        openComments({ highlightId: (result ?? range).id, focus: 'composer' })
      }
      if (selectedRangeId === range.id) {
        onSelectRange?.(null)
      }
      return result ?? range
    },
    [
      onCommentHighlight,
      hasCommentSidebar,
      openComments,
      popoverSelectionRef,
      selectedRangeId,
      onSelectRange
    ]
  )

  const handleDefaultCommentRect = useCallback(
    async (rectangle: ReaderSelectionRectangle) => {
      await onCommentRect?.(rectangle)
      if (selectedRectId === rectangle.id) {
        onSelectRect?.(null)
      }
      return rectangle
    },
    [onCommentRect, onSelectRect, selectedRectId]
  )

  const resolvedLoadingProgress = resolveLoadingProgress(loadingProgress)
  const showUploadZone =
    !engineSource && !document && !uploadedFile && !resolvedLoadingProgress
  const showFileInfo =
    !engineSource && !document && uploadedFile && !resolvedLoadingProgress
  const showDocumentContent =
    engineSource !== undefined || document?.title || emptyText
  const onDocumentHighlight = onCommentsChange ? handleHighlight : onHighlight
  const onCommentRangesChange = whenEnabled(
    hasCommentSidebar && resolvedRanges === undefined,
    setViewerCommentRanges
  )
  const onDefaultCommentSelection = whenEnabled(
    Boolean(onCommentsChange),
    handleCommentSelection
  )
  const onDefaultCommentHighlight = whenEnabled(
    onCommentHighlight !== undefined || hasCommentSidebar,
    handleDefaultCommentHighlight
  )
  const defaultSelectionPopoverNode = selectionPopover ?? (
    <DefaultSelectionPopover
      darkMode={darkMode}
      selectionRef={popoverSelectionRef}
      highlightColor={resolvedHighlightColor}
      onHighlightColorChange={handleHighlightColorChange}
      selectedRangeId={selectedRangeId}
      ranges={resolvedRanges}
      onUpdateRange={handleUpdateRange}
      onRemoveRange={onRemoveRange}
      onCommentSelection={onDefaultCommentSelection}
    />
  )
  const defaultHighlightPopoverNode =
    highlightPopover ??
    ((highlight) => (
      <DefaultHighlightPopover
        darkMode={darkMode}
        selectionRef={popoverSelectionRef}
        highlightColor={resolvedHighlightColor}
        onHighlightColorChange={handleHighlightColorChange}
        selectedRangeId={highlight.id}
        ranges={resolvedRanges}
        onUpdateRange={handleUpdateRange}
        onRemoveRange={onRemoveRange}
        onCommentHighlight={onDefaultCommentHighlight}
      />
    ))
  const layoutSelectionPopoverNode = engineSource
    ? selectionPopover
    : defaultSelectionPopoverNode
  const layoutHighlightPopoverNode = engineSource
    ? highlightPopover
    : defaultHighlightPopoverNode
  const renderDocumentContent = () => {
    if (hasDocumentPages) {
      if (readerUsesTextView(resolvedRenderMode, engineSource)) {
        return (
          <IntermediateDocumentTextViewer
            chromeVisible={chromeVisible}
            onToggleChrome={tapZonesEnabled ? toggleChrome : undefined}
            onEngineReady={onEngineReady}
            onEngineError={onEngineError}
            document={document}
            pdfSource={engineSource}
            isEpub={isEpub}
            isPdf={isPdf}
            darkMode={darkMode}
            onRequestLayout={() => handleRenderModeChange('layout')}
            fontScale={fontScale}
            containMarginX={containMarginX}
            containMarginTop={resolvedVerticalMargins.top}
            containMarginBottom={resolvedVerticalMargins.bottom}
            containMarginY={resolvedVerticalMargins.legacy}
            showPageBrowser={pageBrowserOpen}
            onPageBrowserClose={() => changePageBrowser(false)}
            themeColor={themeColor}
            commentCountByRangeId={rangeCommentCounts}
            onOpenHighlightComments={whenEnabled(
              hasCommentSidebar,
              openHighlightThread
            )}
            onCommentRangesChange={onCommentRangesChange}
            bookmarks={whenEnabled(usesPreciseBookmarks, resolvedBookmarks)}
            onToggleBookmark={whenEnabled(
              usesPreciseBookmarks && canTogglePreciseBookmarks,
              handleToggleBookmark
            )}
            bookmarkedPageNumbers={resolvedBookmarkedPageNumbers}
            onTogglePageBookmark={onTogglePageBookmark}
            textReadingProgress={resolvedTextReadingProgress}
            onTextReadingProgressChange={handleTextReadingProgressChange}
            onTextAnchorChange={handleTextAnchorChange}
            readingPositionRef={handleReadingPositionRef}
            pageRange={pageRange}
            hiddenPages={data?.hiddenPages}
            className={className}
            maxLoadedPages={maxLoadedPages}
            ranges={resolvedRanges}
            defaultRanges={historyDefaultRanges}
            selectedRangeId={selectedRangeId}
            defaultSelectedRangeId={defaultSelectedRangeId}
            onSelect={handleSelect}
            onLinkedDataChange={onLinkedDataChange}
            onLinkedSelect={onLinkedSelect}
            onLinkedUpdateRange={onLinkedUpdateRange}
            onLinkedSelectRange={onLinkedSelectRange}
            onSelectRange={onSelectRange}
            onUpdateRange={handleUpdateRange}
            onRemoveRange={onRemoveRange}
            onRemoveRect={onRemoveRect}
            onSelectionStart={onSelectionStart}
            onSelectionEnd={onSelectionEnd}
            onHighlight={onDocumentHighlight}
            highlightDragHandoff={sessionHighlightDragHandoff}
            onDragHighlight={onDragHighlight}
            highlightColor={resolvedHighlightColor}
            selectionColor={resolvedSelectionColor}
            showSelectionMagnifier={showSelectionMagnifier}
            selectionPopover={defaultSelectionPopoverNode}
            highlightPopover={defaultHighlightPopoverNode}
            onCommentHighlight={whenEnabled(
              highlightPopover !== undefined,
              onCommentHighlight
            )}
            autoHighlight={autoHighlight}
            selectionRef={resolvedSelectionRef}
            overlayRectType={overlayRectType}
            initialLoadedPages={initialLoadedPages}
            pageLoadConcurrency={pageLoadConcurrency}
            pageLoadEnterDelayMs={pageLoadEnterDelayMs}
            pagePreloadRadius={pagePreloadRadius}
            pageUnloadDelayMs={pageUnloadDelayMs}
            onTextSelectionChange={onTextSelectionChange}
            onTextSelectionEnd={onTextSelectionEnd}
            onSelectText={onSelectText}
            onIntermediateDocumentRenderTiming={
              onIntermediateDocumentRenderTiming
            }
            popoverRelative={popoverRelative}
          />
        )
      }

      return (
        <Suspense fallback={<Loading text='正在加载文档…' />}>
          <LayoutViewer
            chromeVisible={chromeVisible}
            onToggleChrome={tapZonesEnabled ? toggleChrome : undefined}
            engineSource={engineSource}
            onEngineReady={onEngineReady}
            onEngineError={onEngineError}
            onEngineDisposal={onEngineDisposal}
            engineRenderMode={resolvedRenderMode}
            engineDarkMode={darkMode}
            enginePopoverContext={{
              onHighlightColorChange: handleHighlightColorChange,
              onCommentSelection: onDefaultCommentSelection,
              onCommentHighlight: onDefaultCommentHighlight
            }}
            textReadingProgress={resolvedTextReadingProgress}
            onTextReadingProgressChange={handleTextReadingProgressChange}
            document={document}
            isEpub={isEpub}
            isPdf={isPdf}
            fontScale={fontScale}
            overscan={overscanPages}
            pageRange={pageRange}
            hiddenPages={data?.hiddenPages}
            edgeCrop={data?.edgeCrop}
            edgeCropEditing={resolvedEdgeCropEditing}
            onEdgeCropApply={onEdgeCropApply}
            onEdgeCropHidePage={handleEdgeCropHidePage}
            onHiddenPagesRestore={handleHiddenPagesRestore}
            canUndoHiddenPagesRestore={hiddenPagesRestoreUndo !== null}
            onHiddenPagesRestoreUndo={handleHiddenPagesRestoreUndo}
            ocr={resolvedOcr}
            extraOCR={extraOCR}
            onOcrError={onOcrError}
            ocrTexts={ocrTexts}
            onOcrTextsChange={onOcrTextsChange}
            ocrDebug={ocrDebug}
            onTextSelectionChange={onTextSelectionChange}
            onTextSelectionEnd={onTextSelectionEnd}
            onSelectText={onSelectText}
            useVirtualPaper={useVirtualPaper}
            nativeLayoutZoom={layoutZoom}
            nativeLayoutZoomRevision={layoutZoomRevision}
            onNativeLayoutScaleChange={setResolvedLayoutScale}
            scale={whenEnabled(
              useVirtualPaper && resolvedVirtualPaperState === undefined,
              scale
            )}
            defaultScale={whenEnabled(
              useVirtualPaper && resolvedVirtualPaperState === undefined,
              defaultScale
            )}
            defaultVirtualPaperTransform={whenEnabled(
              useVirtualPaper || engineSource?.format === 'pdf',
              resolvedVirtualPaperState
            )}
            onVirtualPaperTransformChangeEnd={
              handleVirtualPaperTransformChangeEnd
            }
            layoutReadingProgress={whenEnabled(
              !useVirtualPaper,
              resolvedLayoutReadingProgress
            )}
            onLayoutReadingProgressChange={handleLayoutReadingProgressChange}
            onTextAnchorChange={handleTextAnchorChange}
            readingPositionRef={handleReadingPositionRef}
            onScaleChange={onScaleChange}
            minScale={minScale}
            maxScale={maxScale}
            maxLoadedPages={maxLoadedPages}
            interactionMode={interactionMode}
            touchPanMode={resolvedTouchPanMode}
            ranges={resolvedRanges}
            defaultRanges={historyDefaultRanges}
            selectedRangeId={selectedRangeId}
            defaultSelectedRangeId={defaultSelectedRangeId}
            onSelect={handleSelect}
            onLinkedDataChange={onLinkedDataChange}
            onLinkedSelect={onLinkedSelect}
            onLinkedUpdateRange={onLinkedUpdateRange}
            onLinkedSelectRange={onLinkedSelectRange}
            onSelectRange={onSelectRange}
            onUpdateRange={handleUpdateRange}
            onRemoveRange={onRemoveRange}
            onRemoveRect={onRemoveRect}
            onSelectionStart={onSelectionStart}
            onSelectionEnd={onSelectionEnd}
            onHighlight={onDocumentHighlight}
            highlightDragHandoff={sessionHighlightDragHandoff}
            onDragHighlight={onDragHighlight}
            highlightColor={resolvedHighlightColor}
            selectionColor={resolvedSelectionColor}
            showSelectionMagnifier={showSelectionMagnifier}
            selectionPopover={layoutSelectionPopoverNode}
            highlightPopover={layoutHighlightPopoverNode}
            onCommentHighlight={whenEnabled(
              highlightPopover !== undefined,
              onCommentHighlight
            )}
            autoHighlight={autoHighlight}
            selectionRef={resolvedSelectionRef}
            overlayRectType={overlayRectType}
            tool={resolvedSelectionTool}
            rects={resolvedRects}
            selectedRectId={selectedRectId}
            rectPopover={
              rectPopover ??
              ((rectangle) => (
                <DefaultRectanglePopover
                  darkMode={darkMode}
                  rectangle={rectangle}
                  highlightColor={resolvedHighlightColor}
                  onHighlightColorChange={handleHighlightColorChange}
                  onUpdateRect={handleUpdateRect}
                  onRemoveRect={onRemoveRect}
                  onCommentRect={whenEnabled(
                    onCommentRect !== undefined,
                    handleDefaultCommentRect
                  )}
                />
              ))
            }
            onCreateRect={handleCreateRect}
            onSelectRect={onSelectRect}
            onUpdateRect={handleUpdateRect}
            annotationHistory={normalizedAnnotationHistory}
            onAnnotationHistoryChange={onAnnotationHistoryChange}
            onAnnotationHistoryStatusChange={setHistoryStatus}
            initialLoadedPages={initialLoadedPages}
            pageLoadConcurrency={pageLoadConcurrency}
            pageLoadEnterDelayMs={pageLoadEnterDelayMs}
            pagePreloadRadius={pagePreloadRadius}
            pageUnloadDelayMs={pageUnloadDelayMs}
            onIntermediateDocumentRenderTiming={
              onIntermediateDocumentRenderTiming
            }
            containMarginX={containMarginX}
            containMarginTop={resolvedVerticalMargins.top}
            containMarginBottom={resolvedVerticalMargins.bottom}
            containMarginY={resolvedVerticalMargins.legacy}
            selectedTool={resolvedSelectedTool}
            paintingTool={resolvedPaintingTool}
            drawingStrokeColor={resolvedDrawingStrokeColor}
            paintingSettings={resolvedPaintingSettings}
            onPaintingSettingsChange={handlePaintingSettingsChange}
            pagePaintings={resolvedPagePaintings}
            onPagePaintingChange={handlePagePaintingChange}
            showPageBrowser={pageBrowserOpen}
            onPageBrowserClose={() => changePageBrowser(false)}
            themeColor={themeColor}
            commentCountByRangeId={rangeCommentCounts}
            onOpenHighlightComments={whenEnabled(
              hasCommentSidebar,
              openHighlightThread
            )}
            onCommentRangesChange={onCommentRangesChange}
            commentCountByRectId={commentCountByRectId}
            comments={comments}
            onCommentsChange={onCommentsChange}
            bookmarks={whenEnabled(usesPreciseBookmarks, resolvedBookmarks)}
            onToggleBookmark={whenEnabled(
              usesPreciseBookmarks && canTogglePreciseBookmarks,
              handleToggleBookmark
            )}
            bookmarkedPageNumbers={resolvedBookmarkedPageNumbers}
            onTogglePageBookmark={onTogglePageBookmark}
            onPageLoadStatusChange={onPageLoadStatusChange}
            popoverRelative={popoverRelative}
          />
        </Suspense>
      )
    }

    return showUploadZone ? emptyText : showDocumentContent
  }

  return (
    <AnnotationHistoryContext.Provider value={history}>
      <DrawingInputContext.Provider value={drawingInputs}>
        <DrawingDocumentContext.Provider value={document}>
          <div
            ref={readerRootRef}
            className={rootClassName}
            data-testid='reader-root'
            data-mode={darkMode ? 'dark' : 'light'}
            data-reading-header-inset={overlayHeaderInset}
            data-pane-toolbar-boundary='true'
            style={
              {
                ...readerThemeStyle,
                ...toolbarLayoutStyle(layout),
                '--reader-overlay-header': `${overlayHeaderInset ?? 0}px`,
                '--reader-comment-panel-top': `${Math.max(overlayHeaderInset ?? 0, occupied.top)}px`,
                '--reader-comment-panel-bottom': `${commentBottomInset}px`
              } as CSSProperties
            }
            aria-busy={resolvedLoadingProgress ? true : undefined}
          >
            {invalidStoredProgress(data, resolvedRenderMode) && (
              <div role='status'>
                无法精确恢复阅读位置，已使用有效页码显示；原进度已保留
              </div>
            )}
            {readingPositionNotice && (
              <div role='status' className='hamster-reader__engine-notice'>
                {readingPositionMessage(readingPositionNotice)}
              </div>
            )}
            {resolvedLoadingProgress && (
              <section
                className='hamster-reader__loading-progress'
                data-testid='reader-loading-progress'
              >
                <div
                  className='hamster-reader__loading-progress-heading'
                  role='status'
                  aria-live='polite'
                  aria-atomic='true'
                >
                  <span>{resolvedLoadingProgress.label}</span>
                  <span data-testid='reader-loading-progress-percent'>
                    {resolvedLoadingProgress.percent.toFixed(0)}%
                  </span>
                </div>
                <progress
                  aria-label={resolvedLoadingProgress.label}
                  className='hamster-reader__loading-progress-bar'
                  max={100}
                  value={resolvedLoadingProgress.percent}
                />
              </section>
            )}

            {showUploadZone && (
              <button
                type='button'
                className={`hamster-reader__upload-zone ${isDragging ? 'hamster-reader__upload-zone--dragging' : ''}`}
                onDragOver={handleDragOver}
                onDragLeave={handleDragLeave}
                onDrop={handleDrop}
                onClick={handleClick}
                data-testid='upload-zone'
              >
                <input
                  ref={fileInputRef}
                  type='file'
                  accept={SUPPORTED_UPLOAD_ACCEPT}
                  onChange={handleInputChange}
                  className='hamster-reader__file-input'
                  data-testid='file-input'
                />
                <div className='hamster-reader__upload-content'>
                  <Icon
                    name='upload'
                    label='Upload'
                    className='hamster-reader__upload-icon'
                  />
                  <p className='hamster-reader__upload-text'>
                    {isDragging
                      ? 'Drop document here'
                      : 'Click or drag document to upload'}
                  </p>
                  <p className='hamster-reader__upload-hint'>
                    Supports {SUPPORTED_UPLOAD_COPY} files
                  </p>
                </div>
              </button>
            )}

            {showDocumentContent &&
              !showFileInfo &&
              !resolvedLoadingProgress && (
                <div
                  className='hamster-reader__content'
                  data-testid='reader-content'
                >
                  {renderDocumentContent()}
                  {hasCommentSidebar && hasDocumentPages && (
                    <>
                      <button
                        ref={commentTrigger}
                        type='button'
                        className='hamster-reader__comment-toggle'
                        aria-label='打开评论'
                        aria-expanded={commentTarget !== null}
                        aria-controls={commentSidebarId}
                        hidden={commentTarget !== null}
                        onClick={() => openComments({ focus: 'close' })}
                      >
                        <Icon name='comment' />
                      </button>
                      <CommentSidebar
                        key={commentSession}
                        id={commentSidebarId}
                        target={commentTarget}
                        comments={comments ?? EMPTY_READER_COMMENTS}
                        highlightText={commentHighlightText}
                        loadError={commentsError}
                        onChange={onCommentsChange}
                        onClose={closeComments}
                        onJump={(id) =>
                          popoverSelectionRef.current?.scrollToRange(id)
                        }
                        restoreFocus={restoreCommentFocus}
                      />
                    </>
                  )}
                </div>
              )}

            {!resolvedLoadingProgress &&
              chromeVisible &&
              hasDocumentPages &&
              (bottomBar === undefined ? (
                <DefaultBottomBar
                  showFileSwitcher={showFileSwitcher}
                  files={files}
                  currentFileKey={currentFileKey}
                  paneId={paneId}
                  busy={busy}
                  onSelectFile={onSelectFile}
                  onRequestRemove={onRequestRemove}
                  layout={layout}
                  outlineOpen={pageBrowserOpen}
                  onOutlineToggle={() => changePageBrowser(!pageBrowserOpen)}
                  darkMode={darkMode}
                  bottomBarRef={defaultBottomBarRef}
                  renderMode={resolvedRenderMode}
                  isEpub={isEpub || engineSource?.format === 'epub'}
                  ocrEnabled={resolvedOcrEnabled}
                  fontScale={fontScale}
                  layoutZoom={resolveBottomBarLayoutZoom(
                    resolvedRenderMode,
                    useVirtualPaper,
                    layoutZoom === 'fit-width'
                      ? layoutZoom
                      : resolvedLayoutScale
                  )}
                  resolvedLayoutScale={resolvedLayoutScale}
                  touchPanMode={resolvedTouchPanMode}
                  edgeCropEditing={resolvedEdgeCropEditing}
                  selectedTool={resolvedSelectedTool}
                  colors={colors ?? DEFAULT_BOTTOM_BAR_COLORS}
                  drawingStrokeColor={resolvedDrawingStrokeColor}
                  highlightColor={resolvedHighlightColor}
                  paintingSettings={resolvedPaintingSettings}
                  onPaintingSettingsChange={handlePaintingSettingsChange}
                  historyStatus={bottomBarHistoryStatus}
                  selectionRef={popoverSelectionRef}
                  onRenderModeChange={handleRenderModeChange}
                  onOcrChange={handleOcrChange}
                  onFontScaleChange={handleFontScaleChange}
                  onLayoutZoomChange={handleLayoutZoomChange}
                  onTouchPanModeChange={handleTouchPanModeChange}
                  onEdgeCropEditingChange={handleEdgeCropEditingChange}
                  onSelectedToolChange={handleSelectedToolChange}
                  onDrawingStrokeColorChange={handleDrawingStrokeColorChange}
                  onHighlightColorChange={handleHighlightColorChange}
                />
              ) : (
                bottomBar
              ))}

            {showFileInfo && (
              <div
                className='hamster-reader__file-info'
                data-testid='file-info'
              >
                <Icon
                  name='file'
                  label='File'
                  className='hamster-reader__file-icon'
                />
                <div className='hamster-reader__file-details'>
                  <p className='hamster-reader__file-name'>
                    {uploadedFile.name}
                  </p>
                  <p className='hamster-reader__file-meta'>
                    {formatFileSize(uploadedFile.size)} •{' '}
                    {uploadedFile.type || 'unknown type'}
                  </p>
                </div>
                <Button
                  type='button'
                  className='hamster-reader__upload-another'
                  onClick={handleClick}
                  data-testid='upload-another-btn'
                >
                  Upload Another
                </Button>
              </div>
            )}
          </div>
        </DrawingDocumentContext.Provider>
      </DrawingInputContext.Provider>
    </AnnotationHistoryContext.Provider>
  )
}
