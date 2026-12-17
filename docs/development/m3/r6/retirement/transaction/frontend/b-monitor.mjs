// 包 B · 独立监控：两个临时盘分区 + 真实浏览器进程 + 转储新事件；首次风险即以退出码 70 退出
// 判定依据只有三类：statfs（临时盘空闲）、/proc 中真实浏览器进程（按可执行文件判定）的 VmRSS、
// 以及新出现的 *.dmp。Node 自身 RSS 只作观察记录，不参与判定；守卫是尽力而为，不能保证零崩溃。
import fs from 'node:fs'
import { statfsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { EXIT_FIRST_RISK, MIB, evaluateSample } from './b-partition.mjs'

// tmpfs 的 statfs f_type；0x01021997 是 v9fs（Windows 临时卷），不要混用
export const TMPFS_MAGIC = 0x01021994
export const V9FS_MAGIC = 0x01021997
export const DEFAULT_PATTERNS = ['chrome-headless-shell', 'headless_shell']
export const DEFAULT_INTERVAL_MS = 500
export const DEFAULT_DUMP_ROOTS = ['/work/profile']
// 守卫带默认值：install 12MiB、profile 8MiB（比例下限 0.05 取较大者）。
// 取值理由：install 的已知失败形态是 SQLITE_FULL（干净报错）；旧案例的陷阱发生在 profile 分区，
// 因此 profile 单独设带；两者都可用环境变量覆盖，守卫不保证零崩溃。
// rssCeil 判定的是 buildSample 里的 rss，即真实浏览器进程 VmRSS 之和（无浏览器进程时为空，不判定）。
export const DEFAULT_LIMITS = {
  installFloor: 12 * MIB,
  profileFloor: 8 * MIB,
  ratio: 0.05,
  rssCeil: 2048 * MIB,
}

// ---------- 纯函数（可单测） ----------
export function parseStatus(text) {
  const name = /^Name:\s*(.+)$/m.exec(text)?.[1].trim() ?? null
  const rss = /^VmRSS:\s*(\d+)\s*kB\s*$/m.exec(text)
  return { name, vmRssBytes: rss ? Number(rss[1]) * 1024 : 0 }
}

// 只按可执行文件路径或进程名（comm）精确/路径后缀匹配。
// 不做命令行子串匹配：隔离脚本的 bash 命令行里含 chrome 路径，会被误计为浏览器进程。
export function isBrowser({ name, exe }, patterns = DEFAULT_PATTERNS) {
  const hay = [exe ?? '', name ?? ''].filter(Boolean)
  return patterns.some((p) => hay.some((h) => h === p || h.endsWith('/' + p)))
}

export function aggregate(procs) {
  return {
    count: procs.length,
    rssBytes: procs.reduce((sum, p) => sum + p.vmRssBytes, 0),
    pids: procs.map((p) => p.pid),
    exes: [...new Set(procs.map((p) => p.exe).filter(Boolean))],
  }
}

// 浏览器进程不存在时 rss 置空：不得用 Node RSS 冒充浏览器内存
export function buildSample({ install, profile, browser }) {
  return { install, profile, rss: browser.count > 0 ? browser.rssBytes : null }
}

const browserEvidence = (s) => (s
  ? { t: s.t, count: s.browser.count, rssBytes: s.browser.rssBytes, pids: s.browser.pids, exes: s.browser.exes }
  : null)

export function summarize(samples) {
  if (samples.length === 0) {
    return {
      samples: 0, minInstallFree: null, minProfileFree: null, peakTmpfsUsedBytes: 0,
      peakBrowserRssBytes: 0, peakBrowserCount: 0, peakNodeRssBytes: 0,
      browserFirst: null, browserPeak: null, dumpsSeen: [], firstRisk: null,
    }
  }
  const withBrowser = samples.filter((s) => s.browser.count > 0)
  const dumps = new Set()
  for (const s of samples) for (const d of (s.dumps ?? [])) dumps.add(d)
  return {
    samples: samples.length,
    minInstallFree: Math.min(...samples.map((s) => s.install.free)),
    minProfileFree: Math.min(...samples.map((s) => s.profile.free)),
    // tmpfs 占用即内存占用，是本包最主要的内存来源；按采样最大值记录
    peakTmpfsUsedBytes: Math.max(...samples.map((s) => s.install.used + s.profile.used)),
    peakBrowserRssBytes: Math.max(...samples.map((s) => s.browser.rssBytes)),
    peakBrowserCount: Math.max(...samples.map((s) => s.browser.count)),
    peakNodeRssBytes: Math.max(...samples.map((s) => s.nodeRssBytes)),
    browserFirst: browserEvidence(withBrowser[0]),
    browserPeak: browserEvidence(withBrowser.reduce((best, s) => (!best || s.browser.rssBytes > best.browser.rssBytes ? s : best), null)),
    dumpsSeen: [...dumps],
    firstRisk: samples.find((s) => !s.verdict.ok) ?? null,
  }
}

export function buildReport(samples, meta) {
  return { kind: 'b-monitor', ...meta, summary: summarize(samples), samples }
}

// ---------- 采样（读文件系统） ----------
export function partitionView(path) {
  const s = statfsSync(path)
  const size = s.blocks * s.bsize
  const free = s.bavail * s.bsize
  return { path, type: s.type, size, free, used: size - free }
}

export function scanProcesses(patterns = DEFAULT_PATTERNS) {
  const out = []
  for (const entry of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(entry)) continue
    let status
    try { status = fs.readFileSync('/proc/' + entry + '/status', 'utf8') } catch { continue }
    const parsed = parseStatus(status)
    let exe = null
    try { exe = fs.readlinkSync('/proc/' + entry + '/exe') } catch { exe = null }
    if (!isBrowser({ name: parsed.name, exe }, patterns)) continue
    out.push({ pid: Number(entry), name: parsed.name, exe, vmRssBytes: parsed.vmRssBytes })
  }
  return out
}

// 只列目录名与文件名，不打开、不读取、不删除任何转储
export function listDumps(roots, io = fs, maxDepth = 6, maxEntries = 4000) {
  const found = []
  let entries = 0
  const walk = (dir, depth) => {
    if (depth > maxDepth || entries >= maxEntries) return
    let names
    try { names = io.readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const d of names) {
      if (entries++ >= maxEntries) return
      const p = dir + '/' + d.name
      if (d.isDirectory()) walk(p, depth + 1)
      else if (/\.dmp$/i.test(d.name)) found.push(p)
    }
  }
  for (const root of roots) walk(root, 0)
  return found
}

// ---------- 监控器 ----------
export function createMonitor(options = {}) {
  const {
    installPath = '/tmp',
    profilePath = '/work/profile',
    limits = DEFAULT_LIMITS,
    patterns = DEFAULT_PATTERNS,
    intervalMs = DEFAULT_INTERVAL_MS,
    armed = true,
    reportPath = null,
    exitOnFirstRisk = true,
    dumpRoots = DEFAULT_DUMP_ROOTS,
    io = fs,
  } = options
  const samples = []
  const meta = { installPath, profilePath, limits, patterns, intervalMs, armed, dumpRoots }
  const seenDumps = new Set(listDumps(dumpRoots, io))
  let timer = null
  let tripped = false

  function emit(record) {
    const report = buildReport(samples, meta)
    if (reportPath) { try { io.writeFileSync(reportPath, JSON.stringify(report)) } catch {} }
    console.error(JSON.stringify({
      bMonitor: 'first-risk', exitCode: EXIT_FIRST_RISK,
      reasons: record.verdict.reasons, summary: summarize(samples),
    }))
    if (exitOnFirstRisk) process.exit(EXIT_FIRST_RISK)
  }

  function sample() {
    const install = partitionView(installPath)
    const profile = partitionView(profilePath)
    const browser = aggregate(scanProcesses(patterns))
    const nodeRssBytes = process.memoryUsage().rss
    const base = evaluateSample(buildSample({ install, profile, browser }), limits)
    const newDumps = listDumps(dumpRoots, io).filter((p) => !seenDumps.has(p))
    for (const p of newDumps) seenDumps.add(p)
    const verdict = newDumps.length
      ? { ok: false, exitCode: EXIT_FIRST_RISK, reasons: [...base.reasons, ...newDumps.map((p) => '新转储事件 ' + p)] }
      : base
    const record = { t: Date.now(), install, profile, browser, nodeRssBytes, dumps: newDumps, verdict }
    samples.push(record)
    if (armed && !tripped && !verdict.ok) { tripped = true; emit(record) }
    return record
  }

  function start() {
    if (timer) return
    sample()
    timer = setInterval(sample, intervalMs)
    timer.unref?.()
  }
  function stop() { if (timer) { clearInterval(timer); timer = null } }
  function report() { return buildReport(samples, meta) }
  function writeReport(path = reportPath) {
    if (!path) return null
    io.writeFileSync(path, JSON.stringify(report()))
    return path
  }
  return { sample, start, stop, report, writeReport, samples, meta, get tripped() { return tripped } }
}

// 分区几何预检：两个分区都必须是独立 tmpfs，且容量与方案一致
export function assertPartition({
  installPath = '/tmp',
  profilePath = '/work/profile',
  expected = { install: 176 * MIB, profile: 96 * MIB },
  exact = true,
} = {}) {
  const install = partitionView(installPath)
  const profile = partitionView(profilePath)
  const problems = []
  for (const [name, view, want] of [['install', install, expected.install], ['profile', profile, expected.profile]]) {
    if (view.type !== TMPFS_MAGIC) problems.push(name + ' 不是 tmpfs（type=0x' + view.type.toString(16) + '）')
    if (exact ? view.size !== want : view.size < want) problems.push(name + ' 容量 ' + view.size + ' 与期望 ' + want + ' 不符')
  }
  if (fs.statSync(installPath).dev === fs.statSync(profilePath).dev) problems.push('两个分区不是独立挂载')
  if (problems.length) throw new Error('分区预检失败：' + problems.join('；'))
  return { install, profile }
}

// 单次同步守卫：不过即以 70 退出（用于启动浏览器前、启动预览服务前）
export function assertGuard(options = {}) {
  const monitor = createMonitor({ ...options, armed: true })
  return monitor.sample()
}

// 独立观察模式（只记录、不退出、不干预）：node b-monitor.mjs observe [秒]
if (process.argv[1] === fileURLToPath(import.meta.url) && process.argv[2] === 'observe') {
  const seconds = Number(process.argv[3] ?? 10)
  const monitor = createMonitor({ armed: false })
  monitor.start()
  await new Promise((resolve) => setTimeout(resolve, seconds * 1000))
  monitor.stop()
  console.log(JSON.stringify(monitor.report().summary, null, 2))
}
