import type {
  LanTextBlock,
  LanTextModeDocument,
  LanTextModePage
} from './document-pagination'
import type { LanTextPosition } from './page-cursor'

const MIN_CHARACTER_BUDGET = 80
const MAX_CHARACTER_BUDGET = 4_000
const READING_CHROME_HEIGHT = 160
const BASE_FONT_SIZE = 21
const LINE_HEIGHT_RATIO = 1.65
const CHARACTER_WIDTH_RATIO = 0.95

export type LanPageLoader = (
  pageNumber: number
) => Promise<LanTextModePage | null>

export function estimateCharacterBudget(width: number, height: number): number {
  const contentWidth = Math.max(width - 48, BASE_FONT_SIZE * 8)
  const contentHeight = Math.max(
    height - READING_CHROME_HEIGHT,
    BASE_FONT_SIZE * LINE_HEIGHT_RATIO * 4
  )
  const charactersPerLine = Math.floor(
    contentWidth / (BASE_FONT_SIZE * CHARACTER_WIDTH_RATIO)
  )
  const linesPerPage = Math.floor(
    contentHeight / (BASE_FONT_SIZE * LINE_HEIGHT_RATIO)
  )
  return Math.min(
    MAX_CHARACTER_BUDGET,
    Math.max(MIN_CHARACTER_BUDGET, charactersPerLine * linesPerPage)
  )
}

export function resolvePageIndex(
  pageNumbers: readonly number[],
  position: LanTextPosition | null
): number {
  if (position === null) {
    return 0
  }
  const index = pageNumbers.indexOf(position.pageNumber)
  return index === -1 ? 0 : index
}

export function createPageNavigator(
  document: LanTextModeDocument,
  loadPage: LanPageLoader,
  characterBudget: number
) {
  return {
    findPrevious: async (
      startPageIndex: number,
      startPage: LanTextModePage,
      startOffset: number
    ): Promise<LanTextPosition | null> => {
      if (startPageIndex === 0 && startOffset === 0) {
        return null
      }
      let remaining = characterBudget
      let pageIndex = startPageIndex
      let page = startPage
      let available = startOffset
      while (remaining > available && pageIndex > 0) {
        remaining -= available
        pageIndex -= 1
        const previousPageNumber = document.pageNumbers[pageIndex]
        if (previousPageNumber === undefined) {
          break
        }
        const previousPage = await loadPage(previousPageNumber)
        if (previousPage === null) {
          available = 0
          continue
        }
        page = previousPage
        available = page.text.length
      }
      return {
        pageNumber: page.pageNumber,
        selectionId: page.selectionId,
        offset: Math.max(0, available - remaining)
      }
    },
    findNext: async (
      end: LanTextBlock | null
    ): Promise<LanTextPosition | null> => {
      if (end === null) {
        return null
      }
      const endOffset = end.offset + end.text.length
      const endPage = await loadPage(end.pageNumber)
      if (endPage !== null && endOffset < endPage.text.length) {
        return {
          pageNumber: endPage.pageNumber,
          selectionId: endPage.selectionId,
          offset: endOffset
        }
      }
      let pageIndex = document.pageNumbers.indexOf(end.pageNumber) + 1
      while (pageIndex > 0 && pageIndex < document.pageNumbers.length) {
        const pageNumber = document.pageNumbers[pageIndex]
        pageIndex += 1
        if (pageNumber === undefined) {
          continue
        }
        const page = await loadPage(pageNumber)
        if (page !== null && page.text.length > 0) {
          return {
            pageNumber: page.pageNumber,
            selectionId: page.selectionId,
            offset: 0
          }
        }
      }
      return null
    }
  }
}
