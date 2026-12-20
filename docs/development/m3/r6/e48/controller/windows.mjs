import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

// CONTINUITY §5. All values are elapsed milliseconds on the same monotonic clock.
export function abortWindow(noWrite, committed) {
  for (const group of [noWrite, committed]) {
    assert(Array.isArray(group) && group.length, 'UNCALIBRATED')
    for (const ms of group) assert(Number.isFinite(ms) && ms > 0, 'UNKNOWN_ROLLBACK')
  }
  const slowestMs = Math.max(...noWrite, ...committed)
  const cutoffMs = Math.min(120000, 300000 - slowestMs - 30000)
  assert(cutoffMs > 0, 'NO_WINDOW')
  return { slowestMs, cutoffMs }
}

export const sequence = Object.freeze([
  'idle', 'startup-failure', 'inflight', 'committed-lost-ack', 'warm-research-down', 'interrupted-revert',
])

const digest = value => assert(typeof value === 'string' && /^[a-f0-9]{64}$/.test(value), 'MISSING_DIGEST')
const positive = n => Number.isFinite(n) && n > 0
function validateBinding(binding) {
  for (const key of ['ledger','config','inputs','controller','clients','installation','environment']) digest(binding[key])
  assert.equal(binding.volume, 'isolated-deployment-equivalent', 'VOLUME_CLASS')
}

// Run only after verifying absence of writes or proving a known commit on the
// original ledger. An uncertain outcome has no automatic recovery target.
function target(run) {
  if (run.outcome === 'no-write' && run.externalEffects === 0) return 'N'
  if (run.outcome === 'committed' && run.externalEffects === 0 && run.continuedOnce === true) return 'R'
  assert.fail('UNKNOWN_EFFECT')
}

function duration(run) {
  const { t0, t1 } = run
  assert(Number.isFinite(t0) && t0 >= 0 && Number.isFinite(t1) && t1 > t0, 'INVALID_WINDOW')
  assert(positive(t1-t0) && run.elapsedOrigin === 'first-admission-stop', 'WRONG_ORIGIN')
  for (const k of ['drainedAt','releasedAt','handoffAt','positionReadyAt','volatilityReadyAt','verifiedAt'])
    assert(Number.isFinite(run[k]), 'MISSING_STEP:' + k)
  assert(t0 <= run.drainedAt && run.drainedAt <= run.releasedAt && run.releasedAt <= run.handoffAt,
    'HANDOFF_BEFORE_RELEASE')
  for (const at of [run.positionReadyAt,run.volatilityReadyAt])
    assert(run.handoffAt <= at && at <= run.verifiedAt && run.verifiedAt <= t1, 'UNVERIFIED_SERVICE')
  assert.equal(run.peakWriters, 1, 'WRITER_COUNT')
  assert.equal(run.newFailures, 0, 'ADDED_FAILURE')
  assert.equal(run.losses, 0, 'LOSS')
  assert.equal(run.replays, 0, 'REPLAY')
  assert.equal(run.error, null, 'INCOMPLETE_RECOVERY')
  for (const k of ['drain','controller','writer','boot','capabilities','business','release','resources']) digest(run.proof[k])
  return t1 - t0
}

function rollback(run) {
  assert.equal(run.recovered, target(run), 'WRONG_TARGET')
  assert(Number.isFinite(run.decisionAt) && run.decisionAt >= run.handoffAt
    && run.decisionAt < Math.min(run.positionReadyAt, run.volatilityReadyAt), 'INVALID_DECISION')
  assert.equal(run.recoveryLedger, run.syntheticLedger, 'DIFFERENT_LEDGER')
  digest(run.proof.failure)
  digest(run.proof.rollback)
  return run.t1 - run.decisionAt
}

// This only checks consistency/timing of independently collected receipts.
// It cannot attest to evidence contents, launch a switch, or authorize release.
export function evaluate(input, expectedBinding) {
  validateBinding(expectedBinding)
  const { calibration, runs } = input
  assert(Array.isArray(calibration) && calibration.length >= 2, 'UNCALIBRATED')
  assert(Array.isArray(runs) && runs.length === sequence.length, 'INCOMPLETE_SERIES')
  const seen = new Set()
  let previousEnd = -1
  function take(run) {
    assert.deepEqual(run.binding, expectedBinding, 'MIXED_BUILD')
    for (const key of ['receipt','syntheticLedger']) {
      digest(run[key])
      assert(!seen.has(run[key]), 'DUPLICATE_RUN')
      seen.add(run[key])
    }
    const total = duration(run)
    assert(run.t0 >= previousEnd, 'ORDER_OR_OVERLAP')
    previousEnd = run.t1
    return total
  }
  const paths = { N:[], R:[] }
  for (const run of calibration) {
    take(run)
    assert.equal(run.scenario,'calibration','NOT_CALIBRATION')
    const ms = rollback(run)
    paths[run.recovered].push(ms)
  }
  const initial = abortWindow(paths.N,paths.R)
  const windows = []
  const timings = []
  for (const [i, run] of runs.entries()) {
    assert.equal(run.seq, i+1, 'GAP_IN_SERIES')
    assert.equal(run.scenario, sequence[i], 'WRONG_SCENARIO')
    const totalMs = take(run)
    if (i % 2 === 0) {
      assert.equal(run.recovered, 'C', 'NORMAL_TARGET')
      assert.equal(run.decisionAt, null, 'UNEXPECTED_REVERT')
      timings.push({ seq:i+1, totalMs, requiredMs:totalMs })
    } else {
      const ms = rollback(run)
      if (i === 1) assert.equal(run.recovered, 'N', 'STARTUP_EFFECT')
      if (i === 3) assert.equal(run.recovered, 'R', 'COMMIT_NOT_PROVEN')
      if (i === 5) assert.equal(run.resumedSameBatch, true, 'REVERT_NOT_RESUMED')
      paths[run.recovered].push(ms)
      timings.push({ seq:i+1, totalMs, requiredMs:run.decisionAt-run.t0, rollbackMs:ms })
    }
    const window = abortWindow(paths.N,paths.R)
    windows.push(window)
    for (const sample of timings) {
      const limit = sample.rollbackMs === undefined ? 120000 : 300000
      assert(sample.totalMs <= limit, 'TOTAL_TIME:' + sample.seq)
      assert(sample.requiredMs <= window.cutoffMs, 'MISSED_CUTOFF:' + sample.seq)
    }
  }
  return { scope:'timing-only', initial, windows, timings }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  assert.equal(process.argv.length, 4, 'node windows.mjs reviewed-binding.json receipts.json')
  const read = file => JSON.parse(readFileSync(file, 'utf8'))
  console.log(JSON.stringify(evaluate(read(process.argv[3]),read(process.argv[2])), null, 2))
}
