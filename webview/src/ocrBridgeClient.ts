import { OCR_CHUNK_SIZE } from '../../src/bridge/ocrImage'
import {
  createOcrPageProvider,
  normalizeOcrText,
  ocrError,
  type OcrText
} from '../../src/bridge/ocrPage'
import {
  OCR_LOCALE,
  OCR_TIMEOUT_MS,
  VISION_OCR_ENGINE,
  ocrRecord,
  parseOcrFailure,
  type OcrChunk,
  type OcrEngine
} from '../../src/bridge/ocrProtocol'
import type { BridgeMessage } from '../../src/bridge/protocol'
import type { WebBridgeTimers } from './bridgeClient'

export function createOcrBridgeClient(
  timers: WebBridgeTimers,
  build: (type: 'ocr-request', payload: OcrChunk) => BridgeMessage,
  post: (message: BridgeMessage) => void,
  getEngine: () => OcrEngine | undefined
) {
  let active:
    | {
        message: BridgeMessage
        engine: OcrEngine
        timer: unknown
        resolve: (texts: OcrText[]) => void
        reject: (error: Error) => void
      }
    | undefined

  function take() {
    const request = active
    if (request) timers.clearTimeout(request.timer)
    active = undefined
    return request
  }

  function cancel(error: Error) {
    const request = take()
    if (!request) return
    request.reject(error)
    post({ ...request.message, type: 'ocr-cancel', payload: {} })
  }

  return {
    provider: createOcrPageProvider(
      (base64) => {
        if (active) return Promise.reject(ocrError('OCR_BUSY'))
        const engine = getEngine()
        if (!engine) return Promise.reject(ocrError('OCR_UNAVAILABLE'))
        return new Promise((resolve, reject) => {
          const chunkCount = Math.ceil(base64.length / OCR_CHUNK_SIZE)
          const chunk = (chunkIndex: number): OcrChunk => ({
            mimeType: 'image/png',
            locale: OCR_LOCALE,
            chunkIndex,
            chunkCount,
            imageBase64: base64.slice(
              chunkIndex * OCR_CHUNK_SIZE,
              (chunkIndex + 1) * OCR_CHUNK_SIZE
            )
          })
          const message = build('ocr-request', chunk(0))
          active = {
            message,
            engine,
            resolve,
            reject,
            timer: timers.setTimeout(
              () => cancel(ocrError('OCR_TIMEOUT')),
              OCR_TIMEOUT_MS
            )
          }
          try {
            post(message)
            for (
              let index = 1;
              active?.message === message && index < chunkCount;
              index++
            )
              post({ ...message, payload: chunk(index) })
          } catch {
            cancel(ocrError('OCR_UNAVAILABLE'))
          }
        })
      },
      () => getEngine() === VISION_OCR_ENGINE
    ),
    cancel: () => cancel(new DOMException('OCR was cancelled.', 'AbortError')),
    receive: (message: BridgeMessage) => {
      if (active?.message.requestId !== message.requestId) return
      const request = take()
      if (!request) return
      const payload = ocrRecord(message.payload)
      if (
        payload?.ok === true &&
        payload.engine === request.engine &&
        payload.locale === OCR_LOCALE &&
        Array.isArray(payload.texts) &&
        payload.texts.every(normalizeOcrText)
      ) {
        request.resolve(payload.texts)
        return
      }
      const error =
        payload?.ok === false ? parseOcrFailure(payload.error) : undefined
      request.reject(
        error ? ocrError(error.code) : ocrError('OCR_INVALID_RESPONSE')
      )
    }
  }
}
