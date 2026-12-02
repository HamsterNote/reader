import {
  IntermediatePage,
  IntermediateText,
  TextDir
} from '@hamster-note/types'
import type { ReaderExtraOcr } from '../types/readerOcr'
import {
  inspectOcrPng,
  isOcrBase64,
  ocrImageBase64,
  OCR_MAX_BASE64
} from './ocrImage'

export type OcrText = Pick<IntermediateText, 'id' | 'content' | 'polygon'>
type NormalizedOcrBlock = IntermediateText & { ocrNormalized?: true }
const nativeProviders = new WeakSet<ReaderExtraOcr>()

export function isNativeOcrPageProvider(provider?: ReaderExtraOcr): boolean {
  return provider !== undefined && nativeProviders.has(provider)
}

const nativeTextSize = new WeakMap<
  IntermediateText,
  { width: number; height: number }
>()

/** PDF.js text spans consume page pixels. The provider contract uses unit coordinates. */
export function projectNativeOcrText(text: IntermediateText): IntermediateText {
  const size = nativeTextSize.get(text)
  if (!size) return text
  const polygon = text.polygon.map(([x, y]) => [
    x * size.width,
    y * size.height
  ]) as IntermediateText['polygon']
  return new IntermediateText({ ...text, polygon })
}

export function projectNormalizedOcrBlock(
  text: NormalizedOcrBlock,
  width: number,
  height: number
): IntermediateText {
  if (!text.ocrNormalized) return text
  const polygon = text.polygon.map(([x, y]) => [
    x * width,
    y * height
  ]) as IntermediateText['polygon']
  const lineHeight = polygon[2][1] - polygon[0][1]
  return { ...text, polygon, lineHeight, fontSize: lineHeight }
}

/** Native PDF snapshots written before the WebView Vision provider have no marker. */
export function markLegacyNormalizedOcrBlock(
  text: NormalizedOcrBlock
): NormalizedOcrBlock {
  if (
    !isOcrText(text) ||
    text.ocrNormalized ||
    !text.polygon.every((point) =>
      point.every((value) => value >= 0 && value <= 1)
    )
  )
    return text
  return { ...text, ocrNormalized: true }
}

export function isOcrText(value: unknown): value is OcrText {
  if (typeof value !== 'object' || value === null) return false
  const { id, content, polygon } = value as Partial<OcrText>
  return (
    typeof id === 'string' &&
    id.length > 0 &&
    typeof content === 'string' &&
    content.trim().length > 0 &&
    Array.isArray(polygon) &&
    polygon.length === 4 &&
    polygon.every(
      (point) =>
        Array.isArray(point) &&
        point.length === 2 &&
        point.every(Number.isFinite)
    )
  )
}

export function normalizeOcrText(value: unknown): OcrText | null {
  if (!isOcrText(value)) return null
  const { id, content, polygon } = value
  const xs = polygon.map(([x]) => Math.min(1, Math.max(0, x)))
  const ys = polygon.map(([, y]) => Math.min(1, Math.max(0, y)))
  const left = Math.min(...xs)
  const right = Math.max(...xs)
  const top = Math.min(...ys)
  const bottom = Math.max(...ys)
  if (left >= right || top >= bottom) return null
  return {
    id,
    content,
    polygon: [
      [left, top],
      [right, top],
      [right, bottom],
      [left, bottom]
    ]
  }
}

export function createOcrPageProvider(
  recognize: (base64: string) => Promise<readonly unknown[]>,
  preserveNormalized?: () => boolean
): ReaderExtraOcr {
  const provider: ReaderExtraOcr = async (source) => {
    const base64 = ocrImageBase64(source)
    if (base64.length > OCR_MAX_BASE64) throw ocrError('OCR_INPUT_TOO_LARGE')
    if (!isOcrBase64(base64)) throw ocrError('OCR_INVALID_REQUEST')
    const size = inspectOcrPng(base64)
    if ('code' in size) throw ocrError(size.code)
    const normalized = preserveNormalized?.()
    const results = await recognize(base64)
    const ids = new Set<string>()
    const content = results.flatMap((value, index) => {
      const text = normalizeOcrText(value)
      if (!text) return []
      let id = text.id
      while (ids.has(id)) id += ':' + index
      ids.add(id)
      const lineHeight = (text.polygon[2][1] - text.polygon[0][1]) * size.height
      const block = new IntermediateText({
        ...text,
        id,
        lineHeight,
        fontSize: lineHeight,
        ascent: 1,
        descent: 0,
        fontFamily: 'sans-serif',
        fontWeight: 400,
        italic: false,
        color: '#000',
        dir: TextDir.LTR,
        skew: 0,
        isEOL: true
      })
      if (normalized) Object.assign(block, { ocrNormalized: true })
      else nativeTextSize.set(block, size)
      return [block]
    })
    if (!content.length) throw ocrError('OCR_NO_TEXT')
    return new IntermediatePage({ id: 'ocr-page', number: 1, ...size, content })
  }
  nativeProviders.add(provider)
  return provider
}

export const OCR_ERRORS = {
  OCR_INVALID_REQUEST: 'OCR requires a valid PNG page image.',
  OCR_UNSUPPORTED_LOCALE: 'OCR mode is unsupported.',
  OCR_INPUT_TOO_LARGE: 'OCR page image exceeds the size limit.',
  OCR_RESULT_TOO_LARGE: 'OCR result exceeds the size limit.',
  OCR_UNAVAILABLE: 'Native OCR is unavailable.',
  OCR_BUSY: 'Native OCR is already processing a page.',
  OCR_RECOGNITION_FAILED: 'Native OCR could not recognize this page.',
  OCR_TIMEOUT: 'Native OCR timed out.',
  OCR_INVALID_RESPONSE: 'Native OCR returned an invalid result.',
  OCR_NO_TEXT: 'OCR did not find any text.'
} as const

export type OcrErrorCode = keyof typeof OCR_ERRORS

export function ocrError(
  code: OcrErrorCode,
  message: string = OCR_ERRORS[code]
) {
  return Object.assign(new Error(message), { code })
}
