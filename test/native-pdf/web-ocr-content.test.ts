// @vitest-environment node
import { assert, expect, it, vi } from 'vitest'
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
  const [blob] = call
  assert(blob instanceof Blob, 'ImageParser.encode must receive a Blob')
  expect(blob).not.toBeInstanceOf(File)
  expect(blob.type).toBe('image/png')
  expect(Buffer.from(await blob.arrayBuffer())).toEqual(
    Buffer.from(source.slice(source.indexOf(',') + 1), 'base64')
  )
})
