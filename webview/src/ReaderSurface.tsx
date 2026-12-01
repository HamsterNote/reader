import { useMemo, useRef, useState, type Ref } from 'react'
import type {
  IntermediateDocument,
  IntermediateText
} from '@hamster-note/types'
import { Reader, type ReaderProgressHandle } from '../../src/components/Reader'
import type { ReaderEngineSource } from '../../src/types/engineSource'
import type { ReaderSelectionRef } from '../../src/types/selection'
import type { ReaderFontScale } from '../../src/types/fontScale'
import type { ReaderSnapshot } from '../../src/host/readerSnapshot'
import { serializeReaderSnapshot } from '../../src/host/readerSnapshot'
import { removeHighlightFromComments } from '../../src/storage/commentStorage'
import { CommentPanel } from '../../demo/CommentPanel'
import type { ReaderExtraOcr } from '../../src/types/readerOcr'
import {
  isOcrErrorCode,
  ocrRecord,
  VISION_OCR_ENGINE,
  type OcrConfig,
  type OcrEngine,
  type OcrEvent
} from '../../src/bridge/ocrProtocol'
import {
  markLegacyNormalizedOcrBlock,
  OCR_ERRORS
} from '../../src/bridge/ocrPage'

export function ReaderSurface({
  source,
  document,
  initial,
  onChange,
  progressRef,
  onEngineDisposal,
  onEngineError,
  onEngineReady,
  ocr,
  ocrEngine,
  extraOCR,
  onOcrEvent
}: {
  readonly onEngineReady?: () => void
  readonly onEngineError?: (error: Error) => void
  readonly onEngineDisposal?: (completion: Promise<void>) => void
  readonly progressRef?: Ref<ReaderProgressHandle>
  readonly source: ReaderEngineSource
  readonly document: IntermediateDocument
  readonly initial: ReaderSnapshot
  readonly onChange: (data: Record<string, unknown>) => void
  readonly ocr?: OcrConfig
  readonly ocrEngine?: OcrEngine
  readonly extraOCR?: ReaderExtraOcr
  readonly onOcrEvent?: (event: OcrEvent) => void
}) {
  const [snapshot, setSnapshot] = useState(initial)
  const cachedOcr = snapshot.data.ocrTexts
  const ocrTexts = useMemo(() => {
    if (ocrEngine !== VISION_OCR_ENGINE || !cachedOcr) return cachedOcr
    return Object.fromEntries(
      Object.entries(cachedOcr).map(([page, texts]) => [
        page,
        Array.isArray(texts) ? texts.map(markLegacyNormalizedOcrBlock) : texts
      ])
    )
  }, [cachedOcr, ocrEngine])
  const current = useRef(snapshot)
  current.current = snapshot
  const [rangeId, setRangeId] = useState<string | null>(null)
  const [rectId, setRectId] = useState<string | null>(null)
  const [commentId, setCommentId] = useState<string | null>(null)
  const [fontScale, setFontScale] = useState<ReaderFontScale>(1.5)
  const [color, setColor] = useState('#ffc107')
  const selection = useRef<ReaderSelectionRef>(null)
  const update = (next: ReaderSnapshot) => {
    current.current = next
    setSnapshot(next)
    onChange(serializeReaderSnapshot(next))
  }
  const dataChange = (data: ReaderSnapshot['data']) => {
    // Progress can flush in the same React batch as an annotation callback.
    // Apply only fields changed from this render's baseline to the latest snapshot.
    const keys = new Set([...Object.keys(snapshot.data), ...Object.keys(data)])
    const patch = Object.fromEntries(
      [...keys].flatMap((name) => {
        const key = name as keyof ReaderSnapshot['data']
        return data[key] === snapshot.data[key] ? [] : [[key, data[key]]]
      })
    )
    update({ ...current.current, data: { ...current.current.data, ...patch } })
  }
  const onOcrTextsChange = (pageNumber: number, texts: IntermediateText[]) => {
    if (!texts.length) return
    const latest = current.current
    update({
      ...latest,
      data: {
        ...latest.data,
        ocrTexts: { ...latest.data.ocrTexts, [pageNumber]: texts }
      }
    })
    onOcrEvent?.({ kind: 'texts', pageNumber, texts })
  }
  const remove = (id: string, rectangle: boolean) => {
    const next = current.current
    update({
      ...next,
      data: {
        ...next.data,
        ranges: rectangle
          ? next.data.ranges
          : next.data.ranges?.filter((item) => item.id !== id),
        rects: rectangle
          ? next.data.rects?.filter((item) => item.id !== id)
          : next.data.rects
      },
      comments: removeHighlightFromComments(next.comments, id)
    })
    setRangeId(null)
    setRectId(null)
  }
  return (
    <>
      <Reader
        onEngineReady={onEngineReady}
        onEngineError={onEngineError}
        onEngineDisposal={onEngineDisposal}
        progressRef={progressRef}
        document={document}
        engineSource={source}
        isEpub={source.format === 'epub'}
        isPdf={source.format === 'pdf'}
        ocr={ocr}
        extraOCR={extraOCR}
        ocrTexts={ocrTexts}
        onOcrTextsChange={onOcrTextsChange}
        onOcrError={(error, { pageNumber }) => {
          if (ocrRecord(error)?.name === 'AbortError') return
          const candidate = ocrRecord(error)?.code
          const code = isOcrErrorCode(candidate)
            ? candidate
            : 'OCR_RECOGNITION_FAILED'
          onOcrEvent?.({
            kind: 'error',
            pageNumber,
            error: { code, message: OCR_ERRORS[code] }
          })
        }}
        data={snapshot.data}
        onDataChange={dataChange}
        useVirtualPaper={false}
        selectionRef={selection}
        selectedRangeId={rangeId}
        onSelectRange={setRangeId}
        selectedRectId={rectId}
        onSelectRect={setRectId}
        onHighlight={(range) => {
          const next = current.current
          if (!next.data.ranges?.some((item) => item.id === range.id))
            dataChange({
              ...next.data,
              ranges: [...(next.data.ranges ?? []), range]
            })
          setRangeId(range.id)
        }}
        onUpdateRange={(range) =>
          dataChange({
            ...current.current.data,
            ranges: current.current.data.ranges?.map((item) =>
              item.id === range.id ? range : item
            )
          })
        }
        onRemoveRange={(id) => remove(id, false)}
        onRemoveRect={(id) => remove(id, true)}
        onUpdateRect={(rect) =>
          dataChange({
            ...current.current.data,
            rects: current.current.data.rects?.map((item) =>
              item.id === rect.id ? rect : item
            )
          })
        }
        onCreateRect={(rect) => {
          if (!current.current.data.rects?.some((item) => item.id === rect.id))
            dataChange({
              ...current.current.data,
              rects: [...(current.current.data.rects ?? []), rect]
            })
        }}
        onPagePaintingsChange={(pagePaintings) =>
          dataChange({ ...current.current.data, pagePaintings })
        }
        annotationHistory={{ enabled: true, resetKey: document.id }}
        onAnnotationHistoryChange={(next, detail) => {
          setRangeId(next.selectedRangeId)
          setRectId(next.selectedRectId)
          if (detail.source !== 'reset' && detail.source !== 'drawing')
            dataChange({
              ...current.current.data,
              ranges: next.ranges,
              rects: next.rects,
              pagePaintings:
                next.pagePaintings ?? current.current.data.pagePaintings
            })
        }}
        fontScale={
          source.format === 'epub' || snapshot.data.renderMode === 'text'
            ? fontScale
            : undefined
        }
        onFontScaleChange={setFontScale}
        highlightColor={color}
        onHighlightColorChange={setColor}
        onEdgeCropApply={(pageNumber, crop) =>
          dataChange({
            ...current.current.data,
            edgeCrop:
              pageNumber === null
                ? { ...current.current.data.edgeCrop, all: crop }
                : {
                    ...current.current.data.edgeCrop,
                    pages: {
                      ...current.current.data.edgeCrop?.pages,
                      [`page-${pageNumber}`]: crop
                    }
                  }
          })
        }
        comments={snapshot.comments}
        onCommentHighlight={async (range) => {
          setCommentId(range.id)
          return range
        }}
        onCommentRect={async (rect) => {
          setCommentId(rect.id)
          return rect
        }}
      />
      {commentId && (
        <CommentPanel
          comments={snapshot.comments}
          ranges={snapshot.data.ranges ?? []}
          activeHighlightId={commentId}
          onCommentsChange={(comments) =>
            update({ ...current.current, comments })
          }
          onJumpToHighlight={(id) => selection.current?.scrollToRange(id)}
          onClose={() => setCommentId(null)}
        />
      )}
    </>
  )
}
