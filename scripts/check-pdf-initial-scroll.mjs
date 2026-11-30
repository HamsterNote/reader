import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { chromium } from 'playwright'
import { createServer } from 'vite'

const server = await createServer({ server: { host: '127.0.0.1', port: 0 } })
let browser
try {
  await server.listen()
  browser = await chromium.launch()
  const url = `http://127.0.0.1:${server.httpServer.address().port}/demo/selection-harness.html?inset=90`
  const samples = []
  for (let run = 1; run <= 10; run++) {
    const page = await browser.newPage({
      viewport: { width: 900, height: 800 }
    })
    await page.goto(url)
    await page
      .getByLabel('Book', { exact: true })
      .setInputFiles(resolve('test/compat/fixtures/pdf/two-column.pdf'))
    const line = page.locator('.textLayer span').first()
    await line.waitFor()
    const sample = await line.evaluate(async (span) => {
      await document.fonts.ready
      await new Promise((done) =>
        requestAnimationFrame(() => requestAnimationFrame(done))
      )
      const rect = span.getBoundingClientRect()
      const hit = document.elementFromPoint(
        rect.left + rect.width / 2,
        rect.top + rect.height / 2
      )
      return {
        scrollTop: span.closest('.hamster-reader__pdf-viewer-container')
          .scrollTop,
        top: rect.top,
        hitsText: span.contains(hit)
      }
    })
    console.log(JSON.stringify({ run, ...sample }))
    samples.push(sample)
    await page.close()
  }
  for (const sample of samples) {
    assert.equal(sample.scrollTop, 0)
    assert.ok(sample.top >= 92)
    assert.ok(sample.hitsText)
  }
} finally {
  await browser?.close()
  await server.close()
}
