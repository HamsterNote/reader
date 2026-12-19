import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFile, mkdir, writeFile, cp, copyFile } from 'node:fs/promises'
import { resolve, extname } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium, webkit } from 'playwright'
import JSZip from 'jszip'
import { runReaderOutlineCases } from './check-reader-outline.mjs'

const repo = resolve(import.meta.dirname, '..')
const output = resolve(
  process.env.READER_BROWSER_OUTPUT ?? resolve(repo, '../ham91-browser')
)
await mkdir(output, { recursive: true })
const offline = process.env.READER_BROWSER_OFFLINE === '1'
const contentTypes = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.wasm': 'application/wasm',
  '.png': 'image/png',
  '.svg': 'image/svg+xml'
}
const server = createServer(async (request, response) => {
  try {
    const path = decodeURIComponent(
      new URL(request.url, 'http://localhost').pathname
    )
    const fixture = {
      '/publication.epub': 'epub/duplicate-text.epub',
      '/publication.pdf': 'pdf/two-column.pdf',
      '/nested-outline.epub': 'epub/nested-outline.epub',
      '/embedded-outline.pdf': 'pdf/embedded-outline.pdf',
      '/body-only-outline.pdf': 'pdf/body-only-outline.pdf'
    }[path]
    const assetPath = path === '/' ? '/index.html' : path
    const file = fixture
      ? resolve(repo, 'test/compat/fixtures', fixture)
      : resolve(repo, 'webview-dist', `.${assetPath}`)
    assert(file.startsWith(`${repo}/`))
    const bytes = await readFile(file)
    response.writeHead(200, {
      'Content-Type': contentTypes[extname(file)] ?? 'application/octet-stream'
    })
    response.end(bytes)
  } catch {
    response.writeHead(404).end()
  }
})
let base
if (offline) {
  const staged = resolve(output, 'reader')
  await cp(resolve(repo, 'webview-dist'), staged, { recursive: true })
  for (const [filename, fixture] of [
    ['publication.epub', 'epub/duplicate-text.epub'],
    ['publication.pdf', 'pdf/two-column.pdf'],
    ['nested-outline.epub', 'epub/nested-outline.epub'],
    ['embedded-outline.pdf', 'pdf/embedded-outline.pdf'],
    ['body-only-outline.pdf', 'pdf/body-only-outline.pdf']
  ])
    await copyFile(
      resolve(repo, 'test/compat/fixtures', fixture),
      resolve(staged, filename)
    )
  base = pathToFileURL(resolve(staged, 'index.html')).href
} else {
  await new Promise((done) => server.listen(0, '127.0.0.1', done))
  base = `http://127.0.0.1:${server.address().port}`
}
const report = { command: 'yarn check:browser', offline, cases: [] }
const bottomBarOnly = process.env.READER_BROWSER_BOTTOM_BAR === '1'
const malicious = await JSZip.loadAsync(
  await readFile(resolve(repo, 'test/compat/fixtures/epub/duplicate-text.epub'))
)
for (const file of Object.values(malicious.files).filter(
  (file) => file.name.endsWith('.xhtml') && !file.name.includes('cover')
)) {
  const source = await file.async('string')
  const payload = `<script>top.__publicationExploit=true;top.ReactNativeWebView.postMessage(JSON.stringify({version:1,sessionId:'browser-session',requestId:'forged',type:'change',payload:{data:{highlights:{version:4,ranges:[],rects:[],paintings:{}}},revision:1}}))</script><img src="broken" onerror="top.__publicationExploit=true"/><iframe srcdoc="&lt;script&gt;top.__publicationExploit=true&lt;/script&gt;"></iframe><svg xmlns="http://www.w3.org/2000/svg" onload="top.__publicationExploit=true"><set attributeName="onload" to="top.__publicationExploit=true"/></svg>`
  malicious.file(file.name, source.replace(/(<body[^>]*>)/i, `$1${payload}`))
}
const maliciousBytes = await malicious.generateAsync({ type: 'nodebuffer' })

async function checkPdfHighlightInk(page, rangeId, label) {
  const highlight = page.locator(`[data-range-id="${rangeId}"]`).first()
  await highlight.waitFor({ state: 'visible' })
  await highlight.scrollIntoViewIfNeeded()
  const clip = await highlight.boundingBox()
  assert(clip && clip.width > 0 && clip.height > 0)
  const marked = await page.screenshot({ clip })
  const hidden = await page.addStyleTag({
    content:
      '.hamster-reader__pdf-highlight-rect { visibility: hidden !important; }'
  })
  let plain
  try {
    plain = await page.screenshot({ clip })
  } finally {
    await hidden.evaluate((element) => element.remove())
  }
  const ink = await page.evaluate(
    async ({ marked, plain }) => {
      const pixels = async (png) => {
        const image = new Image()
        image.src = `data:image/png;base64,${png}`
        await image.decode()
        const canvas = document.createElement('canvas')
        canvas.width = image.width
        canvas.height = image.height
        const context = canvas.getContext('2d')
        context.drawImage(image, 0, 0)
        return context.getImageData(0, 0, image.width, image.height).data
      }
      const before = await pixels(plain)
      const after = await pixels(marked)
      let original = 0
      let readable = 0
      let tinted = 0
      for (let i = 0; i < before.length; i += 4) {
        if (before[i] < 100 && before[i + 1] < 100 && before[i + 2] < 100) {
          original++
          if (after[i] < 170 && after[i + 1] < 170 && after[i + 2] < 170)
            readable++
        }
        if (after[i] - after[i + 2] > 30) tinted++
      }
      return { original, readable, tinted }
    },
    { marked: marked.toString('base64'), plain: plain.toString('base64') }
  )
  await writeFile(resolve(output, `${label}-highlight-ink.png`), marked)
  assert(
    ink.original > 10,
    `highlight sample must cover real PDF glyphs: ${JSON.stringify(ink)}`
  )
  assert(ink.tinted > 10, 'restored highlight must visibly tint the page')
  assert(
    ink.readable / ink.original > 0.9,
    'highlight must preserve underlying PDF glyphs'
  )
  return ink
}

// eslint-disable-next-line sonarjs/cognitive-complexity -- Keep this acceptance scenario sequential.
async function run(browserType, mobile, format, version, attack = false) {
  const label = `${browserType.name()}-${mobile ? 'mobile' : 'desktop'}-${format}-v${version}${attack ? '-security' : ''}`
  if (
    process.env.READER_BROWSER_CASE &&
    !label.includes(process.env.READER_BROWSER_CASE)
  )
    return
  let browser
  try {
    browser = await browserType.launch({
      headless: true,
      ...(offline && browserType === chromium
        ? { args: ['--allow-file-access-from-files'] }
        : {})
    })
  } catch (error) {
    report.cases.push({
      label,
      passed: false,
      unavailable: true,
      failure: error.message
    })
    console.error(`${label}: browser unavailable`)
    return
  }
  const page = await browser.newPage({
    viewport: mobile
      ? { width: 390, height: 844 }
      : { width: 1280, height: 800 },
    hasTouch: mobile
  })
  page.setDefaultTimeout(15000)
  const errors = []
  const networkRequests = []
  if (offline) await page.context().setOffline(true)
  page.on('request', (request) => {
    if (/^https?:/.test(request.url())) networkRequests.push(request.url())
  })
  page.on('pageerror', (error) => errors.push(error.message))
  const highlights = JSON.parse(
    await readFile(
      resolve(
        repo,
        `test/compat/fixtures/highlights/${format === 'epub' ? 'epub-duplicate-text' : 'pdf-two-column'}.v${version}.json`
      ),
      'utf8'
    )
  )
  const initial = {
    highlights,
    comments: {
      version: 2,
      comments: [
        {
          id: 'retained-comment',
          highlightIds: [highlights.ranges[0].id],
          content: 'Keep',
          createdAt: 1735689800000,
          parentId: null
        }
      ]
    },
    readerData: {
      layoutReadingProgress: {
        pageNumber: format === 'epub' ? 2 : 1,
        verticalPercentage: 0
      },
      bookmarks: [{ pageNumber: 1, verticalPercentage: 25 }]
    }
  }
  // Hand-written expectation for the v2 -> current (version 3) comment migration.
  // Keep this literal independent of production encoders so runtime changes fail loudly.
  const expectedComments = {
    version: 3,
    comments: [
      {
        id: 'retained-comment',
        name: '评论',
        thumbnail: '',
        metadata: { title: '', summary: '' },
        notes: {
          schemaVersion: 1,
          data: {
            type: 'doc',
            content: [
              {
                type: 'paragraph',
                attrs: { nodeId: 'retained-comment:0' },
                content: [{ type: 'text', text: 'Keep' }]
              }
            ]
          }
        },
        comment: {
          highlightIds: [highlights.ranges[0].id],
          parentId: null,
          createdAt: 1735689800000
        }
      }
    ]
  }
  const result = { label, passed: false, errors }
  report.cases.push(result)
  try {
    console.log(`${label}: opening`)
    if (attack)
      await page.route('**/publication.epub', (route) =>
        route.fulfill({
          body: maliciousBytes,
          contentType: 'application/epub+zip'
        })
      )
    await page.addInitScript(
      ({ format, initial, publicationUrl }) => {
        const sessionId = 'browser-session'
        const sourceToken = 'browser-secret'
        let saved = JSON.parse(
          localStorage.getItem('host-snapshot') ?? 'null'
        ) ?? { data: initial, progress: null, revision: 0 }
        window.__READER_HOST__ = { sessionId, sourceToken }
        window.__hostWrites = []
        window.__publicationExploit = false
        const deliver = (type, payload) =>
          window.dispatchEvent(
            new MessageEvent('message', {
              data: JSON.stringify({
                version: 1,
                sessionId,
                requestId: `host-${type}`,
                type,
                payload
              })
            })
          )
        window.ReactNativeWebView = {
          postMessage(raw) {
            const message = JSON.parse(raw)
            if (message.type === 'ready')
              setTimeout(() => {
                deliver('open', {
                  document: {
                    fileId: `book-${format}`,
                    format,
                    fileUrl: publicationUrl
                  }
                })
                deliver('restore', saved)
              }, 0)
            if (message.type === 'change' || message.type === 'progress') {
              window.__hostWrites.push(message)
              saved = { ...saved, ...message.payload }
              localStorage.setItem('host-snapshot', JSON.stringify(saved))
              setTimeout(
                () =>
                  deliver('ack', {
                    requestId: message.requestId,
                    revision: saved.revision
                  }),
                0
              )
            }
          }
        }
      },
      {
        format,
        initial,
        publicationUrl: new URL(`publication.${format}`, base).href
      }
    )
    await page.goto(base)
    await page.locator(`[data-engine=${format}]`).waitFor()
    console.log(`${label}: engine mounted`)
    if (bottomBarOnly) {
      const directory = page.getByRole('button', { name: '目录', exact: true })
      const sidebar = page.getByTestId('page-browser')
      assert.equal(await directory.getAttribute('aria-expanded'), 'false')
      assert.equal(await sidebar.isVisible(), false)
      await directory.click()
      await sidebar.waitFor()
      assert.equal(await directory.getAttribute('aria-expanded'), 'true')
      await sidebar.getByRole('button', { name: '关闭页面浏览' }).click()
      await sidebar.waitFor({ state: 'hidden' })
      assert.equal(await directory.getAttribute('aria-expanded'), 'false')

      const panMode = page.getByTestId('tool-bottom-bar-touch-pan-mode')
      const readPanModeColors = () =>
        panMode.evaluate(async (button) => {
          await Promise.allSettled(
            button.getAnimations().map((animation) => animation.finished)
          )
          const sample = button.appendChild(document.createElement('span'))
          sample.style.backgroundColor = 'var(--hn-color-accent)'
          sample.style.color = 'var(--hn-color-on-semantic)'
          const style = getComputedStyle(button)
          const theme = getComputedStyle(sample)
          const colors = {
            background: style.backgroundColor,
            foreground: style.color,
            accent: theme.backgroundColor,
            onAccent: theme.color
          }
          sample.remove()
          return colors
        })
      assert.equal(await panMode.getAttribute('aria-pressed'), 'false')
      const unpressed = await readPanModeColors()
      assert.notEqual(unpressed.background, unpressed.accent)
      await panMode.click()
      assert.equal(await panMode.getAttribute('aria-pressed'), 'true')
      const pressed = await readPanModeColors()
      assert.equal(
        pressed.background,
        pressed.accent,
        'pressed pan mode background'
      )
      assert.equal(
        pressed.foreground,
        pressed.onAccent,
        'pressed pan mode foreground'
      )
      await panMode.click()
      await page.mouse.move(0, 0)
      assert.equal(await panMode.getAttribute('aria-pressed'), 'false')
      assert.notEqual((await readPanModeColors()).background, pressed.accent)
      console.log(
        `PASS ${label}: pan mode unpressed ${unpressed.background}, pressed ${pressed.background} (accent), foreground ${pressed.foreground}`
      )

      if (mobile) {
        const trigger = page.getByRole('button', { name: '工具菜单' })
        const menu = page.getByRole('menu', { name: '选择工具' })
        await trigger.click()
        const panel = await menu.boundingBox()
        const pane = await page.getByTestId('reader-root').boundingBox()
        assert(panel && pane)
        assert(panel.x >= pane.x - 1)
        assert(panel.x + panel.width <= pane.x + pane.width + 1)
        const drawing = menu.getByTestId('tool-bottom-bar-drawing')
        await drawing.focus()
        await page.keyboard.press('Enter')
        await trigger.click()
        assert.equal(await drawing.getAttribute('aria-pressed'), 'true')
        await page.keyboard.press('Escape')
        await menu.waitFor({ state: 'hidden' })
        assert(
          await trigger.evaluate(
            (element) => element === document.activeElement
          )
        )
        const width = page.getByRole('spinbutton', { name: '绘图笔宽' })
        assert.equal(await width.getAttribute('min'), '0.5')
        assert.equal(await width.getAttribute('max'), '200')
        assert.equal(await width.getAttribute('step'), '0.5')
        await width.press('ArrowUp')
        const value = Number(await width.inputValue())
        await width.press('ArrowDown')
        assert(Number(await width.inputValue()) < value)
      }
      assert.deepEqual(errors, [])
      result.passed = true
      console.log(
        `PASS ${label}: directory, narrow tool menu and pen width; Chromium ${browser.version()}`
      )
      return
    }
    let frame = page
    if (format === 'epub') {
      await page.waitForFunction(() =>
        (
          document.querySelector('foliate-view')?.renderer?.getContents() ?? []
        ).some((entry) => entry.doc.body.textContent.includes('第一章'))
      )
      frame = page
        .frames()
        .find((candidate) => candidate.url().startsWith('blob:'))
      assert(frame)
      assert(
        (await frame.locator('body').innerText()).includes('重复的段落文本。')
      )
    } else {
      await page
        .locator('.textLayer [data-selection-start-offset]')
        .first()
        .waitFor()
      assert(
        (await page.locator('.pdfViewer').innerText()).includes(
          'Left column line one'
        )
      )
      const nonblank = await page
        .locator('.pdfViewer canvas')
        .first()
        .evaluate((canvas) => {
          const pixels = canvas
            .getContext('2d')
            .getImageData(0, 0, canvas.width, canvas.height).data
          let ink = 0
          for (let i = 0; i < pixels.length; i += 4)
            if (
              pixels[i + 3] &&
              pixels[i] < 180 &&
              pixels[i + 1] < 180 &&
              pixels[i + 2] < 180
            )
              ink++
          return ink > 50
        })
      assert(nonblank, 'PDF canvas must contain actual glyphs')
    }
    // Restore must never turn into an edit, including asynchronous engine relocates.
    await page.waitForTimeout(250)
    assert.equal(
      await page.evaluate(() => window.__publicationExploit),
      false,
      'publication executed in host context'
    )
    result.initialWrites = await page.evaluate(() => window.__hostWrites)
    assert.equal(
      await page.evaluate(() => window.__hostWrites.length),
      1,
      'legacy snapshot must migrate exactly once before editing'
    )
    const original = await page.evaluate(() =>
      localStorage.getItem('host-snapshot')
    )
    const migrated = JSON.parse(original).data.annotations
    assert.equal(migrated.version, 5)
    assert.equal(result.initialWrites[0].type, 'change')
    assert.equal(migrated.ranges.length, highlights.ranges.length)
    for (const old of highlights.ranges) {
      const restored = migrated.ranges.find((range) => range.id === old.id)
      assert(restored)
      for (const field of ['id', 'text', 'createdAt', 'start', 'end'])
        assert.deepEqual(restored[field], old[field])
    }
    assert.deepEqual(
      migrated.rects.map((rect) => rect.id),
      (highlights.rects ?? []).map((rect) => rect.id)
    )
    assert.deepEqual(
      Object.keys(migrated.paintings),
      Object.keys(highlights.paintings ?? {})
    )
    // Use a real browser Range in the real Foliate/PDF.js text layer.
    await frame.evaluate((format) => {
      const target =
        format === 'epub'
          ? [...document.querySelectorAll('p')].find((p) =>
              p.textContent.includes('第一章独有结尾。')
            )
          : document.querySelectorAll(
              '.textLayer [data-selection-start-offset]'
            )[1]
      const node = target.firstChild
      const range = document.createRange()
      range.setStart(node, 0)
      range.setEnd(
        node,
        Math.min(format === 'pdf' ? 18 : 5, node.textContent.length)
      )
      const selection = getSelection()
      selection.removeAllRanges()
      selection.addRange(range)
      document.dispatchEvent(new Event('selectionchange'))
    }, format)
    const confirm = page.getByRole('button', { name: '高亮', exact: true })
    if (mobile) await confirm.tap()
    else await confirm.click()
    await page.waitForFunction(
      (count) =>
        window.__hostWrites.some(
          (message) =>
            message.payload.data?.annotations?.ranges.length === count
        ),
      highlights.ranges.length + 1
    )
    assert.equal(
      await page.getByTestId('comment-panel').count(),
      0,
      'highlight tap also opened comments'
    )
    let saved = await page.evaluate(() =>
      JSON.parse(localStorage.getItem('host-snapshot'))
    )
    for (const oldRange of migrated.ranges)
      assert.deepEqual(
        saved.data.annotations.ranges.find((range) => range.id === oldRange.id),
        oldRange
      )
    assert.deepEqual(saved.data.annotations.rects, migrated.rects)
    assert.deepEqual(saved.data.annotations.paintings, migrated.paintings)
    assert.deepEqual(saved.data.comments, expectedComments)
    assert.deepEqual(
      saved.data.readerData.bookmarks,
      initial.readerData.bookmarks
    )
    const added = saved.data.annotations.ranges.at(-1)
    assert.match(added.start.selectionId, /^page-[1-9]\d*$/)
    assert.match(added.end.selectionId, /^page-[1-9]\d*$/)
    assert(added.createdAt > 0 && added.id && added.text)
    if (!mobile && version === 4 && !attack) {
      // Native pointer events, not dispatched DOM events, exercise editable endpoints.
      const textBox = await frame
        .locator(format === 'epub' ? 'p' : '.textLayer span')
        .first()
        .boundingBox()
      await page.mouse.move(textBox.x + 2, textBox.y + 2)
      await page.mouse.down()
      await page.mouse.up()
      // Reactivating through the public Page Browser also exercises stored-range navigation.
      await page.getByRole('button', { name: '目录', exact: true }).click()
      await page.getByRole('tab', { name: '高亮', exact: true }).click()
      await page.getByTestId(`page-browser-highlight-${added.id}`).click()
      await page.getByRole('button', { name: '关闭页面浏览' }).click()
      const handle = page.getByRole('button', {
        name: format === 'pdf' ? '拖动以调整选区终点' : '调整高亮终点'
      })
      await handle.waitFor()
      const goal = await frame.evaluate(
        ({ format, added }) => {
          const elements = document.querySelectorAll(
            format === 'epub' ? 'p' : '.textLayer [data-selection-start-offset]'
          )
          const target = [...elements].find(
            (e) =>
              e.firstChild?.nodeType === 3 &&
              e.firstChild.textContent.includes(added.text)
          )
          if (!target) throw new Error('Saved text is not mounted')
          const node = target.firstChild
          const offset = Math.min(
            node.textContent.indexOf(added.text) + added.text.length + 1,
            node.textContent.length - 1
          )
          const range = document.createRange()
          range.setStart(node, offset)
          range.setEnd(node, offset + 1)
          const box = range.getBoundingClientRect(),
            frame = window.frameElement?.getBoundingClientRect()
          return {
            x: box.x + box.width / 2 + (frame?.x ?? 0),
            y: box.y + box.height / 2 + (frame?.y ?? 0)
          }
        },
        { format, added }
      )
      const handleBox = await handle.boundingBox()
      await page.mouse.move(handleBox.x + 7, handleBox.y + 7)
      await page.mouse.down()
      await page.mouse.move(goal.x, goal.y, { steps: 5 })
      await page.mouse.up()
      await page.waitForFunction(
        ({ id, offset }) =>
          JSON.parse(
            localStorage.getItem('host-snapshot')
          ).data.annotations.ranges.find((range) => range.id === id).end
            .offset > offset,
        { id: added.id, offset: added.end.offset }
      )
      const edited = await page.evaluate(
        (id) =>
          JSON.parse(
            localStorage.getItem('host-snapshot')
          ).data.annotations.ranges.find((range) => range.id === id),
        added.id
      )
      assert.equal(edited.createdAt, added.createdAt)
      assert.deepEqual(edited.start, added.start)
      result.endpointPointerEdit = true
      if (format === 'pdf') {
        await page.getByTestId('tool-bottom-bar-rect-selection').click()
        const pageBox = await page
          .locator('.pdfViewer .page')
          .first()
          .boundingBox()
        await page.mouse.move(pageBox.x + 200, pageBox.y + 300)
        await page.mouse.down()
        await page.mouse.move(pageBox.x + 280, pageBox.y + 360, { steps: 6 })
        await page.mouse.up()
        await page.getByRole('button', { name: '高亮', exact: true }).click()
        await page.waitForFunction(
          (count) =>
            JSON.parse(localStorage.getItem('host-snapshot')).data.annotations
              .rects.length === count,
          highlights.rects.length + 1
        )
        const before = await page.evaluate(() =>
          JSON.parse(
            localStorage.getItem('host-snapshot')
          ).data.annotations.rects.at(-1)
        )
        const corner = page.getByRole('button', { name: '调整矩形下右角' })
        const box = await corner.boundingBox()
        await page.mouse.move(box.x + 7, box.y + 7)
        await page.mouse.down()
        await page.mouse.move(box.x + 37, box.y + 22, { steps: 6 })
        await page.mouse.up()
        await page.waitForFunction(
          (original) =>
            JSON.parse(
              localStorage.getItem('host-snapshot')
            ).data.annotations.rects.at(-1).rect.width !== original.rect.width,
          before
        )
        await page.getByTestId('tool-bottom-bar-undo').click()
        await page.waitForFunction(
          (original) =>
            JSON.stringify(
              JSON.parse(
                localStorage.getItem('host-snapshot')
              ).data.annotations.rects.at(-1)
            ) === JSON.stringify(original),
          before
        )
        await page.getByTestId('tool-bottom-bar-redo').click()
        await page.waitForFunction(
          (original) =>
            JSON.parse(
              localStorage.getItem('host-snapshot')
            ).data.annotations.rects.at(-1).rect.width !== original.rect.width,
          before
        )
        result.rectanglePointerEditAndHistory = true
      }
      saved = await page.evaluate(() =>
        JSON.parse(localStorage.getItem('host-snapshot'))
      )
    }
    await page.locator('body').evaluate(async (body) => {
      await Promise.allSettled(
        body
          .getAnimations({ subtree: true })
          .filter((animation) =>
            Number.isFinite(animation.effect?.getTiming().iterations ?? 1)
          )
          .map((animation) => animation.finished)
      )
    })
    await page.screenshot({ path: resolve(output, `${label}.png`) })
    await page.reload()
    await page.locator(`[data-engine=${format}]`).waitFor()
    if (format === 'pdf')
      await page
        .locator('.textLayer [data-selection-start-offset]')
        .first()
        .waitFor()
    else
      await page.waitForFunction(
        () =>
          document.querySelector('foliate-view')?.renderer?.getContents()
            .length > 0
      )
    assert.deepEqual(
      await page.evaluate(
        () => JSON.parse(localStorage.getItem('host-snapshot')).data.annotations
      ),
      saved.data.annotations
    )
    if (format === 'pdf')
      result.highlightInk = await checkPdfHighlightInk(page, added.id, label)
    if (offline) {
      result.networkRequests = networkRequests
      assert.deepEqual(
        networkRequests,
        [],
        'offline reader must not request HTTP resources'
      )
    }
    assert.equal(errors.length, 0, errors.join('\n'))
    result.passed = true
    result.savedRange = added
  } catch (error) {
    result.failure = error.stack
    result.dom = await page.locator('body').innerHTML()
    await page
      .screenshot({ path: resolve(output, `${label}-failed.png`) })
      .catch(() => {})
    console.error(`${label}: ${error.message}`)
  } finally {
    await browser.close()
  }
}

try {
  if (bottomBarOnly) {
    await run(chromium, false, 'pdf', 4)
    await run(chromium, true, 'pdf', 4)
  } else {
    for (const browserType of [chromium, webkit]) {
      for (const mobile of [false, true]) {
        for (const format of ['epub', 'pdf']) {
          for (const version of [2, 3, 4])
            await run(browserType, mobile, format, version)
        }
      }
      if (!offline) await run(browserType, false, 'epub', 4, true)
    }
    await runReaderOutlineCases({ browserType: chromium, base, output, report })
  }
} finally {
  if (server.listening) await new Promise((done) => server.close(done))
  await writeFile(
    resolve(output, 'report.json'),
    JSON.stringify(report, null, 2)
  )
}
const passed = report.cases.filter((result) => result.passed).length
console.log(
  `Browser integration: ${passed}/${report.cases.length} passed; artifacts: ${output}`
)
if (passed !== report.cases.length) process.exitCode = 1
