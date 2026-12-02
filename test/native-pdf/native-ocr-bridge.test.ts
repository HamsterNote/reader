import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  OCR_CHUNK_SIZE,
  OCR_MAX_BASE64,
  OCR_MAX_CHUNKS,
  OCR_MAX_PIXELS
} from '../../src/bridge/ocrImage'
import {
  OCR_ENGINE,
  OCR_ENGINES,
  OCR_LOCALE,
  OCR_TIMEOUT_MS,
  VISION_OCR_ENGINE,
  type OcrChunk,
  type OcrEngine
} from '../../src/bridge/ocrProtocol'
import type { BridgeMessage } from '../../src/bridge/protocol'
import { createReaderHostSession } from '../../src/host/readerHostSession'
import { createWebBridgeClient } from '../../webview/src/bridgeClient'
import {
  restoreReaderSnapshot,
  serializeReaderSnapshot
} from '../../src/host/readerSnapshot'
import type { IntermediateText } from '@hamster-note/types'
import { projectNativeOcrText } from '../../src/bridge/ocrPage'
import { nativeCanonicalPageFromOcr } from '../../src/nativePdf/ocr'

const png =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg=='
const line = {
  id: 'line-0',
  content: '简体 OCR 𠮷',
  polygon: [
    [0.1, 0.2],
    [0.8, 0.2],
    [0.8, 0.3],
    [0.1, 0.3]
  ]
}
const descriptor = {
  fileId: 'scan',
  format: 'pdf',
  fileUrl: 'scan.pdf'
} as const
const sessionId = 'reader'
const sourceToken = 'token'

function envelope(
  type: BridgeMessage['type'],
  requestId: string,
  payload: unknown,
  overrides = {}
) {
  return {
    version: 1,
    sessionId,
    requestId,
    type,
    payload,
    sourceToken,
    ...overrides
  }
}

function chunk(imageBase64 = png, extra: Partial<OcrChunk> = {}): OcrChunk {
  return {
    mimeType: 'image/png',
    locale: OCR_LOCALE,
    chunkIndex: 0,
    chunkCount: 1,
    imageBase64,
    ...extra
  }
}

function setup(
  recognize = vi.fn(async (_image: string) => [line]),
  nativeAvailable = true,
  engine: OcrEngine = OCR_ENGINE
) {
  const outgoing: BridgeMessage[] = []
  const incoming: ReturnType<typeof envelope>[] = []
  const persist = vi.fn(async () => {})
  const onEvent = vi.fn()
  const onOcrConfig = vi.fn()
  const host = createReaderHostSession({
    sessionId,
    sourceToken,
    descriptor,
    confirmedSnapshot: null,
    persist,
    sendToWeb: (message) => {
      outgoing.push(message)
      web.handleMessage(message)
    },
    ocr: {
      engine,
      config: { enabled: true, pages: [1, 3] },
      recognize: nativeAvailable ? recognize : undefined,
      onEvent
    }
  })
  const send = (message: ReturnType<typeof envelope>) =>
    host.handleRawMessage(JSON.stringify(message))
  const web = createWebBridgeClient({
    sessionId,
    sourceToken,
    clientId: 'web',
    onOcrConfig,
    post: (raw) => {
      incoming.push(JSON.parse(raw))
      return host.handleRawMessage(raw)
    }
  })
  return {
    host,
    web,
    outgoing,
    incoming,
    send,
    recognize,
    onEvent,
    onOcrConfig,
    persist
  }
}

function imageOfLength(encodedCharacters: number, width = 1, height = 1) {
  const image = Buffer.alloc((encodedCharacters / 4) * 3)
  image.write('89504e470d0a1a0a0000000d49484452', 'hex')
  image.writeUInt32BE(width, 16)
  image.writeUInt32BE(height, 20)
  return image.toString('base64')
}

afterEach(() => vi.useRealTimers())

describe('WebView native OCR v1', () => {
  it.each(
    OCR_ENGINES.flatMap((engine) =>
      [png, imageOfLength(OCR_CHUNK_SIZE * 5 + 4)].map((image) => ({
        engine,
        image
      }))
    )
  )(
    'negotiates $engine and sends a bounded request (%#)',
    async ({ engine, image }) => {
      const { web, incoming, outgoing, recognize } = setup(
        undefined,
        true,
        engine
      )
      web.start()
      expect(incoming[0]).toEqual(
        envelope('ready', 'web-1', { ocrProtocol: 1, ocrEngines: OCR_ENGINES })
      )
      expect(outgoing[0]?.payload).toEqual({
        document: descriptor,
        ocrProtocol: 1,
        ocr: { enabled: true, pages: [1, 3] },
        nativeOcr: { protocol: 1, locale: OCR_LOCALE, engine }
      })
      const page = await web.getOcrProvider()!(`data:image/png;base64,${image}`)
      const requests = incoming.filter(({ type }) => type === 'ocr-request')
      expect(requests).toHaveLength(Math.ceil(image.length / OCR_CHUNK_SIZE))
      for (const [index, request] of requests.entries()) {
        expect(request).toEqual(
          envelope(
            'ocr-request',
            'web-2',
            chunk(
              image.slice(index * OCR_CHUNK_SIZE, (index + 1) * OCR_CHUNK_SIZE),
              { chunkIndex: index, chunkCount: requests.length }
            )
          )
        )
        expect(Buffer.byteLength(JSON.stringify(request))).toBeLessThan(
          1024 * 1024
        )
      }
      const texts = (await page.getContent()) as IntermediateText[]
      expect(texts).toMatchObject([line])
      if (engine === VISION_OCR_ENGINE) {
        const projected = texts.map(projectNativeOcrText)
        expect(projected).toMatchObject([{ ...line, ocrNormalized: true }])
        const canonical = nativeCanonicalPageFromOcr(
          1,
          512,
          420,
          JSON.parse(JSON.stringify(projected))
        )!
        expect(canonical.text).toBe(line.content)
        expect(canonical.boundaries.at(-1)?.offset).toBe(canonical.text.length)
        expect(canonical.glyphs[0]?.rect).toMatchObject({ x: 51.2, y: 84 })
      }
      expect(recognize).toHaveBeenCalledExactlyOnceWith(image)
      expect(outgoing.find(({ requestId }) => requestId === 'web-2')).toEqual({
        version: 1,
        sessionId,
        requestId: 'web-2',
        type: 'ocr-response',
        payload: {
          ok: true,
          engine,
          locale: OCR_LOCALE,
          texts: [line]
        }
      })
    }
  )

  it('rejects a response with a different known engine than the one negotiated', async () => {
    const { web } = setup(undefined, true, VISION_OCR_ENGINE)
    web.start()
    const work = web.getOcrProvider()!(png)
    web.handleMessage(
      envelope('ocr-response', 'web-2', {
        ok: true,
        engine: OCR_ENGINE,
        locale: OCR_LOCALE,
        texts: [line]
      })
    )
    await expect(work).rejects.toMatchObject({ code: 'OCR_INVALID_RESPONSE' })
  })

  it('accepts legacy Android capability fields and does not send Vision to an older bundle', async () => {
    const android = setup()
    await android.send(envelope('ready', 'web-1', { ocrProtocol: 1 }))
    expect(android.outgoing[0]?.payload).toMatchObject({
      nativeOcr: { engine: OCR_ENGINE }
    })
    android.web.handleMessage(
      envelope('open', 'legacy-host', {
        document: descriptor,
        ocrProtocol: 1,
        nativeOcr: { protocol: 1, locale: OCR_LOCALE }
      })
    )
    expect(android.web.getOcrEngine()).toBe(OCR_ENGINE)
    android.web.handleMessage(
      envelope('open', 'unknown-host', {
        document: descriptor,
        ocrProtocol: 1,
        nativeOcr: { protocol: 1, locale: OCR_LOCALE, engine: 'unrecognized' }
      })
    )
    expect(android.web.getOcrProvider()).toBeUndefined()

    const ios = setup(undefined, true, VISION_OCR_ENGINE)
    await ios.send(envelope('ready', 'web-1', { ocrProtocol: 1 }))
    expect(ios.outgoing[0]?.payload).not.toHaveProperty('nativeOcr')
    await ios.send(envelope('ocr-request', 'web-2', chunk()))
    expect(ios.outgoing.at(-1)?.payload).toMatchObject({
      error: { code: 'OCR_UNAVAILABLE' }
    })
    expect(ios.recognize).not.toHaveBeenCalled()
  })

  it('assembles out of order, deduplicates and rejects conflicts and simultaneous requests', async () => {
    const { web, send, outgoing, recognize } = setup()
    web.start()
    const image = imageOfLength(OCR_CHUNK_SIZE + 4)
    const first = chunk(image.slice(0, OCR_CHUNK_SIZE), { chunkCount: 2 })
    const last = chunk(image.slice(OCR_CHUNK_SIZE), {
      chunkCount: 2,
      chunkIndex: 1
    })
    await send(envelope('ocr-request', 'web-2', last))
    await send(envelope('ocr-request', 'web-2', last))
    await send(envelope('ocr-request', 'web-3', first))
    expect(outgoing.at(-1)?.payload).toMatchObject({
      error: { code: 'OCR_BUSY' }
    })
    await send(envelope('ocr-request', 'web-2', first))
    await send(envelope('ocr-request', 'web-2', first))
    expect(recognize).toHaveBeenCalledExactlyOnceWith(image)
    expect(
      outgoing.filter(({ requestId }) => requestId === 'web-2')
    ).toHaveLength(1)
    await send(envelope('ocr-request', 'web-4', last))
    await send(
      envelope('ocr-request', 'web-4', { ...last, imageBase64: 'BAAA' })
    )
    expect(outgoing.at(-1)?.payload).toMatchObject({
      error: { code: 'OCR_INVALID_REQUEST' }
    })
    expect(recognize).toHaveBeenCalledTimes(1)
  })

  it('enforces locale, source, direction, sizes and native error codes', async () => {
    const recognize = vi.fn(async (_image: string) => {
      throw new Error('/private/path.png')
    })
    const { web, send, outgoing, host } = setup(recognize)
    web.start()
    const attempts = [
      [
        envelope('ocr-request', 'web-2', { ...chunk(), locale: 'en-US' }),
        'OCR_UNSUPPORTED_LOCALE'
      ],
      [envelope('ocr-request', 'web-3', chunk('####')), 'OCR_INVALID_REQUEST'],
      [
        envelope('ocr-request', 'web-4', chunk('AAAA', { chunkCount: 2 })),
        'OCR_INVALID_REQUEST'
      ],
      [
        envelope(
          'ocr-request',
          'web-5',
          chunk(png, { chunkCount: OCR_MAX_CHUNKS + 1 })
        ),
        'OCR_INPUT_TOO_LARGE'
      ],
      [
        envelope('ocr-request', 'web-6', chunk('A'.repeat(OCR_CHUNK_SIZE + 4))),
        'OCR_INPUT_TOO_LARGE'
      ],
      [
        envelope(
          'ocr-request',
          'web-7',
          chunk(imageOfLength(64, OCR_MAX_PIXELS + 1))
        ),
        'OCR_INPUT_TOO_LARGE'
      ]
    ] as const
    for (const [request, code] of attempts) {
      await send(request)
      expect(
        outgoing.find(({ requestId }) => requestId === request.requestId)
          ?.payload
      ).toMatchObject({ error: { code } })
    }
    await expect(
      web.getOcrProvider()!(imageOfLength(OCR_MAX_BASE64))
    ).rejects.toMatchObject({ code: 'OCR_INPUT_TOO_LARGE' })
    const count = outgoing.length
    await expect(
      send(envelope('ocr-request', 'web-8', chunk(), { sourceToken: 'forged' }))
    ).resolves.toMatchObject({ accepted: false })
    await expect(
      send(envelope('ocr-request', 'web-8', chunk(), { sessionId: 'old' }))
    ).resolves.toMatchObject({ accepted: false })
    await send(envelope('ocr-request', 'web-8', chunk(), { version: 2 }))
    await send(envelope('ocr-response', 'web-8', { ok: true }))
    expect(outgoing).toHaveLength(count)
    await send(envelope('ocr-request', 'web-9', chunk()))
    await vi.waitFor(() =>
      expect(outgoing.at(-1)?.payload).toMatchObject({
        error: { code: 'OCR_RECOGNITION_FAILED' }
      })
    )
    expect(JSON.stringify(outgoing.at(-1))).not.toContain('/private/')
    expect(host.getSnapshot().revision).toBe(0)
  })

  it.each(['timeout', 'disable', 'cancel', 'reload'] as const)(
    'releases the slot on %s and discards late native responses',
    async (action) => {
      vi.useFakeTimers()
      let finish!: (texts: (typeof line)[]) => void
      const recognize = vi.fn(
        (_image: string) =>
          new Promise<(typeof line)[]>((resolve) => {
            finish = resolve
          })
      )
      const { web, host, send, outgoing, incoming } = setup(recognize)
      web.start()
      const work = Promise.resolve(web.getOcrProvider()!(png))
      const rejected =
        action === 'timeout'
          ? expect(work).rejects.toMatchObject({ code: 'OCR_TIMEOUT' })
          : expect(work).rejects.toMatchObject({ name: 'AbortError' })
      await Promise.resolve()
      expect(recognize).toHaveBeenCalledTimes(1)
      if (action === 'timeout') {
        await vi.advanceTimersByTimeAsync(OCR_TIMEOUT_MS - 1)
        expect(outgoing.every(({ type }) => type !== 'ocr-response')).toBe(true)
        await vi.advanceTimersByTimeAsync(1)
      } else if (action === 'disable') host.configureOcr(false)
      else if (action === 'cancel') web.dispose()
      else {
        host.resetOcr()
        await send(envelope('ready', 'reloaded-1', { ocrProtocol: 1 }))
      }
      await rejected
      const count = outgoing.length
      finish([line])
      await vi.advanceTimersByTimeAsync(OCR_TIMEOUT_MS)
      expect(outgoing).toHaveLength(count)
      expect(incoming.filter(({ type }) => type === 'ocr-cancel')).toEqual([
        envelope('ocr-cancel', 'web-2', {})
      ])
      expect(host.getSnapshot().revision).toBe(0)
    }
  )

  it('maps empty, malformed and oversized responses and settles once', async () => {
    const recognize = vi.fn(async (_image: string) => [line])
    recognize
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ ...line, content: '文'.repeat(400_000) }])
    const { web, outgoing } = setup(recognize)
    web.start()
    await expect(web.getOcrProvider()!(png)).rejects.toMatchObject({
      code: 'OCR_NO_TEXT'
    })
    await expect(web.getOcrProvider()!(png)).rejects.toMatchObject({
      code: 'OCR_RESULT_TOO_LARGE'
    })
    const work = web.getOcrProvider()!(png)
    web.handleMessage(
      envelope(
        'ocr-response',
        'web-4',
        { ok: true, engine: 'wrong', texts: [] },
        { sessionId: 'old' }
      )
    )
    web.handleMessage(
      envelope('ocr-response', 'web-4', {
        ok: true,
        engine: 'wrong',
        texts: []
      })
    )
    await expect(work).rejects.toMatchObject({ code: 'OCR_INVALID_RESPONSE' })
    await vi.waitFor(() =>
      expect(outgoing.at(-1)?.payload).toMatchObject({ ok: true })
    )
    expect(recognize).toHaveBeenCalledTimes(3)
  })

  it('keeps OCR events outside storage and restores only acknowledged data', async () => {
    const {
      web,
      host,
      send,
      onEvent,
      onOcrConfig,
      persist,
      outgoing,
      incoming
    } = setup()
    web.start()
    await vi.waitFor(() => expect(web.getRevision()).toBe(0))
    const page = await web.getOcrProvider()!(imageOfLength(64, 512, 420))
    const texts = ((await page.getContent()) as IntermediateText[]).map(
      projectNativeOcrText
    )
    expect(texts[0]?.polygon[0]).toEqual([51.2, 84])
    const snapshot = restoreReaderSnapshot({
      readerData: { ocrTexts: { 2: texts }, renderMode: 'text' }
    })
    web.sendChange(
      serializeReaderSnapshot({
        ...snapshot,
        data: {
          ...snapshot.data,
          ocrTexts: { ...snapshot.data.ocrTexts, 1: texts }
        }
      })
    )
    web.sendOcrEvent({ kind: 'texts', pageNumber: 1, texts })
    await send(incoming.at(-1)!)
    await send(
      envelope('ocr-event', 'foreign-9', {
        kind: 'texts',
        pageNumber: 3,
        texts
      })
    )
    expect(onEvent).toHaveBeenCalledExactlyOnceWith({
      kind: 'texts',
      pageNumber: 1,
      texts
    })
    web.sendOcrEvent({
      kind: 'error',
      pageNumber: 3,
      error: { code: 'OCR_TIMEOUT', message: 'internal' }
    })
    expect(onEvent).toHaveBeenLastCalledWith({
      kind: 'error',
      pageNumber: 3,
      error: { code: 'OCR_TIMEOUT', message: 'Native OCR timed out.' }
    })
    expect(await web.flushPending()).toBe(true)
    expect(persist).toHaveBeenCalledTimes(1)
    await send(envelope('ready', 'reopened-1', { ocrProtocol: 1 }))
    const restored = outgoing.at(-1)?.payload as {
      data: unknown
      revision: number
    }
    expect(restored.revision).toBe(1)
    expect(restoreReaderSnapshot(restored.data).data).toMatchObject({
      ocrTexts: {
        1: JSON.parse(JSON.stringify(texts)),
        2: JSON.parse(JSON.stringify(texts))
      },
      renderMode: 'text'
    })
    host.configureOcr(false)
    expect(onOcrConfig).toHaveBeenCalledWith(false)
  })

  it('negotiates only with a capable bundle and leaves the provider absent without a module', async () => {
    const { web, send, host, outgoing } = setup(undefined, false)
    await send(envelope('ready', 'old-1', {}))
    expect(outgoing[0]?.payload).toEqual({ document: descriptor })
    host.configureOcr(true)
    expect(outgoing.every(({ type }) => type !== 'ocr-config')).toBe(true)
    web.start()
    expect(
      outgoing.filter(({ type }) => type === 'open').at(-1)?.payload
    ).toMatchObject({ ocrProtocol: 1, ocr: true })
    expect(web.getOcrProvider()).toBeUndefined()
    await send(envelope('ocr-request', 'web-2', chunk()))
    expect(outgoing.at(-1)?.payload).toMatchObject({
      error: { code: 'OCR_UNAVAILABLE' }
    })
    web.handleMessage(envelope('open', 'legacy-host', { document: descriptor }))
    expect(web.getOcrProvider()).toBeUndefined()
  })
})
