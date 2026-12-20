// @vitest-environment node
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

const script = 'scripts/ham548-s14-performance.mjs'
let directory: string
let input: string

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'ham548-'))
  input = join(directory, 'data.json')
})

afterEach(() => rmSync(directory, { recursive: true, force: true }))

function dataset() {
  const renderers = ['web', 'native']
  return {
    metadata: {
      deviceModel: 'test-device',
      iosVersion: 'test-os',
      buildConfiguration: 'Release',
      fileSha256: 'a'.repeat(64),
      commit: 'b'.repeat(40)
    },
    coldStarts: renderers.flatMap((renderer) => {
      const firstVisibleMs = renderer === 'web' ? 100 : 80
      return [1, 2, 3, 4, 5].map((run) => ({
        renderer,
        run,
        processStartMs: 1000,
        firstPdfFrameMs: 1000 + firstVisibleMs,
        firstVisibleMs: firstVisibleMs as number | null
      }))
    }),
    scrollRuns: renderers.map((renderer) => ({
      renderer,
      durationSeconds: 60 as number | undefined,
      peakResidentMb: 100 as number | undefined,
      cachePeakPages: 4,
      cachePeakPreviewCount: 0,
      cachePeakTextureBytes: 0,
      temporaryPreviewFilesAfterClose: 0,
      pdfjsPageRenderCalls: 0,
      pdfjsRenderCallsPerMinute: 0,
      continuousMemoryGrowth: false as boolean | string,
      crashed: false
    }))
  }
}

function validate(data: ReturnType<typeof dataset>) {
  writeFileSync(input, JSON.stringify(data))
  return spawnSync(process.execPath, [script, 'validate', '--input', input], {
    encoding: 'utf8'
  })
}

describe('S14 data gate', () => {
  it('accepts complete device timeline data with exactly 20% improvement', () => {
    expect(validate(dataset())).toMatchObject({ status: 0, stderr: '' })
  })

  it.each([
    { native: 80.08, status: 0 },
    { native: 80.09, status: 1 }
  ])(
    'checks median first-screen improvement 100.1 → $native ms',
    ({ native, status }) => {
      const data = dataset()
      for (const run of data.coldStarts) {
        const time = run.renderer === 'web' ? 100.1 : native
        run.firstVisibleMs = time
        run.firstPdfFrameMs = run.processStartMs + time
      }
      expect(validate(data)).toMatchObject({
        status,
        stderr: status === 0 ? '' : expect.stringContaining('改善门槛失败')
      })
    }
  )

  it.each([
    { native: 80.08, status: 0 },
    { native: 80.09, status: 1 }
  ])(
    'checks peak memory improvement 100.1 → $native MB',
    ({ native, status }) => {
      const data = dataset()
      for (const run of data.coldStarts) {
        run.firstVisibleMs = 100
        run.firstPdfFrameMs = run.processStartMs + 100
      }
      data.scrollRuns[0]!.peakResidentMb = 100.1
      data.scrollRuns[1]!.peakResidentMb = native
      expect(validate(data)).toMatchObject({
        status,
        stderr: status === 0 ? '' : expect.stringContaining('改善门槛失败')
      })
    }
  )

  it('rejects equal first-frame times with missing native memory', () => {
    const data = dataset()
    for (const run of data.coldStarts.slice(5)) {
      run.firstVisibleMs = 100
      run.firstPdfFrameMs = 1100
    }
    data.scrollRuns[1]!.peakResidentMb = undefined
    expect(validate(data)).toMatchObject({
      status: 1,
      stderr: expect.stringContaining('peakResidentMb')
    })
  })

  it('rejects a missing duration despite 20% improvement', () => {
    const data = dataset()
    data.scrollRuns[1]!.durationSeconds = undefined
    expect(validate(data)).toMatchObject({
      status: 1,
      stderr: expect.stringContaining('durationSeconds')
    })
  })

  it('rejects duplicate run 1 and five null native times', () => {
    const data = dataset()
    for (const run of data.coldStarts.slice(5)) {
      run.run = 1
      run.firstVisibleMs = null
    }
    const result = validate(data)
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('run 1–5')
    expect(result.stderr).toContain('firstVisibleMs')
  })

  it('rejects zero peaks in both renderers', () => {
    const data = dataset()
    for (const run of data.scrollRuns) run.peakResidentMb = 0
    expect(validate(data)).toMatchObject({
      status: 1,
      stderr: expect.stringContaining('peakResidentMb')
    })
  })

  it('rejects a native crash despite 20% improvement', () => {
    const data = dataset()
    data.scrollRuns[1]!.crashed = true
    expect(validate(data)).toMatchObject({
      status: 1,
      stderr: expect.stringContaining('崩溃')
    })
  })

  it.each([
    { runIndex: 1, renderer: 'native', growth: true },
    { runIndex: 0, renderer: 'web', growth: 'true' }
  ])(
    'rejects sustained memory growth in $renderer despite 20% improvement',
    ({ runIndex, renderer, growth }) => {
      const data = dataset()
      data.scrollRuns[runIndex]!.continuousMemoryGrowth = growth
      expect(validate(data)).toMatchObject({
        status: 1,
        stderr: expect.stringContaining(`${renderer} 滚动记录显示持续内存增长`)
      })
    }
  )

  it('rejects a reported zero render rate after 42 calls in 60 seconds', () => {
    const data = dataset()
    data.scrollRuns[0]!.pdfjsPageRenderCalls = 42
    expect(validate(data)).toMatchObject({
      status: 1,
      stderr: expect.stringContaining(
        'pdfjsRenderCallsPerMinute 与滚动时长及 render 调用数不一致'
      )
    })
  })

  it('accepts a render rate rounded to two decimals for the actual duration', () => {
    const data = dataset()
    Object.assign(data.scrollRuns[0]!, {
      durationSeconds: 61,
      pdfjsPageRenderCalls: 42,
      pdfjsRenderCallsPerMinute: 41.31
    })
    expect(validate(data)).toMatchObject({ status: 0, stderr: '' })
  })

  it('rejects a number that disagrees with its device frame timestamps', () => {
    const data = dataset()
    data.coldStarts[5]!.firstVisibleMs = 1
    expect(validate(data)).toMatchObject({
      status: 1,
      stderr: expect.stringContaining('设备时间线')
    })
  })

  it('requires actual cache and render observations, including explicit zeroes', () => {
    const data = dataset()
    Object.assign(data.scrollRuns[1]!, {
      cachePeakPages: null,
      pdfjsPageRenderCalls: Number.NaN
    })
    const result = validate(data)
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('cachePeakPages, pdfjsPageRenderCalls')
  })

  it('writes scroll duration and memory to CSV alongside cold runs', () => {
    const data = dataset()
    writeFileSync(input, JSON.stringify(data))
    const csv = join(directory, 'data.csv')
    const result = spawnSync(
      process.execPath,
      [
        script,
        'record-scroll',
        '--input',
        input,
        '--csv',
        csv,
        '--renderer',
        'native',
        '--duration',
        '60',
        '--peakResidentMb',
        '42'
      ],
      { encoding: 'utf8' }
    )
    expect(result.status).toBe(0)
    const [header, ...rows] = readFileSync(csv, 'utf8').trimEnd().split('\n')
    const columns = header!.split(',')
    const native = rows
      .find((row) => row.startsWith('scroll,native,'))
      ?.split(',')
    expect(native?.[columns.indexOf('scrollDurationSeconds')]).toBe('60')
    expect(native?.[columns.indexOf('peakResidentMb')]).toBe('42')
    expect(rows.filter((row) => row.startsWith('cold,')).length).toBe(10)
  })
})
