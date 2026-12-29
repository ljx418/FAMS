// R6a B+ S+E+G1: 152 MiB base, 11 MiB for handoff and UI, 4 MiB for the revised report, 2 MiB for continuation receipts.
// 4 MiB for regression, 6 MiB for split-volume handoffs, 9 MiB for the final traces. See regression/MATRIX.md#budget188.
// 5 MiB for paired navigation and deployment traces. See regression/MATRIX.md#budget193.
// 1 MiB for the final viewport check and the subsequent UI build on that same allocation.
// 22 MiB for the new same-candidate series. See regression/MATRIX.md#budget216.
// 只对 bplus-check.sh 驱动的 source-100..999（含 107 --verify）生效；其它调用保留原上限。
// 本模块不接收任何调用方传入的限额，只有 BPLUS_LIMIT_KIB 这一个上限常量。
import assert from 'node:assert/strict'

export const BPLUS_DRIVER = 'bplus-check.sh'
export const BPLUS_TOTAL_KIB = 152 * 1024 + 11 * 1024 + 4 * 1024 + 2 * 1024 + 4 * 1024 + 6 * 1024 + 9 * 1024 + 5 * 1024 + 1024 + 22 * 1024
export const BPLUS_RESERVE_KIB = 6072
export const BPLUS_LIMIT_KIB = BPLUS_TOTAL_KIB - BPLUS_RESERVE_KIB

export function bplusFullCharge(batch, driver) {
  assert(arguments.length <= 2, 'bplusFullCharge takes no caller limit')
  assert(typeof batch === 'string' && typeof driver === 'string')
  return driver === BPLUS_DRIVER && /^source-[1-9]\d{2}$/.test(batch)
}
