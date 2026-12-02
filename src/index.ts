// Selection 库类型别名直接从 @hamster-note/selection re-export，
// 绕过 IntermediateDocumentViewer 中的 type alias 转发
// （TS 5.9 在 bundler + isolatedModules 下 export type X = ExternalType 存在已知问题）
export type { ReaderEngineSource } from './types/engineSource'
export type {
  MousePosition as ReaderMousePosition,
  OverlayRectType as ReaderSelectionOverlayRectType,
  SelectionRect as ReaderSelectionRectangle,
  SelectionTool as ReaderSelectionTool
} from '@hamster-note/selection'
export {
  buildReaderCommentTree,
  getCommentCountByHighlightId,
  getCommentsByHighlightId
} from './comments'
export {
  DefaultHighlightPopover,
  type DefaultPopoverContext,
  DefaultRectanglePopover,
  type DefaultRectanglePopoverProps,
  DefaultSelectionPopover
} from './components/DefaultPopover'
export type {
  CreateIntermediateDocumentRenderTimingOptions,
  IntermediateDocumentRenderTiming,
  IntermediateDocumentRenderTimingCallback,
  IntermediateDocumentRenderTimingClock,
  IntermediateDocumentRenderTimingEntry,
  IntermediateDocumentRenderTimingStage,
  IntermediateDocumentViewerProps,
  NormalizedRect,
  ReaderExtraOcr,
  ReaderIntermediateImage,
  ReaderIntermediateImageSerialized,
  ReaderInteractionMode,
  ReaderOcrOptions,
  ReaderPageRange,
  ReaderSavedSelection,
  ReaderSavedSelectionAnchor,
  ReaderSavedSelectionComment,
  ReaderSavedSelectionEditDetail,
  ReaderSavedSelectionRestoreResult,
  ReaderSavedSelectionRestoreStatus,
  ReaderSavedSelectionSegment,
  ReaderSavedSelectionVisualPage,
  ReaderSelectedTextSegment,
  ReaderSelectionOverlayRect,
  ReaderSelectionPayload,
  ReaderTextSelectionDetail,
  ReaderTouchPanMode,
  TextElementInfo
} from './components/IntermediateDocumentViewer'
export {
  buildSavedSelection,
  buildSelectionPayload,
  createIntermediateDocumentRenderTiming,
  denormalizePageRects,
  IntermediateDocumentViewer,
  normalizePageRects,
  resolveSavedSelection,
  textHash
} from './components/IntermediateDocumentViewer'
export {
  HIGHLIGHT_DEBUG_STORAGE_KEY,
  type HighlightDebugEvent,
  summarizeHighlightRanges,
  traceHighlight
} from './components/IntermediateDocumentViewer/highlightDebug'
export {
  FLOW_LAYOUT_PAGE_WIDTH,
  Page,
  type PageProps,
  type ReaderFlowLayoutPage,
  type ReaderPagePaintingMap,
  type ReaderPageRectSelectionMap,
  type ReaderPageTextSelectionMap,
  type ReaderPageTool
} from './components/Page'
export {
  Reader,
  type ReaderLoadingProgress,
  type ReaderProps,
  type ReaderProgressHandle,
  type ReaderRenderMode
} from './components/Reader'
export {
  useAnnotationHistory,
  type AnnotationHistoryController
} from './components/Reader/useAnnotationHistory'
export type {
  ReaderComment,
  ReaderCommentChangeDetail,
  ReaderCommentChangeSource,
  ReaderCommentDocument,
  ReaderCommentStorage,
  ReaderCommentsChangeHandler,
  ReaderCommentThreadNode
} from './types/comments'
export {
  READER_COMMENT_STORAGE_VERSION,
  createReaderComment,
  createReaderCommentStorage,
  decodeReaderComment,
  encodeReaderComment,
  parseComments,
  removeCommentSubtree,
  serializeComments
} from './storage/commentStorage'
export { getDefaultBottomBarHighlightColor } from './components/Reader/defaultBottomBarConfig'
export type { ReaderFontScale } from './types/fontScale'
export type { ReaderColorOption } from './types/readerOptions'
export type {
  ReaderBookmark,
  ReaderData,
  ReaderEdgeCrop,
  ReaderPageEdgeCrop,
  ReaderPagePositionBookmark,
  ReaderLayoutReadingProgress,
  ReaderPdfLayoutZoom,
  ReaderTextAnchor,
  ReaderTextReadingProgress,
  ReaderVirtualPaperState
} from './types/readerData'
export type {
  ReaderAnnotationHistoryChangeDetail,
  ReaderAnnotationHistoryChangeSource,
  ReaderAnnotationHistoryOptions,
  ReaderAnnotationHistoryStatus,
  ReaderAnnotationHistoryValue,
  ReaderHighlightPopover,
  ReaderLinkedSelectionData,
  ReaderLinkedSelectionRange,
  ReaderRectanglePopover,
  ReaderSelectionEndpoint,
  ReaderSelectionRange,
  ReaderSelectionRect,
  ReaderSelectionRef
} from './types/selection'

export type ReaderInteractiveProps = Pick<
  import('./components/Reader').ReaderProps,
  | 'data'
  | 'onDataChange'
  | 'ocr'
  | 'onOcrChange'
  | 'extraOCR'
  | 'onSelectText'
  | 'onTextSelectionChange'
  | 'onTextSelectionEnd'
  | 'interactionMode'
  | 'renderMode'
  | 'darkMode'
  | 'onRenderModeChange'
  | 'fontScale'
  | 'onFontScaleChange'
  | 'touchPanMode'
  | 'onTouchPanModeChange'
  | 'ranges'
  | 'selectedRangeId'
  | 'onSelect'
  | 'onLinkedDataChange'
  | 'onLinkedSelect'
  | 'onLinkedUpdateRange'
  | 'onLinkedSelectRange'
  | 'onSelectRange'
  | 'onUpdateRange'
  | 'onSelectionStart'
  | 'onSelectionEnd'
  | 'onHighlight'
  | 'onDragHighlight'
  | 'highlightDragHandoff'
  | 'onRemoveRange'
  | 'onHighlightColorChange'
  | 'highlightColor'
  | 'selectionColor'
  | 'showSelectionMagnifier'
  | 'selectionPopover'
  | 'highlightPopover'
  | 'onCommentHighlight'
  | 'onCommentRect'
  | 'comments'
  | 'onCommentsChange'
  | 'selectionRef'
  | 'overlayRectType'
  | 'tool'
  | 'rects'
  | 'selectedRectId'
  | 'rectPopover'
  | 'onCreateRect'
  | 'onSelectRect'
  | 'onUpdateRect'
  | 'onRemoveRect'
  | 'annotationHistory'
  | 'onAnnotationHistoryChange'
  | 'containMarginX'
  | 'containMarginTop'
  | 'containMarginBottom'
  | 'containMarginY'
  | 'showPageBrowser'
  | 'onPageBrowserClose'
  | 'bookmarks'
  | 'onToggleBookmark'
  | 'bookmarkedPageNumbers'
  | 'onTogglePageBookmark'
  | 'selectedTool'
  | 'onSelectedToolChange'
  | 'colors'
  | 'paintingTool'
  | 'drawingStrokeColor'
  | 'onDrawingStrokeColorChange'
  | 'pagePaintings'
  | 'defaultPagePaintings'
  | 'onPagePaintingChange'
  | 'onPagePaintingsChange'
  | 'edgeCropEditing'
  | 'onEdgeCropEditingChange'
  | 'bottomBar'
  | 'files'
  | 'currentFileKey'
  | 'paneId'
  | 'busy'
  | 'onSelectFile'
  | 'onRequestRemove'
  | 'layout'
  | 'onPageBrowserOpenChange'
>

export type { EditorDocument, PageGeometry } from '@hamster-note/painting/core'
export type {
  LayeredEditorTool,
  LayeredToolsSnapshot
} from '@hamster-note/painting/core'

export {
  ReaderFileWorkspace,
  type ReaderFileWorkspaceProps
} from './components/ReaderFileWorkspace'
export {
  ReaderFileSession,
  ReaderFileResourcePool,
  type ReaderFileAdapter,
  type ReaderFileDocument,
  type ReaderFileHost,
  type ReaderFilePosition,
  type ReaderFileState,
  type ReaderFileTransaction,
  type ReaderFileView
} from './workspace/readerFileSession'
export type {
  PaneToolbarLayout,
  ToolbarFile,
  ToolbarFileRequest,
  ToolbarRequestResult,
  ToolbarFileNavigationProps
} from '@hamster-note/painting/toolbar'
export { createReaderByteFileAdapter } from './workspace/readerByteFileAdapter'
export { createReaderHostWorkspace } from './host/readerHostWorkspace'
export {
  parseReaderSessionReplacement,
  type ReaderSessionReplacement
} from './bridge/sessionReplacement'

export type {
  ReaderHighlightGesture,
  ReaderHighlightDragHandoff,
  ReaderHighlightDragCancelReason
} from './types/highlightDrag'
export { HIGHLIGHT_HANDOFF_TIMEOUT_MS } from './types/highlightDrag'
