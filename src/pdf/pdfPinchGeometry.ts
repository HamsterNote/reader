/** HAM-414：PDF Layout 自研双指缩放的纯几何规则（便于单测）。 */

export const PDF_PINCH_MIN_FACTOR = 0.25
export const PDF_PINCH_MAX_FACTOR = 3
export const PDF_PINCH_OVERSCROLL_LIMIT = 48
export const PDF_PINCH_OVERSCROLL_DAMPING = 3
export const PDF_PINCH_REBOUND_MS = 250

/**
 * 手势倍率 = 起手倍率 × 当前间距/起手间距。
 * 下限相对于适宽倍率，上限相对于当前手势的 1× 基准。
 */
export function pinchTargetScale(
  startScale: number,
  startDistance: number,
  distance: number,
  baseline: number,
  fitScale = baseline
): number {
  if (!Number.isFinite(startDistance) || startDistance <= 0) return baseline
  if (!Number.isFinite(baseline) || baseline <= 0) return baseline
  const ratio = distance / startDistance
  const { min, max } = pinchScaleBounds(baseline, fitScale)
  return Math.min(max, Math.max(min, startScale * ratio))
}

/** 越界拖动按三分之一阻尼，每轴至多 48 CSS px。 */
export function dampedOverscroll(excess: number): number {
  const damped = excess / PDF_PINCH_OVERSCROLL_DAMPING
  return (
    Math.sign(damped) * Math.min(PDF_PINCH_OVERSCROLL_LIMIT, Math.abs(damped))
  )
}

export function clamp(value: number, min: number, max: number): number {
  if (max < min) return min
  return Math.min(max, Math.max(min, value))
}

/** 把中点限制在正文安全视口内，作为缩小落点的 Y 目标。 */
export function clampToSafeViewport(
  y: number,
  top: number,
  bottom: number
): number {
  return bottom < top ? (top + bottom) / 2 : clamp(y, top, bottom)
}

/** 回弹缓动：ease-out cubic，250 ms 内归零。 */
export function reboundOffset(
  offset: number,
  elapsedMs: number,
  durationMs = PDF_PINCH_REBOUND_MS
): number {
  if (elapsedMs >= durationMs) return 0
  const progress = Math.max(0, elapsedMs) / durationMs
  return offset * (1 - progress) ** 3
}

export type PinchScaleBounds = { min: number; max: number }

export function pinchScaleBounds(
  baseline: number,
  fitScale = baseline
): PinchScaleBounds {
  const min = fitScale * PDF_PINCH_MIN_FACTOR
  return { min, max: Math.max(min, baseline * PDF_PINCH_MAX_FACTOR) }
}

export function isAtBaseline(scale: number, baseline: number): boolean {
  return Math.abs(scale - baseline) <= baseline * 0.001
}

/** 松手惯性：采样窗口、速度阈值与指数衰减（单位：CSS px / ms）。 */
export const PDF_PINCH_FLING_WINDOW_MS = 100
export const PDF_PINCH_FLING_MIN_VELOCITY = 0.05
export const PDF_PINCH_FLING_MAX_VELOCITY = 4
export const PDF_PINCH_FLING_DECAY = 0.006
export const PDF_PINCH_FLING_STOP_VELOCITY = 0.02

export type PanSample = { x: number; y: number; at: number }

/**
 * 取松手前窗口内首尾采样估算滚动速度（与手指方向相反）。
 * 停留超过窗口再松手会因采样不足返回 0，不产生惯性。
 */
export function panReleaseVelocity(
  samples: readonly PanSample[],
  now: number
): { x: number; y: number } {
  const cutoff = now - PDF_PINCH_FLING_WINDOW_MS
  const recent = samples.filter((sample) => sample.at >= cutoff)
  if (recent.length < 2) return { x: 0, y: 0 }
  const first = recent[0]!
  const last = recent[recent.length - 1]!
  const elapsed = last.at - first.at
  if (elapsed <= 0) return { x: 0, y: 0 }
  const axis = (delta: number) => {
    const value = clamp(
      -delta / elapsed,
      -PDF_PINCH_FLING_MAX_VELOCITY,
      PDF_PINCH_FLING_MAX_VELOCITY
    )
    return value === 0 ? 0 : value
  }
  const vx = axis(last.x - first.x)
  const vy = axis(last.y - first.y)
  if (Math.hypot(vx, vy) < PDF_PINCH_FLING_MIN_VELOCITY) return { x: 0, y: 0 }
  return { x: vx, y: vy }
}

export function flingVelocityAfter(
  velocity: number,
  elapsedMs: number
): number {
  return velocity * Math.exp(-PDF_PINCH_FLING_DECAY * elapsedMs)
}

export function flingDistance(velocity: number, elapsedMs: number): number {
  return (
    (velocity * (1 - Math.exp(-PDF_PINCH_FLING_DECAY * elapsedMs))) /
    PDF_PINCH_FLING_DECAY
  )
}

export function flingStopped(velocity: { x: number; y: number }): boolean {
  return Math.hypot(velocity.x, velocity.y) <= PDF_PINCH_FLING_STOP_VELOCITY
}
