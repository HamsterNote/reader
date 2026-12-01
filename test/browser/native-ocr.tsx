import { createRoot } from 'react-dom/client'
import { Reader } from '../../src/components/Reader'
import { configurePdfJsWorker, getDocument } from '../../src/pdf/pdfjsRuntime'
import '../../src/styles/index.scss'
import workerSrc from 'pdfjs-dist/build/pdf.worker.mjs?url'
import pdfUrl from '../fixtures/pdf/native-ocr-scan.pdf?url'

const source = { format: 'pdf', url: pdfUrl, workerSrc } as const

async function run() {
  configurePdfJsWorker(workerSrc)
  const task = getDocument(pdfUrl)
  try {
    const pdf = await task.promise
    const text = []
    for (const page of [1, 2, 3]) {
      const result = await (await pdf.getPage(page)).getTextContent()
      text.push(
        result.items.flatMap((item) => ('str' in item ? [item.str] : []))
      )
    }
    document.body.dataset.pdfText = JSON.stringify(text)
  } finally {
    await task.destroy()
  }
  createRoot(document.getElementById('root')!).render(
    <div style={{ position: 'absolute', inset: 0, display: 'flex' }}>
      <Reader
        isPdf
        renderMode='layout'
        engineSource={source}
        ocr={{ enabled: true, pages: [1] }}
      />
    </div>
  )
}

void run()
