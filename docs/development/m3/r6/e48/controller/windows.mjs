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
const isRun = value => value !== null && typeof value === 'object' && !Array.isArray(value)
function validateBinding(binding) {
  for (const key of ['ledger','config','inputs','controller','clients','installation','environment']) digest(binding[key])
  assert.equal(binding.volume, 'isolated-deployment-equivalent', 'VOLUME_CLASS')
}

// Every run, normal or failed, must show a known outcome and no external effect.
// A normal run may still write internally; that is not a rollback requirement.
function outcome(run) {
  assert(run.outcome === 'no-write' || run.outcome === 'committed', 'UNKNOWN_OUTCOME')
  assert(run.externalEffects === 0, 'EXTERNAL_EFFECT')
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

// One shared review: two calibrated paths, then a contiguous prefix of the series.
// This only checks consistency/timing of independently collected receipts.
// It cannot attest to evidence contents, launch a switch, or authorize release.
function review(input, expectedBinding, complete) {
  validateBinding(expectedBinding)
  assert(isRun(input), 'MALFORMED_INPUT')
  const { calibration, runs } = input
  assert(Array.isArray(calibration) && calibration.length >= 2, 'UNCALIBRATED')
  assert(Array.isArray(runs), 'INCOMPLETE_SERIES')
  if (complete) assert(runs.length === sequence.length, 'INCOMPLETE_SERIES')
  else assert(runs.length <= sequence.length, 'EXTRA_RUNS')
  const seen = new Set()
  let previousEnd = -1
  function take(run) {
    assert(isRun(run), 'MALFORMED_RUN')
    assert.deepEqual(run.binding, expectedBinding, 'MIXED_BUILD')
    for (const key of ['receipt','syntheticLedger']) {
      digest(run[key])
      assert(!seen.has(run[key]), 'DUPLICATE_RUN')
      seen.add(run[key])
    }
    outcome(run)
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
  for (let i = 0; i < runs.length; i += 1) {
    const run = runs[i]
    assert(isRun(run), 'GAP_IN_SERIES')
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
  return { initial, windows, timings }
}

export function evaluate(input, expectedBinding) {
  const { initial, windows, timings } = review(input, expectedBinding, true)
  return { scope:'timing-only', initial, windows, timings }
}

// Pre-stop rejection only. The target is independently reviewed and held by
// the operator, never inferred from the synthetic ledger or a healthy port.
export function evaluateField(input, expectedBinding, target) {
  const { windows, timings } = evaluate(input, expectedBinding)
  const latest = windows.at(-1)
  assert(isRun(target), 'FIELD_PROFILE_REQUIRED')
  assert.deepEqual(target.binding, expectedBinding, 'FIELD_BINDING')
  digest(target.proof)
  const dimensions = ['ledgerBytes','backupCount','backupBytes']
  for (const key of dimensions)
    assert(Number.isSafeInteger(target[key]) && target[key] > 0, 'FIELD_SIZE:' + key)
  // openMs includes the target's closed read, cold start and normal probe
  // through a scheduled, matching backup. Both serial intervals count.
  assert(positive(target.closedPairMs) && positive(target.openMs), 'FIELD_CLOCK')
  const minimumMs = target.closedPairMs + target.openMs
  assert(minimumMs <= latest.cutoffMs, 'FIELD_PREFIX_OVER_BUDGET')
  const tails = { N:[], R:[] }
  const prefixes = []
  for (const run of [...input.calibration, ...input.runs]) {
    const load = run.workload
    assert(load?.mode === 'windows' && load.backupScheduled === true, 'FIELD_WORKLOAD')
    for (const key of dimensions)
      assert(Number.isSafeInteger(load[key]) && load[key] >= target[key], 'FIELD_UNDERSIZED:' + key)
    const committed = run.recovered === 'R'
    const recoveryPair = committed ? load.returnPairMs : 0
    if (committed) assert(positive(recoveryPair) && positive(load.candidateOpenMs) &&
      load.candidateOpenMs <= run.decisionAt - run.handoffAt, 'FIELD_COMMITTED')
    assert(positive(load.closedPairMs) && load.closedPairMs <= run.handoffAt - run.releasedAt &&
      positive(load.openMs) && load.openMs + recoveryPair <=
        Math.min(run.positionReadyAt,run.volatilityReadyAt) - (run.decisionAt ?? run.handoffAt),
      'FIELD_TIME_RANGE')
    // A warm laboratory result must not buy time for a slower deployment.
    const pairDelta = Math.max(0, target.closedPairMs - load.closedPairMs)
    const openDelta = Math.max(0, target.openMs - load.openMs)
    const firstOpen = committed ? Math.max(0, target.openMs - load.candidateOpenMs) :
      run.recovered === 'C' ? openDelta : 0
    prefixes.push((run.decisionAt ?? run.t1) - run.t0 + pairDelta + firstOpen)
    if (run.recovered !== 'C') {
      const repeat = committed ? Math.max(0, target.closedPairMs - recoveryPair) : 0
      tails[run.recovered].push(run.t1 - run.decisionAt + repeat + openDelta)
    }
  }
  const { cutoffMs, slowestMs } = abortWindow(tails.N, tails.R)
  assert(prefixes.every(ms => ms <= cutoffMs), 'FIELD_MISSED_CUTOFF')
  return { scope:'field-budget-only', minimumMs, cutoffMs, slowestMs, prefixes, timings }
}

// Explanatory progress over a contiguous prefix (0..6 runs) after two calibrated
// paths. It revalidates from the first run, never fills a future run, and returns
// no authorization, no go-live and no production pass.
export function evaluateProgress(input, expectedBinding) {
  const { initial, windows, timings } = review(input, expectedBinding, false)
  const latest = windows.length ? windows[windows.length - 1] : initial
  return {
    scope:'progress-timing-only',
    completed: timings.length,
    next: timings.length < sequence.length ? sequence[timings.length] : null,
    slowestMs: latest.slowestMs,
    cutoffMs: latest.cutoffMs,
    timings,
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const progress = process.argv[2] === '--progress'
  const field = process.argv[2] === '--field'
  assert.equal(process.argv.length, field ? 6 : progress ? 5 : 4,
    'node windows.mjs [--progress | --field target.json] reviewed-binding.json receipts.json')
  const read = file => JSON.parse(readFileSync(file, 'utf8'))
  const out = field ? evaluateField(read(process.argv[5]), read(process.argv[4]), read(process.argv[3])) : progress
    ? evaluateProgress(read(process.argv[4]), read(process.argv[3]))
    : evaluate(read(process.argv[3]), read(process.argv[2]))
  console.log(JSON.stringify(out, null, 2))
}
