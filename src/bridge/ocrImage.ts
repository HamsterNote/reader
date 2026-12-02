import { toByteArray } from 'base64-js'

export const OCR_CHUNK_SIZE = 256 * 1024
export const OCR_IMAGE_BYTES = 16 * 1024 * 1024
export const OCR_MAX_BASE64 = Math.ceil(OCR_IMAGE_BYTES / 3) * 4
export const OCR_MAX_CHUNKS = Math.ceil(OCR_MAX_BASE64 / OCR_CHUNK_SIZE)
export const OCR_MAX_PIXELS = 16_777_216

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/
const PNG_HEADER = [
  137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82
]

export function isOcrBase64(value: string): boolean {
  return value.length > 0 && value.length % 4 === 0 && BASE64.test(value)
}

export function inspectOcrPng(
  base64: string
):
  | { width: number; height: number }
  | { code: 'OCR_INVALID_REQUEST' | 'OCR_INPUT_TOO_LARGE' } {
  let padding = 0
  if (base64.endsWith('==')) padding = 2
  else if (base64.endsWith('=')) padding = 1
  const bytes = (base64.length / 4) * 3 - padding
  if (bytes > OCR_IMAGE_BYTES) return { code: 'OCR_INPUT_TOO_LARGE' } as const
  if (bytes < 45) return { code: 'OCR_INVALID_REQUEST' } as const
  const header = toByteArray(base64.slice(0, 32))
  if (!PNG_HEADER.every((byte, index) => header[index] === byte))
    return { code: 'OCR_INVALID_REQUEST' } as const
  const dimensions = new DataView(
    header.buffer,
    header.byteOffset,
    header.byteLength
  )
  const width = dimensions.getUint32(16)
  const height = dimensions.getUint32(20)
  if (!width || !height) return { code: 'OCR_INVALID_REQUEST' } as const
  if (width > OCR_MAX_PIXELS / height)
    return { code: 'OCR_INPUT_TOO_LARGE' } as const
  return { width, height }
}

export function ocrImageBase64(source: string): string {
  return source.replace(/^data:image\/png;base64,/i, '')
}
