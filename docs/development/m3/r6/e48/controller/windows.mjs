import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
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

// Extra rows, not total rows. The shape digest covers the 16 width
// distributions measured on the same synthetic image before either DDL.
export const distributedBytes = 4780 * 1024 ** 2
export const distributedFixture = Object.freeze({
  kind:'wide-4k', indexes:'both', operations:1751, reviews:192, tasks:1664,
  ledger:'5aa56bd0a721d358f0eb6dccc22dfa4301c2164aea6b039bc4e689693537d4a4',
  widths:'e40fd36f8d39d11f3f92ad881911f0dd2c74e1845b456cf0705537e817c1294d',
})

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

function readPair(pair, total) {
  assert(Array.isArray(pair) && pair.length === 2 && positive(total) &&
    pair.every(t => positive(t) && t <= 45000) &&
    Math.abs(pair[0] + pair[1] - total) < 0.001, 'FIELD_CLOSED_PAIR')
  return pair
}

export const rehearsalLaunchMs = 60000
export const backupStartupMs = 180000
export const readbackMs = 30000

// Apply the same stage limits before declaring readiness and at receipt review.
export function checkOpening(timing, launchLimit = 120000) {
  assert(isRun(timing) && positive(launchLimit) && launchLimit <= 120000, 'FIELD_OPENING')
  const { closedMs, launchMs, schedulerMs, historyMs } = timing
  const { backupPolls = 0, initializingMs = 0 } = timing
  assert(Number.isSafeInteger(backupPolls) && backupPolls >= 0 &&
    (backupPolls === 0 ? initializingMs === 0 :
      positive(initializingMs) && initializingMs < schedulerMs &&
      initializingMs >= backupPolls * 990), 'FIELD_BACKUP_WAIT')
  const parts = [closedMs, launchMs, schedulerMs, historyMs]
  assert(parts.every(positive) && closedMs <= 45000 && launchMs <= launchLimit &&
    schedulerMs <= backupStartupMs && schedulerMs - initializingMs + historyMs <= readbackMs,
    'FIELD_PHASE_LIMIT')
  return parts
}

function opening(timing, total, launchLimit) {
  assert(positive(total), 'FIELD_OPENING')
  const parts = checkOpening(timing, launchLimit)
  const other = total - parts.reduce((sum, ms) => sum + ms, 0)
  assert(other >= -0.001, 'FIELD_OPEN_SPAN')
  // Only the observed initializing interval is outside the HTTP budget.
  // Keep its full cost in the timeline, even on the return to N or R.
  const wait = timing.initializingMs ?? 0
  parts[2] -= wait
  return [...parts, Math.max(0, other), wait]
}

// Do not offset a slow stage with savings on a different stage. Both serial
// readers and every launch (including the failed attempt) spend real time.
const extra = (floor, observed) => observed.reduce((ms, t, i) => ms + Math.max(0, floor[i] - t), 0)
function measure(floor, observed) {
  observed.forEach((t, i) => { floor[i] = Math.max(floor[i], t) })
  return observed
}

// The first DDL is serial: do not hide it inside either closed reader or
// allow a cheap index build to compensate for a slow integrity check.
function buildTimes(receipt, indexes) {
  if (indexes !== 'both') {
    assert(receipt === undefined, 'FIELD_INDEX_SCOPE')
    return []
  }
  assert(isRun(receipt) && receipt.action === 'create', 'FIELD_INDEX_BUILD')
  const { before, after, statements, ms, lockMs, commitMs, integrityMs, waitMs } = receipt
  digest(before?.hash)
  digest(after?.hash)
  assert(Number.isSafeInteger(before.version) && before.version >= 0 &&
    after.version === before.version + 2 && after.hash !== before.hash, 'FIELD_INDEX_SCHEMA')
  assert(Array.isArray(statements) && statements.length === 2 &&
    statements[0]?.name === 'Operation_updatedAt_idx' &&
    statements[1]?.name === 'DailyReviewRun_updatedAt_idx', 'FIELD_INDEX_DEFINITIONS')
  const costs = statements.map(s => s.ms)
  assert([...costs, ms, lockMs, commitMs, integrityMs].every(positive) &&
    Number.isFinite(waitMs) && waitMs >= 0 && receipt.integrity === 'ok' &&
    receipt.foreignKeyViolationCount === 0, 'FIELD_INDEX_CHECK')
  const overhead = lockMs - costs[0] - costs[1] - commitMs
  const other = ms - lockMs - integrityMs - waitMs
  assert(overhead >= -0.001 && other >= -0.001, 'FIELD_INDEX_SPAN')
  return [...costs, commitMs, Math.max(0,overhead), integrityMs, waitMs, Math.max(0,other)]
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
  // An equally large task-only image does not exercise the two wide
  // timestamp columns. Keep old small timing controls readable.
  const field = target.ledgerBytes >= 5006020608 || target.fixture !== undefined
  const distributed = target.fixture?.widths !== undefined || target.fixture?.ledger !== undefined
  if (field) {
    assert(['none','operation','both'].includes(target.fixture?.indexes), 'FIELD_INDEX_SCOPE')
    const expected = distributed ? distributedFixture : {
      kind:'wide-4k', indexes:target.fixture.indexes, operations:1537, reviews:192, tasks:1536,
    }
    assert.deepEqual(target.fixture, expected, 'FIELD_FIXTURE')
    assert(target.backupCount === 3, 'FIELD_BACKUPS')
  }
  // openMs includes the target's closed read, cold start and normal probe
  // through a scheduled, matching backup. Both serial intervals count.
  assert(positive(target.closedPairMs) && positive(target.openMs), 'FIELD_CLOCK')
  const build = buildTimes(target.indexBuild, target.fixture?.indexes)
  const minimumMs = target.closedPairMs + target.openMs + (target.indexBuild?.ms ?? 0)
  assert(minimumMs <= latest.cutoffMs, 'FIELD_PREFIX_OVER_BUDGET')
  const reads = readPair(target.readsMs, target.closedPairMs)
  const phases = opening(target.timing, target.openMs)
  assert(input.calibration.length === 2 && input.runs[5].recovered === 'R', 'FIELD_RECOVERY_PATHS')
  // Keep separate envelopes for each image and each releasing side. A late
  // sample can raise a stage cost for the very first calibration.
  const starts = { N:[...phases], C:[...phases], R:[...phases] }
  // A separately measured original image can raise the no-write return
  // floor. It never discounts any common cost or substitutes for a run.
  if (target.noWriteOpening !== undefined) {
    const baseline = target.noWriteOpening
    assert(isRun(baseline) && baseline.role === 'N', 'FIELD_ORIGINAL_OPENING')
    digest(baseline.proof)
    assert(baseline.proof !== target.proof, 'FIELD_ORIGINAL_PROOF')
    measure(starts.N, opening(baseline.timing, baseline.openMs))
  }
  const drains = { N:[...reads], C:[...reads] }
  const samples = [...input.calibration, ...input.runs].map(run => {
    const load = run.workload
    assert(load?.mode === 'windows' && load.backupScheduled === true, 'FIELD_WORKLOAD')
    for (const key of dimensions)
      assert(Number.isSafeInteger(load[key]) && load[key] >= target[key], 'FIELD_UNDERSIZED:' + key)
    if (field || load.ledgerBytes >= 5006020608) {
      assert(field, 'FIELD_FIXTURE_REQUIRED')
      assert.deepEqual(load.fixture, target.fixture, 'FIELD_FIXTURE')
      if (distributed) assert.equal(load.ledgerBytes, distributedBytes, 'FIELD_DISTRIBUTED_SIZE')
      assert(load.backupCount === 3 && load.backupBytes === 3 * load.ledgerBytes, 'FIELD_BACKUPS')
      assert(load.ledgerBytes === input.calibration[0].workload.ledgerBytes, 'FIELD_LOAD_DRIFT')
    }
    const indexTimes = measure(build, buildTimes(load.indexBuild, target.fixture?.indexes))
    if (indexTimes.length) {
      assert.deepEqual(load.indexBuild.before, input.calibration[0].workload.indexBuild.before, 'FIELD_INDEX_BASE')
      assert.deepEqual(load.indexBuild.after, input.calibration[0].workload.indexBuild.after, 'FIELD_INDEX_RESULT')
      assert(load.indexBuild.ms + load.closedPairMs <= run.handoffAt - run.releasedAt, 'FIELD_INDEX_WINDOW')
    }
    const committed = run.recovered === 'R'
    const recoveryPair = committed ? load.returnPairMs : 0
    if (committed) assert(positive(recoveryPair) && positive(load.candidateOpenMs) &&
      load.candidateOpenMs <= run.decisionAt - run.handoffAt, 'FIELD_COMMITTED')
    assert(positive(load.closedPairMs) && load.closedPairMs <= run.handoffAt - run.releasedAt &&
      positive(load.openMs) && load.openMs + recoveryPair <=
        Math.min(run.positionReadyAt,run.volatilityReadyAt) - (run.decisionAt ?? run.handoffAt),
      'FIELD_TIME_RANGE')
    const pair = measure(drains.N, readPair(load.readsMs, load.closedPairMs))
    const last = measure(starts[run.recovered], opening(load.timing, load.openMs, rehearsalLaunchMs))
    let first = last, repeat
    if (committed) {
      first = measure(starts.C, opening(load.candidateTiming, load.candidateOpenMs, rehearsalLaunchMs))
      repeat = measure(drains.C, readPair(load.returnReadsMs, recoveryPair))
    }
    if (run.recovered === 'N') {
      assert(positive(load.candidateClosedMs) && load.candidateClosedMs <= 45000 &&
        load.candidateClosedMs <= run.decisionAt - run.handoffAt, 'FIELD_FAILED_READ')
      // C stopped before spawn; only its closed read was attempted.
      first = measure(starts.C, [load.candidateClosedMs])
    }
    return { run, pair, first, last, repeat, indexTimes }
  })
  for (const [, , scheduler, history, , wait] of Object.values(starts)) {
    assert(scheduler + history <= readbackMs, 'FIELD_HTTP_BUDGET')
    assert(scheduler + wait <= backupStartupMs, 'FIELD_BACKUP_BUDGET')
  }
  const tails = { N:[], R:[] }
  const prefixes = []
  for (const { run, pair, first, last, repeat, indexTimes } of samples) {
    prefixes.push((run.decisionAt ?? run.t1) - run.t0 + extra(build, indexTimes)
      + extra(drains.N, pair) + extra(starts.C, first))
    if (run.recovered !== 'C') {
      tails[run.recovered].push(run.t1 - run.decisionAt + (repeat ? extra(drains.C, repeat) : 0)
        + extra(starts[run.recovered], last))
    }
  }
  const { cutoffMs, slowestMs } = abortWindow(tails.N, tails.R)
  assert(prefixes.every(ms => ms <= cutoffMs), 'FIELD_MISSED_CUTOFF')
  const recoveryMs = { N:Math.max(...tails.N), R:Math.max(...tails.R) }
  return { scope:'field-budget-only', minimumMs, cutoffMs, slowestMs, recoveryMs,
    headroomMs:cutoffMs - Math.max(...prefixes), prefixes, timings }
}

// The publisher holds its own reviewed receipt digest and live identity.
// No reusable "pass" token: check the fence synchronously, before the first
// restriction (including any lifecycle stop record), and charge it from t0.
export function beginFieldHandoff({ input, binding, target }, observe, restrict) {
  assert(isRun(input) && isRun(binding) && isRun(target), 'FIELD_RAW_INPUT')
  const { cutoffMs, slowestMs } = evaluateField(input, binding, target)
  const sealed = createHash('sha256').update(JSON.stringify([input, target])).digest('hex')
  const expected = structuredClone({ binding, sealed, ledgerBytes:target.ledgerBytes,
    backupCount:target.backupCount, backupBytes:target.backupBytes, held:true })
  assert.equal(typeof restrict, 'function', 'FIELD_RESTRICTION')
  assert.deepEqual(observe(), expected, 'FIELD_LIVE_DRIFT')
  const t0 = performance.now()
  return restrict(Object.freeze({ t0, decideBy:t0 + cutoffMs, recoverBy:t0 + 300000, slowestMs }))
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
