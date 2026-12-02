import {
  IntermediateText,
  TextDir,
  type IntermediateTextPolygon
} from '@hamster-note/types'
import fixture from '../fixtures/pdf/native-ocr-scan.json'

export const ImageParser = {
  async encode(source: Blob) {
    const header = new Uint8Array(await source.slice(0, 8).arrayBuffer())
    if (header.join(',') !== '137,80,78,71,13,10,26,10')
      throw new Error('Web OCR fallback did not receive a PNG')
    document.body.dataset.ocrParser = 'ImageParser.encode'
    const content = fixture.lines.map(
      ({ text, rect: [left, top, right, bottom] }, index) => {
        const lineHeight = (bottom - top) * 420
        const polygon: IntermediateTextPolygon = [
          [left * 512, top * 420],
          [right * 512, top * 420],
          [right * 512, bottom * 420],
          [left * 512, bottom * 420]
        ]
        return new IntermediateText({
          id: `line-${index}`,
          content: text,
          polygon,
          lineHeight,
          fontSize: lineHeight,
          ascent: 1,
          descent: 0,
          fontFamily: 'sans-serif',
          fontWeight: 400,
          italic: false,
          color: '#000',
          dir: TextDir.LTR,
          skew: 0,
          isEOL: true
        })
      }
    )
    return { pages: Promise.resolve([{ content }]) }
  }
}
