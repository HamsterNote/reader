#!/usr/bin/env node

import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const CSV_COLUMNS = [
  'recordType',
  'renderer',
  'run',
  'launchOrder',
  'firstVisibleMs',
  'processStartMs',
  'firstPdfFrameMs',
  'peakResidentMb',
  'cachePeakPages',
  'cachePeakPreviewCount',
  'cachePeakTextureBytes',
  'temporaryPreviewFilesAfterClose',
  'pdfjsPageRenderCalls',
  'pdfjsRenderCallsPerMinute',
  'continuousMemoryGrowth',
  'crashed',
  'scrollDurationSeconds',
  'notes'
]
const RENDERERS = ['web', 'native']
const REPORT_SCALE = 100
const SCROLL_COUNTS = [
  'cachePeakPages',
  'cachePeakPreviewCount',
  'cachePeakTextureBytes',
  'temporaryPreviewFilesAfterClose',
  'pdfjsPageRenderCalls'
]

function parseArgs(argv) {
  const args = {}
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index]
    if (!token.startsWith('--')) continue
    const key = token.slice(2)
    args[key] = argv[index + 1]?.startsWith('--') ? true : argv[++index]
  }
  return args
}

function required(args, key) {
  if (!args[key]) throw new Error(`缺少 --${key}`)
  return args[key]
}

function emptyData(args = {}) {
  return {
    schemaVersion: 1,
    metadata: {
      deviceModel: args.device ?? '',
      iosVersion: args.ios ?? '',
      fileSha256: args.sha256 ?? '',
      buildConfiguration: args.configuration ?? 'Release',
      commit: args.commit ?? '',
      xcodeVersion: args.xcode ?? '',
      sdkVersion: args.sdk ?? ''
    },
    coldStarts: [],
    scrollRuns: [],
    evidence: {
      instruments: [],
      deviceLogs: [],
      fixture: '',
      commands: []
    }
  }
}

function readData(path) {
  return JSON.parse(readFileSync(resolve(path), 'utf8'))
}

function writeData(path, data) {
  writeFileSync(resolve(path), `${JSON.stringify(data, null, 2)}\n`)
}

function csvCell(value) {
  const text = value === undefined || value === null ? '' : String(value)
  return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}

function writeCsv(path, data) {
  const rows = [
    ...data.coldStarts.map((run) => ({ ...run, recordType: 'cold' })),
    ...data.scrollRuns.map((run) => ({
      ...run,
      recordType: 'scroll',
      scrollDurationSeconds: run.durationSeconds
    }))
  ].map((run) => CSV_COLUMNS.map((column) => csvCell(run[column])).join(','))
  writeFileSync(resolve(path), [CSV_COLUMNS.join(','), ...rows, ''].join('\n'))
}

function printPlan() {
  const runs = []
  for (let run = 1; run <= 5; run += 1) {
    runs.push(`Web cold ${run}`)
    runs.push(`Native cold ${run}`)
  }
  runs.push('Web scroll 60s')
  runs.push('Native scroll 60s')
  console.log(runs.map((label, index) => `${index + 1}. ${label}`).join('\n'))
  console.log(
    '\n每次 cold 前终止应用并确认未复用进程，滚动结束后保存 Instruments 与设备日志。'
  )
}

function recordCold(args) {
  const path = required(args, 'input')
  const renderer = required(args, 'renderer')
  const run = Number(required(args, 'run'))
  if (
    !RENDERERS.includes(renderer) ||
    !Number.isInteger(run) ||
    run < 1 ||
    run > 5
  )
    throw new Error('--renderer 必须是 web/native，--run 必须是 1 到 5')
  const data = readData(path)
  const entry = { renderer, run, launchOrder: Number(args.order ?? 0) }
  for (const column of CSV_COLUMNS.slice(4)) {
    if (args[column] !== undefined) entry[column] = args[column]
  }
  const elapsed = number(entry.firstPdfFrameMs) - number(entry.processStartMs)
  if (Number.isFinite(elapsed)) entry.firstVisibleMs = elapsed
  data.coldStarts = data.coldStarts.filter(
    (item) => !(item.renderer === renderer && item.run === run)
  )
  data.coldStarts.push(entry)
  data.coldStarts.sort((left, right) => left.launchOrder - right.launchOrder)
  writeData(path, data)
  if (args.csv) writeCsv(args.csv, data)
}

function recordScroll(args) {
  const path = required(args, 'input')
  const renderer = required(args, 'renderer')
  if (!RENDERERS.includes(renderer))
    throw new Error('--renderer 必须是 web/native')
  const data = readData(path)
  const entry = {
    renderer,
    durationSeconds: Number(args.duration ?? 0),
    peakResidentMb: args.peakResidentMb,
    cachePeakPages: args.cachePeakPages,
    cachePeakPreviewCount: args.cachePeakPreviewCount,
    cachePeakTextureBytes: args.cachePeakTextureBytes,
    temporaryPreviewFilesAfterClose: args.temporaryPreviewFilesAfterClose,
    pdfjsPageRenderCalls: args.pdfjsPageRenderCalls,
    pdfjsRenderCallsPerMinute: args.pdfjsRenderCallsPerMinute,
    continuousMemoryGrowth: args.continuousMemoryGrowth,
    crashed: args.crashed,
    notes: args.notes ?? ''
  }
  data.scrollRuns = data.scrollRuns.filter((item) => item.renderer !== renderer)
  data.scrollRuns.push(entry)
  writeData(path, data)
  if (args.csv) writeCsv(args.csv, data)
}

function median(values) {
  const sorted = [...values].sort((left, right) => left - right)
  return sorted[Math.floor(sorted.length / 2)]
}

function number(value) {
  if (typeof value === 'number') return value
  if (typeof value === 'string' && value.trim() !== '') return Number(value)
  return NaN
}

function positive(value) {
  const result = number(value)
  return Number.isFinite(result) && result > 0
}

function validFrameTimes(run) {
  const start = number(run.processStartMs)
  const end = number(run.firstPdfFrameMs)
  const elapsed = number(run.firstVisibleMs)
  return (
    Number.isFinite(start) &&
    start >= 0 &&
    Number.isFinite(end) &&
    end > start &&
    Math.abs(end - start - elapsed) < 0.001
  )
}

function booleanField(value) {
  if (value === true || value === 'true') return true
  if (value === false || value === 'false') return false
  return undefined
}

function reportHundredths(value) {
  return Math.round(value * REPORT_SCALE)
}

function improvesByAtLeastTwentyPercent(web, native) {
  const baseline = reportHundredths(web)
  const candidate = reportHundredths(native)
  return (
    baseline > 0 &&
    Number.isSafeInteger(baseline) &&
    Number.isSafeInteger(candidate) &&
    BigInt(candidate) * 5n <= BigInt(baseline) * 4n
  )
}

function validateMetadata(data, errors) {
  const missingMetadata = [
    'deviceModel',
    'iosVersion',
    'fileSha256',
    'buildConfiguration',
    'commit'
  ].filter(
    (key) =>
      typeof data.metadata?.[key] !== 'string' || !data.metadata[key].trim()
  )
  if (missingMetadata.length)
    errors.push(`同条件元数据缺失：${missingMetadata.join(', ')}`)
  if (data.metadata?.buildConfiguration !== 'Release')
    errors.push('buildConfiguration 必须是 Release')
}

function validateCold(runs, renderer, errors) {
  const order = runs.map((run) => number(run.run)).sort((a, b) => a - b)
  if (order.join(',') !== '1,2,3,4,5')
    errors.push(`${renderer} 需要各一条冷开 run 1–5`)
  if (runs.some((run) => !positive(run.firstVisibleMs)))
    errors.push(`${renderer} 首屏耗时 firstVisibleMs 必须为有限正数`)
  if (runs.some((run) => !validFrameTimes(run)))
    errors.push(
      `${renderer} 首屏耗时必须对应同条设备时间线的进程启动和 PDF 可见帧`
    )
  if (runs.some((run) => booleanField(run.crashed) === true))
    errors.push(`${renderer} 冷开记录含崩溃`)
}

function validateScrollRate(scroll, renderer, errors) {
  const rate = number(scroll.pdfjsRenderCallsPerMinute)
  if (!Number.isFinite(rate) || rate < 0) {
    errors.push(`${renderer} 缺少有效的 pdfjsRenderCallsPerMinute`)
    return
  }
  const calls = number(scroll.pdfjsPageRenderCalls)
  const seconds = number(scroll.durationSeconds)
  if (
    !Number.isSafeInteger(calls) ||
    calls < 0 ||
    !Number.isFinite(seconds) ||
    seconds < 60
  )
    return
  const expected = reportHundredths((calls * 60) / seconds)
  if (reportHundredths(rate) !== expected)
    errors.push(
      `${renderer} pdfjsRenderCallsPerMinute 与滚动时长及 render 调用数不一致（应为 ${expected / REPORT_SCALE}）`
    )
}

function validateScroll(scrollRuns, renderer, errors) {
  if (scrollRuns.length !== 1) {
    errors.push(`${renderer} 需要一条滚动记录`)
    return
  }
  const [scroll] = scrollRuns
  if (!positive(scroll.durationSeconds) || number(scroll.durationSeconds) < 60)
    errors.push(`${renderer} 滚动时长 durationSeconds 必须为有限数且至少 60 秒`)
  if (!positive(scroll.peakResidentMb))
    errors.push(`${renderer} 峰值内存 peakResidentMb 必须为有限正数`)
  const invalidCounts = SCROLL_COUNTS.filter((key) => {
    const count = number(scroll[key])
    return !Number.isSafeInteger(count) || count < 0
  })
  if (invalidCounts.length)
    errors.push(
      `${renderer} 滚动计数字段缺失或无效：${invalidCounts.join(', ')}`
    )
  validateScrollRate(scroll, renderer, errors)
  const growth = booleanField(scroll.continuousMemoryGrowth)
  if (growth === undefined) errors.push(`${renderer} 缺少持续内存增长记录`)
  else if (growth) errors.push(`${renderer} 滚动记录显示持续内存增长`)
  if (booleanField(scroll.crashed) !== false)
    errors.push(`${renderer} 滚动记录含崩溃或缺少崩溃记录`)
}

function validateThresholds([web, native], errors) {
  const webMedian = median(web.cold.map((run) => number(run.firstVisibleMs)))
  const nativeMedian = median(
    native.cold.map((run) => number(run.firstVisibleMs))
  )
  if (nativeMedian > webMedian)
    errors.push(
      `首屏门槛失败：native 中位数 ${nativeMedian}ms > web ${webMedian}ms`
    )
  const webPeak = number(web.scroll[0].peakResidentMb)
  const nativePeak = number(native.scroll[0].peakResidentMb)
  if (nativePeak > webPeak)
    errors.push(`峰值内存门槛失败：native ${nativePeak}MB > web ${webPeak}MB`)
  if (
    !improvesByAtLeastTwentyPercent(webMedian, nativeMedian) &&
    !improvesByAtLeastTwentyPercent(webPeak, nativePeak)
  )
    errors.push('改善门槛失败：首屏和峰值内存均未改善至少 20%')
}

function groupRuns(runs, renderer, errors, field) {
  if (
    !Array.isArray(runs) ||
    runs.some((run) => !RENDERERS.includes(run?.renderer))
  ) {
    errors.push(`数据表 ${field} 需要 web/native 记录数组`)
    return []
  }
  return runs.filter((run) => run.renderer === renderer)
}

function validate(args) {
  const data = readData(required(args, 'input'))
  const errors = []
  validateMetadata(data ?? {}, errors)
  const groups = RENDERERS.map((renderer) => {
    const cold = groupRuns(data?.coldStarts, renderer, errors, 'coldStarts')
    const scroll = groupRuns(data?.scrollRuns, renderer, errors, 'scrollRuns')
    validateCold(cold, renderer, errors)
    validateScroll(scroll, renderer, errors)
    return { cold, scroll }
  })
  if (errors.length === 0) validateThresholds(groups, errors)
  if (errors.length) {
    console.error(errors.join('\n'))
    process.exitCode = 1
    return
  }
  console.log('S14 数据完整，非回归与至少一项 20% 改善门槛通过')
}

const [command = 'plan', ...rest] = process.argv.slice(2)
const args = parseArgs(rest)
try {
  if (command === 'plan') printPlan()
  else if (command === 'init') {
    const output = required(args, 'output')
    const data = emptyData(args)
    writeData(output, data)
    if (args.csv) writeCsv(args.csv, data)
  } else if (command === 'record-cold') recordCold(args)
  else if (command === 'record-scroll') recordScroll(args)
  else if (command === 'validate') validate(args)
  else throw new Error(`未知命令：${command}`)
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 2
}
