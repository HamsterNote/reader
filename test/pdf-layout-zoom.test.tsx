import { act, renderHook } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { useReadingProgressSaves } from '../src/components/Reader/useLayoutReadingProgressSave'
import {
  restoreReaderSnapshot,
  serializeReaderSnapshot
} from '../src/host/readerSnapshot'
import { resolvePdfInitialZoom } from '../src/pdf/pdfLayoutZoom'
import type { ReaderData } from '../src/types/readerData'

it.each([
  [0.8, 0.8],
  [1.2, 1]
])(
  'uses min(100%%, fit width) on first open at fit scale %s',
  (fitScale, expected) => {
    expect(resolvePdfInitialZoom(fitScale, {})).toEqual({
      scale: expected,
      baseline: expected
    })
  }
)

it('persists a zoom-only progress change and restores it for that file', () => {
  const outputs = new Map<string, string>()
  const onDataChange = (file: string) =>
    vi.fn((data: ReaderData) => {
      outputs.set(
        file,
        JSON.stringify(
          serializeReaderSnapshot({
            data,
            comments: [],
            extra: {},
            migrated: false
          })
        )
      )
    })
  const page = { pageNumber: 2, verticalPercentage: 40 }
  const initial = { ...page, pdfZoom: { scale: 0.8, baseline: 0.8 } }
  const progress = { ...page, pdfZoom: { scale: 1.7, baseline: 0.8 } }
  const saveFirst = onDataChange('A.pdf')
  const saveSecond = onDataChange('B.pdf')
  const { result, rerender, unmount } = renderHook(
    ({ file, data, save }) => useReadingProgressSaves(file, data, save),
    {
      initialProps: {
        file: 'A.pdf',
        data: { layoutReadingProgress: initial } as ReaderData,
        save: saveFirst
      }
    }
  )
  act(() => result.current.layout(progress))
  rerender({ file: 'B.pdf', data: {}, save: saveSecond })
  unmount()
  expect(saveFirst).toHaveBeenCalledOnce()
  expect(saveSecond).not.toHaveBeenCalled()

  const { data } = restoreReaderSnapshot(JSON.parse(outputs.get('A.pdf')!))
  expect(data.layoutReadingProgress).toEqual(progress)
  expect(
    resolvePdfInitialZoom(1.2, {
      restoredZoom: data.layoutReadingProgress?.pdfZoom
    })
  ).toEqual(progress.pdfZoom)
  expect(
    resolvePdfInitialZoom(1.2, { restoredZoom: { scale: -1, baseline: 0.8 } })
  ).toEqual({ scale: 1, baseline: 1 })
  expect(
    resolvePdfInitialZoom(1.2, {
      fitWidth: true,
      restoredZoom: progress.pdfZoom
    })
  ).toEqual({ scale: 1.2, baseline: 1.2 })
})
