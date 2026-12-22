// B3 applies only to the local Fastify matrix. The original gate and receipts stay immutable.
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { historyHot } from './history-hot.mjs'
import { installed84Receipt } from '../../release/candidate-review.mjs'
import { verify86 } from '../../release/installed84-receipt.mjs'

const v3 = '/alipay-comparison/runs/v3'
const exceptionLimit = n => Math.min(2, 2 * n)

// For a future run the caller must first verify the matching build, functionality and
// zero-write witnesses. This function scores timing only, never the release.
export function directHistoryTiming(bytes) {
  const { within: originalWithin, routes } = historyHot(bytes)
  const readings = routes.map(({ path, hotReadsPerTree, nMs, cMs, relativeGate, batches }) => {
    const originalLimitMs = 1.2 * nMs
    const eligible = path === v3 && relativeGate === 'BLOCK'
    const windowsWithin = eligible && batches.every(([n,c]) => c <= exceptionLimit(n))
    const exception = windowsWithin && cMs <= exceptionLimit(nMs)
    return {
      path, hotReadsPerTree, nMs, cMs, relativeGate, originalLimitMs,
      ...(eligible ? { exceptionLimitMs: exceptionLimit(nMs), windowsWithin } : {}),
      verdict: exception ? 'WITHIN_B3' : relativeGate,
    }
  })
  return { policy: 'R6-B3-20261222', originalWithin, readings,
    within: readings.every(row => row.verdict !== 'BLOCK') }
}

export function reviewB3(work) {
  const lines = installed84Receipt(work + '/e48/plan-a-integration')
  const original = verify86(lines)
  const begin = lines.indexOf('E48_PROBE_BEGIN 073')
  const end = lines.indexOf('E48_PROBE_END 073')
  assert(begin > 0 && end > begin)
  const timing = directHistoryTiming(Buffer.from(lines.slice(begin + 1, end).join('\n')))
  assert.equal(timing.originalWithin, !original.performanceBlocked)
  assert.deepEqual(timing.readings.map(({ path, cMs, nMs, relativeGate }) =>
    ({ path, ratio: cMs / nMs, relativeGate })), original.readings)
  return { scope: 'C84/86/073-direct-history-only', ...timing,
    oneClickRefused: original.oneClickRefused, releaseAccepted: false }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  assert.equal(process.argv.length, 3)
  const report = reviewB3(process.argv[2])
  console.log(JSON.stringify(report))
  if (!report.within) process.exitCode = 2
}
