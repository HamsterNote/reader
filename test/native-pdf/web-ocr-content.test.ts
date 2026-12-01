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
  expect(encode).toHaveBeenCalledExactlyOnceWith(expect.any(Blob))
  const blob = encode.mock.calls[0]![0] as Blob
  expect(blob.type).toBe('image/png')
  const bytes = await new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as ArrayBuffer)
    reader.onerror = () => reject(reader.error)
    reader.readAsArrayBuffer(blob)
  })
  expect(Buffer.from(bytes)).toEqual(
    Buffer.from(source.slice(source.indexOf(',') + 1), 'base64')
  )
})
