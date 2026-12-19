const diagnosticsGlobals = globalThis as typeof globalThis & {
  __DEV__?: boolean
  __READER_NATIVE_PDF_DIAGNOSTICS__?: boolean
}

const processStartAt = (() => {
  const timeOrigin = globalThis.performance?.timeOrigin
  return typeof timeOrigin === 'number' && Number.isFinite(timeOrigin)
    ? timeOrigin
    : Date.now()
})()

function releasePerformanceCaptureEnabled(): boolean {
  return (
    typeof process !== 'undefined' &&
    process.env?.EXPO_PUBLIC_HAM548_PERF_CAPTURE === '1'
  )
}

export function nativePdfPerformanceEnabled(): boolean {
  return (
    diagnosticsGlobals.__DEV__ === true || releasePerformanceCaptureEnabled()
  )
}

export function nativePdfProcessStartAt(): number {
  return processStartAt
}

const SENSITIVE_KEYS = new Set([
  'sourcetoken',
  'sessiontoken',
  'accesstoken',
  'refreshtoken',
  'idtoken',
  'authorization',
  'proxyauthorization',
  'cookie',
  'setcookie',
  'password',
  'secret',
  'apikey',
  'credential',
  'credentials'
])

function sanitize(value: unknown, seen: WeakSet<object>): unknown {
  if (Array.isArray(value)) return value.map((item) => sanitize(item, seen))
  if (typeof value !== 'object' || value === null) return value
  if (seen.has(value)) return '[Circular]'
  seen.add(value)
  const result: Record<string, unknown> = {}
  for (const [key, item] of Object.entries(value)) {
    if (SENSITIVE_KEYS.has(key.replace(/[-_]/g, '').toLowerCase())) continue
    result[key] = sanitize(item, seen)
  }
  return result
}

export function logNativePdfDiagnostic(
  message: string,
  payload?: unknown
): void {
  if (
    !nativePdfPerformanceEnabled() &&
    diagnosticsGlobals.__READER_NATIVE_PDF_DIAGNOSTICS__ !== true
  )
    return
  const enriched =
    message === 'reader-pdf-page-render-census' &&
    typeof payload === 'object' &&
    payload !== null &&
    typeof (payload as Record<string, unknown>).firstRenderAt === 'number'
      ? {
          ...(payload as Record<string, unknown>),
          processStartAt,
          firstPixelAfterProcessMs:
            Number((payload as Record<string, unknown>).firstRenderAt) -
            processStartAt
        }
      : payload
  console.info(message, sanitize(enriched, new WeakSet()))
}
