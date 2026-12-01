import { Button, Icon, confirm } from '@hamster-note/components'
import type { EditorDocument } from '@hamster-note/painting/core'
import { scrollIntoViewIfAttached } from '../scrollIntoViewIfAttached'
import type { CSSProperties, KeyboardEvent, RefObject, ReactNode } from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type {
  ReaderSelectionRange,
  ReaderSelectionRectangle
} from '../../types/selection'
import type { ReaderBookmark } from '../../types/readerData'
import { hasDrawingObjects } from '../PageDrawingLayer'
import {
  PageBookmarkButton,
  PageBrowserBookmarksPanel
} from './PageBrowserBookmarks'
import { PageBrowserDrawingPreview } from './PageBrowserDrawingPreview'
import { parsePublicPageId } from './rangeJumpHelpers'
import { getBookmarkKey } from './textAnchor'
import { usePageBrowserDrag } from './usePageBrowserDrag'

type PageBrowserTab = 'pages' | 'outline' | 'highlights' | 'bookmarks'

type HighlightItemStyle = CSSProperties & {
  readonly '--hamster-reader-highlight-color': string
}

type PageSize = { readonly width: number; readonly height: number }

type PageBrowserProps = {
  readonly outline?: ReactNode | ((isActive: boolean) => ReactNode)
  readonly resetKey?: unknown
  readonly isOpen: boolean
  readonly pageNumbers: readonly number[]
  readonly pageSizesByPageNumber: ReadonlyMap<number, PageSize>
  readonly baseImagesByPageNumber: ReadonlyMap<number, string>
  readonly previewErrors?: ReadonlySet<number>
  readonly onRetryPreview?: () => void
  readonly pagePaintings?: Readonly<Record<string, EditorDocument>>
  readonly onPageVisibilityChange: (
    pageNumber: number,
    isVisible: boolean
  ) => void
  readonly onNavigateToPage: (pageNumber: number) => void
  /** 主题色（CSS color），用于选中项的 outline 及 tab 配色。默认 '#2563eb'。 */
  readonly themeColor?: string
  /** 主视图中当前可见的页码集合，这些页码在侧栏中标记为选中态。 */
  readonly visiblePageNumbers?: ReadonlySet<number>
  /** 侧栏列表顶部留白（px），与主视图 containMarginTop 对齐。 */
  readonly containMarginTop?: number
  /** 侧栏列表底部留白（px），与主视图 containMarginBottom 对齐。 */
  readonly containMarginBottom?: number
  /** 高亮 range 列表，用于在高亮 tab 中展示。 */
  readonly ranges?: readonly ReaderSelectionRange[]
  /** 当前选中的高亮 range ID。 */
  readonly selectedRangeId?: string | null
  /** 点击高亮项时触发选中（不滚动）。 */
  readonly onSelectRange?: (id: string | null) => void
  /** 点击高亮项时触发滚动定位到该 range。 */
  readonly onNavigateToRange?: (id: string) => void
  /** 每个 rangeId 对应的评论数量，用于在高亮项上展示评论计数徽章。 */
  readonly commentCountByRangeId?: Readonly<Record<string, number>>
  readonly onOpenHighlightComments?: (id: string) => void
  /** 矩形框选列表，与 ranges 一起在高亮 tab 中展示。 */
  readonly rects?: readonly ReaderSelectionRectangle[]
  /** 当前选中的矩形框选 ID。 */
  readonly selectedRectId?: string | null
  /** 点击矩形框选项时触发选中（不滚动）。 */
  readonly onSelectRect?: (id: string | null) => void
  /** 点击矩形框选项时触发滚动定位到该 rect。 */
  readonly onNavigateToRect?: (id: string) => void
  /** 每个 rectId 对应的评论数量，用于在矩形框选项上展示评论计数徽章。 */
  readonly commentCountByRectId?: Readonly<Record<string, number>>
  /** 删除高亮 range 时触发。 */
  readonly onDeleteRange?: (id: string) => void
  /** 删除矩形框选时触发。 */
  readonly onDeleteRect?: (id: string) => void
  readonly showPagesTab?: boolean
  /** 初始选中的 tab；缺省时页面模式为 pages，其余为 highlights。 */
  readonly defaultTab?: PageBrowserTab
  readonly bookmarks?: readonly ReaderBookmark[]
  readonly currentBookmark?: ReaderBookmark
  readonly currentPageNumber?: number
  readonly activeBookmarkKey?: string
  readonly onNavigateToBookmark?: (bookmark: ReaderBookmark) => void
  readonly isBookmarkNavigationEnabled?: (bookmark: ReaderBookmark) => boolean
  readonly onToggleBookmark?: (bookmark: ReaderBookmark) => void
  readonly bookmarkedPageNumbers?: readonly number[]
  readonly onTogglePageBookmark?: (pageNumber: number) => void
  /** 侧栏被手势关闭时通知受控宿主同步开关状态。 */
  readonly onClose?: () => void
}

type RectPreviewGeometry = {
  readonly aspectRatio: string
  readonly imageStyle: React.CSSProperties
}

function getTabClassName(isActive: boolean): string {
  return [
    'hamster-reader__page-browser-tab',
    isActive ? 'hamster-reader__page-browser-tab--active' : ''
  ]
    .filter(Boolean)
    .join(' ')
}

type PageBrowserTabsProps = {
  readonly activeTab: PageBrowserTab
  readonly isOpen: boolean
  readonly showPagesTab: boolean
  readonly showOutlineTab: boolean
  readonly onSelectTab: (tab: PageBrowserTab) => void
}

const tabLabels: Readonly<Record<PageBrowserTab, string>> = {
  pages: '页面',
  outline: '目录',
  highlights: '高亮',
  bookmarks: '书签'
}

function resolveDefaultTab(
  requested: PageBrowserTab | undefined,
  showPagesTab: boolean,
  showOutlineTab: boolean
): PageBrowserTab {
  const fallback: PageBrowserTab = showPagesTab ? 'pages' : 'highlights'
  if (requested === 'pages' && !showPagesTab) return fallback
  if (requested === 'outline' && !showOutlineTab) return fallback
  return requested ?? fallback
}

function PageBrowserTabs({
  activeTab,
  isOpen,
  showPagesTab,
  showOutlineTab,
  onSelectTab
}: PageBrowserTabsProps) {
  const tabs: readonly PageBrowserTab[] = [
    ...(showPagesTab ? (['pages'] as const) : []),
    ...(showOutlineTab ? (['outline'] as const) : []),
    'highlights',
    'bookmarks'
  ]
  const handleKeyDown = (
    event: KeyboardEvent<HTMLButtonElement>,
    currentTab: PageBrowserTab
  ) => {
    const currentIndex = tabs.indexOf(currentTab)
    const nextIndex = (() => {
      switch (event.key) {
        case 'ArrowRight':
          return (currentIndex + 1) % tabs.length
        case 'ArrowLeft':
          return (currentIndex - 1 + tabs.length) % tabs.length
        case 'Home':
          return 0
        case 'End':
          return tabs.length - 1
        default:
          return null
      }
    })()
    if (nextIndex === null) return

    event.preventDefault()
    onSelectTab(tabs[nextIndex])
    event.currentTarget.parentElement
      ?.querySelectorAll<HTMLButtonElement>('[role="tab"]')
      [nextIndex]?.focus()
  }

  return (
    <div
      className={`hamster-reader__page-browser-tabs${
        showOutlineTab ? ' hamster-reader__page-browser-tabs--with-outline' : ''
      }`}
      role='tablist'
    >
      {tabs.map((tab) => (
        <button
          key={tab}
          type='button'
          role='tab'
          data-tab={tab}
          aria-selected={activeTab === tab}
          className={getTabClassName(activeTab === tab)}
          tabIndex={isOpen && activeTab === tab ? 0 : -1}
          onClick={() => onSelectTab(tab)}
          onKeyDown={(event) => handleKeyDown(event, tab)}
        >
          {tabLabels[tab]}
        </button>
      ))}
    </div>
  )
}

type PageBrowserPagesPanelProps = {
  readonly activeTab: PageBrowserTab
  readonly pageNumbers: readonly number[]
  readonly pageSizesByPageNumber: ReadonlyMap<number, PageSize>
  readonly baseImagesByPageNumber: ReadonlyMap<number, string>
  readonly previewErrors?: ReadonlySet<number>
  readonly onRetryPreview?: () => void
  readonly visiblePageNumbers?: ReadonlySet<number>
  readonly bookmarkedPages: ReadonlySet<number>
  readonly isOpen: boolean
  readonly scrollRootRef: RefObject<HTMLDivElement | null>
  readonly listStyle: CSSProperties
  readonly onNavigateToPage: (pageNumber: number) => void
  readonly onTogglePageBookmark?: (pageNumber: number) => void
}

function PageBrowserPagesPanel({
  activeTab,
  pageNumbers,
  pageSizesByPageNumber,
  baseImagesByPageNumber,
  previewErrors,
  onRetryPreview,
  visiblePageNumbers,
  bookmarkedPages,
  isOpen,
  scrollRootRef,
  listStyle,
  onNavigateToPage,
  onTogglePageBookmark
}: PageBrowserPagesPanelProps) {
  return (
    <div
      className='hamster-reader__page-browser-panel'
      role='tabpanel'
      hidden={activeTab !== 'pages'}
    >
      <div
        ref={scrollRootRef}
        className='hamster-reader__page-browser-list'
        style={listStyle}
      >
        {pageNumbers.map((pageNumber) => {
          const pageSize =
            pageSizesByPageNumber.get(pageNumber) ??
            pageSizesByPageNumber.values().next().value
          const baseImage = baseImagesByPageNumber.get(pageNumber)
          const aspectRatio = pageSize
            ? `${pageSize.width} / ${pageSize.height}`
            : '3 / 4'
          const isSelected = visiblePageNumbers?.has(pageNumber) ?? false
          const itemClassName = [
            'hamster-reader__page-browser-item',
            isSelected ? 'hamster-reader__page-browser-item--selected' : ''
          ]
            .filter(Boolean)
            .join(' ')

          return (
            <div key={pageNumber} className='hamster-reader__page-browser-page'>
              <button
                type='button'
                className={itemClassName}
                aria-label={`Go to page ${pageNumber}`}
                aria-current={isSelected ? 'page' : undefined}
                tabIndex={isOpen ? 0 : -1}
                data-page-number={pageNumber}
                data-testid={`page-browser-page-${pageNumber}`}
                onClick={() => onNavigateToPage(pageNumber)}
              >
                <span
                  className='hamster-reader__page-browser-preview'
                  style={
                    {
                      aspectRatio,
                      '--page-browser-aspect': pageSize
                        ? pageSize.width / pageSize.height
                        : 0.75
                    } as CSSProperties
                  }
                >
                  {baseImage ? (
                    <img
                      src={baseImage}
                      alt=''
                      className='hamster-reader__page-browser-image'
                      draggable={false}
                    />
                  ) : (
                    <span
                      className='hamster-reader__page-browser-placeholder'
                      aria-hidden='true'
                    />
                  )}
                </span>
                <span className='hamster-reader__page-browser-page-number'>
                  {pageNumber}
                </span>
              </button>
              {previewErrors?.has(pageNumber) && (
                <Button size='small' onClick={onRetryPreview}>
                  第 {pageNumber} 页预览失败，重试
                </Button>
              )}
              <PageBookmarkButton
                pageNumber={pageNumber}
                isBookmarked={bookmarkedPages.has(pageNumber)}
                isOpen={isOpen}
                isEnabled={onTogglePageBookmark !== undefined}
                onToggle={onTogglePageBookmark}
              />
            </div>
          )
        })}
      </div>
    </div>
  )
}

/** PageBrowser 接收运行时 rect，其 selectionId 可能带 reader scope 前缀。 */
function parseRectPageNumber(selectionId: string | undefined): number | null {
  if (!selectionId) return null
  const publicPageId = selectionId.slice(selectionId.lastIndexOf(':') + 1)
  return parsePublicPageId(publicPageId)
}

/**
 * 把 rect 转成页面像素，再用一个 overflow:hidden 容器直接裁切整页缩略图。
 * 该方案不生成 Canvas/data URL，避免异步加载、跨域污染及额外内存占用。
 */
function getRectPreviewGeometry(
  selectionRect: ReaderSelectionRectangle,
  pageSize: { readonly width: number; readonly height: number }
): RectPreviewGeometry | null {
  const { width: pageWidth, height: pageHeight } = pageSize
  const { x, y, width, height } = selectionRect.rect
  if (
    ![pageWidth, pageHeight, x, y, width, height].every(Number.isFinite) ||
    pageWidth <= 0 ||
    pageHeight <= 0 ||
    width <= 0 ||
    height <= 0
  ) {
    return null
  }

  const coordinateScale =
    selectionRect.overlayRectType === 'px'
      ? { x: 1, y: 1 }
      : { x: pageWidth / 100, y: pageHeight / 100 }
  const left = Math.max(0, Math.min(pageWidth, x * coordinateScale.x))
  const top = Math.max(0, Math.min(pageHeight, y * coordinateScale.y))
  const right = Math.max(
    left,
    Math.min(pageWidth, (x + width) * coordinateScale.x)
  )
  const bottom = Math.max(
    top,
    Math.min(pageHeight, (y + height) * coordinateScale.y)
  )
  const cropWidth = right - left
  const cropHeight = bottom - top
  if (cropWidth <= 0 || cropHeight <= 0) return null

  return {
    aspectRatio: `${cropWidth} / ${cropHeight}`,
    imageStyle: {
      width: `${(pageWidth / cropWidth) * 100}%`,
      height: `${(pageHeight / cropHeight) * 100}%`,
      left: `${(-left / cropWidth) * 100}%`,
      top: `${(-top / cropHeight) * 100}%`,
      maxWidth: 'none'
    }
  }
}

export function PageBrowser({
  outline,
  resetKey,
  isOpen,
  pageNumbers,
  pageSizesByPageNumber,
  baseImagesByPageNumber,
  previewErrors,
  onRetryPreview,
  pagePaintings,
  onPageVisibilityChange,
  onNavigateToPage,
  themeColor,
  visiblePageNumbers,
  containMarginTop,
  containMarginBottom,
  ranges,
  selectedRangeId,
  onSelectRange,
  onNavigateToRange,
  commentCountByRangeId,
  onOpenHighlightComments,
  rects,
  selectedRectId,
  onSelectRect,
  onNavigateToRect,
  commentCountByRectId,
  onDeleteRange,
  onDeleteRect,
  showPagesTab = true,
  defaultTab: defaultTabProp,
  bookmarks,
  currentBookmark,
  currentPageNumber: currentPageNumberProp,
  activeBookmarkKey,
  onNavigateToBookmark,
  isBookmarkNavigationEnabled,
  onToggleBookmark,
  bookmarkedPageNumbers,
  onTogglePageBookmark,
  onClose
}: PageBrowserProps) {
  const showOutlineTab = outline !== undefined
  const defaultTab = resolveDefaultTab(
    defaultTabProp,
    showPagesTab,
    showOutlineTab
  )
  const [activeTab, setActiveTab] = useState<PageBrowserTab>(defaultTab)
  const highlightRanges = ranges ?? []
  const highlightRects = rects ?? []
  const bookmarkedPages = useMemo(() => {
    const bookmarkSet = new Set(bookmarkedPageNumbers ?? [])
    return pageNumbers.filter((pageNumber) => bookmarkSet.has(pageNumber))
  }, [bookmarkedPageNumbers, pageNumbers])
  const bookmarkSet = useMemo(() => new Set(bookmarkedPages), [bookmarkedPages])
  const currentPageNumber =
    currentPageNumberProp ??
    (visiblePageNumbers && visiblePageNumbers.size > 0
      ? Math.min(...visiblePageNumbers)
      : pageNumbers[0])
  const observableItemsKey = (() => {
    switch (activeTab) {
      case 'pages':
        return pageNumbers.join(',')
      case 'outline':
        return ''
      case 'highlights':
        return highlightRects
          .map((rect) => `${rect.id}:${rect.selectionId ?? ''}`)
          .join(',')
      case 'bookmarks':
        return bookmarks
          ? bookmarks.map(getBookmarkKey).join(',')
          : bookmarkedPages.join(',')
    }
  })()

  const navRef = useRef<HTMLElement>(null)
  const restoreFocusRef = useRef<HTMLElement | null>(null)
  const wasOpenRef = useRef(false)
  const pagesScrollRootRef = useRef<HTMLDivElement>(null)
  const highlightsScrollRootRef = useRef<HTMLDivElement>(null)
  const bookmarksScrollRootRef = useRef<HTMLDivElement>(null)
  const [dismissedByGesture, setDismissedByGesture] = useState(false)
  const effectiveOpen = isOpen && !dismissedByGesture

  useEffect(() => {
    if (!isOpen) setDismissedByGesture(false)
  }, [isOpen])

  useEffect(() => {
    const tablist =
      navRef.current?.querySelector<HTMLElement>('[role="tablist"]')
    const shouldMoveFocus =
      tablist?.contains(tablist.ownerDocument.activeElement) ?? false
    setActiveTab(defaultTab)
    if (shouldMoveFocus) {
      tablist
        ?.querySelector<HTMLButtonElement>(`[data-tab="${defaultTab}"]`)
        ?.focus()
    }
  }, [defaultTab, resetKey])

  useEffect(() => {
    if (activeTab === 'outline' && !showOutlineTab) {
      setActiveTab(defaultTab)
    }
  }, [activeTab, defaultTab, showOutlineTab])

  const handleDismiss = useCallback(() => {
    setDismissedByGesture(true)
    onClose?.()
  }, [onClose])

  useEffect(() => {
    const wasOpen = wasOpenRef.current
    wasOpenRef.current = effectiveOpen
    if (effectiveOpen && !wasOpen) {
      setActiveTab(defaultTab)
      const activeElement = navRef.current?.ownerDocument.activeElement
      restoreFocusRef.current =
        activeElement instanceof HTMLElement &&
        !navRef.current?.contains(activeElement)
          ? activeElement
          : null
      navRef.current
        ?.querySelector<HTMLButtonElement>(
          '.hamster-reader__page-browser-close'
        )
        ?.focus()
      return
    }
    if (!effectiveOpen && wasOpen) {
      restoreFocusRef.current?.focus()
      restoreFocusRef.current = null
    }
  }, [defaultTab, effectiveOpen])

  useEffect(() => {
    if (!effectiveOpen) return
    const ownerDocument = navRef.current?.ownerDocument
    if (!ownerDocument) return
    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      handleDismiss()
    }
    ownerDocument.addEventListener('keydown', handleKeyDown)
    return () => ownerDocument.removeEventListener('keydown', handleKeyDown)
  }, [effectiveOpen, handleDismiss])
  const isDragging = usePageBrowserDrag({
    elementRef: navRef,
    isOpen: effectiveOpen,
    onDismiss: handleDismiss
  })

  useEffect(() => {
    const scrollRoot = (() => {
      switch (activeTab) {
        case 'pages':
          return pagesScrollRootRef.current
        case 'outline':
          return null
        case 'highlights':
          return highlightsScrollRootRef.current
        case 'bookmarks':
          return bookmarksScrollRootRef.current
      }
    })()
    if (
      !effectiveOpen ||
      !scrollRoot ||
      observableItemsKey.length === 0 ||
      typeof IntersectionObserver === 'undefined'
    ) {
      return
    }

    const elementVisibility = new Map<Element, boolean>()
    let reportedPages = new Set<number>()

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          elementVisibility.set(entry.target, entry.isIntersecting)
        })

        // 同一页面可能有多个矩形。只要其中任意一个仍在视口，就继续保护该页。
        const nextPages = new Set<number>()
        elementVisibility.forEach((visible, element) => {
          const pageNumber = Number((element as HTMLElement).dataset.pageNumber)
          if (visible && Number.isFinite(pageNumber)) nextPages.add(pageNumber)
        })
        nextPages.forEach((pageNumber) => {
          if (!reportedPages.has(pageNumber)) {
            onPageVisibilityChange(pageNumber, true)
          }
        })
        reportedPages.forEach((pageNumber) => {
          if (!nextPages.has(pageNumber)) {
            onPageVisibilityChange(pageNumber, false)
          }
        })
        reportedPages = nextPages
      },
      { root: scrollRoot }
    )

    const pageButtons =
      scrollRoot.querySelectorAll<HTMLElement>('[data-page-number]')
    pageButtons.forEach((button) => {
      observer.observe(button)
    })

    return () => {
      observer.disconnect()
      reportedPages.forEach((pageNumber) => {
        onPageVisibilityChange(pageNumber, false)
      })
    }
  }, [activeTab, effectiveOpen, onPageVisibilityChange, observableItemsKey])

  // 主视图滚动到新页面时，侧栏自动滚动到第一个可见页面
  useEffect(() => {
    if (
      !effectiveOpen ||
      activeTab !== 'pages' ||
      !pagesScrollRootRef.current ||
      !visiblePageNumbers ||
      visiblePageNumbers.size === 0
    ) {
      return
    }

    const firstVisiblePage = Math.min(...visiblePageNumbers)
    const targetButton = pagesScrollRootRef.current.querySelector<HTMLElement>(
      `[data-page-number="${firstVisiblePage}"]`
    )
    scrollIntoViewIfAttached(targetButton, {
      block: 'nearest',
      behavior: 'auto'
    })
  }, [activeTab, effectiveOpen, visiblePageNumbers])

  const className = [
    'hamster-reader__page-browser',
    effectiveOpen ? 'hamster-reader__page-browser--open' : '',
    isDragging ? 'hamster-reader__page-browser--dragging' : ''
  ]
    .filter(Boolean)
    .join(' ')

  // 主题色通过 CSS 变量传递，SCSS 中通过 var(--hamster-reader-theme-color) 消费。
  // 顶部留白作用在侧栏容器上，使 tab 与 list 一起下移。
  const containerStyle = {
    '--hamster-reader-theme-color': themeColor ?? '#2563eb',
    paddingTop: `max(${containMarginTop ?? 0}px, var(--reader-overlay-header, 0px))`,
    paddingBottom:
      typeof containMarginBottom === 'number'
        ? `${containMarginBottom}px`
        : undefined
  } as CSSProperties

  // Reserve the occluded area outside the scrolling frame, for every tab.
  const listStyle: CSSProperties = {}

  // 点击高亮项：先选中再滚动定位
  const handleHighlightClick = (rangeId: string) => {
    onSelectRange?.(rangeId)
    onNavigateToRange?.(rangeId)
  }

  // 点击矩形框选项：先选中再滚动定位
  const handleRectClick = (rectId: string) => {
    onSelectRect?.(rectId)
    onNavigateToRect?.(rectId)
  }

  const handleDeleteRange = async (range: ReaderSelectionRange) => {
    const shouldDelete = await confirm({
      title: '删除高亮？',
      description: `删除“${range.text || '(空选区)'}”高亮后无法恢复。`,
      confirmText: '删除',
      cancelText: '取消',
      tone: 'danger'
    })
    if (shouldDelete) onDeleteRange?.(range.id)
  }

  const handleDeleteRect = async (rect: ReaderSelectionRectangle) => {
    const pageNumber = parseRectPageNumber(rect.selectionId)
    const pageLabel = pageNumber === null ? '' : `第${pageNumber}页`
    const shouldDelete = await confirm({
      title: '删除矩形选区？',
      description: `删除${pageLabel}矩形选区后无法恢复。`,
      confirmText: '删除',
      cancelText: '取消',
      tone: 'danger'
    })
    if (shouldDelete) onDeleteRect?.(rect.id)
  }

  return (
    <nav
      ref={navRef}
      className={className}
      aria-label='Page browser'
      aria-hidden={!effectiveOpen}
      inert={!effectiveOpen}
      data-testid='page-browser'
      style={containerStyle}
    >
      <div className='hamster-reader__page-browser-toolbar'>
        <span className='hamster-reader__page-browser-title'>页面浏览</span>
        <Button
          type='button'
          size='small'
          variant='ghost'
          className='hamster-reader__page-browser-close'
          aria-label='关闭页面浏览'
          tabIndex={effectiveOpen ? 0 : -1}
          onClick={handleDismiss}
        >
          <Icon name='close' />
        </Button>
      </div>
      <PageBrowserTabs
        activeTab={activeTab}
        isOpen={effectiveOpen}
        showPagesTab={showPagesTab}
        showOutlineTab={showOutlineTab}
        onSelectTab={setActiveTab}
      />

      {showOutlineTab ? (
        <div
          className='hamster-reader__page-browser-panel'
          role='tabpanel'
          hidden={activeTab !== 'outline'}
          data-testid='page-browser-outline-panel'
        >
          <div className='hamster-reader__page-browser-outline'>
            {typeof outline === 'function'
              ? outline(activeTab === 'outline' && effectiveOpen)
              : outline}
          </div>
        </div>
      ) : null}

      {showPagesTab ? (
        <PageBrowserPagesPanel
          activeTab={activeTab}
          pageNumbers={pageNumbers}
          pageSizesByPageNumber={pageSizesByPageNumber}
          baseImagesByPageNumber={baseImagesByPageNumber}
          previewErrors={previewErrors}
          onRetryPreview={onRetryPreview}
          visiblePageNumbers={visiblePageNumbers}
          bookmarkedPages={bookmarkSet}
          isOpen={effectiveOpen}
          scrollRootRef={pagesScrollRootRef}
          listStyle={listStyle}
          onNavigateToPage={onNavigateToPage}
          onTogglePageBookmark={onTogglePageBookmark}
        />
      ) : null}

      {/* 高亮列表面板 */}
      <div
        className='hamster-reader__page-browser-panel'
        role='tabpanel'
        hidden={activeTab !== 'highlights'}
      >
        <div
          ref={highlightsScrollRootRef}
          className='hamster-reader__highlight-list'
          style={listStyle}
        >
          {highlightRanges.length === 0 && highlightRects.length === 0 ? (
            <p className='hamster-reader__highlight-empty'>暂无高亮</p>
          ) : (
            <>
              {highlightRanges.map((range) => {
                const isSelected = selectedRangeId === range.id
                const commentCount = commentCountByRangeId?.[range.id] ?? 0
                const highlightColor = range.markerStyle?.backgroundColor

                const itemClassName = [
                  'hamster-reader__highlight-item',
                  highlightColor
                    ? 'hamster-reader__highlight-item--colored'
                    : '',
                  isSelected ? 'hamster-reader__highlight-item--selected' : ''
                ]
                  .filter(Boolean)
                  .join(' ')

                const itemStyle: HighlightItemStyle | undefined = highlightColor
                  ? {
                      '--hamster-reader-highlight-color': highlightColor
                    }
                  : undefined

                return (
                  <div
                    key={range.id}
                    className={itemClassName}
                    style={itemStyle}
                  >
                    <Button
                      type='button'
                      variant='ghost'
                      size='small'
                      className='hamster-reader__highlight-content'
                      aria-label={`跳转到高亮：${range.text || '(空选区)'}`}
                      aria-current={isSelected ? 'true' : undefined}
                      tabIndex={effectiveOpen ? 0 : -1}
                      data-range-id={range.id}
                      data-testid={`page-browser-highlight-${range.id}`}
                      onClick={() => handleHighlightClick(range.id)}
                    >
                      <span className='hamster-reader__highlight-text'>
                        {range.text || '(空选区)'}
                      </span>
                      {commentCount > 0 && !onOpenHighlightComments && (
                        <span
                          className='hamster-reader__highlight-comment-badge'
                          role='img'
                          aria-label={`${commentCount} 条评论`}
                        >
                          <Icon name='comment' />
                          <span className='hamster-reader__highlight-comment-count'>
                            {commentCount}
                          </span>
                        </span>
                      )}
                    </Button>
                    {commentCount > 0 && onOpenHighlightComments && (
                      <Button
                        type='button'
                        variant='secondary'
                        size='small'
                        ghost
                        className='hamster-reader__highlight-comment-badge'
                        aria-label={`${commentCount} 条评论`}
                        onClick={() => onOpenHighlightComments(range.id)}
                      >
                        <Icon name='comment' />
                        <span className='hamster-reader__highlight-comment-count'>
                          {commentCount}
                        </span>
                      </Button>
                    )}
                    {onDeleteRange && (
                      <Button
                        type='button'
                        variant='danger'
                        size='small'
                        ghost
                        className='hamster-reader__highlight-delete'
                        aria-label={`删除高亮：${range.text || '(空选区)'}`}
                        tabIndex={effectiveOpen ? 0 : -1}
                        data-testid={`page-browser-delete-highlight-${range.id}`}
                        onClick={() => void handleDeleteRange(range)}
                      >
                        <Icon name='delete' />
                      </Button>
                    )}
                  </div>
                )
              })}
              {highlightRects.map((rect) => {
                const isSelected = selectedRectId === rect.id
                const commentCount = commentCountByRectId?.[rect.id] ?? 0
                const pageNumber = parseRectPageNumber(rect.selectionId)
                const baseImage =
                  pageNumber === null
                    ? undefined
                    : baseImagesByPageNumber.get(pageNumber)
                const pageSize =
                  pageNumber === null
                    ? undefined
                    : pageSizesByPageNumber.get(pageNumber)
                const previewGeometry = pageSize
                  ? getRectPreviewGeometry(rect, pageSize)
                  : null
                const publicPageId =
                  pageNumber === null ? null : `page-${pageNumber}`
                const drawingValue = publicPageId
                  ? pagePaintings?.[publicPageId]
                  : undefined
                const ariaLabel =
                  pageNumber !== null
                    ? `跳转到矩形选区：第${pageNumber}页`
                    : '跳转到矩形选区'
                const markerColor = rect.markerStyle?.backgroundColor

                const itemClassName = [
                  'hamster-reader__highlight-item',
                  'hamster-reader__highlight-item--rect',
                  markerColor ? 'hamster-reader__highlight-item--colored' : '',
                  isSelected ? 'hamster-reader__highlight-item--selected' : ''
                ]
                  .filter(Boolean)
                  .join(' ')
                const itemStyle: HighlightItemStyle | undefined = markerColor
                  ? {
                      '--hamster-reader-highlight-color': markerColor
                    }
                  : undefined

                return (
                  <div
                    key={rect.id}
                    className={itemClassName}
                    style={itemStyle}
                  >
                    <Button
                      type='button'
                      variant='ghost'
                      size='small'
                      className='hamster-reader__highlight-content'
                      aria-label={ariaLabel}
                      aria-current={isSelected ? 'true' : undefined}
                      tabIndex={effectiveOpen ? 0 : -1}
                      data-rect-id={rect.id}
                      data-page-number={pageNumber ?? undefined}
                      data-testid={`page-browser-rect-${rect.id}`}
                      onClick={() => handleRectClick(rect.id)}
                    >
                      {baseImage && previewGeometry ? (
                        <span
                          className='hamster-reader__highlight-rect-preview'
                          data-testid={`page-browser-rect-preview-${rect.id}`}
                          style={{ aspectRatio: previewGeometry.aspectRatio }}
                        >
                          <img
                            src={baseImage}
                            alt=''
                            className='hamster-reader__highlight-rect-screenshot'
                            draggable={false}
                            style={previewGeometry.imageStyle}
                          />
                          {publicPageId &&
                            pageSize &&
                            drawingValue &&
                            hasDrawingObjects(drawingValue) && (
                              <PageBrowserDrawingPreview
                                pageId={`${publicPageId}-${rect.id}`}
                                pageSize={pageSize}
                                value={drawingValue}
                                style={previewGeometry.imageStyle}
                              />
                            )}
                        </span>
                      ) : (
                        <span
                          className='hamster-reader__highlight-rect-placeholder'
                          aria-hidden='true'
                        />
                      )}
                      {commentCount > 0 && (
                        <span
                          className='hamster-reader__highlight-comment-badge'
                          role='img'
                          aria-label={`${commentCount} 条评论`}
                        >
                          <Icon name='comment' />
                          <span className='hamster-reader__highlight-comment-count'>
                            {commentCount}
                          </span>
                        </span>
                      )}
                    </Button>
                    {onDeleteRect && (
                      <Button
                        type='button'
                        variant='danger'
                        size='small'
                        ghost
                        className='hamster-reader__highlight-delete'
                        aria-label={`删除矩形选区：第${pageNumber ?? ''}页`}
                        tabIndex={effectiveOpen ? 0 : -1}
                        data-testid={`page-browser-delete-rect-${rect.id}`}
                        onClick={() => void handleDeleteRect(rect)}
                      >
                        <Icon name='delete' />
                      </Button>
                    )}
                  </div>
                )
              })}
            </>
          )}
        </div>
      </div>

      <div
        className='hamster-reader__page-browser-panel'
        role='tabpanel'
        hidden={activeTab !== 'bookmarks'}
      >
        <PageBrowserBookmarksPanel
          bookmarks={bookmarks}
          currentBookmark={currentBookmark}
          activeBookmarkKey={activeBookmarkKey}
          bookmarkedPageNumbers={bookmarkedPages}
          currentPageNumber={currentPageNumber}
          isOpen={effectiveOpen}
          isTextBookmarkEnabled={onToggleBookmark !== undefined}
          isPageBookmarkEnabled={onTogglePageBookmark !== undefined}
          scrollRootRef={bookmarksScrollRootRef}
          listStyle={listStyle}
          onNavigateToPage={onNavigateToPage}
          onNavigateToBookmark={onNavigateToBookmark}
          isBookmarkNavigationEnabled={isBookmarkNavigationEnabled}
          onToggleBookmark={onToggleBookmark}
          onTogglePageBookmark={onTogglePageBookmark}
        />
      </div>
    </nav>
  )
}
