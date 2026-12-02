import { normalizePdfLayoutZoom } from '../readingProgress'

export function resolvePdfInitialZoom(
  fitScale: number | undefined,
  options: {
    scale?: number
    defaultScale?: number
    fitWidth?: boolean
    restoredZoom?: unknown
  }
) {
  const { scale, defaultScale, fitWidth, restoredZoom } = options
  const initialScale = fitWidth
    ? (fitScale ?? 1)
    : (scale ?? defaultScale ?? Math.min(1, fitScale ?? 1))
  return (
    (!fitWidth &&
      scale === undefined &&
      normalizePdfLayoutZoom(restoredZoom)) || {
      scale: initialScale,
      baseline: initialScale
    }
  )
}
