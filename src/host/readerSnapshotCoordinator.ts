import { removeHighlightFromComments } from '../storage/commentStorage'
import type { ReaderData } from '../types/readerData'
import type { ReaderSnapshot } from './readerSnapshot'

type ReaderAnnotationData = Pick<
  ReaderData,
  'ranges' | 'rects' | 'pagePaintings'
>

/**
 * Coordinates business snapshot mutations shared by the Web and native PDF
 * rendering paths. Rendering layers remain responsible for their own UI and
 * persistence adapters.
 */
export type ReaderSnapshotCoordinator = {
  getSnapshot(): ReaderSnapshot
  replace(snapshot: ReaderSnapshot): ReaderSnapshot
  updateData(data: ReaderData, baseline?: ReaderData): ReaderSnapshot
  updateAnnotations(annotations: ReaderAnnotationData): ReaderSnapshot
  updateComments(comments: ReaderSnapshot['comments']): ReaderSnapshot
  removeAnnotation(id: string, rectangle: boolean): ReaderSnapshot
}

function changedData(
  current: ReaderData,
  incoming: ReaderData,
  baseline: ReaderData
): ReaderData {
  const keys = new Set([...Object.keys(baseline), ...Object.keys(incoming)])
  const patch = Object.fromEntries(
    [...keys].flatMap((name) => {
      const key = name as keyof ReaderData
      return incoming[key] === baseline[key] ? [] : [[key, incoming[key]]]
    })
  ) as Partial<ReaderData>
  return { ...current, ...patch }
}

/** Merge a controlled update onto the latest business snapshot. */
export function mergeReaderData(
  current: ReaderData,
  incoming: ReaderData,
  baseline: ReaderData = current
): ReaderData {
  return changedData(current, incoming, baseline)
}

export function createReaderSnapshotCoordinator(
  initial: ReaderSnapshot
): ReaderSnapshotCoordinator {
  let current = initial

  const replace = (snapshot: ReaderSnapshot): ReaderSnapshot => {
    current = snapshot
    return current
  }

  const updateAnnotations = (
    annotations: ReaderAnnotationData
  ): ReaderSnapshot => {
    const data = { ...current.data, ...annotations }
    const remainingIds = new Set(
      [...(data.ranges ?? []), ...(data.rects ?? [])].map(({ id }) => id)
    )
    const removedIds = new Set(
      [...(current.data.ranges ?? []), ...(current.data.rects ?? [])]
        .map(({ id }) => id)
        .filter((id) => !remainingIds.has(id))
    )
    let comments = current.comments
    for (const id of removedIds)
      comments = removeHighlightFromComments(comments, id)
    return replace({ ...current, data, comments })
  }

  return {
    getSnapshot: () => current,
    replace,
    updateData: (data, baseline = current.data) =>
      replace({
        ...current,
        data: changedData(current.data, data, baseline)
      }),
    updateAnnotations,
    updateComments: (comments) => replace({ ...current, comments }),
    removeAnnotation: (id, rectangle) => {
      const next = current
      return replace({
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
    }
  }
}
