import { READER_BRIDGE_MAX_MESSAGE_BYTES } from './bridgeTransport'
import {
  READER_BRIDGE_PROTOCOL_VERSION,
  type BridgeMessage
} from '../bridge/protocol'
import {
  OCR_CHUNK_SIZE,
  OCR_MAX_BASE64,
  OCR_MAX_CHUNKS,
  inspectOcrPng,
  isOcrBase64
} from '../bridge/ocrImage'
import {
  OCR_ERRORS,
  isOcrText,
  normalizeOcrText,
  type OcrErrorCode
} from '../bridge/ocrPage'
import {
  OCR_ENGINE,
  OCR_LOCALE,
  OCR_PROTOCOL,
  OCR_TIMEOUT_MS,
  isOcrEnabled,
  ocrRecord,
  parseOcrFailure,
  parseOcrRequestId,
  type OcrChunk,
  type OcrConfig,
  type OcrEngine,
  type OcrEvent,
  type OcrResponse
} from '../bridge/ocrProtocol'
import type { IntermediateText } from '@hamster-note/types'

export type HostOcrOptions = {
  engine: OcrEngine
  config?: OcrConfig
  recognize?: (imageBase64: string) => Promise<readonly unknown[]>
  onEvent?: (event: OcrEvent) => void
  onDiagnostic?: (event: {
    engine: OcrEngine
    requestId: string
    phase: 'request' | 'response'
    elapsedMs?: number
    count?: number
    code?: OcrErrorCode
  }) => void
}

type Request = {
  id: string
  count: number
  chunks: Map<number, string>
  length: number
  recognizing: boolean
  started: number
  timer: ReturnType<typeof setTimeout>
}

function utf8ByteLength(value: string): number {
  let bytes = 0
  for (const char of value) {
    const code = char.codePointAt(0)!
    if (code < 0x80) bytes += 1
    else if (code < 0x800) bytes += 2
    else if (code < 0x10000) bytes += 3
    else bytes += 4
  }
  return bytes
}

function validateChunk(value: unknown): OcrChunk | OcrErrorCode {
  const chunk = ocrRecord(value)
  if (!chunk || chunk.mimeType !== 'image/png') return 'OCR_INVALID_REQUEST'
  if (chunk.locale !== OCR_LOCALE) return 'OCR_UNSUPPORTED_LOCALE'
  const { chunkIndex, chunkCount, imageBase64 } = chunk
  if (
    typeof chunkCount !== 'number' ||
    !Number.isSafeInteger(chunkCount) ||
    chunkCount < 1 ||
    typeof chunkIndex !== 'number' ||
    !Number.isSafeInteger(chunkIndex) ||
    chunkIndex < 0 ||
    chunkIndex >= chunkCount ||
    typeof imageBase64 !== 'string'
  )
    return 'OCR_INVALID_REQUEST'
  if (chunkCount > OCR_MAX_CHUNKS || imageBase64.length > OCR_CHUNK_SIZE)
    return 'OCR_INPUT_TOO_LARGE'
  if (
    !isOcrBase64(imageBase64) ||
    (chunkIndex < chunkCount - 1 &&
      (imageBase64.length !== OCR_CHUNK_SIZE || imageBase64.endsWith('=')))
  )
    return 'OCR_INVALID_REQUEST'
  return {
    mimeType: 'image/png',
    locale: OCR_LOCALE,
    chunkIndex,
    chunkCount,
    imageBase64
  }
}

export function createReaderHostOcr(
  sessionId: string,
  send: (message: BridgeMessage) => void,
  options: HostOcrOptions
) {
  let config = options.config
  let clientId: string | undefined
  let nativeAvailable = false
  let requestWatermark = 0
  let eventWatermark = 0
  let active: Request | undefined

  const clear = () => {
    if (active) clearTimeout(active.timer)
    active = undefined
  }
  const sendResponse = (
    requestId: string,
    result: OcrResponse,
    started?: number
  ) => {
    let message: BridgeMessage<OcrResponse> = {
      version: READER_BRIDGE_PROTOCOL_VERSION,
      sessionId,
      requestId,
      type: 'ocr-response',
      payload: result
    }
    // JSON serialized as UTF-8 by the WebView transport.
    if (
      result.ok &&
      utf8ByteLength(JSON.stringify(message)) > READER_BRIDGE_MAX_MESSAGE_BYTES
    ) {
      const code = 'OCR_RESULT_TOO_LARGE'
      message = {
        ...message,
        payload: { ok: false, error: { code, message: OCR_ERRORS[code] } }
      }
    }
    const payload = message.payload
    options.onDiagnostic?.({
      engine: options.engine,
      requestId,
      phase: 'response',
      elapsedMs: started === undefined ? undefined : Date.now() - started,
      ...(payload.ok
        ? { count: payload.texts.length }
        : { code: payload.error.code })
    })
    send(message)
  }
  const fail = (id: string, code: OcrErrorCode, started?: number) =>
    sendResponse(
      id,
      { ok: false, error: { code, message: OCR_ERRORS[code] } },
      started
    )
  const finish = (request: Request, response: OcrResponse) => {
    if (active !== request) return
    clear()
    sendResponse(request.id, response, request.started)
  }
  const failActive = (request: Request, code: OcrErrorCode) =>
    finish(request, { ok: false, error: { code, message: OCR_ERRORS[code] } })

  const recognize = (request: Request, base64: string) => {
    const size = inspectOcrPng(base64)
    if ('code' in size) return failActive(request, size.code)
    request.recognizing = true
    const run = options.recognize
    if (!run) return failActive(request, 'OCR_UNAVAILABLE')
    return Promise.resolve()
      .then(async () => {
        if (active !== request) return
        const result = await run(base64)
        if (active !== request) return
        const texts = result.flatMap((value) => {
          const text = normalizeOcrText(value)
          return text ? [text] : []
        })
        finish(request, {
          ok: true,
          engine: options.engine,
          locale: OCR_LOCALE,
          texts
        })
      })
      .catch((error: unknown) => {
        const code = ocrRecord(error)?.code
        failActive(
          request,
          code === 'OCR_INVALID_REQUEST' ||
            code === 'OCR_INPUT_TOO_LARGE' ||
            code === 'OCR_UNAVAILABLE'
            ? code
            : 'OCR_RECOGNITION_FAILED'
        )
      })
  }

  const handleEvent = (message: BridgeMessage, sequence: number) => {
    if (sequence <= eventWatermark || !options.onEvent) return
    const value = ocrRecord(message.payload)
    const pageNumber = value?.pageNumber
    if (
      typeof pageNumber !== 'number' ||
      !Number.isSafeInteger(pageNumber) ||
      pageNumber < 1 ||
      (typeof config === 'object' &&
        config.pages &&
        !config.pages.includes(pageNumber))
    )
      return
    const error = parseOcrFailure(value?.error)
    const texts = value?.texts
    let event: OcrEvent
    if (value?.kind === 'error' && error) {
      event = {
        kind: 'error',
        pageNumber,
        error: { code: error.code, message: OCR_ERRORS[error.code] }
      }
    } else if (
      value?.kind === 'texts' &&
      Array.isArray(texts) &&
      texts.length > 0 &&
      texts.every(isOcrText)
    ) {
      event = { kind: 'texts', pageNumber, texts: texts as IntermediateText[] }
    } else return
    eventWatermark = sequence
    options.onEvent(event)
  }

  const beginRequest = (id: string, count: number): Request => {
    const request: Request = {
      id,
      count,
      chunks: new Map(),
      length: 0,
      recognizing: false,
      started: Date.now(),
      timer: setTimeout(
        () => failActive(request, 'OCR_TIMEOUT'),
        OCR_TIMEOUT_MS
      )
    }
    active = request
    options.onDiagnostic?.({
      engine: options.engine,
      requestId: id,
      phase: 'request'
    })
    return request
  }

  const appendChunk = (request: Request, chunk: OcrChunk) => {
    const previous = request.chunks.get(chunk.chunkIndex)
    if (
      chunk.chunkCount !== request.count ||
      (previous !== undefined && previous !== chunk.imageBase64)
    )
      return failActive(request, 'OCR_INVALID_REQUEST')
    if (request.recognizing || previous !== undefined) return
    request.length += chunk.imageBase64.length
    if (request.length > OCR_MAX_BASE64)
      return failActive(request, 'OCR_INPUT_TOO_LARGE')
    request.chunks.set(chunk.chunkIndex, chunk.imageBase64)
    if (request.chunks.size === request.count) {
      const base64 = Array.from({ length: request.count }, (_, index) =>
        request.chunks.get(index)
      ).join('')
      recognize(request, base64)
    }
  }

  const handleRequest = (message: BridgeMessage, sequence: number) => {
    const { requestId } = message
    if (active?.id !== requestId) {
      if (sequence <= requestWatermark) return
      requestWatermark = sequence
      if (!nativeAvailable) return fail(requestId, 'OCR_UNAVAILABLE')
      if (active) return fail(requestId, 'OCR_BUSY')
    }
    const chunk = validateChunk(message.payload)
    if (typeof chunk === 'string')
      return active ? failActive(active, chunk) : fail(requestId, chunk)
    const request = active ?? beginRequest(requestId, chunk.chunkCount)
    appendChunk(request, chunk)
  }

  return {
    negotiate: (message: BridgeMessage) => {
      clear()
      const id = parseOcrRequestId(message.requestId)
      const ready = ocrRecord(message.payload)
      const next =
        ready?.ocrProtocol === OCR_PROTOCOL ? id?.clientId : undefined
      if (next !== clientId) {
        requestWatermark = 0
        eventWatermark = 0
      }
      clientId = next
      const supported = Array.isArray(ready?.ocrEngines)
        ? ready.ocrEngines.includes(options.engine)
        : ready?.ocrEngines === undefined && options.engine === OCR_ENGINE
      nativeAvailable = Boolean(clientId && options.recognize && supported)
      if (!clientId) return {}
      return {
        ocrProtocol: OCR_PROTOCOL,
        ocr: config,
        ...(nativeAvailable
          ? {
              nativeOcr: {
                protocol: OCR_PROTOCOL,
                locale: OCR_LOCALE,
                engine: options.engine
              }
            }
          : {})
      } as const
    },
    configure: (next: OcrConfig | undefined) => {
      if (JSON.stringify(config) === JSON.stringify(next)) return false
      config = next
      clear()
      return clientId !== undefined
    },
    clear,
    reset: () => {
      clear()
      clientId = undefined
      nativeAvailable = false
    },
    handle: (message: BridgeMessage) => {
      const { type, requestId } = message
      const id = parseOcrRequestId(requestId)
      if (!clientId || id?.clientId !== clientId) return
      if (type === 'ocr-cancel') {
        const payload = ocrRecord(message.payload)
        if (!payload || Object.keys(payload).length !== 0) return
        requestWatermark = Math.max(requestWatermark, id.sequence)
        if (active?.id === requestId) clear()
        return
      }
      if (!isOcrEnabled(config)) return
      if (type === 'ocr-event') return handleEvent(message, id.sequence)
      if (type === 'ocr-request') handleRequest(message, id.sequence)
    }
  }
}
