import type {
  ReaderPagePositionBookmark,
  ReaderData,
  ReaderTextReadingProgress
} from '../types/readerData'
import type { IntermediateText } from '@hamster-note/types'
import type { PdfCanonicalPage, PdfGeometry } from './contracts'
import {
  normalizeTextProgress,
  resolveReadingProgress
} from '../readingProgress'

export const MAX_NATIVE_OCR_PAGES = 32
export const MAX_NATIVE_OCR_BYTES = 512 * 1024

const record = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}

export function nativeLayoutProgress(
  pageNumber: number,
  verticalPercentage = 0
): ReaderPagePositionBookmark | undefined {
  if (!Number.isInteger(pageNumber) || pageNumber < 1) return undefined
  if (!Number.isFinite(verticalPercentage)) return undefined
  return {
    pageNumber,
    verticalPercentage: Math.min(100, Math.max(0, verticalPercentage))
  }
}

export function nativeLayoutProgressFromGeometry(
  geometry: Pick<PdfGeometry, 'height' | 'pageToViewport' | 'pageNumber'> &
    Partial<Pick<PdfGeometry, 'crop'>>,
  _viewportHeight: number
): ReaderPagePositionBookmark | undefined {
  const scale = Math.abs(geometry.pageToViewport[0])
  const top = geometry.pageToViewport[5]
  const cropTop =
    geometry.crop && Number.isFinite(geometry.crop.top)
      ? geometry.height * (geometry.crop.top ?? 0)
      : 0
  if (
    !Number.isFinite(scale) ||
    scale <= 0 ||
    !Number.isFinite(top) ||
    !Number.isFinite(cropTop) ||
    !Number.isFinite(geometry.height) ||
    geometry.height <= 0
  )
    return nativeLayoutProgress(geometry.pageNumber)
  // Persist the position inside the complete page frame. The old code used
  // the scrollable page height, while native restore used the full frame;
  // that made the same bookmark reopen at a different offset.
  const pagePosition = Math.max(0, -top / scale - cropTop)
  return nativeLayoutProgress(
    geometry.pageNumber,
    (pagePosition / geometry.height) * 100
  )
}

export function readerDataFromNativeSnapshot(
  snapshotData: unknown,
  progressData?: unknown
): ReaderData | undefined {
  const value = {
    ...record(progressData),
    ...record(record(snapshotData).readerData)
  }
  return Object.keys(value).length ? (value as ReaderData) : undefined
}

/** Update only the existing optional readerData progress field. */
export function withNativeLayoutProgress(
  snapshotData: unknown,
  progress: ReaderPagePositionBookmark
): Record<string, unknown> {
  const snapshot = record(snapshotData)
  return {
    ...snapshot,
    readerData: {
      ...record(snapshot.readerData),
      layoutReadingProgress: progress
    }
  }
}

/** User-selected mode uses the existing shared optional field. */
export function withNativeRenderMode(
  snapshotData: unknown,
  renderMode: 'layout' | 'text',
  textReadingProgress?: ReaderTextReadingProgress
): Record<string, unknown> {
  const snapshot = record(snapshotData)
  return {
    ...snapshot,
    readerData: {
      ...record(snapshot.readerData),
      renderMode,
      ...(textReadingProgress && { textReadingProgress })
    }
  }
}

/** Intersect canonical glyphs with the cropped PDFKit viewport in page space. */
export function nativeTextHandoffProgress(
  position: ReaderPagePositionBookmark,
  visible: readonly PdfGeometry[],
  pages: ReadonlyMap<number, PdfCanonicalPage>,
  viewport: { width: number; height: number }
): ReaderTextReadingProgress {
  for (const geometry of visible) {
    const page = pages.get(geometry.pageNumber)
    if (!page) continue
    const [sx, , , sy, x, y] = geometry.pageToViewport
    const { width, height, crop } = geometry
    const left = Math.max(width * (crop.left ?? 0), -x / sx)
    const right = Math.min(
      width * (1 - (crop.right ?? 0)),
      (viewport.width - x) / sx
    )
    const top = Math.max(height * (crop.top ?? 0), -y / sy)
    const bottom = Math.min(
      height * (1 - (crop.bottom ?? 0)),
      (viewport.height - y) / sy
    )
    let first: PdfCanonicalPage['glyphs'][number] | undefined
    for (const glyph of page.glyphs) {
      const rect = glyph.rect
      const intersects =
        rect.y + rect.height > top &&
        rect.y < bottom &&
        rect.x + rect.width > left &&
        rect.x < right
      if (
        intersects &&
        glyph.text.trim() &&
        (!first || rect.y < first.rect.y - 0.5 / sy)
      )
        first = glyph
    }
    const offset = first?.start
    const boundary = page.boundaries.find((entry) => entry.offset === offset)
    if (offset !== undefined && boundary)
      return {
        currentPageNumber: geometry.pageNumber,
        anchor: {
          pageNumber: geometry.pageNumber,
          textId: boundary.textId,
          text: page.text.slice(offset, offset + 80),
          offset
        }
      }
  }
  return {
    currentPageNumber: position.pageNumber,
    verticalPercentage: position.verticalPercentage
  }
}

export function nativeLayoutRestoreTarget(data: ReaderData, fromText: boolean) {
  const layout = resolveReadingProgress(data, 'layout')
  const text = fromText
    ? normalizeTextProgress(data.textReadingProgress)
    : undefined
  const pageNumber = text?.currentPageNumber ?? layout?.pageNumber
  if (pageNumber === undefined) return undefined
  const savedRatio =
    layout?.pageNumber === pageNumber && 'verticalPercentage' in layout
      ? layout.verticalPercentage
      : 0
  return {
    pageNumber,
    verticalPercentage: text?.verticalPercentage ?? savedRatio,
    anchor:
      text?.anchor ??
      (!text && layout && 'offset' in layout ? layout : undefined)
  }
}

/** Update only the OCR field owned by the native OCR provider. */
export function withNativeOcrTexts(
  snapshotData: unknown,
  pageNumber: number,
  texts: readonly IntermediateText[]
): Record<string, unknown> {
  const snapshot = record(snapshotData)
  const readerData = record(snapshot.readerData)
  const existing = record(readerData.ocrTexts)
  const next = { ...existing }
  delete next[String(pageNumber)]
  next[String(pageNumber)] = texts
  while (
    Object.keys(next).length > MAX_NATIVE_OCR_PAGES ||
    JSON.stringify(next).length > MAX_NATIVE_OCR_BYTES
  ) {
    const oldest = Object.keys(next)[0]
    if (oldest === undefined || oldest === String(pageNumber)) return snapshot
    delete next[oldest]
  }
  return {
    ...snapshot,
    readerData: {
      ...readerData,
      ocrTexts: next
    }
  }
}

export function nativeProgressKey(
  progress: ReaderPagePositionBookmark
): string {
  return `${progress.pageNumber}:${progress.verticalPercentage}`
}
