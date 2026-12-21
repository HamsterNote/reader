import { startNativePdfSurface } from './nativePdf'
import { parseReaderSessionReplacement } from '../../src/bridge/sessionReplacement'
import { createRef } from 'react'
import type { ReaderProgressHandle } from '../../src/components/Reader'
import { PdfAnnotationHistoryContext } from '../../src/components/Reader/useAnnotationHistory'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { ReaderSurface } from './ReaderSurface'
import { ReaderRootErrorBoundary } from './ReaderRootErrorBoundary'
import { createWebBridgeClient } from './bridgeClient'
import { listenHostMessages } from './hostMessageChannel'
import { packagedAssetUrl, readPackagedAsset } from './packagedAsset'
import { createPdfWorkerFromAsset } from './pdfWorker'
import { packagedPdfOptions } from './pdfAssets'
import { GlobalWorkerOptions } from '../../src/pdf/pdfjsRuntime'
import {
  PAGE_RENDER_CENSUS_REQUEST,
  pageRenderCensusReply
} from '../../src/pdf/pageRenderCensus'
import { prepareReaderDocument } from '../../src/host/openReaderDocument'
import {
  restoreReaderSnapshot,
  serializeReaderSnapshot,
  type ReaderSnapshot
} from '../../src/host/readerSnapshot'
import {
  READER_HOST_HANDSHAKE_TIMEOUT_MS,
  READER_HOST_READY_EVENT,
  type BridgeOpenPayload,
  type BridgeRestorePayload
} from '../../src/bridge/protocol'
import type { HostBootstrap } from './diagnostics'
import type { ReaderEngineSource } from '../../src/types/engineSource'
import {
  OCR_PROTOCOL,
  parseOcrConfig,
  type OcrConfig
} from '../../src/bridge/ocrProtocol'
import '../../src/styles/index.scss'
import './reader.css'

async function packagedDocumentSource(
  document: BridgeOpenPayload['document']
): Promise<ReaderEngineSource> {
  const url = packagedAssetUrl(document.fileUrl)
  if (document.format === 'pdf' && /^https?:$/.test(url.protocol)) {
    return {
      format: 'pdf',
      url: url.href,
      documentOptions: {
        ...packagedPdfOptions,
        disableAutoFetch: true,
        disableStream: true
      }
    }
  }
  return {
    format: document.format,
    data: new Uint8Array(await readPackagedAsset(document.fileUrl)),
    documentOptions: packagedPdfOptions
  }
}

function startHostedReader(
  rootElement: HTMLElement,
  host: HostBootstrap,
  post: (raw: string) => void
): void {
  const root = createRoot(rootElement)
  const readerProgress = createRef<ReaderProgressHandle>()
  // 关闭前等待未确认写入的时间上限；超时仍释放，但不声称已保存。
  const FLUSH_PENDING_TIMEOUT_MS = 2000
  const CLOSING_SHIELD_ID = 'reader-closing-shield'

  /**
   * HAM-278 组 1：宿主请求页面画布渲染计数时，用本页面内真实 render 计数
   * 回包。这不是桥协议消息，必须在 handleMessage 之前拦截。
   */
  function respondToPageRenderCensusRequest(message: unknown): boolean {
    let parsed: unknown
    try {
      parsed = typeof message === 'string' ? JSON.parse(message) : message
    } catch {
      return false
    }
    if (
      typeof parsed !== 'object' ||
      parsed === null ||
      (parsed as { type?: unknown }).type !== PAGE_RENDER_CENSUS_REQUEST
    )
      return false
    const requestId = (parsed as { requestId?: unknown }).requestId
    post(
      pageRenderCensusReply(
        typeof requestId === 'string' ? requestId : undefined
      )
    )
    return true
  }

  /**
   * 关闭冲刷期间冻结输入：盖一层透明遮罩，阻止新的手势/点击。
   * 冻结前已经开始的手势仍会提交，其写入继续入队并被 ack 屏障覆盖。
   */
  function setClosingShield(active: boolean): void {
    const existing = document.getElementById(CLOSING_SHIELD_ID)
    if (!active) {
      existing?.remove()
      return
    }
    if (existing !== null) return
    const shield = document.createElement('div')
    shield.id = CLOSING_SHIELD_ID
    shield.setAttribute('aria-busy', 'true')
    shield.style.cssText =
      'position:fixed;inset:0;z-index:2147483000;background:rgba(255,255,255,0.01);cursor:progress;touch-action:none;'
    document.body.appendChild(shield)
  }

  // 进行中的指针手势计数与提交后的稳定点。关闭前必须等它归零，否则 ready
  // 会早于手势提交，change 排到 dispose 之后被丢掉。
  let activePointers = 0
  let pointerSettled: Promise<void> = Promise.resolve()
  const pointerIdleWaiters: Array<() => void> = []

  window.addEventListener(
    'pointerdown',
    () => {
      activePointers += 1
    },
    true
  )

  const endPointer = (): void => {
    activePointers = Math.max(0, activePointers - 1)
    if (activePointers > 0) return
    // 同一次事件派发里的提交（pointerup → onChange → sendChange）会在本任务
    // 内完成；这里只等一个任务边界确认，不猜测手势时长。
    pointerSettled = pointerSettled.then(
      () =>
        new Promise<void>((resolve) => {
          setTimeout(resolve, 0)
        })
    )
    for (const wake of pointerIdleWaiters.splice(0)) wake()
  }
  window.addEventListener('pointerup', endPointer, true)
  window.addEventListener('pointercancel', endPointer, true)

  /** 关闭前静默：等现有手势结束并把提交写入入队，之后才允许 flush/ready。 */
  async function waitForInputQuiesce(): Promise<void> {
    if (activePointers > 0) {
      await new Promise<void>((resolve) => {
        pointerIdleWaiters.push(resolve)
      })
    }
    await pointerSettled
  }

  let generation = 0
  let descriptor: BridgeOpenPayload | null = null
  let snapshot: BridgeRestorePayload | null = null
  let ocr: OcrConfig | undefined
  let ocrSuspended = false
  let renderActive: (() => void) | undefined
  let opened: Awaited<ReturnType<typeof prepareReaderDocument>> | null = null
  let worker: Worker | null = null
  let work: Promise<void> = Promise.resolve()
  const engineDisposals: Promise<void>[] = []

  async function release() {
    renderActive = undefined
    flushSync(() => root.render(null))
    const previous = opened
    const previousWorker = worker
    opened = null
    worker = null
    try {
      const results = await Promise.allSettled([
        ...engineDisposals.splice(0),
        previous?.dispose()
      ])
      const failed = results.find((result) => result.status === 'rejected')
      if (failed?.status === 'rejected') throw failed.reason
    } finally {
      previousWorker?.terminate()
      if (GlobalWorkerOptions.workerPort === previousWorker)
        GlobalWorkerOptions.workerPort = null
    }
  }

  /**
   * 旧 v4 快照一次性迁移：完整结果先写新键并等 ack，确认后才进入正常会话。
   * 未确认即抛错，保留旧原件由错误页重试，不会半写。
   */
  async function commitMigratedAnnotations(
    initial: ReaderSnapshot
  ): Promise<void> {
    if (!initial.migrated || bridge === null) return
    bridge.sendChange(serializeReaderSnapshot(initial))
    const saved = await bridge.flushPending(FLUSH_PENDING_TIMEOUT_MS)
    if (!saved) throw new Error('标注迁移未确认，已保留旧数据，请重试')
  }

  async function display(
    token: number,
    document: BridgeOpenPayload['document'],
    restored: BridgeRestorePayload
  ) {
    try {
      await release()
      if (token !== generation) return
      // Native stages exactly this publication beside the packaged entry, within WKWebView's read root.
      const source = await packagedDocumentSource(document)
      if (token !== generation) return
      if (document.format === 'pdf') {
        const nextWorker = await createPdfWorkerFromAsset()
        if (token !== generation) {
          nextWorker.terminate()
          return
        }
        worker = nextWorker
        GlobalWorkerOptions.workerPort = nextWorker
      }
      const documentHandle = await prepareReaderDocument(
        source,
        document.fileId
      )
      opened = documentHandle
      if (token !== generation) {
        await release()
        return
      }
      const initial = restoreReaderSnapshot(restored.data, restored.progress)
      await commitMigratedAnnotations(initial)
      if (token !== generation) return
      renderActive = () => {
        if (token !== generation) return
        root.render(
          <ReaderRootErrorBoundary key={`${document.fileId}:${token}`}>
            <PdfAnnotationHistoryContext.Provider
              value={restored.pdfHistory ?? null}
            >
              <ReaderSurface
                onEngineReady={() => {
                  if (
                    token === generation &&
                    activeSessionId !== host.sessionId
                  )
                    bridge?.reportDocumentReady()
                }}
                onEngineError={(error) => {
                  if (token === generation) bridge?.reportEngineFailure(error)
                }}
                onEngineDisposal={(completion) =>
                  engineDisposals.push(completion)
                }
                progressRef={readerProgress}
                source={documentHandle.source}
                document={documentHandle.document}
                initial={initial}
                ocr={ocrSuspended ? undefined : ocr}
                ocrEngine={bridge?.getOcrEngine()}
                extraOCR={bridge?.getOcrProvider()}
                onOcrEvent={(event) => {
                  if (token === generation) bridge?.sendOcrEvent(event)
                }}
                onChange={(data) => {
                  if (token === generation) bridge?.sendChange(data)
                }}
              />
            </PdfAnnotationHistoryContext.Provider>
          </ReaderRootErrorBoundary>
        )
      }
      renderActive()
    } catch (error) {
      await release().catch(() => undefined)
      if (token !== generation) return
      bridge?.reportEngineFailure(
        error instanceof Error ? error : new Error(String(error))
      )
      root.render(
        <div role='alert'>
          <p>{error instanceof Error ? error.message : String(error)}</p>
          <button type='button' onClick={scheduleDisplay}>
            重试
          </button>
        </div>
      )
    }
  }

  function scheduleDisplay() {
    if (!descriptor || !snapshot) return
    const token = ++generation
    const document = descriptor.document
    const restored = snapshot
    // Serialize open/dispose: pdf.js workers must outlive every session using them.
    work = work.then(() => display(token, document, restored))
  }

  function makeBridge(sessionId: string) {
    return createWebBridgeClient({
      sessionId,
      sourceToken: host.sourceToken,
      post: (raw) => post(raw),
      onOpen: (payload) => {
        generation++
        descriptor = payload
        snapshot = null
        rootElement.toggleAttribute(
          'data-host-ocr',
          payload?.ocrProtocol === OCR_PROTOCOL &&
            payload.document?.format === 'pdf'
        )
        ocr =
          payload?.document?.format === 'pdf' &&
          payload.ocrProtocol === OCR_PROTOCOL
            ? parseOcrConfig(payload.ocr)
            : undefined
      },
      onOcrConfig: (config) => {
        ocr = config
        flushSync(() => renderActive?.())
      },
      onRestore: (payload) => {
        snapshot = payload
        scheduleDisplay()
      },
      onDispose: () => {
        generation++
        setClosingShield(false)
        // 宿主已确认未确认写入全部落盘（见 command flush 握手），直接释放引擎。
        work = work.then(release).catch(() => undefined)
      },
      onDrainingChange: (draining) => {
        // 关闭冲刷期间冻结输入；恢复（resume）时解除。
        setClosingShield(draining)
        ocrSuspended = draining
        flushSync(() => renderActive?.())
      },
      onQuiesce: async (report) => {
        await waitForInputQuiesce()
        report('document-work')
        await work
        report('stable-progress')
        await readerProgress.current?.flush()
      },
      getPdfHistory: () => readerProgress.current?.getPdfAnnotationHistory?.(),
      onError: (error) => {
        if (error.code === 'REVISION_MISMATCH') return
        let notice = document.getElementById('reader-save-error')
        if (!notice) {
          notice = document.createElement('div')
          notice.id = 'reader-save-error'
          notice.setAttribute('role', 'alert')
          document.body.appendChild(notice)
        }
        notice.textContent = error.message
      }
    })
  }
  let activeSessionId = host.sessionId
  let bridge = makeBridge(activeSessionId)
  const replacedSessions = new Set([activeSessionId])
  listenHostMessages((message) => {
    // HAM-278 组 1：census 请求不走桥协议，先在本层回应，避免被当成
    // 非法桥消息拒绝（Web 对照需要拿到正计数才能自证计数器有效）。
    if (respondToPageRenderCensusRequest(message)) return
    const replacement = parseReaderSessionReplacement(message, {
      sessionId: activeSessionId,
      sourceToken: host.sourceToken
    })
    if (replacement && !replacedSessions.has(replacement.sessionId)) {
      // Host only sends this after the old close/ACK barrier. Old messages are
      // rejected by the fresh client; document rendering remains serialized.
      generation++
      descriptor = null
      snapshot = null
      bridge.dispose()
      work = work.then(release)
      activeSessionId = replacement.sessionId
      replacedSessions.add(activeSessionId)
      bridge = makeBridge(activeSessionId)
      bridge.start()
      return
    }
    bridge.handleMessage(message)
  })
  bridge.start()

  // Hidden-page work is best effort; only bridge acknowledgements confirm persistence.
  let backgroundWork: Promise<unknown> = Promise.resolve()
  const flushBackground = () => {
    const token = generation
    backgroundWork = backgroundWork
      .catch(() => undefined)
      .then(async () => {
        if (token !== generation || !bridge) return
        await readerProgress.current?.flush()
        if (token === generation)
          await bridge.flushPending(FLUSH_PENDING_TIMEOUT_MS)
      })
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushBackground()
  })
  window.addEventListener('pagehide', flushBackground)
}

if (window.__READER_NATIVE_PDF__) {
  startNativePdfSurface(window.__READER_NATIVE_PDF__)
} else {
  const rootElement = document.getElementById('reader')
  if (!rootElement) throw new Error('Missing reader root')
  const timeout = window.setTimeout(() => {
    const notice = document.createElement('div')
    notice.setAttribute('role', 'alert')
    notice.textContent = '未连接阅读宿主'
    rootElement.appendChild(notice)
  }, READER_HOST_HANDSHAKE_TIMEOUT_MS)

  // Android may supply the bootstrap after the reader bundle has evaluated.
  const connect = () => {
    const host = window.__READER_HOST__
    const transport = window.ReactNativeWebView
    if (!host || typeof transport?.postMessage !== 'function') return
    window.removeEventListener(READER_HOST_READY_EVENT, connect)
    window.clearTimeout(timeout)
    rootElement.replaceChildren()
    startHostedReader(rootElement, host, (raw) => transport.postMessage(raw))
  }
  window.addEventListener(READER_HOST_READY_EVENT, connect)
  connect()
}
