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
import { createReaderSnapshotCoordinator } from '../../src/host/readerSnapshotCoordinator'
import { CommentPanel } from './LegacyCommentPanel'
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
  const coordinator = useRef(createReaderSnapshotCoordinator(initial)).current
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
    coordinator.replace(next)
    current.current = next
    setSnapshot(next)
    onChange(serializeReaderSnapshot(next))
  }
  const dataChange = (data: ReaderSnapshot['data']) => {
    // Progress can flush in the same React batch as an annotation callback.
    // Apply only fields changed from this render's baseline to the latest snapshot.
    update(coordinator.updateData(data, snapshot.data))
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
    update(coordinator.removeAnnotation(id, rectangle))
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
          if (detail.source === 'reset' || detail.source === 'drawing') return
          const data = current.current.data
          const annotations = {
            ranges: next.ranges,
            rects: next.rects,
            pagePaintings: next.pagePaintings ?? data.pagePaintings
          }
          // Text group checkpoints arrive before the per-range callbacks.
          // Include comment unbinding in the first snapshot the bridge can save.
          if (source.format === 'pdf' && data.renderMode === 'text')
            update(coordinator.updateAnnotations(annotations))
          else dataChange({ ...data, ...annotations })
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
            update(coordinator.updateComments(comments))
          }
          onJumpToHighlight={(id) => selection.current?.scrollToRange(id)}
          onClose={() => setCommentId(null)}
        />
      )}
    </>
  )
}
