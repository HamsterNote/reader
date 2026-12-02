import { describe, expect, it, vi } from 'vitest'
import { createOcrPageProvider } from '../../src/bridge/ocrPage'
import { nativeCanonicalPageFromOcr } from '../../src/nativePdf/ocr'
import { prefixOcrTextIds } from '../../src/components/IntermediateDocumentViewer/ocrTextIds'
import type { IntermediateText } from '@hamster-note/types'

const png =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg=='

describe('native OCR page provider adapter', () => {
  it.each([
    [
      'Vision',
      [
        [-0.001, 0.1],
        [1.001, 0.1],
        [1.001, 0.2],
        [-0.001, 0.2]
      ]
    ],
    [
      'ML Kit',
      [
        [0, 0.1],
        [1, 0.1],
        [1, 0.2],
        [0, 0.2]
      ]
    ]
  ])('maps %s line boxes to canonical UTF-16 geometry', async (_, polygon) => {
    const recognize = vi.fn(async () => [
      { id: 'line-0', content: '简体 English 𠮷', polygon },
      {
        id: 'line-0',
        content: '繁體 123',
        polygon: [
          [0.1, 0.7],
          [0.9, 0.7],
          [0.9, 0.8],
          [0.1, 0.8]
        ]
      },
      {
        id: 'bad',
        content: 'discard',
        polygon: [
          [NaN, 0],
          [1, 0],
          [1, 1],
          [0, 1]
        ]
      }
    ])
    const page = await createOcrPageProvider(recognize)(
      `data:image/png;base64,${png}`
    )
    const texts = prefixOcrTextIds(
      (await page.getContent()) as IntermediateText[],
      4
    )
    expect(recognize).toHaveBeenCalledWith(png)
    expect(texts.map((text) => text.polygon)).toEqual([
      [
        [0, 0.1],
        [1, 0.1],
        [1, 0.2],
        [0, 0.2]
      ],
      [
        [0.1, 0.7],
        [0.9, 0.7],
        [0.9, 0.8],
        [0.1, 0.8]
      ]
    ])
    expect(new Set(texts.map((text) => text.id)).size).toBe(2)
    const canonical = nativeCanonicalPageFromOcr(4, 100, 200, texts)!
    expect(canonical.text).toBe('简体 English 𠮷\n繁體 123')
    expect(canonical.boundaries.at(-1)?.offset).toBe(canonical.text.length)
    for (const { rect } of [...canonical.boundaries, ...canonical.glyphs])
      expect(Object.values(rect).every(Number.isFinite)).toBe(true)
  })

  it('rejects invalid images before recognition and reports empty results', async () => {
    const recognize = vi.fn(async () => [])
    const provider = createOcrPageProvider(recognize)
    await expect(provider('not a png')).rejects.toMatchObject({
      code: 'OCR_INVALID_REQUEST'
    })
    expect(recognize).not.toHaveBeenCalled()
    await expect(provider(png)).rejects.toMatchObject({ code: 'OCR_NO_TEXT' })
  })
})
