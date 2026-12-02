import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import JSZip from 'jszip'

const output = resolve(
  process.env.READER_BROWSER_OUTPUT ?? 'test-results/comments'
)
await mkdir(output, { recursive: true })
const server = await createServer({
  server: { host: '127.0.0.1', port: 0, hmr: false }
})
await server.listen()
const base = `http://127.0.0.1:${server.httpServer.address().port}`
const html = (await (await fetch(base)).text()).replace(
  '/demo/main.tsx',
  '/test/browser/review-regressions.tsx'
)
const browser = await chromium.launch()
console.log(
  `Chromium ${browser.version()}, ${process.platform}, Node ${process.version}, ${new Date().toISOString()}`
)

async function selectPdfText(page) {
  await page
    .locator('[data-pdf-text-ready="true"][data-pdf-text-busy="false"]')
    .first()
    .waitFor({ state: 'attached' })
  const visiblePoints = await page.waitForFunction(() => {
    const text = document.querySelectorAll(
      '.hsn-selection-content [data-text-id]'
    )
    for (const element of text) {
      const node = element.firstChild
      if (node?.nodeType !== Node.TEXT_NODE || node.length < 12) continue
      const points = [1, 10].map((offset) => {
        const range = document.createRange()
        range.setStart(node, offset)
        range.collapse(true)
        const box = range.getBoundingClientRect()
        return { x: box.left, y: box.top + box.height / 2 }
      })
      if (
        points.every(({ x, y }) =>
          element.contains(document.elementFromPoint(x, y))
        )
      )
        return points
    }
    return null
  })
  const [start, end] = await visiblePoints.jsonValue()
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  await page.mouse.move(end.x, end.y, { steps: 10 })
  await page.mouse.up()
}

async function selectText(page, surface) {
  if (surface === 'pdf-text') return selectPdfText(page)
  const selector = {
    epub: 'p',
    'pdf-layout': '.textLayer [data-selection-start-offset]'
  }[surface]
  await page.waitForFunction(
    ({ surface, selector }) => {
      const foliate = document.querySelector('foliate-view')
      const doc =
        surface === 'epub' ? foliate?.renderer?.getContents()[0]?.doc : document
      return [...(doc?.querySelectorAll(selector) ?? [])].some(
        (e) => e.firstChild?.nodeType === 3 && e.firstChild.length >= 12
      )
    },
    { surface, selector }
  )
  await page.evaluate(
    ({ surface, selector }) => {
      const doc =
        surface === 'epub'
          ? document.querySelector('foliate-view').renderer.getContents()[0].doc
          : document
      const e = [...doc.querySelectorAll(selector)].find(
        (e) => e.firstChild?.nodeType === 3 && e.firstChild.length >= 12
      )
      const range = doc.createRange()
      range.setStart(e.firstChild, 1)
      range.setEnd(e.firstChild, 10)
      const selection = doc.getSelection()
      selection.removeAllRanges()
      selection.addRange(range)
      doc.dispatchEvent(new Event('selectionchange'))
      e.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }))
    },
    { surface, selector }
  )
}

async function assertPdfChipNavigation(page, chip, highlightId) {
  const container = page.locator('.hamster-reader__pdf-viewer-container')
  const highlightIsInViewport = (id) => {
    const target = document.querySelector(
      `svg[data-range-id="${CSS.escape(id)}"]`
    )
    if (!target) return false
    const viewport = target
      .closest('.hamster-reader__pdf-viewer-container')
      .getBoundingClientRect()
    const bounds = target.getBoundingClientRect()
    return bounds.bottom > viewport.top && bounds.top < viewport.bottom
  }

  await page.waitForFunction(highlightIsInViewport, highlightId)
  const scrolledAway = await container.evaluate((element) => {
    element.scrollTop = element.scrollHeight
    return element.scrollTop
  })
  assert.equal(await page.evaluate(highlightIsInViewport, highlightId), false)
  await chip.click()
  await page.waitForFunction(highlightIsInViewport, highlightId)
  const arrived = await container.evaluate((element) => element.scrollTop)
  assert.ok(
    scrolledAway - arrived > 100,
    `comment chip must scroll back to highlight ${highlightId}`
  )
  console.log(
    `  Uncontrolled PDF highlight ${highlightId}: scrollTop ${scrolledAway} -> ${arrived}, target visible`
  )
}

async function check(surface, width, capture) {
  const page = await browser.newPage({
    viewport: { width, height: width === 375 ? 812 : 860 }
  })
  const key = `comments-${surface}`
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  const format = surface === 'epub' ? 'epub' : 'pdf'
  const fixturePath = {
    'pdf-layout': 'test/browser/eight-pages.pdf',
    'pdf-text': 'test/compat/fixtures/pdf/two-column.pdf',
    epub: 'test/compat/fixtures/epub/duplicate-text.epub'
  }[surface]
  let fixture = await readFile(fixturePath)
  if (surface === 'epub') {
    const zip = await JSZip.loadAsync(fixture)
    zip.file(
      'OPS/chapter1.xhtml',
      '<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Comments</title></head><body><p>Line one alpha beta gamma delta epsilon zeta.</p></body></html>'
    )
    const opf = await zip.file('OPS/package.opf').async('string')
    zip.file('OPS/package.opf', opf.replace('<itemref idref="cover" />', ''))
    fixture = await zip.generateAsync({ type: 'nodebuffer' })
  }
  const bytes = [...fixture]
  const props = {
    renderMode: surface === 'pdf-text' ? 'text' : 'layout',
    isPdf: format === 'pdf',
    isEpub: format === 'epub',
    selectedTool: 'text-selection'
  }
  const panel = page.getByTestId('comment-sidebar')
  const open = page.getByRole('button', { name: '打开评论' })
  const close = page.getByRole('button', { name: '关闭评论' })
  const input = panel.getByRole('textbox')
  const send = panel.getByRole('button', { name: '发送' })
  const stored = () =>
    page.evaluate((key) => JSON.parse(localStorage.getItem(key)), key)
  const checkFocus = (locator) =>
    locator.evaluate((element) => document.activeElement === element)
  const mount = async () => {
    await page.addStyleTag({ content: '.hamster-reader { height: 100%; }' })
    await page.evaluate(
      async ({ bytes, format, props, key, controlled }) => {
        await window.readerRegression.open(format, bytes, props, controlled)
        await window.readerRegression.enableComments(key)
      },
      { bytes, format, props, key, controlled: surface !== 'pdf-layout' }
    )
  }
  try {
    await page.route('**/comments.html', (route) =>
      route.fulfill({ contentType: 'text/html', body: html })
    )
    await page.goto(`${base}/comments.html`)
    await page.waitForFunction(() => window.readerRegression)
    await mount()
    await open.click()
    await close.waitFor()
    assert.equal(await checkFocus(close), true)
    assert.equal(await send.isDisabled(), true)
    await page
      .locator('nav.hamster-reader__page-browser')
      .waitFor({ state: 'attached' })
    const styles = await panel.evaluate((el) => {
      const sidebar = getComputedStyle(el)
      const left = getComputedStyle(
        document.querySelector('nav.hamster-reader__page-browser')
      )
      return {
        expectedWidth: left.width,
        duration: sidebar.transitionDuration,
        leftDuration: left.transitionDuration,
        radius: sidebar.borderTopLeftRadius,
        leftRadius: left.borderTopRightRadius,
        shadow: sidebar.boxShadow,
        zIndex: sidebar.zIndex,
        width: sidebar.width
      }
    })
    assert.equal(styles.width, styles.expectedWidth)
    assert.equal(styles.width, '240px')
    assert.equal(styles.duration, styles.leftDuration)
    assert.match(styles.duration, /^0\.22s/)
    assert.equal(styles.radius, '12px')
    assert.equal(styles.radius, styles.leftRadius)
    assert.match(styles.shadow, /-12px 0px 32px/)
    assert.equal(styles.zIndex, '13')
    await page.keyboard.press('Escape')
    await panel.waitFor({ state: 'hidden' })
    assert.equal(await checkFocus(open), true)

    await selectText(page, surface)
    await page
      .getByRole('toolbar', { name: '选区操作' })
      .getByRole('button', { name: '评论' })
      .click({ timeout: 8000 })
    await input.waitFor({ timeout: 8000 })
    assert.equal(await checkFocus(input), true)
    await panel.evaluate((element) =>
      Promise.all(
        element.getAnimations().map((animation) => animation.finished)
      )
    )
    await input.fill('<示例> 这里保留原文\n第二行可以换行。')
    await send.click()
    const root = panel.locator('article').first()
    await root.waitFor()
    assert.equal(
      await root.locator('p').textContent(),
      '<示例> 这里保留原文\n第二行可以换行。'
    )
    assert.equal(await root.locator('p > *').count(), 0)
    const rootRecord = (await stored()).comments[0]
    assert.equal(rootRecord.notes.schemaVersion, 1)
    assert.equal(rootRecord.notes.data.type, 'doc')
    assert.equal(rootRecord.comment.highlightIds.length, 1)
    assert.equal('content' in rootRecord, false)

    await root.getByRole('button', { name: '回复' }).click()
    await panel
      .getByRole('textbox', { name: '回复', exact: true })
      .fill('这是一条回复。')
    await send.click()
    await panel.getByText('这是一条回复。', { exact: true }).waitFor()
    const record = await stored()
    assert.equal(record.comments[1].comment.parentId, rootRecord.id)

    const chip = root.locator('button.hamster-reader__comment-chip')
    if (surface === 'pdf-layout')
      await assertPdfChipNavigation(
        page,
        chip,
        rootRecord.comment.highlightIds[0]
      )
    else await chip.click()
    await close.click()
    await page.evaluate(() =>
      window.readerRegression.update({ showPageBrowser: true })
    )
    await page.getByRole('tab', { name: '高亮' }).click()
    const badge = page.getByRole('button', { name: '2 条评论' })
    await badge.click()
    await panel.waitFor()
    assert.equal(await checkFocus(root), true)
    await page.keyboard.press('Escape')
    await panel.waitFor({ state: 'hidden' })
    assert.equal(await checkFocus(badge), true)
    await badge.click()
    await panel.waitFor()

    if (capture) {
      await page.evaluate(() =>
        window.readerRegression.update({ showPageBrowser: false })
      )
      await page.waitForFunction(() => {
        const side = document
          .querySelector('[data-testid="comment-sidebar"]')
          .getBoundingClientRect()
        const toolbar = document
          .querySelector('[data-testid="tool-bottom-bar"]')
          ?.getBoundingClientRect()
        return (
          !toolbar || side.bottom <= toolbar.top || side.top >= toolbar.bottom
        )
      })
      await page.screenshot({
        path: resolve(output, `comments-${width}.png`),
        animations: 'disabled'
      })
      await writeFile(
        resolve(output, 'comments-v3.json'),
        JSON.stringify(record, null, 2) + '\n'
      )
    } else {
      await close.click()
      await page.reload()
      await page.waitForFunction(() => window.readerRegression)
      await mount()
      await open.click()
      await panel.getByText('这是一条回复。', { exact: true }).waitFor()
    }
    await root.getByRole('button', { name: '删除' }).click()
    await panel.getByText('删除这条评论及其回复？', { exact: true }).waitFor()
    await panel.getByRole('button', { name: '确认删除' }).click()
    await panel.getByText('暂无评论', { exact: true }).waitFor()
    assert.deepEqual((await stored()).comments, [])

    await panel.evaluate((element) =>
      Promise.all(
        element.getAnimations().map((animation) => animation.finished)
      )
    )
    const box = await panel.boundingBox()
    await page.mouse.move(box.x + 30, box.y + 24)
    await page.mouse.down()
    await page.mouse.move(box.x + 178, box.y + 24, { steps: 8 })
    await page.mouse.up()
    await panel.waitFor({ state: 'hidden' })
    assert.deepEqual(errors, [])
    console.log(
      `${surface} / ${width}px: styles, selection binding, plain text, reply, chip, badge focus, cascade, Escape and drag passed`
    )
  } catch (error) {
    await page.screenshot({
      path: resolve(output, `${surface}-${width}-failed.png`)
    })
    throw error
  } finally {
    await page.close()
  }
}

try {
  await check('pdf-layout', 1280, true)
  await check('pdf-layout', 375, true)
  await check('pdf-text', 1280, false)
  await check('epub', 1280, false)
} finally {
  await browser.close()
  await server.close()
}
