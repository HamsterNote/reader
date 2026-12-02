import type { LanRequest, LanResponse } from './types'

const FORBIDDEN_HEADERS = {
  'Content-Type': 'text/plain; charset=utf-8',
  'Cache-Control': 'no-store'
} as const

const UNAUTHORIZED_HEADERS = {
  ...FORBIDDEN_HEADERS,
  'WWW-Authenticate': 'Basic realm="hamster-note", charset="UTF-8"'
} as const

const RATE_LIMITED_HEADERS = {
  ...FORBIDDEN_HEADERS,
  'Retry-After': '60'
} as const

const MAX_AUTH_FAILURES = 5
const AUTH_COOLDOWN_MS = 60_000

function findHeader(
  headers: Readonly<Record<string, string>> | undefined,
  name: string
): string {
  if (!headers) {
    return ''
  }
  const lowerName = name.toLowerCase()
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === lowerName) {
      return headers[key] ?? ''
    }
  }
  return ''
}

function isAuthorized(request: LanRequest, password: string): boolean {
  const authorization = findHeader(request.headers, 'authorization')
  if (!/^Basic /i.test(authorization)) {
    return false
  }
  try {
    const bytes = atob(authorization.slice('Basic '.length).trim())
    const decoded = decodeURIComponent(
      Array.from(
        bytes,
        (value) => '%' + value.charCodeAt(0).toString(16).padStart(2, '0')
      ).join('')
    )
    const separatorIndex = decoded.indexOf(':')
    return separatorIndex >= 0 && decoded.slice(separatorIndex + 1) === password
  } catch {
    return false
  }
}

function parseHost(value: string): URL | null {
  if (!/^(?:[a-z0-9.]+|\[[\da-f:]+\])(?::\d+)?$/i.test(value)) {
    return null
  }
  try {
    return new URL(`http://${value}`)
  } catch {
    return null
  }
}

function isPrivateHostname(hostname: string): boolean {
  const normalizedHostname = hostname.replace(/^\[|\]$/g, '').toLowerCase()
  if (
    normalizedHostname === 'localhost' ||
    normalizedHostname === '127.0.0.1' ||
    normalizedHostname === '::1'
  ) {
    return true
  }
  const octets = normalizedHostname.split('.').map(Number)
  if (
    octets.length !== 4 ||
    octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)
  ) {
    return false
  }
  const [first = -1, second = -1] = octets
  return (
    first === 10 ||
    (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 168) ||
    (first === 169 && second === 254)
  )
}

function hasTrustedOrigin(request: LanRequest): boolean {
  const host = findHeader(request.headers, 'host')
  const hostUrl = parseHost(host)
  if (!hostUrl || !isPrivateHostname(hostUrl.hostname)) {
    return false
  }
  const origin = findHeader(request.headers, 'origin')
  if (!origin) {
    return true
  }
  try {
    const originUrl = new URL(origin)
    return origin === originUrl.origin && originUrl.origin === hostUrl.origin
  } catch {
    return false
  }
}

export function createLanAccessGuard(
  password: string
): (
  request: LanRequest,
  authenticationRequired: boolean
) => LanResponse | null {
  let failedAuthorizationCount = 0
  let blockedUntil = 0
  return (request, authenticationRequired) => {
    if (!hasTrustedOrigin(request)) {
      return { statusCode: 403, headers: FORBIDDEN_HEADERS, body: '拒绝访问' }
    }
    if (!authenticationRequired) {
      return null
    }
    const now = Date.now()
    if (isAuthorized(request, password)) {
      failedAuthorizationCount = 0
      blockedUntil = 0
      return null
    }
    if (blockedUntil !== 0 && now >= blockedUntil) {
      failedAuthorizationCount = 0
      blockedUntil = 0
    }
    if (now < blockedUntil) {
      return {
        statusCode: 429,
        headers: RATE_LIMITED_HEADERS,
        body: '请求过于频繁'
      }
    }
    failedAuthorizationCount += 1
    if (failedAuthorizationCount > MAX_AUTH_FAILURES) {
      blockedUntil = now + AUTH_COOLDOWN_MS
      return {
        statusCode: 429,
        headers: RATE_LIMITED_HEADERS,
        body: '请求过于频繁'
      }
    }
    return {
      statusCode: 401,
      headers: UNAUTHORIZED_HEADERS,
      body: '需要访问密码'
    }
  }
}
