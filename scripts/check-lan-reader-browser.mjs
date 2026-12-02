import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { chromium } from 'playwright'
import { createLanReaderHandler } from '@hamster-note/reader/lan'

assert.equal(typeof document, 'undefined')
const fixtureText = 'Continue here. ' + 'Next page fixture text. '.repeat(160)
const listedFile = {
  id: 'fixture',
  fileName: 'LAN fixture.txt',
  extension: '.txt',
  openedAt: '2026-12-02'
}
const searchEntry = {
  id: 'note',
  kind: 'note',
  documentName: listedFile.fileName,
  text: 'Searchable notebook excerpt'
}
const endpoint = (offset) => ({ selectionId: 'page-1', offset })
const password = '浏览测试'
let sourceReads = 0
const handle = createLanReaderHandler({
  password,
  getSource: async () => {
    sourceReads++
    return {
      listRecentFiles: async () => [listedFile],
      openDocument: async () => ({
        format: 'txt',
        cacheKey: 'fixture:1',
        readBytes: async () =>
          new TextEncoder().encode('Skip this. ' + fixtureText),
        readingPosition: {
          anchor: {
            pageNumber: 1,
            textId: 'page-1',
            text: 'Continue here.',
            offset: 11
          }
        },
        highlights: [
          {
            id: 'fixture-highlight',
            text: 'Continue here.',
            start: endpoint(11),
            end: endpoint(25)
          }
        ]
      }),
      listSearchEntries: async () => [searchEntry]
    }
  }
})
const server = createServer(async (request, response) => {
  try {
    const headers = Object.fromEntries(
      Object.entries(request.headers).filter(
        ([, value]) => typeof value === 'string'
      )
    )
    const result = await handle({
      method: request.method,
      path: request.url,
      headers
    })
    response.writeHead(result.statusCode, result.headers).end(result.body)
  } catch {
    response.writeHead(500).end()
  }
})

async function submitPassword(page, password, statusCode) {
  const result = page.waitForResponse((response) =>
    response.url().endsWith('/api/documents')
  )
  await page.getByLabel('访问密码', { exact: true }).fill(password)
  await page.getByRole('button', { name: '确认' }).click()
  assert.equal((await result).status(), statusCode)
}

async function waitForTurn(page, buttonName) {
  const result = page.waitForResponse((response) =>
    response.url().includes('/api/document-page?')
  )
  await page.getByRole('button', { name: buttonName }).click()
  assert.equal((await result).status(), 200)
}

let browser
try {
  await new Promise((ready, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', ready)
  })
  browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 440, height: 640 } })
  const missing = page.waitForResponse((response) =>
    response.url().endsWith('/api/documents')
  )
  const response = await page.goto(`http://127.0.0.1:${server.address().port}/`)
  assert.equal(response.status(), 200)
  assert.equal((await missing).status(), 401)
  await page.getByRole('alertdialog').waitFor({ state: 'visible' })
  await submitPassword(page, 'wrong', 401)
  await page
    .getByText('密码不正确，请重试。', { exact: true })
    .waitFor({ state: 'visible' })
  assert.equal(sourceReads, 0)
  assert.equal(
    await page.getByRole('button', { name: /LAN fixture/ }).count(),
    0
  )
  await submitPassword(page, password, 200)
  await page.getByRole('button', { name: /LAN fixture/ }).click()
  await page
    .locator('#reader-content mark')
    .getByText('Continue here.')
    .waitFor({ state: 'visible' })
  assert.match(
    await page.locator('#reader-content').innerText(),
    /^Continue here\./
  )
  await waitForTurn(page, '下一页')
  await page.waitForFunction(
    () =>
      !document
        .querySelector('#reader-content')
        .textContent.includes('Continue here.')
  )
  await waitForTurn(page, '上一页')
  await page
    .locator('#reader-content')
    .getByText(/Continue here/)
    .first()
    .waitFor({ state: 'visible' })
  await page.getByRole('button', { name: '返回首页' }).click()
  await page.getByRole('tab', { name: '高亮与笔记' }).click()
  const search = page.getByRole('searchbox', { name: '搜索笔记与高亮' })
  await search.fill('notebook')
  await page
    .getByText(searchEntry.text, { exact: true })
    .waitFor({ state: 'visible' })
  await search.fill('absent')
  await page.getByText('未找到匹配的笔记或高亮。').waitFor({ state: 'visible' })
  console.log(
    `LAN Chromium ${browser.version()}: 401 without/wrong password, 200 with correct password; resume, highlight, next/previous and note search passed`
  )
} finally {
  await browser?.close()
  await new Promise((resolve) => server.close(resolve))
}
