import type { CSSProperties, RefObject } from 'react'
import { useCallback } from 'react'
import { Button, Icon, confirm } from '@hamster-note/components'
import type { ReaderBookmark } from '../../types/readerData'
import { getBookmarkKey, isTextBookmark } from './textAnchor'

type PageBookmarkButtonProps = {
  readonly pageNumber: number
  readonly isBookmarked: boolean
  readonly isOpen: boolean
  readonly isEnabled: boolean
  readonly variant?: 'overlay' | 'inline'
  readonly onToggle?: (pageNumber: number) => void
}

export function PageBookmarkButton({
  pageNumber,
  isBookmarked,
  isOpen,
  isEnabled,
  variant = 'overlay',
  onToggle
}: PageBookmarkButtonProps) {
  return (
    <Button
      type='button'
      size='small'
      className={`hamster-reader__bookmark-toggle hamster-reader__bookmark-toggle--${variant}`}
      aria-label={`${isBookmarked ? '删除' : '添加'}第 ${pageNumber} 页书签`}
      aria-pressed={isBookmarked}
      disabled={!isEnabled}
      tabIndex={isOpen && isEnabled ? 0 : -1}
      onClick={() => onToggle?.(pageNumber)}
    >
      <Icon name='bookmark' fill={isBookmarked ? 'currentColor' : 'none'} />
    </Button>
  )
}

type PageBrowserBookmarksPanelProps = {
  readonly bookmarks?: readonly ReaderBookmark[]
  readonly currentBookmark?: ReaderBookmark
  readonly activeBookmarkKey?: string
  readonly bookmarkedPageNumbers: readonly number[]
  readonly currentPageNumber?: number
  readonly isOpen: boolean
  readonly isTextBookmarkEnabled: boolean
  readonly isPageBookmarkEnabled: boolean
  readonly scrollRootRef: RefObject<HTMLDivElement | null>
  readonly listStyle: CSSProperties
  readonly onNavigateToPage: (pageNumber: number) => void
  readonly onNavigateToBookmark?: (bookmark: ReaderBookmark) => void
  readonly isBookmarkNavigationEnabled?: (bookmark: ReaderBookmark) => boolean
  readonly onToggleBookmark?: (bookmark: ReaderBookmark) => void
  readonly onTogglePageBookmark?: (pageNumber: number) => void
}

type TextBookmarksListProps = {
  readonly bookmarks: readonly ReaderBookmark[]
  readonly isOpen: boolean
  readonly isEnabled: boolean
  readonly activeBookmarkKey?: string
  readonly onNavigate?: (bookmark: ReaderBookmark) => void
  readonly isNavigationEnabled?: (bookmark: ReaderBookmark) => boolean
  readonly onToggle?: (bookmark: ReaderBookmark) => void
}

const getBookmarkLabel = (bookmark: ReaderBookmark) =>
  isTextBookmark(bookmark)
    ? bookmark.text
    : `第 ${bookmark.pageNumber} 页 · ${bookmark.verticalPercentage}%`

function TextBookmarksList({
  bookmarks,
  isOpen,
  isEnabled,
  activeBookmarkKey,
  onNavigate,
  isNavigationEnabled,
  onToggle
}: TextBookmarksListProps) {
  const handleDelete = useCallback(
    async (bookmark: ReaderBookmark) => {
      const label = getBookmarkLabel(bookmark)
      const shouldDelete = await confirm({
        title: '删除书签？',
        description: `删除“${label}”书签后无法恢复。`,
        confirmText: '删除',
        cancelText: '取消',
        tone: 'danger'
      })
      if (shouldDelete) {
        onToggle?.(bookmark)
      }
    },
    [onToggle]
  )

  if (bookmarks.length === 0) {
    return <p className='hamster-reader__highlight-empty'>暂无书签</p>
  }

  return bookmarks.map((bookmark) => {
    const bookmarkKey = getBookmarkKey(bookmark)
    const label = getBookmarkLabel(bookmark)
    const isActive = bookmarkKey === activeBookmarkKey
    const canNavigate = isNavigationEnabled?.(bookmark) ?? true
    return (
      <div key={bookmarkKey} className='hamster-reader__bookmark-item'>
        <Button
          type='button'
          variant='ghost'
          size='small'
          className={
            isActive
              ? 'hamster-reader__bookmark-link hamster-reader__bookmark-link--active'
              : 'hamster-reader__bookmark-link'
          }
          aria-label={`跳转到书签：${label}`}
          aria-current={isActive ? 'location' : undefined}
          disabled={!canNavigate}
          title={canNavigate ? undefined : '当前阅读模式不支持跳转到此书签'}
          tabIndex={isOpen && canNavigate ? 0 : -1}
          data-page-number={bookmark.pageNumber}
          onClick={() => onNavigate?.(bookmark)}
        >
          <span className='hamster-reader__highlight-text'>{label}</span>
          <span>第 {bookmark.pageNumber} 页</span>
        </Button>
        <Button
          type='button'
          variant='danger'
          size='small'
          ghost
          className='hamster-reader__bookmark-delete'
          aria-label={`删除书签：${label}`}
          disabled={!isEnabled}
          tabIndex={isOpen && isEnabled ? 0 : -1}
          onClick={() => void handleDelete(bookmark)}
        >
          <Icon name='delete' />
        </Button>
      </div>
    )
  })
}

type LegacyBookmarksListProps = {
  readonly pageNumbers: readonly number[]
  readonly isOpen: boolean
  readonly isEnabled: boolean
  readonly onNavigate: (pageNumber: number) => void
  readonly onToggle?: (pageNumber: number) => void
}

function LegacyBookmarksList({
  pageNumbers,
  isOpen,
  isEnabled,
  onNavigate,
  onToggle
}: LegacyBookmarksListProps) {
  const handleDelete = useCallback(
    async (pageNumber: number) => {
      const shouldDelete = await confirm({
        title: '删除书签？',
        description: `删除第 ${pageNumber} 页书签后无法恢复。`,
        confirmText: '删除',
        cancelText: '取消',
        tone: 'danger'
      })
      if (shouldDelete) {
        onToggle?.(pageNumber)
      }
    },
    [onToggle]
  )

  if (pageNumbers.length === 0) {
    return <p className='hamster-reader__highlight-empty'>暂无书签</p>
  }

  return pageNumbers.map((pageNumber) => {
    return (
      <div key={pageNumber} className='hamster-reader__bookmark-item'>
        <Button
          type='button'
          variant='ghost'
          size='small'
          className='hamster-reader__bookmark-link'
          aria-label={`跳转到书签：第 ${pageNumber} 页`}
          tabIndex={isOpen ? 0 : -1}
          data-page-number={pageNumber}
          onClick={() => onNavigate(pageNumber)}
        >
          <span>第 {pageNumber} 页</span>
        </Button>
        <Button
          type='button'
          variant='danger'
          size='small'
          ghost
          className='hamster-reader__bookmark-delete'
          aria-label={`删除书签：第 ${pageNumber} 页`}
          disabled={!isEnabled}
          tabIndex={isOpen && isEnabled ? 0 : -1}
          onClick={() => void handleDelete(pageNumber)}
        >
          <Icon name='delete' />
        </Button>
      </div>
    )
  })
}

export function PageBrowserBookmarksPanel({
  bookmarks,
  currentBookmark,
  activeBookmarkKey,
  bookmarkedPageNumbers,
  currentPageNumber,
  isOpen,
  isTextBookmarkEnabled,
  isPageBookmarkEnabled,
  scrollRootRef,
  listStyle,
  onNavigateToPage,
  onNavigateToBookmark,
  isBookmarkNavigationEnabled,
  onToggleBookmark,
  onTogglePageBookmark
}: PageBrowserBookmarksPanelProps) {
  const usesTextBookmarks =
    bookmarks !== undefined || onToggleBookmark !== undefined
  const textBookmarks = bookmarks ?? []
  const currentBookmarkKey = currentBookmark
    ? getBookmarkKey(currentBookmark)
    : undefined
  const canAddCurrentBookmark =
    isTextBookmarkEnabled &&
    currentBookmark !== undefined &&
    !textBookmarks.some(
      (bookmark) => getBookmarkKey(bookmark) === currentBookmarkKey
    )
  const canAddCurrentPage =
    isPageBookmarkEnabled &&
    currentPageNumber !== undefined &&
    !bookmarkedPageNumbers.includes(currentPageNumber)

  return (
    <div
      ref={scrollRootRef}
      className='hamster-reader__bookmark-list'
      style={listStyle}
    >
      <Button
        type='button'
        size='small'
        variant='primary'
        className='hamster-reader__bookmark-add'
        disabled={
          usesTextBookmarks ? !canAddCurrentBookmark : !canAddCurrentPage
        }
        tabIndex={isOpen ? 0 : -1}
        onClick={() => {
          if (usesTextBookmarks && canAddCurrentBookmark) {
            onToggleBookmark?.(currentBookmark)
          } else if (!usesTextBookmarks && canAddCurrentPage) {
            onTogglePageBookmark?.(currentPageNumber)
          }
        }}
      >
        新增书签
      </Button>
      {usesTextBookmarks ? (
        <TextBookmarksList
          bookmarks={textBookmarks}
          isOpen={isOpen}
          isEnabled={isTextBookmarkEnabled}
          activeBookmarkKey={activeBookmarkKey}
          onNavigate={onNavigateToBookmark}
          isNavigationEnabled={isBookmarkNavigationEnabled}
          onToggle={onToggleBookmark}
        />
      ) : (
        <LegacyBookmarksList
          pageNumbers={bookmarkedPageNumbers}
          isOpen={isOpen}
          isEnabled={isPageBookmarkEnabled}
          onNavigate={onNavigateToPage}
          onToggle={onTogglePageBookmark}
        />
      )}
    </div>
  )
}
