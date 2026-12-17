// 包 B · 浏览器/切换分区预算与首次风险退出判定（纯函数，无 I/O、无环境依赖）
export const MIB = 1024 * 1024
export const EXIT_FIRST_RISK = 70
export const CAP_TMP_DISK_BYTES = 224 * MIB
export const APPROVED_CAP_TMP_DISK_BYTES = 272 * MIB
export const APPROVED_PARTITION = { install: 176 * MIB, profile: 96 * MIB }

function positive(name, value) {
  if (!Number.isSafeInteger(value) || value <= 0) throw new TypeError(name + ' 必须为正整数字节')
  return value
}

// 分区方案：两个独立配额，总量对照原临时盘上限
export function planPartition({ install, profile, cap = CAP_TMP_DISK_BYTES }) {
  positive('install', install)
  positive('profile', profile)
  positive('cap', cap)
  const total = install + profile
  return { install, profile, total, cap, withinCap: total <= cap, overBy: Math.max(0, total - cap) }
}

// 守卫带：取绝对下限与比例下限的较大者
export function guardBand(size, floor, ratio = 0.25) {
  positive('size', size)
  if (!Number.isSafeInteger(floor) || floor < 0) throw new TypeError('floor 必须为非负整数字节')
  if (typeof ratio !== 'number' || !(ratio > 0 && ratio <= 1)) throw new TypeError('ratio 必须在 (0,1]')
  return Math.max(floor, Math.floor(size * ratio))
}

// 运行期采样判定：任一维度低于守卫带即首次风险退出
export function evaluateSample(sample, limits) {
  const reasons = []
  const { install, profile, rss } = sample
  const { installFloor, profileFloor, rssCeil, ratio = 0.25 } = limits
  if (install) {
    const band = guardBand(install.size, installFloor, ratio)
    if (install.free < band) reasons.push('install 空闲 ' + install.free + ' 低于守卫带 ' + band)
  }
  if (profile) {
    const band = guardBand(profile.size, profileFloor, ratio)
    if (profile.free < band) reasons.push('profile 空闲 ' + profile.free + ' 低于守卫带 ' + band)
  }
  if (typeof rss === 'number' && typeof rssCeil === 'number' && rss > rssCeil) {
    reasons.push('RSS ' + rss + ' 超过上限 ' + rssCeil)
  }
  return { ok: reasons.length === 0, exitCode: reasons.length ? EXIT_FIRST_RISK : 0, reasons }
}

// 越界演示子进程（b-guard-exit.mjs）的固定写入位置与硬限额。
// 每次隔离运行都会新建 /work/profile 临时盘，因此该固定路径天然就是“本次运行”的 guard 子目录；
// 不接受任何外部路径、符号链接、非空目录或与安装区同设备的目录。
export const INSTALL_ROOT = '/tmp'
export const GUARD_ROOT = '/work/profile'
export const GUARD_DIR = '/work/profile/guard-exit'
export const SHM_ROOT = '/dev/shm'
export const GUARD_MAX_WRITE_BYTES = APPROVED_PARTITION.profile
export const GUARD_MAX_FILES = APPROVED_PARTITION.profile / MIB
export const EXIT_GUARD_USAGE = 64
export const EXIT_GUARD_REJECT = 65
export const EXIT_GUARD_NOT_TRIPPED = 71

// 总控裁决后的分区方案：176+96=272 MiB，仅计入原 4GiB cgroup 总限内
export function approvedPlan() {
  return planPartition({ ...APPROVED_PARTITION, cap: APPROVED_CAP_TMP_DISK_BYTES })
}

// 由实测峰值推导最小配额（含余量）
export function minimumSize(peakBytes, margin = 0.15) {
  positive('peakBytes', peakBytes)
  if (typeof margin !== 'number' || !(margin >= 0 && margin < 1)) throw new TypeError('margin 必须在 [0,1)')
  return Math.ceil(peakBytes * (1 + margin))
}
