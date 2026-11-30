import type { ReaderHighlightDragHandoff } from '../types/highlightDrag'
import { useEffect } from 'react'
import { useHighlightDrag } from './IntermediateDocumentViewer/useHighlightDrag'
import type { ReaderSelectionRange } from '../types/selection'

/** Bind the established drag gesture to either PDF text layers or an EPUB document. */
export function EngineHighlightInteractions({
  element,
  resolveHighlight,
  highlightDragHandoff,
  onDragHighlight,
  onTouchTap
}: {
  readonly element: HTMLElement | null
  readonly resolveHighlight: (
    x: number,
    y: number
  ) => ReaderSelectionRange | null
  readonly highlightDragHandoff?: ReaderHighlightDragHandoff
  readonly onDragHighlight: ((range: ReaderSelectionRange) => void) | undefined
  /** EPUB activates on pointerup when drag handling suppresses the iframe click. */
  readonly onTouchTap?: (id: string) => void
}) {
  const drag = useHighlightDrag({
    viewerRootElement: element,
    resolveHighlight,
    highlightDragHandoff,
    onDragHighlight,
    onTouchTap
  })
  useEffect(() => {
    if (!element) return
    const down = (event: PointerEvent) => drag.handleHighlightPointerDown(event)
    const move = (event: PointerEvent) => drag.handleHighlightPointerMove(event)
    const up = (event: PointerEvent) => drag.handleHighlightPointerUp(event)
    const window = element.ownerDocument.defaultView
    const touchUp = (event: PointerEvent) => {
      if (event.pointerType === 'touch') up(event)
    }
    const cancel = (event: PointerEvent) =>
      drag.handleHighlightPointerCancel(event)
    element.addEventListener('pointerdown', down)
    element.addEventListener('pointermove', move)
    element.addEventListener('pointerup', up)
    element.addEventListener('pointercancel', cancel)
    // The EPUB document forwards pointerup to the host, where the legacy drag
    // tracker can end before the iframe's body receives the original event.
    if (onTouchTap) window?.addEventListener('pointerup', touchUp, true)
    return () => {
      element.removeEventListener('pointerdown', down)
      element.removeEventListener('pointermove', move)
      element.removeEventListener('pointerup', up)
      element.removeEventListener('pointercancel', cancel)
      if (onTouchTap) window?.removeEventListener('pointerup', touchUp, true)
    }
  }, [
    element,
    drag.handleHighlightPointerDown,
    drag.handleHighlightPointerMove,
    drag.handleHighlightPointerUp,
    drag.handleHighlightPointerCancel,
    onTouchTap
  ])
  useEffect(() => {
    if (!element || !drag.suppressNativeSelection) return
    const previous = element.style.userSelect
    element.style.userSelect = 'none'
    return () => {
      element.style.userSelect = previous
    }
  }, [element, drag.suppressNativeSelection])
  return null
}
