import { act, cleanup, render, screen } from '@testing-library/react'
import {
  createRef,
  forwardRef,
  useEffect,
  useImperativeHandle,
  type ReactNode
} from 'react'
import type { WebViewProps } from 'react-native-webview'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReaderPdfViewProps } from '../app/modules/reader-pdf'
import {
  ReaderScreen,
  type ReaderScreenHandle
} from '../app/src/screens/ReaderScreen'
import type {
  ReaderWebViewHandle,
  ReaderWebViewHandoff
} from '../app/src/components/ReaderWebView'
import {
  SAVE_DEBOUNCE_MS,
  SAVE_MAX_WAIT_MS
} from '../src/components/Reader/useLayoutReadingProgressSave'
import {
  ReaderDataStore,
  type HostDocumentRecord
} from '../src/host/readerDataStore'
import {
  restoreReaderSnapshot,
  serializeReaderSnapshot
} from '../src/host/readerSnapshot'
import type {
  PdfCanonicalPage,
  PdfCommand,
  PdfEvent,
  PdfGeometry,
  PdfIdentity
} from '../src/nativePdf/contracts'
import { NATIVE_SAVE_DRAIN_TIMEOUT_MS } from '../src/nativePdf/persistence'
import { canonicalTextId } from '../src/pdf/pdfTextMapping'

type TextProps = {
  record: HostDocumentRecord
  handoff: ReaderWebViewHandoff
}

const host = vi.hoisted(() => ({
  native: null as ReaderPdfViewProps | null,
  service: null as WebViewProps | null,
  text: null as TextProps | null,
  background: null as ((state: string) => void) | null,
  closeText: vi.fn<() => Promise<void>>(),
  sequence: 0
}))

vi.mock('react-native', () => {
  const View = ({ children }: { children?: ReactNode }) => <div>{children}</div>
  return {
    ActivityIndicator: View,
    Alert: { alert: vi.fn() },
    BackHandler: { addEventListener: () => ({ remove: () => undefined }) },
    View,
    Text: View,
    ScrollView: View,
    Image: () => null,
    Pressable: View,
    Modal: ({
      visible,
      children
    }: {
      visible: boolean
      children: ReactNode
    }) => (visible ? <>{children}</> : null),
    StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
    Platform: { OS: 'ios' },
    AppState: {
      addEventListener: (_event: string, listener: (state: string) => void) => {
        host.background = listener
        return {
          remove: () => {
            host.background = null
          }
        }
      }
    }
  }
})

vi.mock('../app/src/native/documents', () => ({
  pickLegacyJsonAndImport: vi.fn()
}))
vi.mock('../app/src/native/webAssets', () => ({
  stageReaderDocument: async () => ({
    baseUrl: 'file:///session/',
    entryUrl: 'file:///session/index.html',
    publicationUrl: 'file:///session/publication.pdf'
  })
}))
vi.mock('expo-crypto', () => ({
  randomUUID: () => `progress-${++host.sequence}`
}))
vi.mock('expo-file-system/legacy', () => ({
  EncodingType: { Base64: 'base64' }
}))
vi.mock('react-native-webview', () => ({
  WebView: forwardRef(function WebView(props: WebViewProps, ref) {
    host.service = props
    useImperativeHandle(ref, () => ({ postMessage: vi.fn() }), [])
    return null
  })
}))
vi.mock('../app/modules/reader-pdf', () => ({
  readerPdfModule: {},
  ReaderPdfView: (props: ReaderPdfViewProps) => {
    host.native = props
    return <div data-testid='pdfkit' />
  }
}))
vi.mock('../app/src/components/ReaderWebView', () => ({
  ReaderWebView: forwardRef<ReaderWebViewHandle, TextProps>(
    function TextView(props, ref) {
      host.text = props
      useEffect(() => {
        const { handoff } = props
        handoff.onReady(handoff.identity)
      }, [props.handoff.identity])
      useImperativeHandle(ref, () => ({
        close: async () => {
          await host.closeText()
          return { status: 'closed' }
        }
      }))
      return <div data-testid='text-renderer' />
    }
  )
}))

function deferred() {
  let resolve!: () => void
  let reject!: (error: Error) => void
  const promise = new Promise<void>((done, fail) => {
    resolve = done
    reject = fail
  })
  return { promise, resolve, reject }
}

const fileId = `f_${'a'.repeat(32)}`
const snapshotKey = `reader.host.v2.snapshot.${fileId}`
const originalKey = `reader.host.v1.doc.${fileId}`
const originalPosition = { pageNumber: 1, verticalPercentage: 10 }

async function mountReader() {
  const values = new Map<string, string>()
  const write = vi.fn(async (key: string, value: string) => {
    values.set(key, value)
  })
  const store = new ReaderDataStore({
    read: async (key) => values.get(key) ?? null,
    write,
    remove: async (key) => {
      values.delete(key)
    }
  })
  const initial = restoreReaderSnapshot(undefined)
  const record: HostDocumentRecord = {
    fileId,
    fileName: 'progress.pdf',
    format: 'pdf',
    size: 1,
    modifiedAt: 0,
    importedAt: 0,
    cachedUri: 'file:///progress.pdf',
    snapshot: {
      revision: 0,
      progress: null,
      data: serializeReaderSnapshot({
        ...initial,
        data: {
          renderMode: 'layout',
          layoutReadingProgress: originalPosition,
          textReadingProgress: { currentPageNumber: 2, verticalPercentage: 60 }
        }
      })
    }
  }
  await store.upsert(record)
  const ref = createRef<ReaderScreenHandle>()
  await act(async () => {
    render(
      <ReaderScreen
        ref={ref}
        record={record}
        store={store}
        entryUrl='file:///entry'
        baseUrl='file:///'
        onBack={vi.fn()}
        onRecordUpdated={vi.fn()}
      />
    )
  })
  const raw = () => values.get(snapshotKey)
  const snapshot = () =>
    restoreReaderSnapshot(
      raw() ? JSON.parse(raw()!).data : record.snapshot.data
    )
  const commits = () => write.mock.calls.filter(([key]) => key === snapshotKey)
  return {
    ref,
    store,
    write,
    snapshot,
    commits,
    original: () => values.get(originalKey)
  }
}

function nativeCommand() {
  return host.native?.command as PdfCommand | undefined
}

async function emit(
  identity: PdfIdentity,
  event: Omit<PdfEvent, keyof PdfIdentity> & Record<string, unknown>
) {
  await act(async () => {
    host.native!.onPdfEvent({
      nativeEvent: { ...identity, ...event } as PdfEvent
    })
  })
}

async function acknowledgeCommand(
  identity: PdfIdentity,
  command: PdfCommand,
  simulateLayout: boolean
) {
  let positionGeometry: PdfGeometry[] | undefined
  if (simulateLayout && command.type === 'layout') await move(identity, 0)
  if (simulateLayout && command.type === 'navigate') {
    const percentage =
      command.offset === nextAnchor.offset
        ? 65
        : (command.verticalPercentage ?? 0)
    await move(identity, percentage)
    positionGeometry = geometry(percentage)
  }
  await emit(identity, {
    type: 'complete',
    requestId: command.requestId,
    positionGeometry
  })
}

async function drainCommands(
  identity: PdfIdentity,
  simulateLayout = false,
  stopBeforeFreeze = false
) {
  const commands: PdfCommand[] = []
  const seen = new Set<string>()
  for (let i = 0; i < 40; i++) {
    const command = nativeCommand()
    if (!command || seen.has(command.requestId)) return commands
    if (stopBeforeFreeze && command.type === 'freezePosition') return commands
    commands.push(command)
    seen.add(command.requestId)
    await acknowledgeCommand(identity, command, simulateLayout)
  }
  throw new Error('PDFKit command queue did not drain')
}

async function loadNative(simulateLayout = false, displayReady = true) {
  const command = nativeCommand()!
  expect(command?.type).toBe('open')
  const { fileId, paneId, sessionId, generation } = command
  const identity = { fileId, paneId, sessionId, generation }
  await act(async () =>
    host.native!.onLayout?.({
      nativeEvent: { layout: { x: 0, y: 0, width: 800, height: 700 } }
    } as Parameters<NonNullable<ReaderPdfViewProps['onLayout']>>[0])
  )
  await emit(identity, { type: 'loaded', pageCount: 3 })
  const commands = await drainCommands(identity, simulateLayout)
  if (displayReady) {
    await emit(identity, { type: 'displayed', pageNumber: 1 })
    await emit(identity, { type: 'restored', pageNumber: 1 })
  }
  return { identity, commands }
}

function geometry(percent: number): PdfGeometry[] {
  return [
    {
      pageNumber: 1,
      width: 800,
      height: 1000,
      rotation: 0,
      crop: {},
      pageToViewport: [1, 0, 0, 1, 0, -10 * percent],
      geometryRevision: 1
    }
  ]
}

async function confirmStoppedPosition(identity: PdfIdentity, percent: number) {
  await drainCommands(identity, false, true)
  const command = nativeCommand()!
  expect(command.type).toBe('freezePosition')
  await emit(identity, {
    type: 'complete',
    requestId: command.requestId,
    positionGeometry: geometry(percent)
  })
}

async function move(
  identity: PdfIdentity,
  percent: number,
  userInitiated = false
) {
  await emit(identity, {
    type: 'geometry',
    geometryRevision: 1,
    pages: geometry(percent),
    userInitiated
  })
}

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}

async function publishCanonical(identity: PdfIdentity, page: PdfCanonicalPage) {
  const command = {
    ...identity,
    type: 'text',
    pages: [page],
    retain: [1],
    requestId: 'canonical-source',
    source: 'geometry-cache'
  }
  await act(async () => {
    const onMessage = host.service!.onMessage!
    onMessage({
      nativeEvent: {
        data: JSON.stringify({ ...identity, type: 'command', command })
      }
    } as Parameters<typeof onMessage>[0])
  })
}

const sourceText = 'Earlier Visible Next'
const visibleAnchor = {
  pageNumber: 1,
  textId: canonicalTextId(1, 1),
  text: 'Visible Next',
  offset: 8
}
const nextAnchor = {
  pageNumber: 1,
  textId: canonicalTextId(1, 2),
  text: 'Next',
  offset: 16
}
const glyphs = [
  {
    start: 0,
    end: 7,
    text: 'Earlier',
    rect: { x: 10, y: 200, width: 80, height: 10 }
  },
  {
    start: 8,
    end: 15,
    text: 'Visible',
    rect: { x: 10, y: 480, width: 80, height: 10 }
  },
  {
    start: 16,
    end: 20,
    text: 'Next',
    rect: { x: 10, y: 650, width: 80, height: 10 }
  }
]
const textPage: PdfCanonicalPage = {
  pageNumber: 1,
  width: 800,
  height: 1000,
  text: sourceText,
  glyphs,
  boundaries: Array.from({ length: sourceText.length + 1 }, (_, offset) => {
    const index = Number(offset >= 8) + Number(offset >= 16)
    return {
      offset,
      textId: canonicalTextId(1, index),
      rect: glyphs[index]!.rect
    }
  })
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
  vi.stubGlobal('__DEV__', false)
  vi.spyOn(console, 'info').mockImplementation(() => undefined)
  host.closeText.mockReset()
  host.closeText.mockResolvedValue(undefined)
  host.native = host.service = host.text = null
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('PDFKit Layout progress at the ReaderScreen entry', () => {
  it('writes only the last sample on the 100 ms trailing boundary', async () => {
    expect(SAVE_DEBOUNCE_MS).toBe(100)
    const { commits, snapshot } = await mountReader()
    const { identity } = await loadNative()
    await move(identity, 20)
    await advance(50)
    await move(identity, 35)
    await advance(SAVE_DEBOUNCE_MS - 1)
    expect(commits()).toHaveLength(0)
    await advance(1)
    expect(commits()).toHaveLength(1)
    expect(snapshot().data.layoutReadingProgress).toEqual({
      pageNumber: 1,
      verticalPercentage: 35
    })
  })

  it('commits at 1000 ms even while progress events keep arriving', async () => {
    expect(SAVE_MAX_WAIT_MS).toBe(1000)
    const { commits, snapshot } = await mountReader()
    const { identity } = await loadNative()
    await move(identity, 10)
    for (let index = 1; index <= 11; index++) {
      await advance(90)
      await move(identity, 10 + index)
    }
    await advance(SAVE_MAX_WAIT_MS - 991)
    expect(commits()).toHaveLength(0)
    await advance(1)
    expect(commits()).toHaveLength(1)
    expect(snapshot().data.layoutReadingProgress).toEqual({
      pageNumber: 1,
      verticalPercentage: 21
    })
    await advance(SAVE_DEBOUNCE_MS)
    expect(commits()).toHaveLength(1)
  })

  it('flushes pending Layout progress immediately on background without closing', async () => {
    const { commits, snapshot } = await mountReader()
    const { identity } = await loadNative()
    await move(identity, 72)
    await act(async () => host.background?.('background'))
    expect(commits()).toHaveLength(1)
    expect(snapshot().data.layoutReadingProgress).toEqual({
      pageNumber: 1,
      verticalPercentage: 72
    })
    expect(screen.getByTestId('pdfkit')).toBeVisible()
  })

  it('keeps the session after timeout and rejection, then saves its latest position and queued rectangle', async () => {
    const { ref, write, snapshot, original, commits } = await mountReader()
    const { identity } = await loadNative()
    const originalBytes = original()
    const held = deferred()
    const storageWrite = write.getMockImplementation()!
    write.mockImplementation(async (key, value) => {
      if (key === snapshotKey) {
        write.mockImplementation(storageWrite)
        await held.promise
      }
      return storageWrite(key, value)
    })
    await move(identity, 18)
    await advance(SAVE_DEBOUNCE_MS)
    expect(commits()).toHaveLength(1)
    await emit(identity, {
      type: 'rect',
      pageNumber: 1,
      phase: 'commit',
      geometryRevision: 1,
      rect: { x: 10, y: 20, width: 40, height: 30 }
    })
    await move(identity, 35)
    let close!: ReturnType<ReaderScreenHandle['close']>
    await act(async () => {
      close = ref.current!.close()
    })
    await confirmStoppedPosition(identity, 35)
    await advance(NATIVE_SAVE_DRAIN_TIMEOUT_MS)
    await expect(close).resolves.toMatchObject({ status: 'unconfirmed' })
    expect(screen.getByTestId('pdfkit')).toBeVisible()
    expect(snapshot().data.layoutReadingProgress).toEqual(originalPosition)
    expect(snapshot().data.rects).toEqual([])

    await act(async () => held.reject(new Error('disk full')))
    await move(identity, 70)
    expect(snapshot().data.layoutReadingProgress).toEqual(originalPosition)
    expect(original()).toBe(originalBytes)
    await act(async () => {
      close = ref.current!.close()
    })
    await confirmStoppedPosition(identity, 70)
    await expect(close).resolves.toMatchObject({ status: 'closed' })
    expect(snapshot().data.layoutReadingProgress).toEqual({
      pageNumber: 1,
      verticalPercentage: 70
    })
    expect(snapshot().data.rects).toMatchObject([
      { rect: { x: 10, y: 20, width: 40, height: 30 } }
    ])
    expect(original()).toBe(originalBytes)
    expect(screen.queryByTestId('pdfkit')).toBeNull()
  })

  it.each([true, false])(
    'writes a late stopped geometry on first close (display ready=%s)',
    async (displayReady) => {
      const { ref, write, snapshot, commits } = await mountReader()
      const { identity } = await loadNative(false, displayReady)
      await move(identity, 35)
      const held = deferred()
      const storageWrite = write.getMockImplementation()!
      write.mockImplementation(async (key, value) => {
        if (key === snapshotKey) await held.promise
        return storageWrite(key, value)
      })
      let close!: ReturnType<ReaderScreenHandle['close']>
      await act(async () => {
        close = ref.current!.close()
      })
      expect(nativeCommand()?.type).toBe('freezePosition')
      await move(identity, 54, true)
      await advance(SAVE_DEBOUNCE_MS)
      expect(commits()).toHaveLength(0)
      await confirmStoppedPosition(identity, 70)
      expect(commits()).toHaveLength(1)
      expect(snapshot().data.layoutReadingProgress).toEqual(originalPosition)
      expect(screen.getByTestId('pdfkit')).toBeVisible()
      await act(async () => held.resolve())
      await expect(close).resolves.toMatchObject({ status: 'closed' })
      expect(snapshot().data.layoutReadingProgress).toEqual({
        pageNumber: 1,
        verticalPercentage: 70
      })
      expect(screen.queryByTestId('pdfkit')).toBeNull()
    }
  )

  it.each([
    [false, false],
    [true, false],
    [true, true]
  ])(
    'retains confirmed progress during the Text→Layout handoff (text=%s, user scroll=%s)',
    async (withText, userScroll) => {
      const { ref, store, write, snapshot, commits } = await mountReader()
      const layout = await loadNative()
      const canonical = withText
        ? textPage
        : { ...textPage, text: '', glyphs: [], boundaries: [] }
      await emit(layout.identity, {
        type: 'textNeeded',
        pages: [1],
        retain: [1],
        textAvailability: { 1: withText ? 'textLayer' : 'noTextLayer' }
      })
      await move(layout.identity, 35)
      expect(commits()).toHaveLength(0)
      const acknowledgement = deferred()
      const storageWrite = write.getMockImplementation()!
      write.mockImplementation(async (key, value) => {
        if (key === snapshotKey) await acknowledgement.promise
        return storageWrite(key, value)
      })
      await act(async () => ref.current!.toggleLayout())
      await confirmStoppedPosition(layout.identity, 35)
      if (withText) {
        expect(commits()).toHaveLength(0)
        expect(screen.getByTestId('pdfkit')).toBeVisible()
        await publishCanonical(layout.identity, canonical)
      }
      expect(commits()).toHaveLength(1)
      expect(screen.queryByTestId('text-renderer')).toBeNull()
      expect(screen.getByTestId('pdfkit')).toBeVisible()
      await act(async () => acknowledgement.resolve())
      expect(screen.getByTestId('text-renderer')).toBeVisible()
      const initialText = restoreReaderSnapshot(
        host.text!.record.snapshot.data
      ).data
      expect(initialText.renderMode).toBe('text')
      expect(initialText.layoutReadingProgress).toEqual({
        pageNumber: 1,
        verticalPercentage: 35
      })
      expect(initialText.textReadingProgress).toEqual(
        withText
          ? { currentPageNumber: 1, anchor: visibleAnchor }
          : { currentPageNumber: 1, verticalPercentage: 35 }
      )

      host.closeText.mockImplementation(async () => {
        const current = snapshot()
        const textReadingProgress = withText
          ? { currentPageNumber: 1, anchor: nextAnchor }
          : { currentPageNumber: 1, verticalPercentage: 57 }
        const base = host.text!.record.snapshot
        await store.saveRebasedSnapshot(
          fileId,
          base,
          {
            ...base,
            revision: base.revision + 1,
            data: serializeReaderSnapshot({
              ...current,
              data: { ...current.data, textReadingProgress }
            })
          },
          () => host.text!.handoff.assertWriter(host.text!.handoff.identity)
        )
      })
      await act(async () => ref.current!.toggleLayout())
      const returned = await loadNative(true)
      expect(
        returned.commands.filter((command) => command.type === 'navigate')
      ).toMatchObject([
        { pageNumber: 1, verticalPercentage: withText ? 35 : 57 }
      ])
      const writesAfterHandoff = commits().length
      await move(returned.identity, withText ? 35 : 57)
      await advance(2100)
      if (withText) {
        expect(commits()).toHaveLength(writesAfterHandoff)
        expect(snapshot().data.renderMode).toBe('text')
        expect(snapshot().data.layoutReadingProgress).toEqual({
          pageNumber: 1,
          verticalPercentage: 35
        })
      }
      if (userScroll) {
        await move(returned.identity, 72, true)
        await advance(SAVE_DEBOUNCE_MS)
        expect(snapshot().data.renderMode).toBe('layout')
        expect(snapshot().data.layoutReadingProgress).toEqual({
          pageNumber: 1,
          verticalPercentage: 72
        })
      }
      await publishCanonical(returned.identity, canonical)
      const commands = await drainCommands(returned.identity, true)
      expect(
        commands.filter((command) => command.type === 'navigate')
      ).toMatchObject(
        withText && !userScroll
          ? [{ pageNumber: 1, offset: nextAnchor.offset }]
          : []
      )
      await advance(SAVE_DEBOUNCE_MS)
      expect(snapshot().data.renderMode).toBe('layout')
      const anchoredPercentage = withText ? 65 : 57
      const restoredPercentage = userScroll ? 72 : anchoredPercentage
      expect(snapshot().data.layoutReadingProgress).toEqual({
        pageNumber: 1,
        verticalPercentage: expect.closeTo(restoredPercentage, 8)
      })
    }
  )
})
