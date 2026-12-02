import { createRef, useCallback, useState, type ComponentProps } from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import {
  IntermediateDocument,
  IntermediatePage,
  TextDir
} from '@hamster-note/types'
import { Reader } from '../../src/components/Reader'
import { ReadingProgress } from '../../src/components/IntermediateDocumentViewer/ReadingProgress'
import { openReaderDocument } from '../../src/host/openReaderDocument'
import { configurePdfJsWorker } from '../../src/pdf/pdfjsRuntime'
import { PDFPageView } from 'pdfjs-dist/web/pdf_viewer.mjs'
import { pdfCaretAtPoint } from '../../src/pdf/pdfTouchSelection'
import type {
  ReaderSelectionRange,
  ReaderSelectionRef
} from '../../src/types/selection'
import type { ReaderSelectedTextSegment } from '../../src/components/selection/selectionPayloadSerializer'
import { createReaderCommentStorage } from '../../src/storage/commentStorage'
import '../../src/styles/index.scss'

configurePdfJsWorker(`${location.origin}/pdfjs-worker/pdf.worker.min.mjs`)
const root = createRoot(document.getElementById('root')!)
const selection = createRef<ReaderSelectionRef>()
type Props = ComponentProps<typeof Reader>
let props: Props
let controlledAnnotations = false
function RegressionReader({ readerProps }: { readerProps: Props }) {
  const [annotations, setAnnotations] = useState<{
    ranges: ReaderSelectionRange[]
    selectedRangeId: string | null
  }>({ ranges: [], selectedRangeId: null })
  const onLinkedDataChange = useCallback<
    NonNullable<Props['onLinkedDataChange']>
  >(
    (next) => {
      readerProps.onLinkedDataChange?.(next)
      setAnnotations({
        ranges: next.items,
        selectedRangeId: next.selectedRangeId
      })
    },
    [readerProps.onLinkedDataChange]
  )
  const onSelectRange = useCallback((selectedRangeId: string | null) => {
    setAnnotations((current) => ({ ...current, selectedRangeId }))
  }, [])
  if (!controlledAnnotations) return <Reader {...readerProps} />
  return (
    <Reader
      {...readerProps}
      ranges={annotations.ranges}
      selectedRangeId={annotations.selectedRangeId}
      onLinkedDataChange={onLinkedDataChange}
      onSelectRange={onSelectRange}
    />
  )
}
let dispose = async () => {}
const state = {
  ranges: [] as ReaderSelectionRange[],
  selectionTexts: [] as string[],
  updates: 0,
  ocrPages: [] as number[],
  images: [] as string[],
  segments: [] as string[],
  sourceSegments: [] as ReaderSelectedTextSegment[],
  positions: [] as number[],
  errors: [] as string[]
}
const deletions = { bookmarks: [] as string[], ranges: [] as string[] }
let finishOcr = () => {}
let finishPreview = () => {}
function render() {
  flushSync(() =>
    root.render(
      <div style={{ height: '100vh' }}>
        <RegressionReader readerProps={props} />
      </div>
    )
  )
}
const api = {
  PDFPageView,
  state,
  selection,
  deletions,
  async openDeletionCases(bytes: number[], ranges: ReaderSelectionRange[]) {
    deletions.bookmarks = []
    deletions.ranges = []
    await api.open('pdf', bytes, {
      ranges,
      bookmarks: [
        { pageNumber: 1, textId: 'first', text: 'First bookmark', offset: 0 },
        { pageNumber: 2, textId: 'second', text: 'Second bookmark', offset: 0 }
      ],
      onRemoveRange: (id) => {
        deletions.ranges.push(id)
        api.update({ ranges: props.ranges?.filter((range) => range.id !== id) })
      },
      onToggleBookmark: (bookmark) => {
        if (!('text' in bookmark)) return
        deletions.bookmarks.push(bookmark.text)
        api.update({
          bookmarks: props.bookmarks?.filter(
            (item) => !('textId' in item) || item.textId !== bookmark.textId
          )
        })
      }
    })
  },
  async openLayoutLoading(bytes: number[], png: string) {
    await api.open('pdf', bytes)
    const recognize = props.extraOCR!
    const pending = new Promise<void>((resolve) => {
      finishOcr = resolve
    })
    api.update({
      engineSource: undefined,
      document: IntermediateDocument.parse({
        id: 'layout-scan',
        title: 'Layout scan',
        pages: [1, 2].map((number) => ({
          id: `scan-${number}`,
          number,
          width: 400,
          height: 300,
          thumbnail: {
            id: `scan-image-${number}`,
            src: png,
            polygon: [
              [0, 0],
              [400, 0],
              [400, 300],
              [0, 300]
            ],
            opacity: 1
          }
        }))
      }),
      ocr: { enabled: true, pages: [1] },
      extraOCR: async (...args) => {
        await pending
        return recognize(...args)
      }
    })
  },
  finishOcr() {
    finishOcr()
  },
  openProgressLoading(png: string) {
    function ProgressFixture() {
      const [image, setImage] = useState<string>()
      finishPreview = () => setImage(png)
      return (
        <div style={{ position: 'relative', width: '100vw', height: '100vh' }}>
          <ReadingProgress
            mode='layout'
            previewEnabled
            pageNumbers={[1, 2]}
            currentPageNumber={1}
            isMoving={false}
            onSeekPage={() => {}}
            ranges={[]}
            baseImagesByPageNumber={image ? new Map([[2, image]]) : new Map()}
            pageSizesByPageNumber={new Map([[2, { width: 400, height: 300 }]])}
          />
        </div>
      )
    }
    flushSync(() => root.render(<ProgressFixture />))
  },
  finishPreview() {
    finishPreview()
  },
  get document() {
    return props.document
  },
  async open(
    format: 'pdf' | 'epub',
    bytes: number[],
    initial: Props = {},
    controlled = false
  ) {
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
    )
    flushSync(() => root.render(null))
    await dispose()
    state.ranges = []
    state.selectionTexts = []
    state.updates = 0
    state.ocrPages = []
    state.images = []
    state.segments = []
    state.sourceSegments = []
    state.positions = []
    state.errors = []
    const source = { format, data: new Uint8Array(bytes) }
    const opened = await openReaderDocument(source, `review-${format}`)
    dispose = opened.dispose
    props = {
      document: opened.document,
      engineSource: source,
      renderMode: 'layout',
      useVirtualPaper: false,
      selectionRef: selection,
      onHighlight: (range) => state.ranges.push(range),
      onTextSelectionChange: (_text, detail) =>
        state.selectionTexts.push(detail.selectedText),
      onUpdateRange: (range) => {
        state.updates++
        state.ranges = state.ranges.map((item) =>
          item.id === range.id ? range : item
        )
      },
      onDataChange: (data) => {
        if (data.layoutReadingProgress)
          state.positions.push(data.layoutReadingProgress.pageNumber)
      },
      onSelectText: (_selection, segments) => {
        state.segments = segments.map((segment) => segment.selectedText)
        state.sourceSegments = segments
      },
      onOcrTextsChange: (page) => state.ocrPages.push(page),
      onOcrError: (error) => state.errors.push(String(error)),
      extraOCR: async (image) => {
        state.images.push(image)
        return IntermediatePage.parse({
          id: 'scan',
          number: 1,
          width: 400,
          height: 300,
          texts: [
            {
              id: 'word',
              content: 'Scanned text',
              fontSize: 20,
              fontFamily: 'sans-serif',
              fontWeight: 400,
              italic: false,
              color: '#000000',
              polygon: [
                [20, 20],
                [140, 20],
                [140, 40],
                [20, 40]
              ],
              lineHeight: 20,
              ascent: 16,
              descent: 4,
              dir: TextDir.LTR,
              skew: 0,
              isEOL: false
            }
          ]
        })
      },
      ...initial
    }
    controlledAnnotations = controlled
    render()
  },
  async openDualEpub(bytes: number[]) {
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
    )
    flushSync(() => root.render(null))
    await dispose()
    const entries = await Promise.all(
      (['left', 'right'] as const).map(async (pane) => {
        const source = { format: 'epub' as const, data: new Uint8Array(bytes) }
        const opened = await openReaderDocument(source, `review-dual-${pane}`)
        return { pane, source, opened }
      })
    )
    dispose = async () => {
      await Promise.all(entries.map(({ opened }) => opened.dispose()))
    }
    flushSync(() =>
      root.render(
        <div style={{ display: 'flex', width: '100vw', height: '100vh' }}>
          {entries.map(({ pane, source, opened }) => (
            <div
              key={pane}
              data-epub-pane={pane}
              style={{ position: 'relative', width: '50vw', height: '100vh' }}
            >
              <Reader
                document={opened.document}
                engineSource={source}
                renderMode='layout'
                data={{
                  layoutReadingProgress: {
                    pageNumber: 2,
                    verticalPercentage: 0
                  }
                }}
                isEpub
                useVirtualPaper={false}
                selectedTool='text-selection'
              />
            </div>
          ))}
        </div>
      )
    )
  },
  pdfCaretTextAtPoint(x: number, y: number, nearest = false) {
    const viewer = document.querySelector<HTMLElement>(
      '.hamster-reader__pdf-viewer-container'
    )
    if (!viewer) return null
    return (
      pdfCaretAtPoint(viewer, x, y, nearest)?.startContainer.textContent ?? null
    )
  },
  update(next: Props) {
    props = { ...props, ...next }
    render()
  },
  async enableComments(key: string) {
    const store = createReaderCommentStorage({
      read: () => localStorage.getItem(key),
      write: (value) => localStorage.setItem(key, value)
    })
    api.update({
      comments: await store.load(),
      onCommentsChange: async (comments) => {
        await store.save(comments)
        api.update({ comments })
      }
    })
  }
}
declare global {
  interface Window {
    readerRegression: typeof api
  }
}
window.readerRegression = api
