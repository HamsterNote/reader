#!/usr/bin/env node

import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const CSV_COLUMNS = [
  'renderer',
  'run',
  'launchOrder',
  'firstVisibleMs',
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

function rows(data) {
  return data.coldStarts.map((run) =>
    CSV_COLUMNS.map((column) => csvCell(run[column])).join(',')
  )
}

function writeCsv(path, data) {
  writeFileSync(
    resolve(path),
    `${CSV_COLUMNS.join(',')}\n${rows(data).join('\n')}\n`
  )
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
    !['web', 'native'].includes(renderer) ||
    !Number.isInteger(run) ||
    run < 1 ||
    run > 5
  )
    throw new Error('--renderer 必须是 web/native，--run 必须是 1 到 5')
  const data = readData(path)
  const entry = { renderer, run, launchOrder: Number(args.order ?? 0) }
  for (const column of CSV_COLUMNS.slice(3, -1)) {
    if (args[column] !== undefined) entry[column] = args[column]
  }
  entry.notes = args.notes ?? ''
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
  if (!['web', 'native'].includes(renderer))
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

function validateMetadata(data, errors) {
  const missingMetadata = [
    'deviceModel',
    'iosVersion',
    'fileSha256',
    'buildConfiguration',
    'commit'
  ].filter((key) => !data.metadata[key])
  if (missingMetadata.length)
    errors.push(`同条件元数据缺失：${missingMetadata.join(', ')}`)
  if (data.metadata.buildConfiguration !== 'Release')
    errors.push('buildConfiguration 必须是 Release')
}

function validateRendererData(data, renderer, errors) {
  const runs = data.coldStarts.filter((item) => item.renderer === renderer)
  if (runs.length !== 5)
    errors.push(`${renderer} 需要 5 次 cold，当前 ${runs.length} 次`)
  if (
    runs.some(
      (item) =>
        typeof Number(item.firstVisibleMs) !== 'number' ||
        !Number.isFinite(Number(item.firstVisibleMs))
    )
  )
    errors.push(`${renderer} cold 数据缺少 firstVisibleMs`)
  const scroll = data.scrollRuns.find((item) => item.renderer === renderer)
  if (!scroll || Number(scroll.durationSeconds) < 60)
    errors.push(`${renderer} 需要至少 60 秒滚动数据`)
}

function validateThresholds(data, errors) {
  const valuesFor = (renderer) =>
    data.coldStarts
      .filter((item) => item.renderer === renderer)
      .map((item) => Number(item.firstVisibleMs))
  const web = valuesFor('web')
  const native = valuesFor('native')
  if (web.length === 5 && native.length === 5) {
    const webMedian = median(web)
    const nativeMedian = median(native)
    if (nativeMedian > webMedian)
      errors.push(
        `首屏门槛失败：native 中位数 ${nativeMedian}ms > web ${webMedian}ms`
      )
  }
  const webScroll = data.scrollRuns.find((item) => item.renderer === 'web')
  const nativeScroll = data.scrollRuns.find(
    (item) => item.renderer === 'native'
  )
  if (!webScroll || !nativeScroll) return
  const webPeak = Number(webScroll.peakResidentMb)
  const nativePeak = Number(nativeScroll.peakResidentMb)
  if (!Number.isFinite(webPeak) || !Number.isFinite(nativePeak)) return
  if (nativePeak > webPeak)
    errors.push(`峰值内存门槛失败：native ${nativePeak}MB > web ${webPeak}MB`)
  const timeImprovement = (median(web) - median(native)) / median(web)
  const memoryImprovement = (webPeak - nativePeak) / webPeak
  if (timeImprovement < 0.2 && memoryImprovement < 0.2)
    errors.push('改善门槛失败：首屏和峰值内存均未改善至少 20%')
}

function validate(args) {
  const data = readData(required(args, 'input'))
  const errors = []
  validateMetadata(data, errors)
  for (const renderer of ['web', 'native']) {
    validateRendererData(data, renderer, errors)
  }
  validateThresholds(data, errors)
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
