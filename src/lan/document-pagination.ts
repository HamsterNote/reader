import {
  decodePageCursor,
  encodePageCursor,
  type LanTextPosition
} from './page-cursor'
import {
  createPageNavigator,
  estimateCharacterBudget,
  resolvePageIndex
} from './viewport-pagination'

export type LanPageRequest = {
  readonly width: number
  readonly height: number
  readonly cursor: string | null
}

export type LanTextBlock = {
  readonly textId: string
  readonly text: string
  readonly pageNumber: number
  readonly selectionId: string
  readonly offset: number
}

export type LanDocumentPage = {
  readonly blocks: readonly LanTextBlock[]
  readonly firstTextId: string | null
  readonly pageInfo: {
    readonly start: LanTextPosition | null
    readonly end: LanTextPosition | null
    readonly sourcePageCount: number
  }
  readonly previousCursor: string | null
  readonly nextCursor: string | null
}

export type LanTextModePage = {
  readonly pageNumber: number
  readonly selectionId: string
  readonly text: string
  readonly canonicalText: string
  readonly spans: readonly {
    readonly id: string
    readonly start: number
    readonly end: number
    readonly displayStart: number
  }[]
}

export type LanTextModeDocument = {
  readonly pageCount: number
  readonly pageNumbers: readonly number[]
  readonly getPage: (pageNumber: number) => Promise<LanTextModePage | null>
}

export async function paginateLanTextDocument(
  document: LanTextModeDocument,
  request: LanPageRequest
): Promise<LanDocumentPage> {
  if (document.pageCount === 0 || document.pageNumbers.length === 0) {
    return emptyDocumentPage()
  }

  const characterBudget = estimateCharacterBudget(request.width, request.height)
  const loadPage = document.getPage
  const requestedPosition =
    request.cursor === null ? null : decodePageCursor(request.cursor)
  let startPageIndex = resolvePageIndex(document.pageNumbers, requestedPosition)
  let startPage = await loadPage(document.pageNumbers[startPageIndex] ?? 1)
  let startOffset = requestedPosition?.offset ?? 0
  if (startPage === null) {
    startPageIndex = 0
    startPage = await loadPage(document.pageNumbers[0] ?? 1)
    startOffset = 0
  }
  if (startPage === null) {
    return emptyDocumentPage()
  }
  if (
    requestedPosition?.selectionId !== startPage.selectionId ||
    startOffset > startPage.text.length
  ) {
    startOffset = 0
  }

  const blocks = await collectBlocks(
    document,
    startPageIndex,
    startOffset,
    characterBudget
  )
  const start = blocks[0] ?? null
  const end = blocks[blocks.length - 1] ?? null
  const navigator = createPageNavigator(document, loadPage, characterBudget)
  const previousPosition = await navigator.findPrevious(
    startPageIndex,
    startPage,
    startOffset
  )
  const nextPosition = await navigator.findNext(end)

  return {
    blocks,
    firstTextId: start?.textId ?? null,
    pageInfo: {
      start: start === null ? null : toTextPosition(start),
      end:
        end === null
          ? null
          : {
              pageNumber: end.pageNumber,
              selectionId: end.selectionId,
              offset: end.offset + end.text.length
            },
      sourcePageCount: document.pageCount
    },
    previousCursor:
      previousPosition === null ? null : encodePageCursor(previousPosition),
    nextCursor: nextPosition === null ? null : encodePageCursor(nextPosition)
  }
}

async function collectBlocks(
  document: LanTextModeDocument,
  startIndex: number,
  startOffset: number,
  remaining: number
): Promise<LanTextBlock[]> {
  const blocks: LanTextBlock[] = []
  for (
    let index = startIndex;
    index < document.pageNumbers.length && remaining > 0;
    index++
  ) {
    const page = await document.getPage(document.pageNumbers[index]!)
    if (!page) continue
    const offset = index === startIndex ? startOffset : 0
    const text = page.text.slice(offset, offset + remaining)
    if (!text) continue
    blocks.push({
      textId: `${page.selectionId}:${offset}`,
      text,
      pageNumber: page.pageNumber,
      selectionId: page.selectionId,
      offset
    })
    remaining -= text.length
  }
  return blocks
}

function toTextPosition(block: LanTextBlock): LanTextPosition {
  return {
    pageNumber: block.pageNumber,
    selectionId: block.selectionId,
    offset: block.offset
  }
}

function emptyDocumentPage(): LanDocumentPage {
  return {
    blocks: [],
    firstTextId: null,
    pageInfo: { start: null, end: null, sourcePageCount: 0 },
    previousCursor: null,
    nextCursor: null
  }
}
