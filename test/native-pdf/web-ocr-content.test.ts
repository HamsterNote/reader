// @vitest-environment node
import { expect, it, vi } from 'vitest'
import { ImageParser } from '@hamster-note/image-parser'
import { fetchOcrContent } from '../../src/components/IntermediateDocumentViewer/ocrContent'

vi.mock('@hamster-note/image-parser', () => ({
  ImageParser: { encode: vi.fn() }
}))

it('uses ImageParser.encode with the source PNG when no provider is injected', async () => {
  const source =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg=='
  const first = [{ id: 'first-page', content: 'Web OCR' }]
  const encode = vi.mocked(ImageParser.encode)
  encode.mockResolvedValue({
    pages: Promise.resolve([{ content: first }, { content: [] }])
  } as unknown as Awaited<ReturnType<typeof ImageParser.encode>>)
  expect(await fetchOcrContent(source)).toBe(first)
  expect(encode).toHaveBeenCalledTimes(1)
  const call = encode.mock.calls[0]!
  expect(call).toHaveLength(1)
  const blob = call[0] as Blob
  const pngBytes = Buffer.from(source.slice(source.indexOf(',') + 1), 'base64')
  expect(Object.prototype.toString.call(blob)).toBe('[object Blob]')
  expect(blob.type).toBe('image/png')
  expect(blob.size).toBe(pngBytes.length)
  expect(Buffer.from(await blob.arrayBuffer())).toEqual(pngBytes)
})
