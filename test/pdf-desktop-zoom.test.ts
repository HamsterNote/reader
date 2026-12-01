import { afterEach, expect, it, vi } from 'vitest'

import { createPdfPinchZoom } from '../src/pdf/pdfPinchZoom'

afterEach(() => vi.useRealTimers())

it('uses the absolute Safari gesture scale when Ctrl+wheel overlaps both ends', () => {
  vi.useFakeTimers({
    toFake: [
      'setTimeout',
      'clearTimeout',
      'requestAnimationFrame',
      'cancelAnimationFrame',
      'performance'
    ]
  })
  const container = document.createElement('div')
  const content = document.createElement('div')
  const page = document.createElement('div')
  container.append(content)
  content.append(page)
  vi.spyOn(page, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 500, 500)
  )
  const viewer = {
    currentScale: 1,
    currentPageNumber: 1,
    pagesCount: 1,
    getPageView: () => ({
      div: page,
      viewport: {
        convertToPdfPoint: (x: number, y: number) => [x, y],
        convertToViewportPoint: (x: number, y: number) => [x, y]
      }
    })
  }
  const onGestureStateChange = vi.fn()
  const controller = createPdfPinchZoom({
    container,
    content,
    getViewer: () => viewer,
    getBaseline: () => 1,
    onGestureStateChange
  })
  const position = {
    bubbles: true,
    cancelable: true,
    clientX: 100,
    clientY: 100
  }
  const wheel = (deltaY: number) =>
    page.dispatchEvent(
      new WheelEvent('wheel', { ...position, ctrlKey: true, deltaY })
    )
  const gesture = (type: string, scale: number) =>
    page.dispatchEvent(Object.assign(new MouseEvent(type, position), { scale }))

  try {
    expect(wheel(-100)).toBe(false)
    vi.advanceTimersToNextFrame()
    expect(viewer.currentScale).toBeCloseTo(Math.exp(0.2))
    expect(gesture('gesturestart', 1)).toBe(false)
    expect(wheel(-200)).toBe(false)
    expect(gesture('gesturechange', 1.5)).toBe(false)
    expect(gesture('gestureend', 1.5)).toBe(false)
    expect(onGestureStateChange.mock.calls).toEqual([[true]])
    vi.advanceTimersToNextFrame()
    expect(viewer.currentScale).toBeCloseTo(1.5)
    expect(wheel(-200)).toBe(false)
    vi.advanceTimersByTime(400)
    expect(viewer.currentScale).toBeCloseTo(1.5)
    expect(onGestureStateChange.mock.calls).toEqual([[true], [false]])

    expect(wheel(100)).toBe(false)
    vi.advanceTimersToNextFrame()
    expect(viewer.currentScale).toBeCloseTo(1.5 * Math.exp(-0.2))
  } finally {
    controller.dispose()
  }
})
