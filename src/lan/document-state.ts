import { resolveEpubTextAnchor } from '../epub/epubTextAnchor'
import type {
  LanDocumentPage,
  LanTextModeDocument,
  LanTextModePage
} from './document-pagination'
import { encodePageCursor } from './page-cursor'
import type {
  LanHighlightEndpoint,
  LanReaderDocumentInput,
  LanReaderHighlight
} from './types'

export async function resolveInitialCursor(
  document: LanTextModeDocument,
  input: LanReaderDocumentInput
): Promise<string | null> {
  const progress = input.readingPosition
  if (!progress) return null
  const anchor = progress.anchor
  const pageNumber = [anchor?.pageNumber, progress.currentPageNumber].find(
    (number): number is number =>
      number !== undefined && document.pageNumbers.includes(number)
  )
  if (pageNumber === undefined) return null
  const page = await document.getPage(pageNumber)
  if (!page) return null
  const offset =
    anchor?.pageNumber === pageNumber
      ? resolveAnchorOffset(page, anchor, input.format)
      : 0
  return encodePageCursor({ pageNumber, selectionId: page.selectionId, offset })
}

function resolveAnchorOffset(
  page: LanTextModePage,
  anchor: NonNullable<
    NonNullable<LanReaderDocumentInput['readingPosition']>['anchor']
  >,
  format: LanReaderDocumentInput['format']
): number {
  if (typeof anchor.text !== 'string' || !anchor.text) return 0
  if (format === 'epub' && anchor.textId === page.selectionId) {
    try {
      const mapped = resolveEpubTextAnchor(anchor, page.canonicalText)
      return displayOffset(page, mapped.offset, false)
    } catch {
      return 0
    }
  }
  const offset = canonicalOffset(
    page,
    { selectionId: anchor.textId, offset: anchor.offset },
    false
  )
  if (offset === null || !page.canonicalText.startsWith(anchor.text, offset))
    return 0
  return displayOffset(page, offset, false)
}

export async function mapVisibleHighlights(
  document: LanTextModeDocument,
  page: LanDocumentPage,
  highlights: readonly LanReaderHighlight[]
): Promise<LanReaderHighlight[]> {
  if (!page.pageInfo.start || !page.pageInfo.end) return []
  const firstVisible = page.pageInfo.start.pageNumber
  const lastVisible = page.pageInfo.end.pageNumber
  const result: LanReaderHighlight[] = []
  for (const highlight of highlights) {
    const startNumber = endpointPage(highlight.start.selectionId)
    const endNumber = endpointPage(highlight.end.selectionId)
    if (
      startNumber === null ||
      endNumber === null ||
      startNumber > lastVisible ||
      endNumber < firstVisible
    )
      continue
    const startIndex = document.pageNumbers.indexOf(startNumber)
    const endIndex = document.pageNumbers.indexOf(endNumber)
    if (startIndex === -1 || endIndex < startIndex) continue
    const fragments = await verifyHighlight(
      document,
      highlight,
      startIndex,
      endIndex
    )
    for (const { page, from, to } of fragments) {
      if (
        page.pageNumber < firstVisible ||
        page.pageNumber > lastVisible ||
        from >= to
      )
        continue
      result.push({
        id: highlight.id,
        text: highlight.text,
        start: {
          selectionId: page.selectionId,
          offset: displayOffset(page, from, false)
        },
        end: {
          selectionId: page.selectionId,
          offset: displayOffset(page, to, true)
        }
      })
    }
  }
  return result
}

async function verifyHighlight(
  document: LanTextModeDocument,
  highlight: LanReaderHighlight,
  startIndex: number,
  endIndex: number
) {
  const pages = await Promise.all(
    document.pageNumbers.slice(startIndex, endIndex + 1).map(document.getPage)
  ).catch(() => [])
  const startPage = pages[0]
  const endPage = pages.at(-1)
  if (!startPage || !endPage || pages.some((page) => page === null)) return []
  const start = canonicalOffset(startPage, highlight.start, false)
  const end = canonicalOffset(endPage, highlight.end, true)
  if (start === null || end === null || typeof highlight.text !== 'string')
    return []

  const fragments = pages.flatMap((page) => {
    if (!page) return []
    const from = page === startPage ? start : 0
    const to = page === endPage ? end : page.canonicalText.length
    return [{ page, from, to }]
  })
  // Verify the quote at the saved coordinates, including cross-page ranges.
  const quote = fragments
    .map(({ page, from, to }) => page.canonicalText.slice(from, to))
    .join('')
  const normalized = quote.replace(/\s/g, '')
  return normalized && normalized === highlight.text.replace(/\s/g, '')
    ? fragments
    : []
}

function endpointPage(id: string): number | null {
  const match = /(?:^|-)page-(\d+)(?:$|-(?:text|item)(?:-\d+)?$)/.exec(id)
  return match ? Number(match[1]) : null
}

function canonicalOffset(
  page: LanTextModePage,
  endpoint: LanHighlightEndpoint,
  end: boolean
): number | null {
  const { selectionId, offset } = endpoint
  const length = page.canonicalText.length
  if (
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    offset > length ||
    (!end && offset === length)
  ) {
    return null
  }
  if (
    selectionId === page.selectionId ||
    selectionId === `${page.selectionId}-text`
  ) {
    return offset
  }
  const item = /^page-\d+-item-(\d+)$/.exec(selectionId)
  const span =
    item && endpointPage(selectionId) === page.pageNumber
      ? page.spans[Number(item[1])]
      : page.spans.find(({ id }) => id === selectionId)
  return span &&
    offset >= span.start &&
    offset <= span.end &&
    (end || offset < span.end)
    ? offset
    : null
}

function displayOffset(
  page: LanTextModePage,
  offset: number,
  end: boolean
): number {
  const span = page.spans.find(({ start, end: stop }) =>
    end ? start < offset && offset <= stop : start <= offset && offset < stop
  )
  return span ? span.displayStart + offset - span.start : 0
}
