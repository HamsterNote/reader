import {
  Drag,
  DragOperationType,
  type Finger,
  type Pose
} from '@system-ui-js/multi-drag'
import { type RefObject, useEffect, useState } from 'react'

const DIRECTION_LOCK_THRESHOLD_PX = 8

type DragDirection = 'pending' | 'horizontal' | 'vertical'

type PageBrowserDragOptions = {
  readonly elementRef: RefObject<HTMLElement | null>
  readonly isOpen: boolean
  readonly onDismiss: () => void
  readonly edge?: 'left' | 'right'
}

function getFingerDelta(finger: Finger): {
  readonly x: number
  readonly y: number
} {
  const path = finger.getPath()
  const start = path[0]?.point
  const current = path[path.length - 1]?.point
  if (!start || !current) return { x: 0, y: 0 }
  return { x: current.x - start.x, y: current.y - start.y }
}

export function usePageBrowserDrag({
  elementRef,
  isOpen,
  onDismiss,
  edge = 'left'
}: PageBrowserDragOptions): boolean {
  const [isDragging, setIsDragging] = useState(false)

  useEffect(() => {
    const element = elementRef.current
    if (!element || !isOpen) return

    let direction: DragDirection = 'pending'
    let offsetX = 0
    let activePointerId: number | null = null
    let wasPointerCanceled = false

    const reset = () => {
      direction = 'pending'
      offsetX = 0
      activePointerId = null
      wasPointerCanceled = false
      element.style.removeProperty('--hamster-reader-page-browser-drag-x')
      setIsDragging(false)
    }

    const drag = new Drag(element, {
      maxFingerCount: 1,
      inertial: false,
      getPose: () => ({
        position: { x: 0, y: 0 },
        width: element.offsetWidth,
        height: element.offsetHeight
      }),
      setPose: (_target: HTMLElement, _pose: Partial<Pose>) => undefined
    })

    element.style.touchAction = 'pan-y'

    const handleStart = (fingers: Finger[]) => {
      if (activePointerId !== null) return
      direction = 'pending'
      offsetX = 0
      activePointerId = fingers[0]?.pointerId ?? null
      wasPointerCanceled = false
    }

    const handlePointerCancel = (event: PointerEvent) => {
      if (event.pointerId === activePointerId) {
        wasPointerCanceled = true
      }
    }

    const handleMove = (fingers: Finger[]) => {
      const finger = fingers.find(
        (candidate) => candidate.pointerId === activePointerId
      )
      if (!finger) return

      const delta = getFingerDelta(finger)
      if (direction === 'pending') {
        if (
          Math.abs(delta.x) < DIRECTION_LOCK_THRESHOLD_PX &&
          Math.abs(delta.y) < DIRECTION_LOCK_THRESHOLD_PX
        ) {
          return
        }
        direction =
          Math.abs(delta.x) > Math.abs(delta.y) ? 'horizontal' : 'vertical'
      }
      if (direction !== 'horizontal') return

      offsetX = edge === 'left' ? Math.min(0, delta.x) : Math.max(0, delta.x)
      element.style.setProperty(
        '--hamster-reader-page-browser-drag-x',
        `${offsetX}px`
      )
      setIsDragging(true)
    }

    const handleEnd = () => {
      const width = element.getBoundingClientRect().width || element.offsetWidth
      const shouldDismiss =
        !wasPointerCanceled &&
        direction === 'horizontal' &&
        Math.abs(offsetX) > width / 2

      if (shouldDismiss) {
        onDismiss()
        setIsDragging(false)
        return
      }
      reset()
    }

    drag.addEventListener(DragOperationType.Start, handleStart)
    drag.addEventListener(DragOperationType.Move, handleMove)
    drag.addEventListener(DragOperationType.AllEnd, handleEnd)
    document.addEventListener('pointercancel', handlePointerCancel, true)

    return () => {
      document.removeEventListener('pointercancel', handlePointerCancel, true)
      drag.destroy()
      element.style.removeProperty('touch-action')
      reset()
    }
  }, [elementRef, isOpen, onDismiss, edge])

  return isDragging
}
