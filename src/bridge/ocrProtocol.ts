import type { IntermediateText } from '@hamster-note/types'
import type { ReaderOcrOptions } from '../types/readerOcr'
import { OCR_ERRORS, type OcrErrorCode, type OcrText } from './ocrPage'

export const OCR_PROTOCOL = 1
export const OCR_LOCALE = 'multilingual'
export const OCR_ENGINE = 'mlkit-chinese-bundled'
export const VISION_OCR_ENGINE = 'vision'
export const OCR_ENGINES = [OCR_ENGINE, VISION_OCR_ENGINE] as const
export const OCR_TIMEOUT_MS = 30_000

export type OcrEngine = (typeof OCR_ENGINES)[number]
export type OcrConfig = boolean | ReaderOcrOptions
export type OcrCapability = {
  protocol: typeof OCR_PROTOCOL
  locale: typeof OCR_LOCALE
  engine?: OcrEngine
}
export type OcrChunk = {
  mimeType: 'image/png'
  locale: typeof OCR_LOCALE
  chunkIndex: number
  chunkCount: number
  imageBase64: string
}
export type OcrFailure = { code: OcrErrorCode; message: string }
export type OcrResponse =
  | {
      ok: true
      engine: OcrEngine
      locale: typeof OCR_LOCALE
      texts: OcrText[]
    }
  | { ok: false; error: OcrFailure }
export type OcrEvent =
  | { kind: 'texts'; pageNumber: number; texts: IntermediateText[] }
  | { kind: 'error'; pageNumber: number; error: OcrFailure }

export function isOcrEngine(value: unknown): value is OcrEngine {
  return OCR_ENGINES.some((engine) => engine === value)
}

export function ocrRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}

export function isOcrEnabled(config: OcrConfig | undefined): boolean {
  return (
    config === true || (typeof config === 'object' && config.enabled === true)
  )
}

export function parseOcrConfig(value: unknown): OcrConfig | undefined {
  if (typeof value === 'boolean') return value
  const entry = ocrRecord(value)
  if (!entry) return
  const { enabled, pages } = entry
  if (enabled !== undefined && typeof enabled !== 'boolean') return
  if (
    pages !== undefined &&
    (!Array.isArray(pages) || !pages.every(isOcrPageNumber))
  )
    return
  return { enabled, pages }
}

function isOcrPageNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}

export function isOcrErrorCode(code: unknown): code is OcrErrorCode {
  return typeof code === 'string' && Object.hasOwn(OCR_ERRORS, code)
}

export function parseOcrFailure(value: unknown): OcrFailure | undefined {
  const failure = ocrRecord(value)
  if (
    failure &&
    isOcrErrorCode(failure.code) &&
    typeof failure.message === 'string'
  )
    return { code: failure.code, message: failure.message }
}

/** The existing Web bridge allocates a monotonic request suffix in each context. */
export function parseOcrRequestId(id: string) {
  const match = /^(.{1,96})-([1-9]\d*)$/.exec(id)
  if (!match) return
  const sequence = Number(match[2])
  if (Number.isSafeInteger(sequence)) return { clientId: match[1], sequence }
}
