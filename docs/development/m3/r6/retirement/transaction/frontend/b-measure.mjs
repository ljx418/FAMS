// 包 B · 无浏览器预检与合成压力（新分区 176+96 MiB；全程不启动任何浏览器）
// 运行形态：bash <隔离脚本> node --import tsx tests/retire19/frontend/b-measure.mjs 1 drain
// 产出：分区几何、两分区实际可用容量（负例：故意写满验证 ENOSPC 可捕获）、守卫带边界正反、
//       安装区 SQLite 下限占位仿真、真实子进程越界退出码 70 断言、全程浏览器进程数为 0 的证据。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { MIB, approvedPlan, guardBand, EXIT_FIRST_RISK, GUARD_DIR } from './b-partition.mjs'
import { createMonitor, partitionView, assertPartition, DEFAULT_LIMITS, TMPFS_MAGIC } from './b-monitor.mjs'

// 第 42 批证实的安装区 SQLite 字节下限（只用于占位仿真，不等于真实运行峰值）
export const SQLITE_FLOOR_BYTES = 135249920
const CHUNK = MIB
const FILL_LIMIT = 4 * 1024 * MIB

export function classifyWriteError(error) {
  return { code: error?.code ?? null, message: String(error?.message ?? '') }
}

// 独占创建并写满整块：按 writeSync 实际返回值累计，短写继续补写，零写视为错误。
// created=false 表示 open 失败（常见为 EEXIST）：调用方不得删除同名预存物。
export function writeChunk(file, chunk, io = fs) {
  let fd
  try { fd = io.openSync(file, 'wx') } catch (error) {
    return { created: false, bytes: 0, calls: 0, shortWrites: 0, error }
  }
  let bytes = 0
  let calls = 0
  let shortWrites = 0
  let failure = null
  try {
    while (bytes < chunk.length) {
      const want = chunk.length - bytes
      const n = io.writeSync(fd, chunk, bytes, want)
      calls++
      if (n === 0) {
        failure = Object.assign(new Error('writeSync 返回 0，判定为零写'), { code: 'EZEROWRITE' })
        break
      }
      if (n < want) shortWrites++
      bytes += n
    }
  } catch (error) { failure = error } finally { try { io.closeSync(fd) } catch {} }
  return { created: true, bytes, calls, shortWrites, error: failure }
}

function fillLoop(dir, prefix, shouldContinue, io) {
  const chunk = Buffer.alloc(CHUNK, 0x5a)
  const files = []
  let written = 0
  let shortWrites = 0
  let firstError = null
  for (let i = 0; shouldContinue(written, i); i++) {
    const file = dir + '/' + prefix + '-' + String(i).padStart(6, '0')
    const result = writeChunk(file, chunk, io)
    shortWrites += result.shortWrites
    if (result.error) {
      // 只清理本次独占创建的文件；open 失败（同名预存物）一律不碰
      if (result.created) { try { io.unlinkSync(file) } catch {} }
      firstError = { ...classifyWriteError(result.error), atBytes: written + result.bytes, created: result.created }
      break
    }
    files.push(file)
    written += result.bytes
  }
  return { written, files, shortWrites, firstError }
}

// 写到 ENOSPC 或达到上限
export function fill(dir, prefix, limitBytes, io = fs) {
  return fillLoop(dir, prefix, (written) => written < limitBytes, io)
}

// 写到条件成立为止（守卫带边界演示）
export function fillUntil(dir, prefix, predicate, io = fs) {
  return fillLoop(dir, prefix, (written, i) => i < FILL_LIMIT / CHUNK && !predicate(partitionView(dir)), io)
}

export function cleanup(files, io = fs) {
  for (const file of files) { try { io.unlinkSync(file) } catch {} }
}

async function main() {
  assert.deepEqual(process.argv.slice(2), ['1', 'drain'])
  assert.equal(process.env.R6_BROWSER, '1', '必须在浏览器隔离脚本内运行')
  assert.equal(process.env.R6_B_PARTITION, '1', '必须启用 B 分区模式')

  const plan = approvedPlan()
  const limits = DEFAULT_LIMITS
  const steps = []

  // P0 分区几何：两个独立 tmpfs，容量与裁决方案一致
  const geometry = assertPartition({ exact: true })
  const installBand = guardBand(geometry.install.size, limits.installFloor, limits.ratio)
  const profileBand = guardBand(geometry.profile.size, limits.profileFloor, limits.ratio)
  const shm = partitionView('/dev/shm')
  assert.equal(shm.type, TMPFS_MAGIC)
  assert.equal(fs.statSync('/dev/shm').dev, fs.statSync('/tmp').dev, '/dev/shm 必须仍在 install 分区上（不改 Chromium 参数）')
  steps.push({ step: 'geometry', install: geometry.install, profile: geometry.profile, plan, installBand, profileBand,
    devShm: { ...shm, sameDeviceAsInstall: true } })

  // 监控：预检全程只观察，不因自身压力而退出
  const monitor = createMonitor({ armed: false })
  monitor.start()
  const baseline = monitor.sample()

  const profileScratch = '/work/profile/b-measure'
  const installScratch = '/work/b-measure-install'
  fs.mkdirSync(profileScratch)
  fs.mkdirSync(installScratch)

  // P1 profile 实际可用容量（负例：故意写满，ENOSPC 必须是可捕获事件而非崩溃）
  const profileBefore = monitor.sample()
  const profileFill = fill(profileScratch, 'fill', FILL_LIMIT)
  const profileFull = monitor.sample()
  cleanup(profileFill.files)
  const profileAccounting = {
    sum: profileBefore.profile.used + profileFill.written,
    over: profileBefore.profile.used + profileFill.written - profileBefore.profile.size,
  }
  assert.equal(profileFill.firstError?.code, 'ENOSPC', 'profile 分区写满应产生 ENOSPC')
  assert.ok(profileAccounting.over <= 0, 'profile 容量账目不得超出配额')
  steps.push({ step: 'profile-capacity', size: profileBefore.profile.size, usedBefore: profileBefore.profile.used,
    written: profileFill.written, shortWrites: profileFill.shortWrites, firstError: profileFill.firstError,
    freeAtFull: profileFull.profile.free, accounting: profileAccounting })

  // P2 install 实际可用容量
  const installBefore = monitor.sample()
  const installFill = fill(installScratch, 'fill', FILL_LIMIT)
  const installFull = monitor.sample()
  cleanup(installFill.files)
  const installAccounting = {
    sum: installBefore.install.used + installFill.written,
    over: installBefore.install.used + installFill.written - installBefore.install.size,
  }
  assert.equal(installFill.firstError?.code, 'ENOSPC', 'install 分区写满应产生 ENOSPC')
  assert.ok(installAccounting.over <= 0, 'install 容量账目不得超出配额')
  steps.push({ step: 'install-capacity', size: installBefore.install.size, usedBefore: installBefore.install.used,
    written: installFill.written, shortWrites: installFill.shortWrites, firstError: installFill.firstError,
    freeAtFull: installFull.install.free, accounting: installAccounting })

  // P3 守卫带边界正反：带上方通过、带下方首次风险
  const above = fillUntil(profileScratch, 'edge', (v) => v.free <= profileBand + 2 * MIB)
  const aboveSample = monitor.sample()
  cleanup(above.files)
  const below = fillUntil(profileScratch, 'edge', (v) => v.free < profileBand)
  const belowSample = monitor.sample()
  cleanup(below.files)
  assert.equal(aboveSample.verdict.ok, true, '守卫带上方必须判定通过')
  assert.equal(belowSample.verdict.ok, false, '守卫带下方必须判定首次风险')
  assert.equal(belowSample.verdict.exitCode, EXIT_FIRST_RISK)
  steps.push({ step: 'guard-boundary', band: profileBand,
    above: { free: aboveSample.profile.free, verdict: aboveSample.verdict },
    below: { free: belowSample.profile.free, verdict: belowSample.verdict } })

  // P4 占位仿真：按安装区 SQLite 下限占位，只报告不判定
  const occupancyFile = installScratch + '/sqlite-floor'
  const fd = fs.openSync(occupancyFile, 'wx')
  try { fs.writeSync(fd, Buffer.alloc(SQLITE_FLOOR_BYTES, 0x41)) } finally { fs.closeSync(fd) }
  const occupied = monitor.sample()
  fs.unlinkSync(occupancyFile)
  steps.push({ step: 'sqlite-floor-occupancy', bytes: SQLITE_FLOOR_BYTES, freeAfter: occupied.install.free,
    installBand, withinBand: occupied.install.free >= installBand,
    note: '仅占位仿真，不等于真实运行峰值；真实峰值须由浏览器实跑测量' })

  // P5 真实子进程越界：子进程把 profile 写满后以 armed 监控采样，必须以退出码 70 退出
  // 固定本次 guard 子目录（/work/profile/guard-exit）；子进程只接受该路径，且要求目录已存在且为空
  const guardDir = GUARD_DIR
  fs.mkdirSync(guardDir)
  const child = spawnSync(process.execPath,
    [fileURLToPath(new URL('./b-guard-exit.mjs', import.meta.url)), guardDir],
    { encoding: 'utf8', timeout: 120000 })
  assert.equal(child.signal, null, '越界子进程不得被信号终止')
  assert.equal(child.status, EXIT_FIRST_RISK, '越界子进程必须以退出码 70 退出：' + (child.stderr || ''))
  assert.match(child.stderr ?? '', /"bMonitor":"first-risk"/, '子进程必须留下首次风险摘要')
  for (const name of fs.readdirSync(guardDir)) { try { fs.unlinkSync(guardDir + '/' + name) } catch {} }
  fs.rmdirSync(guardDir)
  steps.push({ step: 'guard-exit-child', status: child.status, signal: child.signal,
    stderr: (child.stderr ?? '').trim().slice(0, 600) })

  fs.rmdirSync(profileScratch)
  fs.rmdirSync(installScratch)
  const restored = monitor.sample()
  monitor.stop()
  assert.ok(restored.install.free >= baseline.install.free - 4 * MIB, 'install 清理后应恢复基线空闲')
  assert.ok(restored.profile.free >= baseline.profile.free - 4 * MIB, 'profile 清理后应恢复基线空闲')

  const summary = monitor.report().summary
  assert.equal(summary.peakBrowserCount, 0, '预检不得启动任何浏览器进程')
  assert.deepEqual(summary.dumpsSeen, [], '预检不得产生转储')
  console.log(JSON.stringify({ kind: 'b-measure', plan, limits, baseline, restored, steps, summary }, null, 2))
}

const isMain = (() => {
  try { return Boolean(process.argv[1]) && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url) } catch { return false }
})()
if (isMain) await main()
