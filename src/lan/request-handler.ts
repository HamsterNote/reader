import { createLanAccessGuard } from './access-control'
import {
  createDocumentLoader,
  LanDocumentPasswordError,
  LanDocumentReadError
} from './document-loader'
import { paginateLanTextDocument } from './document-pagination'
import { mapVisibleHighlights, resolveInitialCursor } from './document-state'
import { LEGACY_LAN_PAGE } from './legacy-page'
import type {
  LanReaderOptions,
  LanRecentFile,
  LanRequestHandler,
  LanResponse,
  LanSearchEntry
} from './types.js'

const NO_CACHE = { 'Cache-Control': 'no-store' } as const
const SUPPORTED_EXTENSIONS = new Set(['.pdf', '.epub', '.txt'])

export function jsonResponse(statusCode: number, body: unknown): LanResponse {
  return {
    statusCode,
    headers: { ...NO_CACHE, 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify(body)
  }
}

export function createLanReaderHandler({
  password,
  getSource
}: LanReaderOptions): LanRequestHandler {
  if (!password) throw new Error('LAN reader requires a session password')
  const guardAccess = createLanAccessGuard(password)
  const loadDocument = createDocumentLoader()

  return async (request) => {
    if (!request.path.startsWith('/') || request.path.startsWith('//')) {
      return jsonResponse(400, { error: 'Invalid request path' })
    }
    const url = new URL(request.path, 'http://localhost')
    const path = url.pathname
    const servesShell = request.method === 'GET' && path === '/'
    const denied = guardAccess(request, !servesShell)
    if (denied) return denied

    if (request.method !== 'GET') {
      return jsonResponse(404, { error: 'Not found' })
    }
    switch (path) {
      case '/':
        return {
          statusCode: 200,
          headers: { ...NO_CACHE, 'Content-Type': 'text/html; charset=utf-8' },
          body: LEGACY_LAN_PAGE
        }
      case '/favicon.ico':
        return { statusCode: 204, headers: NO_CACHE, body: '' }
      case '/api/recent-files': {
        const source = await getSource()
        const files = await source.listRecentFiles()
        return jsonResponse(200, {
          recentFiles: files.map(({ fileName, extension, openedAt }) => ({
            fileName,
            extension,
            openedAt
          }))
        })
      }
      case '/api/documents': {
        const source = await getSource()
        return jsonResponse(200, {
          documents: documentCatalog(await source.listRecentFiles())
        })
      }
      case '/api/document-page': {
        const id = url.searchParams.get('id')
        const width = Number(url.searchParams.get('width'))
        const height = Number(url.searchParams.get('height'))
        if (
          !id ||
          !Number.isSafeInteger(width) ||
          width < 240 ||
          width > 4096 ||
          !Number.isSafeInteger(height) ||
          height < 320 ||
          height > 8192
        ) {
          return jsonResponse(400, { error: 'Invalid page request' })
        }
        const source = await getSource()
        const files = documentCatalog(await source.listRecentFiles())
        const file = files.find((candidate) => candidate.id === id)
        if (!file) return jsonResponse(404, { error: 'Document not found' })
        try {
          const input = await source.openDocument(id)
          if (!input || file.extension.toLowerCase() !== `.${input.format}`) {
            return jsonResponse(404, { error: 'Document not found' })
          }
          const document = await loadDocument(id, input)
          const page = await paginateLanTextDocument(document, {
            width,
            height,
            cursor:
              url.searchParams.get('cursor') ??
              (await resolveInitialCursor(document, input))
          })
          const highlights = await mapVisibleHighlights(
            document,
            page,
            input.highlights ?? []
          )
          return jsonResponse(200, { ...page, highlights })
        } catch (error: unknown) {
          console.error('LAN document page failed', {
            documentId: id,
            error,
            cause: originalError(error)
          })
          return jsonResponse(422, {
            error: 'Document cannot be read',
            detail: safeDocumentErrorDetail(error)
          })
        }
      }
      case '/api/highlights': {
        const source = await getSource()
        return jsonResponse(
          200,
          searchPayload(await source.listSearchEntries())
        )
      }
      default:
        return jsonResponse(404, { error: 'Not found' })
    }
  }
}

function safeDocumentErrorDetail(error: unknown): string {
  if (error instanceof LanDocumentPasswordError) return '该 PDF 需要密码'
  if (error instanceof LanDocumentReadError && error.kind === 'offline') {
    return 'File is not available offline'
  }
  return '文档暂时无法读取'
}

function originalError(error: unknown): unknown {
  if (error instanceof LanDocumentPasswordError) return error.cause
  if (error instanceof LanDocumentReadError) return error.cause
  return error
}

function documentCatalog(files: readonly LanRecentFile[]): LanRecentFile[] {
  return files
    .filter(
      ({ id, extension }) =>
        id && SUPPORTED_EXTENSIONS.has(extension.toLowerCase())
    )
    .map(({ id, fileName, extension, openedAt }) => ({
      id,
      fileName,
      extension,
      openedAt
    }))
}

function searchPayload(entries: readonly LanSearchEntry[]) {
  const highlights = entries
    .filter(({ kind }) => kind === 'highlight')
    .map(({ id, documentName, text, createdAt }) => ({
      id,
      documentName,
      text,
      createdAt
    }))
    .sort((left, right) => (right.createdAt ?? 0) - (left.createdAt ?? 0))
  const byDocument = new Map<string, typeof highlights>()
  for (const highlight of highlights) {
    const group = byDocument.get(highlight.documentName)
    if (group) group.push(highlight)
    else byDocument.set(highlight.documentName, [highlight])
  }
  const notes = entries
    .filter(({ kind }) => kind === 'note')
    .map(({ id, documentName, text }) => ({ id, documentName, text }))
  return {
    documents: Array.from(byDocument, ([documentName, highlights]) => ({
      documentName,
      highlights
    })),
    highlights,
    notes
  }
}
