// Independent offline check of this exact diagnostic profile, not a release gate.
import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { read, sha } from '../integration/plan.mjs'
import { q8 } from '../release/q8.mjs'

const contract = JSON.parse(read(fileURLToPath(new URL('../integration/contract.json', import.meta.url)),
  'f0c894ce0722918fe38534311ce19cfeaa97620fd5e30af7f00404e79f803e77'))
function unchanged(change) {
  assert.equal(change.zeroWrite, true)
  assert.equal(change.complete, true)
  assert.deepEqual(change.perTable, {})
  assert.deepEqual(change.unreadable, [])
  assert.match(change.digestBefore, /^[0-9a-f]{64}$/)
  assert.equal(change.digestBefore, change.digestAfter)
  assert(Number.isSafeInteger(change.dataVersionBefore))
  assert.equal(change.dataVersionBefore, change.dataVersionAfter)
}
function mismatch(result) {
  assert.equal(result.status, 403)
  assert.equal(result.code, 'ACCOUNT_MISMATCH')
  unchanged(result.change)
}
export function verify(bytes, target = 'G6') {
  assert(['G6', 'Q8', 'Q8_MAPPING', 'Q8_STORAGE'].includes(target), 'unknown evidence profile')
  const storageOnly = target === 'Q8_STORAGE'
  const mapped = storageOnly || target === 'Q8_MAPPING'
  const tables = storageOnly ? 103 : 99
  const rows = target !== 'G6' ? { sha256: q8.ledger, bytes: contract.after.rows.bytes } : contract.after.rows
  const backend = target !== 'G6' ? q8.C : contract.layers.C.digest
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
  assert.equal(layers.c.digest, backend)
  assert.equal(layers.frozenDigest, backend)
  assert.equal(layers.n.digest, contract.layers.N.digest)
  for (const role of ['N', 'C', 'R']) {
    const tag = '{"dir":"/tmp/root/work/' + role + '/frontend/dist"'
    const ui = JSON.parse(tag + unique(tag))
    assert.equal(ui.ok, true)
    assert.equal(ui.digest, role === 'C' ? contract.layers.frontendC : contract.layers.frontendN)
  }
  const receipt = JSON.parse(unique('E48_PLAN_A_RECEIPT '))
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
  const ids = ['bound-both', 'bound-alipay-only', 'wrong-principal']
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
  assert.equal(observedPosts[2].change.perTable.DailyReviewRun, 1)
  assert.equal(observedPosts[2].change.perTable.Operation, 1)
  assert.equal(tableCounts.change.perTable.DailyReviewRun, 1)
  assert.equal(tableCounts.change.perTable.Operation, 1)
  assert.deepEqual(tableCounts.change.unreadable, [])
  assert.equal(Object.keys(tableCounts.before.counts).length, tables)
  const emptyPlans = { PortfolioAllocationPlanApprovalEvent: 0, PortfolioAllocationPlanVersion: 0,
    PortfolioAllocationPlanVersionFloor: 0, PortfolioAllocationPlanVersionFloorEvent: 0 }
  for (const counts of [tableCounts.before.counts, tableCounts.after.counts]) {
    const planTables = Object.entries(counts).filter(([key]) => key.startsWith('PortfolioAllocationPlan'))
    assert.deepEqual(Object.fromEntries(planTables), storageOnly ? emptyPlans : {})
  }
  assert.deepEqual(Object.keys(tableCounts.before.counts), Object.keys(tableCounts.after.counts))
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
  assert.equal(detail.auditDenied, 'VOL_FACTS_REQUIRED')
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
  return { scope: 'synthetic-attached-observation-only', rawSha256: sha(bytes), rows,
    cells: ids, normalExits: 3, identityRefusals: 12, historyReads: 3, tables,
    ...(mapped ? { mapping: { profile: target, controlBlockers: original, grants: 0, storage: receipt.planState } } : {}),
    alipay: { status: 'not-started', blockers, refusedRuns: 4, extraWrites: 0 },
    broker: { generatedReadback: 'same review and operation', projections: 3,
      status: observedPosts.map(r => r.status), duplicate: 'reused', changed: 'CONFLICT',
      confirmationGrowth: observedPosts[2].change.perTable, settledGrowth: tableCounts.change.perTable,
      vol: 'not established', denial: detail.auditDenied },
    memoryPeakBytes: usage.memoryPeakBytes, swapPeakBytes: usage.swapPeakBytes }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  assert([3, 4].includes(process.argv.length), 'expected: isolated log.pipe [G6|Q8|Q8_MAPPING|Q8_STORAGE]')
  console.log(JSON.stringify(verify(read(path.resolve(process.argv[2])), process.argv[3])))
}
