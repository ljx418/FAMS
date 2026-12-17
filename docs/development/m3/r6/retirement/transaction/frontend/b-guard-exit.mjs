// 包 B · 真实子进程越界（加固版；独立可调用的压力写入入口）
// 用法：node b-guard-exit.mjs /work/profile/guard-exit
//
// 本脚本是**可独立调用**的写入入口，因此任何写入之前必须先通过全部只读校验；
// 校验失败即显式拒绝，且**不得产生任何文件效果**（不创建、不写、不删、不改名、不截断）。
//
//  1. 环境：两个分区必须是独立 tmpfs 且容量精确等于 176+96 MiB（assertPartition exact）；
//     /dev/shm 必须与安装区同设备。
//  2. 目录：参数必须**字面等于**固定路径 /work/profile/guard-exit（本次运行的固定 guard 子目录）；
//     逐级 lstat 不得是符号链接且必须是目录；规范真实路径必须等于该固定路径；
//     父目录规范路径必须等于 /work/profile；目录必须已存在且为空；
//     必须与 profile 分区同设备、且与安装区不同设备。
//  3. 写入严格限量：总量不超过 profile 配额（96 MiB），文件数不超过 96。
//
// 退出码：缺参数 64；路径或环境不合规 65；触发守卫 70；未触发 71（防假通过）。
// 只写自己独占创建的文件；不读取、不删除任何转储。
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { writeChunk } from './b-measure.mjs'
import { createMonitor, assertPartition } from './b-monitor.mjs'
import {
  MIB, EXIT_FIRST_RISK,
  INSTALL_ROOT, GUARD_ROOT, GUARD_DIR, SHM_ROOT,
  GUARD_MAX_WRITE_BYTES, GUARD_MAX_FILES,
  EXIT_GUARD_USAGE, EXIT_GUARD_REJECT, EXIT_GUARD_NOT_TRIPPED,
} from './b-partition.mjs'

// 只读校验：目录参数。任一不合规即拒绝，且调用方不得进入写入阶段。
export function validateGuardDir(dir, io = fs) {
  if (typeof dir !== 'string' || dir.length === 0) {
    return { ok: false, code: EXIT_GUARD_USAGE, problems: ['缺少目录参数；必须传入 ' + GUARD_DIR] }
  }
  // 外部路径在触碰文件系统之前就拒绝：不做任何 stat / realpath / readdir
  if (dir !== GUARD_DIR) {
    return { ok: false, code: EXIT_GUARD_REJECT, problems: ['只接受固定路径 ' + GUARD_DIR + '，拒绝外部路径 ' + dir] }
  }
  const problems = []
  for (const p of ['/work', GUARD_ROOT, GUARD_DIR]) {
    let st = null
    try { st = io.lstatSync(p) } catch { problems.push(p + ' 不存在或不可读'); continue }
    if (st.isSymbolicLink()) problems.push(p + ' 是符号链接')
    else if (!st.isDirectory()) problems.push(p + ' 不是目录')
  }
  let real = null
  let realParent = null
  try { real = io.realpathSync(GUARD_DIR) } catch { problems.push(GUARD_DIR + ' 无法解析规范真实路径') }
  try { realParent = io.realpathSync(GUARD_ROOT) } catch { problems.push(GUARD_ROOT + ' 无法解析规范真实路径') }
  if (real !== null && real !== GUARD_DIR) problems.push('规范真实路径 ' + real + ' 不等于 ' + GUARD_DIR)
  if (realParent !== null && realParent !== GUARD_ROOT) problems.push('父目录规范路径 ' + realParent + ' 不等于 ' + GUARD_ROOT)
  let names = null
  try { names = io.readdirSync(GUARD_DIR) } catch { problems.push(GUARD_DIR + ' 无法读取目录项') }
  if (names !== null && names.length > 0) problems.push('目录必须为空，实际有 ' + names.length + ' 项')
  let dev = null
  let profileDev = null
  let installDev = null
  try { dev = io.statSync(GUARD_DIR).dev } catch { problems.push(GUARD_DIR + ' 无法读取设备号') }
  try { profileDev = io.statSync(GUARD_ROOT).dev } catch { problems.push(GUARD_ROOT + ' 无法读取设备号') }
  try { installDev = io.statSync(INSTALL_ROOT).dev } catch { problems.push(INSTALL_ROOT + ' 无法读取设备号') }
  if (dev !== null && profileDev !== null && dev !== profileDev) problems.push('目录与 profile 分区不在同一设备')
  if (dev !== null && installDev !== null && dev === installDev) problems.push('目录与安装区在同一设备（未隔离）')
  return { ok: problems.length === 0, code: problems.length ? EXIT_GUARD_REJECT : 0, problems }
}

// 只读校验：分区几何与 /dev/shm 归属
export function validateEnvironment(io = fs, assertPartitionFn = assertPartition) {
  const problems = []
  let geometry = null
  try { geometry = assertPartitionFn({ exact: true }) } catch (error) {
    problems.push('分区预检失败：' + String(error?.message ?? error))
  }
  let shmDev = null
  let installDev = null
  try { shmDev = io.statSync(SHM_ROOT).dev } catch { problems.push(SHM_ROOT + ' 不可读') }
  try { installDev = io.statSync(INSTALL_ROOT).dev } catch { problems.push(INSTALL_ROOT + ' 不可读') }
  if (shmDev !== null && installDev !== null && shmDev !== installDev) {
    problems.push(SHM_ROOT + ' 与安装区不在同一设备')
  }
  return { ok: problems.length === 0, code: problems.length ? EXIT_GUARD_REJECT : 0, problems, geometry }
}

// 严格限量写入：只写自己独占创建的文件，总量与文件数都有硬上限
export function fillBounded(dir, io = fs) {
  const chunk = Buffer.alloc(MIB, 0x5a)
  let written = 0
  let files = 0
  let shortWrites = 0
  let firstError = null
  for (let i = 0; i < GUARD_MAX_FILES; i++) {
    if (written + MIB > GUARD_MAX_WRITE_BYTES) break
    const file = dir + '/guard-' + String(i).padStart(6, '0')
    const result = writeChunk(file, chunk, io)
    shortWrites += result.shortWrites
    if (result.error) {
      // 只清理本次独占创建的文件；open 失败（同名预存物）一律不碰
      if (result.created) { try { io.unlinkSync(file) } catch {} }
      firstError = { code: result.error.code ?? null, atBytes: written + result.bytes, created: result.created }
      break
    }
    files += 1
    written += result.bytes
  }
  return { written, files, shortWrites, firstError, limitBytes: GUARD_MAX_WRITE_BYTES, limitFiles: GUARD_MAX_FILES }
}

export function runGuard(dir, io = fs, deps = {}) {
  const { assertPartitionFn = assertPartition, createMonitorFn = createMonitor, log = console.error } = deps
  const dirCheck = validateGuardDir(dir, io)
  if (!dirCheck.ok) {
    log(JSON.stringify({ guardExit: 'rejected', stage: 'dir', code: dirCheck.code, problems: dirCheck.problems }))
    return dirCheck.code
  }
  const envCheck = validateEnvironment(io, assertPartitionFn)
  if (!envCheck.ok) {
    log(JSON.stringify({ guardExit: 'rejected', stage: 'env', code: envCheck.code, problems: envCheck.problems }))
    return envCheck.code
  }
  const fill = fillBounded(GUARD_DIR, io)
  log(JSON.stringify({ guardExit: 'filled', ...fill }))
  // armed 采样：越界即由监控打印首次风险摘要；退出码由本函数返回，便于测试注入
  const monitor = createMonitorFn({ profilePath: GUARD_ROOT, installPath: INSTALL_ROOT, armed: true, exitOnFirstRisk: false })
  const record = monitor.sample()
  if (monitor.tripped) return EXIT_FIRST_RISK
  log(JSON.stringify({ guardExit: 'NOT-TRIPPED', verdict: record?.verdict ?? null }))
  return EXIT_GUARD_NOT_TRIPPED
}

const isMain = (() => {
  try { return Boolean(process.argv[1]) && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url) } catch { return false }
})()
if (isMain) process.exit(runGuard(process.argv[2]))
