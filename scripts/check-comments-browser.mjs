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
const regressionPage = async (page) => {
  await page.route('**/comments.html', (route) =>
    route.fulfill({ contentType: 'text/html', body: html })
  )
  await page.goto(`${base}/comments.html`)
  await page.waitForFunction(() => window.readerRegression)
}

async function selectText(page, surface) {
  if (surface === 'pdf-text') {
    await page
      .locator('[data-pdf-text-ready="true"][data-pdf-text-busy="false"]')
      .first()
      .waitFor({ state: 'attached' })
  }
  const selector = {
    epub: 'p',
    'pdf-layout': '.textLayer [data-selection-start-offset]',
    'pdf-text': '.hsn-selection-content [data-text-id]'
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

async function swipeClose(page, panel) {
  const box = await panel.boundingBox()
  const touch = await page.context().newCDPSession(page)
  const start = { x: Math.round(box.x + 24), y: Math.round(box.y + 24) }
  try {
    await touch.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [start]
    })
    for (const dx of [32, 64, 96, 128, Math.ceil(box.width * 0.7)]) {
      await touch.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x: start.x + dx, y: start.y }]
      })
    }
    await touch.send('Input.dispatchTouchEvent', {
      type: 'touchEnd',
      touchPoints: []
    })
  } finally {
    await touch.detach()
  }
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
    await regressionPage(page)
    await mount()
    await open.click()
    await close.waitFor()
    assert.equal(await checkFocus(close), true)
    assert.equal(
      await panel.evaluate((el) => el.classList.contains('hn-comment-sidebar')),
      true
    )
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

    await open.click()
    await input.fill('没有关联高亮的评论')
    await send.click()
    await panel.getByText('没有关联高亮的评论').waitFor()
    const plainRecord = (await stored()).comments[0]
    assert.deepEqual(plainRecord.comment.highlightIds, [])
    await panel.getByRole('button', { name: '删除', exact: true }).click()
    await panel.getByRole('button', { name: '确认删除' }).click()
    await panel.getByText('暂无评论').waitFor()
    await close.click()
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

    const chip = root.locator('button.hn-comment-sidebar__association')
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
    await page.keyboard.press('Escape')
    await panel
      .getByRole('button', { name: '确认删除' })
      .waitFor({ state: 'hidden' })
    assert.equal((await stored()).comments.length, 2)
    await root.getByRole('button', { name: '删除' }).click()
    await panel.getByRole('button', { name: '确认删除' }).click()
    await panel.getByText('暂无评论', { exact: true }).waitFor()
    assert.deepEqual((await stored()).comments, [])

    await panel.evaluate((element) =>
      Promise.all(
        element.getAnimations().map((animation) => animation.finished)
      )
    )
    await swipeClose(page, panel)
    await panel.waitFor({ state: 'hidden' })
    assert.equal(await checkFocus(open), true)

    const highlightId = rootRecord.comment.highlightIds[0]
    await page.evaluate((id) => {
      window.readerRegression.update({
        showPageBrowser: true,
        commentCountByRangeId: { [id]: 1 }
      })
    }, highlightId)
    await page.getByRole('tab', { name: '高亮' }).click()
    const unmatchedBadge = page.getByRole('button', { name: '1 条评论' })
    // After a reload the fixture restores comments only, not the selection ranges.
    if (capture) {
      await unmatchedBadge.click()
      assert.equal(await checkFocus(close), true)
      await page.evaluate(() =>
        window.readerRegression.update({ showPageBrowser: false })
      )
      await close.click()
      await panel.waitFor({ state: 'hidden' })
      assert.equal(await checkFocus(open), true)
    }
    assert.deepEqual(errors, [])
    console.log(
      `${surface} / ${width}px: shared sidebar, standalone and linked comments, reply, chip, badge focus, cascade, Escape and touch dismissal passed`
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

async function checkSessionReplacement(rejectWrite) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  try {
    await regressionPage(page)
    await page.addStyleTag({ content: '.hamster-reader { height: 100%; }' })
    const bytes = [...(await readFile('test/browser/eight-pages.pdf'))]
    await page.evaluate(async (bytes) => {
      const api = window.readerRegression
      await api.open('pdf', bytes, { isPdf: true })
      const saved = new Map()
      const writes = []
      let activeKey
      let completeWrite
      let failWrite
      const receipt = new Promise((resolve, reject) => {
        completeWrite = resolve
        failWrite = reject
      })
      let settled = false
      window.commentSessions = {
        attach(key) {
          activeKey = key
          api.update({
            currentFileKey: key,
            comments: saved.get(key) ?? [],
            onCommentsChange: async (comments, detail) => {
              writes.push({ key, detail })
              try {
                if (key === 'A') await receipt
                saved.set(key, comments)
                if (activeKey === key) api.update({ comments })
              } finally {
                if (key === 'A') settled = true
              }
            }
          })
        },
        settle(reject) {
          if (reject) failWrite(new Error('old document offline'))
          else completeWrite()
        },
        get settled() {
          return settled
        },
        writes
      }
      window.commentSessions.attach('A')
    }, bytes)
    const panel = page.getByTestId('comment-sidebar')
    const open = page.getByRole('button', { name: '打开评论' })
    const input = panel.getByRole('textbox')
    const send = panel.getByRole('button', { name: '发送' })
    await open.click()
    await input.fill('文档 A 草稿')
    await send.click()
    await panel.getByText('保存中…').waitFor()
    await page.evaluate(() => window.commentSessions.attach('B'))
    await panel.waitFor({ state: 'hidden' })
    await open.click()
    await input.fill('文档 B 草稿')
    await page.evaluate(
      (reject) => window.commentSessions.settle(reject),
      rejectWrite
    )
    await page.waitForFunction(() => window.commentSessions.settled)
    assert.equal(await input.inputValue(), '文档 B 草稿')
    assert.equal(
      await input.evaluate((el) => el === document.activeElement),
      true
    )
    assert.equal(await send.isEnabled(), true)
    assert.equal(await panel.getByRole('alert').count(), 0)
    assert.equal(await panel.getByRole('article').count(), 0)
    assert.equal(
      await page.evaluate(() => window.commentSessions.writes.length),
      1
    )
    await send.click()
    await panel.getByText('文档 B 草稿', { exact: true }).waitFor()
    const writes = await page.evaluate(() => window.commentSessions.writes)
    assert.deepEqual(
      writes.map(({ key, detail }) => [
        key,
        detail.source,
        detail.highlightIds
      ]),
      [
        ['A', 'add', []],
        ['B', 'add', []]
      ]
    )
    await page.evaluate(() => window.commentSessions.attach('A'))
    await open.click()
    await panel
      .getByText(rejectWrite ? '暂无评论' : '文档 A 草稿', { exact: true })
      .waitFor()
    assert.equal(await input.inputValue(), '')
    assert.equal(await panel.getByRole('alert').count(), 0)
    console.log(
      `document switch: late ${rejectWrite ? 'rejection' : 'success'} isolated from the new draft and writes`
    )
  } finally {
    await page.close()
  }
}

try {
  await check('pdf-layout', 1280, true)
  await check('pdf-layout', 375, true)
  await check('pdf-text', 1280, false)
  await check('epub', 1280, false)
  await checkSessionReplacement(false)
  await checkSessionReplacement(true)
} finally {
  await browser.close()
  await server.close()
}
