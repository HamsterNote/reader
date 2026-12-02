import { describe, expect, it } from 'vitest'

import {
  PDF_PINCH_MAX_FACTOR,
  PDF_PINCH_MIN_FACTOR,
  PDF_PINCH_OVERSCROLL_LIMIT,
  clampToSafeViewport,
  dampedOverscroll,
  isAtBaseline,
  pinchTargetScale,
  reboundOffset
} from '../src/pdf/pdfPinchGeometry'

describe('pinchTargetScale', () => {
  it('scales from the gesture start ratio against the 1x baseline', () => {
    expect(pinchTargetScale(1, 80, 160, 1)).toBeCloseTo(2, 6)
    expect(pinchTargetScale(1, 80, 120, 1)).toBeCloseTo(1.5, 6)
  })

  it('clamps from a quarter of fit width to 3x of the baseline', () => {
    expect(pinchTargetScale(1, 80, 320, 1)).toBeCloseTo(PDF_PINCH_MAX_FACTOR, 6)
    expect(pinchTargetScale(1, 80, 10, 1)).toBeCloseTo(PDF_PINCH_MIN_FACTOR, 6)
    expect(pinchTargetScale(1, 80, 40, 1)).toBeCloseTo(0.5, 6)
    expect(pinchTargetScale(2, 80, 4, 2, 0.8)).toBeCloseTo(0.2, 6)
  })

  it('uses the current start scale when the gesture begins above 1x', () => {
    expect(pinchTargetScale(2, 100, 125, 1)).toBeCloseTo(2.5, 6)
    expect(pinchTargetScale(2.5, 100, 200, 1)).toBeCloseTo(3, 6)
  })

  it('is relative to an explicit host baseline', () => {
    expect(pinchTargetScale(2, 80, 160, 2)).toBeCloseTo(4, 6)
    expect(pinchTargetScale(2, 80, 400, 2)).toBeCloseTo(6, 6)
  })

  it('falls back to the baseline for degenerate input', () => {
    expect(pinchTargetScale(1, 0, 100, 1.5)).toBe(1.5)
  })
})

describe('dampedOverscroll', () => {
  it('damps by one third', () => {
    expect(dampedOverscroll(90)).toBeCloseTo(30, 6)
    expect(dampedOverscroll(-60)).toBeCloseTo(-20, 6)
  })

  it('caps each axis at 48 CSS px', () => {
    expect(dampedOverscroll(300)).toBe(PDF_PINCH_OVERSCROLL_LIMIT)
    expect(dampedOverscroll(-300)).toBe(-PDF_PINCH_OVERSCROLL_LIMIT)
  })

  it('produces no offset inside the content bounds', () => {
    expect(dampedOverscroll(0)).toBe(0)
  })
})

describe('clampToSafeViewport', () => {
  it('keeps a midpoint inside the safe viewport', () => {
    expect(clampToSafeViewport(120, 44, 800)).toBe(120)
    expect(clampToSafeViewport(10, 44, 800)).toBe(44)
    expect(clampToSafeViewport(900, 44, 800)).toBe(800)
  })
})

describe('reboundOffset', () => {
  it('starts at the overscroll offset and reaches zero within 250ms', () => {
    expect(reboundOffset(30, 0)).toBe(30)
    expect(reboundOffset(30, 250)).toBe(0)
    expect(reboundOffset(30, 400)).toBe(0)
  })

  it('decays monotonically', () => {
    const samples = [0, 50, 100, 150, 200, 249].map((elapsed) =>
      Math.abs(reboundOffset(48, elapsed))
    )
    for (let index = 1; index < samples.length; index++)
      expect(samples[index]!).toBeLessThanOrEqual(samples[index - 1]!)
  })
})

describe('isAtBaseline', () => {
  it('treats sub-0.1% differences as the baseline', () => {
    expect(isAtBaseline(1.0005, 1)).toBe(true)
    expect(isAtBaseline(1.02, 1)).toBe(false)
  })
})
