// @vitest-environment node
import { readFile } from 'node:fs/promises'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createLanReaderHandler, type LanReaderDocumentInput } from '../src/lan'
import { encodePageCursor } from '../src/lan/page-cursor'
import nativeProgress from './compat/fixtures/epub/native-inline-sidecar.json'
import nativeHighlight from './compat/fixtures/epub/native-inline-highlight.json'

const password = '测试密码'
const host = { Host: '192.168.1.2:8080' }
const auth = {
  ...host,
  Authorization: 'Basic ' + Buffer.from(':' + password).toString('base64')
}
const pdfFixture = 'pdf/two-column.pdf'
const epubFixture = 'epub/native-inline.epub'
const pdfBytes = () => fixture(pdfFixture)
const epubBytes = () => fixture(epubFixture)
const txtBytes = async () =>
  new TextEncoder().encode('A repeated TXT sentence. '.repeat(30))

async function fixture(path: string) {
  return readFile(new URL(`./compat/fixtures/${path}`, import.meta.url))
}

async function fixtureBytes(path: string) {
  return readFile(new URL(`./fixtures/${path}`, import.meta.url))
}

function setup(
  input: LanReaderDocumentInput = { format: 'txt', readBytes: txtBytes }
) {
  const listRecentFiles = vi.fn(async () => [
    {
      id: 'book',
      fileName: 'Fixture',
      extension: '.' + input.format,
      openedAt: '2026-12-02',
      filePath: '/private/fixture'
    }
  ])
  const openDocument = vi.fn(async () => input)
  const listSearchEntries = vi.fn(async () => [
    {
      id: 'note',
      kind: 'note' as const,
      documentName: 'Fixture',
      text: 'Searchable note',
      filePath: '/private/note'
    }
  ])
  const getSource = vi.fn(async () => ({
    listRecentFiles,
    openDocument,
    listSearchEntries
  }))
  const handle = createLanReaderHandler({ password, getSource })
  return {
    getSource,
    openDocument,
    request: (
      path: string,
      headers: Record<string, string> = auth,
      method = 'GET'
    ) => handle({ path, headers, method })
  }
}

const pagePath = '/api/document-page?id=book&width=240&height=320'
const nextPath = (cursor: string) =>
  pagePath + '&cursor=' + encodeURIComponent(cursor)

describe('LAN reader page failures', () => {
  const goodHighlight = {
    id: 'readable',
    text: 'Left column',
    start: { selectionId: 'page-1', offset: 0 },
    end: { selectionId: 'page-1', offset: 'Left column'.length }
  }
  const invalidHighlight = {
    id: 'unreadable',
    text: 'Left column line one through page two',
    start: { selectionId: 'page-1', offset: 0 },
    end: { selectionId: 'page-2', offset: 4 }
  }

  afterEach(() => vi.restoreAllMocks())

  async function failSecondPdfPage() {
    const { PdfParser } = await import('@hamster-note/pdf-parser')
    const bytes = Uint8Array.from(await pdfBytes())
    const document = await PdfParser.encode(bytes.buffer, {})
    if (!document) throw new Error('Expected a two-page PDF fixture')
    expect(document.pageNumbers).toEqual([1, 2])
    const getPage = document.getPageByPageNumber.bind(document)
    const readPage = vi
      .spyOn(document, 'getPageByPageNumber')
      .mockImplementation((number) =>
        number === 2
          ? Promise.reject(new Error('Page 2 failed'))
          : getPage(number)
      )
    vi.spyOn(PdfParser, 'encode').mockResolvedValue(document)
    return readPage
  }

  it('keeps readable body text and other highlights when a cross-page highlight cannot be verified', async () => {
    const readPage = await failSecondPdfPage()
    const input = { format: 'pdf', readBytes: pdfBytes } as const
    const plain = await setup(input).request(pagePath)
    expect(plain.statusCode).toBe(200)
    const { blocks } = JSON.parse(plain.body)
    expect(blocks).toHaveLength(1)
    expect(blocks[0]).toMatchObject({ pageNumber: 1 })
    expect(blocks[0].text).toContain('Left column line one')
    expect(readPage).not.toHaveBeenCalledWith(2)

    const highlighted = await setup({
      ...input,
      highlights: [invalidHighlight, goodHighlight]
    }).request(pagePath)

    expect(readPage).toHaveBeenCalledWith(2)
    expect(highlighted.statusCode).toBe(200)
    expect(JSON.parse(highlighted.body)).toMatchObject({
      blocks,
      highlights: [goodHighlight]
    })
  })

  it('returns 422 when the requested body page cannot be read', async () => {
    const readPage = await failSecondPdfPage()
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { request } = setup({ format: 'pdf', readBytes: pdfBytes })
    const cursor = encodePageCursor({
      pageNumber: 2,
      selectionId: 'page-2',
      offset: 0
    })
    const response = await request(nextPath(cursor))
    expect(readPage).toHaveBeenCalledWith(2)
    expect(response.statusCode).toBe(422)
    expect(JSON.parse(response.body)).toEqual({
      error: 'Document cannot be read',
      detail: '文档暂时无法读取'
    })
    expect(response.body).not.toContain('Page 2 failed')
    expect(consoleError).toHaveBeenCalledWith(
      'LAN document page failed',
      expect.objectContaining({
        documentId: 'book',
        error: expect.any(Error),
        cause: expect.any(Error)
      })
    )
  })
})

describe('LAN reader failure diagnostics', () => {
  it('reads a raster-only scan PDF through the LAN endpoint', async () => {
    const { request } = setup({
      format: 'pdf',
      readBytes: () => fixtureBytes('native-pdf/scan.pdf')
    })
    const response = await request(pagePath)
    expect(response.statusCode).toBe(200)
    expect(JSON.parse(response.body).blocks).toEqual([])
  })

  it('reads a large page-count PDF through the LAN endpoint', async () => {
    const { request } = setup({
      format: 'pdf',
      readBytes: () => fixtureBytes('native-pdf/two-hundred-pages.pdf')
    })
    const response = await request(pagePath)
    expect(response.statusCode).toBe(200)
    expect(JSON.parse(response.body).pageInfo).toMatchObject({
      sourcePageCount: 200
    })
  })

  it('returns the password error detail for an encrypted PDF', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { request } = setup({
      format: 'pdf',
      readBytes: () => fixtureBytes('native-pdf/encrypted.pdf')
    })
    const response = await request(pagePath)
    expect(response.statusCode).toBe(422)
    expect(JSON.parse(response.body)).toMatchObject({
      error: 'Document cannot be read',
      detail: '该 PDF 需要密码'
    })
    expect(response.body).not.toContain('PasswordException')
    expect(consoleError).toHaveBeenCalled()
  })

  it('returns the local-file error detail when an iCloud document is unavailable offline', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { request } = setup({
      format: 'pdf',
      readBytes: vi
        .fn()
        .mockRejectedValue(new Error('File is not available offline'))
    })
    const response = await request(pagePath)
    expect(response.statusCode).toBe(422)
    expect(JSON.parse(response.body)).toMatchObject({
      error: 'Document cannot be read',
      detail: 'File is not available offline'
    })
    expect(response.body).not.toContain('iCloud')
    expect(consoleError).toHaveBeenCalled()
  })
})

describe('LAN reader protocol', () => {
  it('serves a public shell and rejects invalid credentials, host, origin and writes before obtaining data', async () => {
    const { request, getSource } = setup()
    const shell = await request('/', host)
    expect(shell).toMatchObject({
      statusCode: 200,
      headers: { 'Cache-Control': 'no-store' }
    })
    expect(shell.body).toContain('password-gate')
    expect(shell.body).toContain('typeof payload.error === "string"')
    expect(shell.body).toContain('detail || "读取失败，请稍后重试。"')
    expect(shell.body).not.toContain('Searchable note')
    expect((await request('/api/documents', host)).statusCode).toBe(401)
    expect(
      (
        await request('/api/highlights', {
          ...host,
          Authorization: 'Basic Zm9v'
        })
      ).statusCode
    ).toBe(401)
    expect((await request('/', { Host: 'example.org' })).statusCode).toBe(403)
    // eslint-disable-next-line sonarjs/no-clear-text-protocols -- The LAN listener speaks HTTP.
    const foreignOrigin = 'http://192.168.1.3:8080'
    expect(
      (await request('/api/documents', { ...auth, Origin: foreignOrigin }))
        .statusCode
    ).toBe(403)
    expect((await request('/api/documents', auth, 'POST')).statusCode).toBe(404)
    expect((await request('/api/document-page', auth)).statusCode).toBe(400)
    expect(getSource).not.toHaveBeenCalled()
  })

  it('rate limits failed attempts per handler and accepts valid credentials during cooldown', async () => {
    const { request, getSource } = setup()
    for (let attempt = 0; attempt < 5; attempt++) {
      expect((await request('/api/documents', host)).statusCode).toBe(401)
    }
    expect(await request('/api/documents', host)).toMatchObject({
      statusCode: 429,
      headers: { 'Retry-After': '60', 'Cache-Control': 'no-store' }
    })
    expect(getSource).not.toHaveBeenCalled()
    expect((await request('/api/documents')).statusCode).toBe(200)
    expect((await request('/api/documents', host)).statusCode).toBe(401)
  })

  it('exposes only public fields and verifies the ID against the current catalog before opening it', async () => {
    const { request, openDocument } = setup()
    // eslint-disable-next-line sonarjs/no-clear-text-protocols -- The LAN listener speaks HTTP.
    const origin = 'http://' + host.Host
    const catalog = await request('/api/documents', { ...auth, Origin: origin })
    expect(JSON.parse(catalog.body).documents[0]).toEqual({
      id: 'book',
      fileName: 'Fixture',
      extension: '.txt',
      openedAt: '2026-12-02'
    })
    expect((await request('/api/recent-files')).body).not.toContain('filePath')
    const result = await request('/api/highlights')
    expect(JSON.parse(result.body).notes).toEqual([
      { id: 'note', documentName: 'Fixture', text: 'Searchable note' }
    ])
    expect(
      (await request(pagePath.replace('id=book', 'id=other'))).statusCode
    ).toBe(404)
    expect(openDocument).not.toHaveBeenCalled()
  })
})

describe('LAN reader format and position compatibility', () => {
  it.each([
    ['pdf', pdfBytes, 'Left column line one'],
    ['epub', epubBytes, 'Chapter 1'],
    ['txt', txtBytes, 'A repeated TXT sentence']
  ] as const)(
    'reads %s and round-trips forward and back',
    async (format, readBytes, snippet) => {
      const { request } = setup({ format, readBytes, cacheKey: format })
      const response = await request(pagePath)
      expect(response.statusCode).toBe(200)
      const first = JSON.parse(response.body)
      expect(first.blocks[0].text).toContain(snippet)
      expect(first.previousCursor).toBeNull()
      expect(first.nextCursor).toBeTruthy()
      const second = JSON.parse(
        (await request(nextPath(first.nextCursor))).body
      )
      expect(second.pageInfo.start).not.toEqual(first.pageInfo.start)
      const back = JSON.parse(
        (await request(nextPath(second.previousCursor))).body
      )
      expect(back.blocks).toEqual(first.blocks)
    }
  )

  it('shares a pending parse and retries after a failed byte read', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const readBytes = vi
      .fn(txtBytes)
      .mockRejectedValueOnce(new Error('/private/path/document.pdf'))
    const { request } = setup({
      format: 'txt',
      readBytes,
      cacheKey: 'storage:book:1'
    })
    const failed = await Promise.all([request(pagePath), request(pagePath)])
    expect(failed.map(({ statusCode }) => statusCode)).toEqual([422, 422])
    expect(JSON.parse(failed[0]?.body ?? '')).toMatchObject({
      error: 'Document cannot be read',
      detail: '文档暂时无法读取'
    })
    expect(failed[0]?.body).not.toContain('/private/path/document.pdf')
    expect(consoleError).toHaveBeenCalledWith(
      'LAN document page failed',
      expect.objectContaining({
        documentId: 'book',
        cause: expect.objectContaining({
          message: '/private/path/document.pdf'
        })
      })
    )
    expect(readBytes).toHaveBeenCalledTimes(1)
    expect((await request(pagePath)).statusCode).toBe(200)
    expect((await request(pagePath)).statusCode).toBe(200)
    expect(readBytes).toHaveBeenCalledTimes(2)
  })

  it('projects native EPUB whitespace and validates canonical highlights at the recorded occurrence', async () => {
    const position = nativeProgress.reading_position.data.textReadingProgress
    const result = await setup({
      format: 'epub',
      readBytes: epubBytes,
      readingPosition: position
    }).request(pagePath)
    const page = JSON.parse(result.body)
    expect(page.pageInfo.start).toMatchObject({ pageNumber: 2 })
    const nativeChar = position.anchor.text.replace(/[\r\n\uFFFC]/g, '')[
      position.anchor.offset
    ]
    expect(page.blocks[0].text[0]).toBe(nativeChar)
    expect(page.pageInfo.start.offset).toBeGreaterThan(position.anchor.offset)

    const highlights = [
      nativeHighlight,
      { ...nativeHighlight, id: 'invalid', text: 'No match' }
    ]
    const canonicalPage = JSON.parse(
      (
        await setup({
          format: 'epub',
          readBytes: epubBytes,
          readingPosition: {
            currentPageNumber: 2,
            anchor: {
              pageNumber: 2,
              textId: 'page-2-text',
              offset: nativeHighlight.start.offset,
              text: 'After'
            }
          },
          highlights
        }).request(pagePath)
      ).body
    )
    expect(canonicalPage.blocks[0].text).toMatch(/^After/)
    expect(canonicalPage.highlights).toEqual([
      {
        id: nativeHighlight.id,
        text: 'After',
        start: {
          selectionId: 'page-2',
          offset: canonicalPage.blocks[0].offset
        },
        end: {
          selectionId: 'page-2',
          offset: canonicalPage.blocks[0].offset + 5
        }
      }
    ])
  })

  it('maps PDF text-item offsets through inserted newlines and falls back to the saved page', async () => {
    const offset = 'Left column line one'.length
    const anchor = {
      pageNumber: 1,
      textId: 'page-1-item-2',
      offset,
      text: 'Left column line two'
    }
    const highlight = {
      id: 'pdf-range',
      text: anchor.text,
      start: { selectionId: 'page-1', offset },
      end: { selectionId: 'page-1', offset: offset + anchor.text.length }
    }
    const { request } = setup({
      format: 'pdf',
      readBytes: pdfBytes,
      readingPosition: { currentPageNumber: 1, anchor },
      highlights: [highlight]
    })
    const page = JSON.parse((await request(pagePath)).body)
    expect(page.blocks[0].text).toMatch(/^Left column line two/)
    expect(page.highlights[0].start.offset).toBe(offset + 1)
    const invalid = await setup({
      format: 'pdf',
      readBytes: pdfBytes,
      readingPosition: {
        currentPageNumber: 1,
        anchor: { ...anchor, pageNumber: 2 }
      }
    }).request(pagePath)
    expect(JSON.parse(invalid.body).pageInfo.start).toMatchObject({
      pageNumber: 2,
      offset: 0
    })
  })
})
