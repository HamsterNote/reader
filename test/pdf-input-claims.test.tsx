import { createRef } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { EngineSelectionControls } from '../src/components/EngineSelectionControls'
import {
  cancelMarkedInputClaims,
  cancelPdfInputClaims,
  claimPdfInput,
  hasBlockingPdfInputClaim
} from '../src/pdf/pdfInputClaims'
import { mockElementSize } from './setup'

vi.mock('../src/components/IntermediateDocumentViewer/RangeMagnifier', () => ({
  useRangeMagnifier: () => null
}))

const makeRoot = () => {
  const root = document.createElement('div')
  document.body.append(root)
  return root
}

afterEach(() => {
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

it('cancels pending drafts only inside the reader scope', () => {
  const root = makeRoot()
  const inner = document.createElement('div')
  root.append(inner)
  const outside = makeRoot()
  const insideCancel = vi.fn()
  const outsideCancel = vi.fn()
  const releaseInside = claimPdfInput(inner, insideCancel)
  const releaseOutside = claimPdfInput(outside, outsideCancel)
  try {
    expect(cancelPdfInputClaims(root)).toBe(true)
    expect(insideCancel).toHaveBeenCalledOnce()
    expect(outsideCancel).not.toHaveBeenCalled()
    expect(cancelPdfInputClaims(root)).toBe(false)
  } finally {
    releaseInside()
    releaseOutside()
  }
})

it('treats an ancestor wrapper claim as related to the reader root', () => {
  const wrapper = makeRoot()
  const root = document.createElement('div')
  wrapper.append(root)
  const cancel = vi.fn()
  const release = claimPdfInput(wrapper, cancel)
  try {
    expect(cancelPdfInputClaims(root)).toBe(true)
    expect(cancel).toHaveBeenCalledOnce()
  } finally {
    release()
  }
})

it('never cancels a blocking drag claim', () => {
  const root = makeRoot()
  const cancel = vi.fn()
  const release = claimPdfInput(root, cancel, { blocking: true })
  try {
    expect(hasBlockingPdfInputClaim(root)).toBe(true)
    expect(cancelPdfInputClaims(root)).toBe(false)
    expect(cancel).not.toHaveBeenCalled()
  } finally {
    release()
  }
})

it('limits a shared wrapper drag to the column that started the session', () => {
  const wrapper = makeRoot()
  const left = makeRoot()
  const right = makeRoot()
  left.className = right.className = 'hamster-reader'
  wrapper.append(left, right)
  const release = claimPdfInput(wrapper, vi.fn(), { blocking: true })
  const end = claimPdfInput(wrapper, vi.fn(), { blocking: true, owner: left })
  expect(hasBlockingPdfInputClaim(left)).toBe(true)
  expect(hasBlockingPdfInputClaim(right)).toBe(false)
  end()
  expect(hasBlockingPdfInputClaim(left)).toBe(false)
  release()
})

it('drops disconnected claims instead of reporting them blocking', () => {
  const root = makeRoot()
  const detached = document.createElement('div')
  const cancel = vi.fn()
  const release = claimPdfInput(detached, cancel, { blocking: true })
  try {
    expect(hasBlockingPdfInputClaim(root)).toBe(false)
    expect(cancelPdfInputClaims(root)).toBe(false)
    expect(cancel).not.toHaveBeenCalled()
  } finally {
    release()
  }
})

it('recognizes host drags marked directly on an element', () => {
  const root = makeRoot()
  const host = document.createElement('div')
  host.setAttribute('data-pdf-input-claim', 'block')
  root.append(host)
  expect(hasBlockingPdfInputClaim(root)).toBe(true)
  expect(cancelPdfInputClaims(root)).toBe(false)
  host.removeAttribute('data-pdf-input-claim')
  expect(hasBlockingPdfInputClaim(root)).toBe(false)
})

it('cancels marked drafts but skips blocking markers', () => {
  const root = makeRoot()
  const draft = document.createElement('div')
  draft.setAttribute('data-pdf-input-claim', 'cancel')
  const drag = document.createElement('div')
  drag.setAttribute('data-pdf-input-claim', 'block')
  root.append(draft, drag)
  const cancelled = vi.fn()
  draft.addEventListener('pdf-input-cancel', cancelled)
  const kept = vi.fn()
  drag.addEventListener('pdf-input-cancel', kept)
  expect(cancelMarkedInputClaims(root)).toBe(true)
  expect(cancelled).toHaveBeenCalledOnce()
  expect(kept).not.toHaveBeenCalled()
  expect(draft.hasAttribute('data-pdf-input-claim')).toBe(false)
  expect(drag.getAttribute('data-pdf-input-claim')).toBe('block')
})

it('registers a blocking claim for a real PDF handle drag and releases it on pointer up', () => {
  const root = createRef<HTMLDivElement>()
  const paragraph = document.createElement('p')
  paragraph.textContent = 'Alpha beta gamma delta'
  document.body.append(paragraph)
  const text = paragraph.firstChild!
  const range = document.createRange()
  range.setStart(text, 6)
  range.setEnd(text, 10)
  const previousRects = Object.getOwnPropertyDescriptor(
    Range.prototype,
    'getClientRects'
  )
  Object.defineProperty(Range.prototype, 'getClientRects', {
    configurable: true,
    value: () => [new DOMRect(40, 100, 80, 20)]
  })
  const previousCaret = Object.getOwnPropertyDescriptor(
    document,
    'caretRangeFromPoint'
  )
  Object.defineProperty(document, 'caretRangeFromPoint', {
    configurable: true,
    value: () => {
      const caret = document.createRange()
      caret.setStart(text, 16)
      caret.collapse(true)
      return caret
    }
  })
  const onEditingChange = vi.fn()
  const controls = () => (
    <div ref={root}>
      <EngineSelectionControls
        range={range}
        containerRef={root}
        showHandles
        pdfCustomHandles
        color='rgba(12, 34, 56, 0.3)'
        onUpdate={vi.fn()}
        onEditingChange={onEditingChange}
      >
        Menu
      </EngineSelectionControls>
    </div>
  )
  const view = render(controls())
  mockElementSize(root.current!, { width: 400, height: 400 })
  view.rerender(controls())
  try {
    const handle = screen.getByRole('button', { name: '调整高亮终点' })
    handle.setPointerCapture = vi.fn()
    handle.hasPointerCapture = vi.fn(() => true)
    handle.releasePointerCapture = vi.fn()
    fireEvent.pointerDown(handle, {
      pointerId: 9,
      pointerType: 'mouse',
      button: 0,
      clientX: 115,
      clientY: 115
    })
    expect(hasBlockingPdfInputClaim(root.current!)).toBe(true)
    expect(cancelPdfInputClaims(root.current!)).toBe(false)
    expect(onEditingChange).toHaveBeenCalledTimes(1)
    expect(onEditingChange).toHaveBeenCalledWith(true)
    fireEvent.pointerUp(document, {
      pointerId: 9,
      pointerType: 'mouse',
      clientX: 155,
      clientY: 115
    })
    expect(hasBlockingPdfInputClaim(root.current!)).toBe(false)
  } finally {
    view.unmount()
    if (previousRects)
      Object.defineProperty(Range.prototype, 'getClientRects', previousRects)
    else Reflect.deleteProperty(Range.prototype, 'getClientRects')
    if (previousCaret)
      Object.defineProperty(document, 'caretRangeFromPoint', previousCaret)
    else Reflect.deleteProperty(document, 'caretRangeFromPoint')
    paragraph.remove()
  }
})
