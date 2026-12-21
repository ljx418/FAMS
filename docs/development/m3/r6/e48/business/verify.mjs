// Independent offline check of this exact diagnostic profile, not a release gate.
import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { read, sha } from '../integration/plan.mjs'
import { k11Identity } from '../release/identity.mjs'
import { q8 } from '../release/q8.mjs'

const contract = JSON.parse(read(fileURLToPath(new URL('../integration/contract.json', import.meta.url)),
  'f0c894ce0722918fe38534311ce19cfeaa97620fd5e30af7f00404e79f803e77'))
function checkChange(change, expected) {
  const entries = Object.entries(expected)
  const empty = entries.length === 0
  assert.equal(change.zeroWrite, empty)
  assert.equal(change.complete, true)
  assert.deepEqual(change.perTable, expected)
  assert.equal(change.total, entries.reduce((sum,[,delta])=>sum+delta,0))
  assert.equal(change.changedTables, entries.length)
  assert.equal(change.noChange, empty)
  assert.deepEqual(change.unreadable, [])
  for (const side of ['Before','After']) {
    assert.match(change['digest'+side], /^[0-9a-f]{64}$/)
    assert(Number.isSafeInteger(change['dataVersion'+side]))
  }
  for (const field of ['digest','dataVersion']) {
    assert.equal(change[field+'Read'], true)
    assert.equal(change[field+'Same'], empty)
    assert.equal(change[field+'Before'] === change[field+'After'], empty)
  }
}
function unchanged(change) {
  checkChange(change,{})
}
function matchSnapshot(change, side, snapshot) {
  assert.equal(change['digest'+side], snapshot.digest)
  assert.equal(change['dataVersion'+side], snapshot.dataVersion)
}
// Only the attached observation scenario: submission and worker completion differ.
function checkGrowth({before,after,change}, posts, projections) {
  for (const snapshot of [before,after]) {
    assert.equal(snapshot.dataVersionSource, 'pragma')
    assert.equal(snapshot.error, null)
    assert.deepEqual(snapshot.unreadable, [])
    assert(Object.values(snapshot.counts).every(v=>Number.isSafeInteger(v) && v >= 0))
  }
  assert.deepEqual(Object.keys(before.counts).sort(),Object.keys(after.counts).sort())
  const deltas = Object.entries(after.counts).map(([key,n])=>[key,n-before.counts[key]])
  const submitted = {DailyReviewRun:1,Operation:1}
  const settled = {...submitted,Advice:1,AdviceInputSnapshot:1,Alert:1,ProviderHealth:4}
  assert.deepEqual(Object.fromEntries(deltas.filter(([,n])=>n!==0)), settled)
  checkChange(posts[2].change,submitted)
  checkChange(change,settled)
  matchSnapshot(change,'Before',before)
  matchSnapshot(change,'After',after)
  for (const i of [0,1,2]) matchSnapshot(posts[i].change,'Before',before)
  for (const i of [3,4]) matchSnapshot(posts[i].change,'Before',after)
  matchSnapshot(projections,'Before',after)
}
function mismatch(result) {
  assert.equal(result.status, 403)
  assert.equal(result.code, 'ACCOUNT_MISMATCH')
  unchanged(result.change)
}
export const profiles = Object.freeze(['G6', 'Q8', 'Q8_MAPPING', 'Q8_STORAGE', 'K11', 'K11_STORAGE', 'K11_VOL_FIXED'])

export function verify(bytes, target = 'G6') {
  assert(profiles.includes(target), 'unknown evidence profile')
  const fixed = target === 'K11_VOL_FIXED'
  const storageOnly = target === 'Q8_STORAGE' || target === 'K11_STORAGE'
  const mapped = storageOnly || target === 'Q8_MAPPING'
  const tables = storageOnly ? 103 : 99
  const version = target.startsWith('K11') ? k11Identity() : target === 'G6' ? null : q8
  const rows = version ? { sha256: version.ledger, bytes: version.ledgerBytes } : contract.after.rows
  const backend = version ? { digest: version.C, bytes: version.bytes, files: version.files }
    : contract.layers.C
  const lines = bytes.toString().split('\n')
  function unique(prefix) {
    const found = lines.filter(line => line.startsWith(prefix))
    assert.equal(found.length, 1, prefix)
    return found[0].slice(prefix.length)
  }
  assert.equal(unique('E48_G6_LEDGER_INSTALLED '), rows.sha256)
  const layers = JSON.parse(unique('D47E_LAYERS '))
  assert.equal(layers.rollback, 0)
  assert.equal(layers.candidate, 1)
  for (const [actual,wanted] of [[layers.c,backend],[layers.n,contract.layers.N]]) {
    assert.equal(actual.links,0)
    for (const key of ['digest','bytes','files']) assert.equal(actual[key], wanted[key], key)
  }
  assert.equal(layers.frozenDigest, backend.digest)
  for (const role of ['N', 'C', 'R']) {
    const tag = '{"dir":"/tmp/root/work/' + role + '/frontend/dist"'
    const ui = JSON.parse(tag + unique(tag))
    assert.equal(ui.ok, true)
    assert.equal(ui.digest, role === 'C' ? contract.layers.frontendC : contract.layers.frontendN)
  }
  const envelope = fixed ? 'E48_VOL_DIAGNOSTIC ' : 'E48_PLAN_A_RECEIPT '
  assert.equal(lines.filter(line => /^E48_(VOL_DIAGNOSTIC|PLAN_A_RECEIPT) /.test(line)).length, 1)
  const receipt = JSON.parse(unique(envelope))
  // The reused driver names the experiment, not the build. The installed
  // ledger, backend and frontend above determine the actual candidate.
  const expectedPhase = storageOnly ? 'e48-q8-empty-plan-storage'
    : mapped ? 'e48-q8-observed-mapping' : 'e48-plan-a-attached'
  assert.equal(receipt.phase, expectedPhase)
  assert.deepEqual(receipt.planState, storageOnly ? { missing: true, initialized: true, empty: true } : undefined)
  assert.deepEqual(receipt.isolation.network.devices, ['lo'])
  assert.equal(receipt.isolation.network.defaultRoutes, 0)
  assert.equal(receipt.isolation.database.privateTmpfsDb, true)
  assert.equal(receipt.isolation.chroot.hostPathsAbsent, true)
  assert.equal(receipt.contractOk, true)
  assert.equal(receipt.V.established, false)
  assert.deepEqual(receipt.exitConclusion, { contractOk: true, allCellsNormal: true, stoppedEarly: false })
  const storage = receipt.storage
  assert.deepEqual(storage.before.problems, ['mutex'])
  assert.equal(storage.candidateInit, 'opened')
  assert.equal(storage.attachedAfterInit, 'host-opened')
  assert(storage.initClosed === true && storage.attachClosed === true && storage.after.ok === true)
  assert.equal(storage.after.layout, 'prisma')
  const ids = fixed ? ['bound-both'] : ['bound-both', 'bound-alipay-only', 'wrong-principal']
  const original = ['ADVICE_ACCOUNT_BINDING_UNPROVEN', 'strict_llm_unavailable']
  const first = storageOnly ? 'CURRENT_ADVICE_ACTIVE_PLAN_REQUIRED' : 'CURRENT_ADVICE_CONSUMER_NOT_READY'
  const blockers = mapped ? [first, 'strict_llm_unavailable'] : original
  assert.deepEqual(receipt.cells.map(cell => cell.id), ids)
  for (const cell of receipt.cells) {
    const { exit, history, alipay, evidence } = cell
    const primary = cell.id === ids[0]
    const expectedBlockers = primary ? blockers : original
    if (primary && mapped) {
      assert.equal(evidence.scope, 'record_facts')
      assert.equal(evidence.grants, 0)
      assert.equal(evidence.account, 'alipay')
      assert.equal(evidence.sourceRef, 'screenshot-capture:cap-alipay')
      assert.match(evidence.source, /^[a-f0-9]{64}$/)
      assert.match(evidence.declaration, /^[a-f0-9]{64}$/)
      assert.notEqual(evidence.source, evidence.declaration)
      for (const key of ['config', 'observation']) assert(cell.mounts[key].split(',').includes('ro'))
    } else assert.equal(evidence, mapped ? null : undefined)
    assert.equal(cell.contractOk, true)
    assert.equal(cell.boot.booted, true)
    assert.deepEqual(cell.attachedStorage, storage.after)
    assert.equal(exit.normal, true)
    assert.equal(exit.identityConfirmed, true)
    assert.equal(exit.forcedKill, false)
    assert.equal(exit.exitCode, 0)
    assert.equal(exit.procErrno, 'ENOENT')
    assert.equal(exit.portState, 'free')
    assert.equal(history.status, 200)
    assert.equal(history.reviewId, 'buy')
    assert.equal(history.reviewStatus, 'completed')
    assert.equal(history.userId, 'default')
    unchanged(history.change)
    assert.deepEqual(Object.keys(cell.localIdentityNegatives).sort(),
      ['accountHeader', 'bearerHeader', 'sessionCookie', 'wrongUserHeader'])
    for (const entry of Object.values(cell.localIdentityNegatives)) mismatch(entry)
    if (cell.id !== ids[0]) {
      mismatch(cell.tonghuashun.reconcile)
      mismatch(cell.tonghuashun.run)
    }
    if (cell.id === ids[2]) {
      for (const entry of [alipay.preflight, alipay.run, alipay.duplicate]) mismatch(entry)
      continue
    }
    assert.equal(alipay.preflight.status, 200)
    assert.equal(alipay.preflight.canRun, false)
    assert.deepEqual(alipay.preflight.blockers, expectedBlockers)
    unchanged(alipay.preflight.change)
    for (const entry of [alipay.run, alipay.duplicate]) {
      assert.equal(entry.status, 409)
      assert.equal(entry.started, false)
      assert.equal(entry.innerBlocked, 'blocked')
      assert.equal(entry.innerCanRun, false)
      assert.deepEqual(entry.innerBlockers, expectedBlockers)
      for (const field of ['businessId', 'operationId', 'innerBusinessId', 'innerOperationId']) assert.equal(entry[field], null)
      unchanged(entry.change)
    }
  }
  const { projections, observedPosts, independentReadback, tonghuashun, tableCounts, projectionReadChange } = receipt.cells[0]
  const flow = tonghuashun.flow
  assert.equal(flow.calls.length, 3)
  assert.deepEqual(observedPosts.map(call => call.status), [200, 200, 200, 200, 409])
  assert.deepEqual(observedPosts.map(call => call.path), ['reconcile', 'run', 'run', 'run', 'run']
    .map(p => '/api/v1/daily-reviews/' + p))
  for (const i of [0, 1, 3, 4]) unchanged(observedPosts[i].change)
  checkGrowth(tableCounts,observedPosts,projectionReadChange)
  assert.equal(Object.keys(tableCounts.before.counts).length, tables)
  const emptyPlans = { PortfolioAllocationPlanApprovalEvent: 0, PortfolioAllocationPlanVersion: 0,
    PortfolioAllocationPlanVersionFloor: 0, PortfolioAllocationPlanVersionFloorEvent: 0 }
  for (const counts of [tableCounts.before.counts, tableCounts.after.counts]) {
    const planTables = Object.entries(counts).filter(([key]) => key.startsWith('PortfolioAllocationPlan'))
    assert.deepEqual(Object.fromEntries(planTables), storageOnly ? emptyPlans : {})
  }
  const confirmed = flow.calls[2].business
  const { id, operationId } = confirmed
  for (const value of [id, operationId]) assert(typeof value === 'string' && value.trim())
  assert.notEqual(id, 'buy')
  assert.equal(confirmed.reused, false)
  assert.equal(confirmed.confirmationError, null)
  assert.equal(flow.checkHashPresent, true)
  assert.equal(flow.duplicate.business.reused, true)
  assert.equal(flow.duplicate.business.id, id)
  assert.equal(flow.duplicate.business.operationId, operationId)
  assert.equal(flow.riskRefusal.business.id, null)
  assert.equal(flow.riskRefusal.business.code, 'CONFLICT')
  unchanged(projectionReadChange)
  const { detail, workflow, reportHtml } = projections
  for (const request of [detail, workflow, reportHtml]) assert.equal(request.http, 200)
  assert.equal(detail.reviewId, id)
  assert.equal(detail.operationId, operationId)
  assert.equal(detail.userId, 'default')
  assert.equal(detail.status, 'completed')
  assert.equal(detail.auditDenied, fixed ? 'VOL_NO_ACTIVE_DRAFT' : 'VOL_FACTS_REQUIRED')
  if (fixed) {
    const state = '{"phase":"fixed-state",'
    assert.deepEqual(JSON.parse(state + unique(state)), { phase: 'fixed-state', syntheticOnly: true,
      sha256: '59a5443487568b248f86d484bed236d7f266eff9951010595c6fcfb5760c662b' })
    const zero = { fresh: true, zeroAccepted: true }
    assert.deepEqual(receipt.cells[0].volDiagnosis, {
      denied: detail.auditDenied,
      tests: { input: true, orders: true, reconciled: true, noFallback: true,
        noBlockers: true, preflightClear: true, noErrors: true },
      failed: [],
      readiness: { captures: { holdings: { fresh: true }, trades: zero, ordinaryOrders: zero, conditionalOrders: zero },
        holdingsComplete: true, status: 'ready', account: true, positions: 2 },
      differences: [], pending: [], blockers: [], preflight: [], errors: [],
      activeStrategies: 0, hasStrategyVersion: true, missingState: false, actions: 0,
      trading: false, automatic: false, create: false, released: false,
    })
  }
  assert.equal(workflow.reviewId, id)
  assert.equal(workflow.reviewStatus, 'completed')
  assert.equal(workflow.sessionType, 'manual')
  assert.equal(reportHtml.metadataReviewId, id)
  assert.equal(projections.verdict.state, 'PASS')
  assert.equal(independentReadback.operation.id, operationId)
  assert.equal(independentReadback.run.id, id)
  assert.equal(independentReadback.run.operationId, operationId)
  for (const row of [independentReadback.operation, independentReadback.run]) {
    assert.equal(row.userId, 'default')
    assert.equal(row.status, 'completed')
  }
  const tag = '{"phase":"e48-cgroup-probe"'
  const usage = JSON.parse(tag + unique(tag))
  assert.equal(usage.available, true)
  assert.equal(usage.memoryMaxBytes, 4294967296)
  assert.equal(usage.swapMaxBytes, 0)
  assert.equal(usage.swapPeakBytes, 0)
  assert.equal(usage.memoryEvents.oom_group_kill, 0)
  const peak = Number(unique('C_UNIT_MEMORY_PEAK_BYTES='))
  assert(usage.memoryPeakBytes > 0 && usage.memoryPeakBytes <= peak && peak <= usage.memoryMaxBytes)
  assert.equal(unique('Memory swap peak: '), '0B')
  for (const key of ['high', 'max', 'oom', 'oom_kill']) assert.equal(usage.memoryEvents[key], 0)
  assert.equal(unique('Finished with result: '), 'success')
  assert.equal(unique('Main processes terminated with: '), 'code=exited/status=0')
  return { scope: fixed ? 'synthetic-future-state-negative-only' : 'synthetic-attached-observation-only',
    rawSha256: sha(bytes), rows,
    cells: ids, normalExits: ids.length, identityRefusals: 4 * ids.length, historyReads: ids.length, tables,
    ...(fixed ? { volDiagnosis: receipt.cells[0].volDiagnosis } : {}),
    ...(mapped ? { mapping: { profile: target, controlBlockers: original, grants: 0, storage: receipt.planState } } : {}),
    alipay: { status: 'not-started', blockers, refusedRuns: fixed ? 2 : 4, extraWrites: 0 },
    broker: { generatedReadback: 'same review and operation', projections: 3,
      status: observedPosts.map(r => r.status), duplicate: 'reused', changed: 'CONFLICT',
      confirmationGrowth: observedPosts[2].change.perTable, settledGrowth: tableCounts.change.perTable,
      vol: 'not established', denial: detail.auditDenied },
    memoryPeakBytes: usage.memoryPeakBytes, swapPeakBytes: usage.swapPeakBytes }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  assert([3, 4].includes(process.argv.length), 'expected: isolated log.pipe [' + profiles.join('|') + ']')
  console.log(JSON.stringify(verify(read(path.resolve(process.argv[2])), process.argv[3])))
}
