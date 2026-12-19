import { describe, expect, it } from 'vitest'
import {
  createReaderSnapshotCoordinator,
  mergeReaderData
} from '../src/host/readerSnapshotCoordinator'
import type { ReaderSnapshot } from '../src/host/readerSnapshot'

const initial: ReaderSnapshot = {
  data: {
    ranges: [
      {
        id: 'range-1',
        createdAt: 1,
        text: 'one',
        start: { selectionId: 'page-1', offset: 0 },
        end: { selectionId: 'page-1', offset: 3 },
        rectsBySelectionId: {},
        markerStyle: { backgroundColor: '#ffc107' }
      }
    ],
    rects: [
      {
        id: 'rect-1',
        createdAt: 1,
        overlayRectType: 'px',
        start: { x: 1, y: 2 },
        end: { x: 11, y: 12 },
        selectionId: 'page-1',
        rect: { x: 1, y: 2, width: 10, height: 10 }
      }
    ],
    pagePaintings: {},
    layoutReadingProgress: { pageNumber: 1, verticalPercentage: 20 }
  },
  comments: [
    {
      id: 'comment-1',
      highlightIds: ['range-1'],
      content: 'keep binding',
      createdAt: 1,
      parentId: null
    }
  ],
  extra: { retained: true },
  migrated: false
}

describe('reader snapshot coordinator', () => {
  it('merges only fields changed since the caller baseline', () => {
    const latest = {
      ...initial.data,
      layoutReadingProgress: { pageNumber: 2, verticalPercentage: 40 },
      bookmarks: [{ pageNumber: 4, verticalPercentage: 50 }]
    }
    const incoming = {
      ...initial.data,
      layoutReadingProgress: { pageNumber: 3, verticalPercentage: 60 }
    }

    expect(mergeReaderData(latest, incoming, initial.data)).toEqual({
      ...latest,
      layoutReadingProgress: { pageNumber: 3, verticalPercentage: 60 }
    })
  })

  it('coordinates annotation deletion, comment unbinding, and comment updates', () => {
    const coordinator = createReaderSnapshotCoordinator(initial)

    const removed = coordinator.removeAnnotation('range-1', false)
    expect(removed.data.ranges).toEqual([])
    expect(removed.data.rects).toHaveLength(1)
    expect(removed.comments).toEqual([])

    const updated = coordinator.updateComments([
      {
        id: 'comment-2',
        highlightIds: [],
        content: 'new',
        createdAt: 2,
        parentId: null
      }
    ])
    expect(updated.comments[0]?.id).toBe('comment-2')
    expect(coordinator.getSnapshot()).toBe(updated)
  })

  it('keeps rectangle removal separate from highlight removal', () => {
    const coordinator = createReaderSnapshotCoordinator(initial)
    const next = coordinator.removeAnnotation('rect-1', true)

    expect(next.data.ranges).toHaveLength(1)
    expect(next.data.rects).toEqual([])
    expect(next.comments).toHaveLength(1)
  })
})
