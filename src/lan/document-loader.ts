import type {
  LanTextModeDocument,
  LanTextModePage
} from './document-pagination'
import type { LanReaderDocumentInput } from './types'

export class LanDocumentReadError extends Error {
  readonly cause: unknown
  readonly kind: 'offline' | 'unavailable'

  constructor(cause: unknown) {
    super('LAN document bytes could not be read')
    this.name = 'LanDocumentReadError'
    this.cause = cause
    this.kind = isOfflineError(cause) ? 'offline' : 'unavailable'
  }
}

export class LanDocumentPasswordError extends Error {
  readonly cause: unknown

  constructor(cause: unknown) {
    super('LAN PDF requires a password')
    this.name = 'LanDocumentPasswordError'
    this.cause = cause
  }
}

type ParserDocument = {
  readonly pageCount: number
  readonly pageNumbers: readonly number[]
  getPageByPageNumber(pageNumber: number):
    | Promise<{
        getContent(): Promise<readonly object[]>
      }>
    | undefined
}

export function createDocumentLoader() {
  type ParsedDocument = Promise<LanTextModeDocument>
  const inFlight = new Map<string, ParsedDocument>()
  let active: { key: string; document: LanTextModeDocument } | undefined

  return (id: string, input: LanReaderDocumentInput): ParsedDocument => {
    if (input.cacheKey === undefined) return parseDocument(input)
    const key = JSON.stringify([id, input.format, input.cacheKey])
    if (active?.key === key) return Promise.resolve(active.document)
    const existing = inFlight.get(key)
    if (existing) return existing

    const pending = parseDocument(input)
      .then((document) => {
        const cached: LanTextModeDocument = {
          ...document,
          async getPage(pageNumber) {
            try {
              return await document.getPage(pageNumber)
            } catch (error) {
              if (active?.document === cached) active = undefined
              throw error
            }
          }
        }
        active = { key, document: cached }
        return cached
      })
      .finally(() => inFlight.delete(key))
    inFlight.set(key, pending)
    return pending
  }
}

async function parseDocument(
  input: LanReaderDocumentInput
): Promise<LanTextModeDocument> {
  let bytes: Uint8Array<ArrayBuffer>
  try {
    bytes = await input.readBytes()
  } catch (error: unknown) {
    throw new LanDocumentReadError(error)
  }
  let document: ParserDocument | undefined
  switch (input.format) {
    case 'pdf': {
      const { PdfParser } = await import('@hamster-note/pdf-parser')
      const buffer = bytes.buffer.slice(
        bytes.byteOffset,
        bytes.byteOffset + bytes.byteLength
      )
      try {
        document = await PdfParser.encode(buffer, {})
      } catch (error: unknown) {
        if (isPdfPasswordError(error)) {
          throw new LanDocumentPasswordError(error)
        }
        throw error
      }
      break
    }
    case 'epub': {
      const { EpubParser } = await import('@hamster-note/epub-parser')
      document = await new EpubParser().encode(bytes)
      break
    }
    case 'txt': {
      const { TxtParser } = await import('@hamster-note/txt-parser')
      document = await TxtParser.encode(bytes)
      break
    }
  }
  if (!document) throw new Error('Document has no readable content')

  const pageNumbers = document.pageNumbers
  const pages = new Map<number, Promise<LanTextModePage | null>>()
  const getPage = (pageNumber: number) => {
    const existing = pages.get(pageNumber)
    if (existing) return existing
    const pending = readPage(document, pageNumber).catch((error: unknown) => {
      pages.delete(pageNumber)
      throw error
    })
    pages.set(pageNumber, pending)
    return pending
  }
  return { pageCount: document.pageCount, pageNumbers, getPage }
}

function isOfflineError(error: unknown): boolean {
  return (
    error === 'File is not available offline' ||
    (error instanceof Error &&
      error.message === 'File is not available offline')
  )
}

function isPdfPasswordError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    Reflect.get(error, 'name') === 'PasswordException'
  )
}

async function readPage(
  document: ParserDocument,
  pageNumber: number
): Promise<LanTextModePage | null> {
  const page = await document.getPageByPageNumber(pageNumber)
  if (!page) return null
  let text = ''
  let canonicalText = ''
  const spans: LanTextModePage['spans'][number][] = []
  for (const item of await page.getContent()) {
    if (
      !('content' in item) ||
      typeof item.content !== 'string' ||
      !('id' in item) ||
      typeof item.id !== 'string'
    )
      continue
    const start = canonicalText.length
    const displayStart = text.length
    canonicalText += item.content
    text += item.content
    spans.push({ id: item.id, start, end: canonicalText.length, displayStart })
    if ('isEOL' in item && item.isEOL === true) text += '\n'
  }
  return {
    pageNumber,
    selectionId: `page-${pageNumber}`,
    text,
    canonicalText,
    spans
  }
}
