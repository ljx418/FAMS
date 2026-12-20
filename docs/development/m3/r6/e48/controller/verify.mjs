import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { profile } from './profile.mjs'

const sha = b => createHash('sha256').update(b).digest('hex')
const single = rows => { assert.equal(rows.length, 1); return rows[0] }
const line = (lines, prefix) => single(lines.filter(x => x.startsWith(prefix))).slice(prefix.length)

export function decode(bytes, target) {
  const { layers, prefix: marker } = profile(target)
  const lines = bytes.toString().split(/\r?\n/)
  const probe = JSON.parse('{"phase":"e48-cgroup-probe",' + line(lines, '{"phase":"e48-cgroup-probe",'))
  const peak = Number(line(lines, 'C_UNIT_MEMORY_PEAK_BYTES='))
  assert(probe.available && probe.memoryPeakBytes > 0 && probe.memoryPeakBytes <= peak && peak <= 4294967296)
  assert.equal(probe.memoryMaxBytes, 4294967296)
  assert.equal(probe.swapPeakBytes, 0)
  assert.equal(probe.swapMaxBytes, 0)
  for (const k of ['high', 'max', 'oom', 'oom_kill', 'oom_group_kill']) assert.equal(probe.memoryEvents[k], 0)
  assert.equal(line(lines, 'Finished with result: '), 'success')
  assert.equal(line(lines, 'Main processes terminated with: '), 'code=exited/status=0')
  assert.equal(line(lines, 'Memory swap peak: '), '0B')
  assert.equal(line(lines, 'E48_G6_LEDGER_INSTALLED '), layers.ledger)
  for (const tree of ['N', 'C', 'R']) {
    const prefix = '{"dir":"/tmp/root/work/' + tree + '/frontend/dist",'
    assert.equal(JSON.parse(prefix + line(lines, prefix)).digest, tree === 'C' ? layers.uiC : layers.uiN)
  }
  return { receipt: JSON.parse(line(lines, marker)), peak, raw: sha(bytes) }
}

export function verify(r, target) {
  const { layers, phase, files, bytes, ledgerBytes } = profile(target)
  assert.equal(r.phase, phase)
  assert.equal(r.boot.isolatedLedger.sha256, layers.ledger)
  assert.equal(r.boot.isolatedLedger.bytes, ledgerBytes)
  assert.equal(r.findings.length + r.failedChecks.length + r.findingIds.length, 0)
  assert.equal(r.checksTotal, 54)
  assert.equal(r.checks.length, 54)
  assert(r.checks.every(x => x.ok === true) && r.ok === true)
  const ids = new Set()
  const commands = new Set()
  const legs = []
  assert.equal(r.lifecycle.length, 8)
  for (const [i, version] of ['N', 'C', 'R', 'C'].entries()) {
    const on = r.lifecycle[i * 2], off = r.lifecycle[i * 2 + 1]
    assert.equal(on.version, version)
    assert.equal(on.loaded.version, version)
    assert.equal(on.loaded.digest, layers[version])
    if (version === 'C') {
      assert.equal(on.loaded.files, files)
      assert.equal(on.loaded.bytes, bytes)
    }
    assert(on.loaded.mountOptions.split(',').includes('ro'))
    assert.equal(off.label, ['N-before-C', 'C-before-R', 'R-before-C', 'C-final'][i])
    assert(Number.isSafeInteger(on.pid) && on.pid > 0)
    ids.add(on.pid)
    for (const step of [on, off]) {
      assert(step.commandId && step.status === 'succeeded')
      commands.add(step.commandId)
      assert(step.statuses.includes('draining') && step.statuses.at(-1) === 'succeeded')
    }
    assert(on.statuses.includes('starting') && on.statuses.includes('checking') && off.statuses.includes('stopping'))
    assert(on.backendPort.some(p => p.state === '0A' && p.local === '0100007F:0FA0'))
    assert.equal(on.gate.busy, true)
    assert.equal(on.writerLock.present, true)
    assert.equal(on.writerLock.pid, on.pid)
    assert.equal(off.previousPid, on.pid)
    assert.equal(off.writerLockPresent, false)
    assert.equal(off.gateBusy, false)
    assert.deepEqual(off.backendPort, [])
    legs.push({ version, digest: on.loaded.digest, start: on.statuses, stop: off.statuses })
  }
  assert.equal(ids.size, 4)
  assert.equal(commands.size, 8)
  assert.deepEqual(r.lifecycle.at(-1), r.finalStop)
  assert.equal(r.controller.stopped, true)
  assert.equal(r.controller.pid, r.boot.controllerPid)
  assert.deepEqual(r.nHistory.map(x => x.reviewId), ['buy', 'vol'])
  assert(r.nHistory.every(x => x.http === 200 && x.userId === 'default' && x.status === 'completed'))

  const { reviewId, operationId, userId, account } = r.projectionExpectation
  assert(reviewId && operationId && userId === 'default' && account === 'tonghuashun')
  assert.equal(r.ths.id, reviewId)
  assert.equal(r.ths.doc.ok, true)
  assert.equal(r.ths.doc.readback.business.operationId, operationId)
  assert.equal(r.rollback.sameId.operationId, operationId)
  for (const p of [r.initialProjection, r.projectionsR, r.projections.thsNewId]) {
    const { detail: d, workflow: w, reportHtml: html } = p
    assert.equal(d.reviewId, reviewId)
    assert.equal(d.operationId, operationId)
    assert.equal(d.userId, userId)
    assert.equal(d.operationStatus, 'completed')
    assert.equal(d.status, 'completed')
    for (const a of [d.portfolioActionSummaryAccount, d.reportPortfolioActionSummaryAccount,
      d.reportJsonPortfolioActionSummaryAccount]) assert.equal(a, account)
    assert.equal(w.reviewId, reviewId)
    assert.equal(w.reviewStatus, 'completed')
    assert.equal(w.sessionType, r.projectionExpectation.sessionType)
    assert.equal(html.metadataReviewId, reviewId)
    assert.match(html.contentType, /^text\/html\b/)
    for (const part of [d, w, html]) assert(part.http === 200 && part.bytes > 0)
  }
  const { replay, changedConstraint: conflict, effectsUnchanged } = r.rollback.continuation
  assert(effectsUnchanged && replay.http === 200 && replay.reused === true)
  assert.equal(replay.id, reviewId)
  assert.equal(replay.operationId, operationId)
  assert.equal(conflict.http, 409)
  assert.equal(conflict.message, 'daily_review_idempotency_key_conflict')
  assert.equal(conflict.id, null)
  const risk = r.alipay.riskRefusal
  assert(r.alipay.ok && risk.http.status === 409 && risk.businessId === null && risk.effectsDigestUnchanged)
  assert.equal(r.alipay.statusCodes.duplicate, 409)
  for (const result of [replay, conflict, risk]) {
    assert.deepEqual(result.sideEffects, { perTable: {}, total: 0 })
  }
  const run = single(r.independentReadback.runs.filter(x => x.id === reviewId))
  const op = single(r.independentReadback.operations.filter(x => x.idempotencyKey === 'e48-v4-ths-C'))
  assert(run.operationId === operationId && op.id === operationId)
  for (const row of [run, op]) assert(row.status === 'completed' && row.userId === userId)
  return { checks: r.checksTotal, legs, projectionsVerified: 3, commands: commands.size, uniqueBackendPids: ids.size,
    replay: 200, conflict: 409, alipay: { refusal: 409, positiveVerified: false },
    controllerRetired: true, fullSwitchDrills: 0 }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { receipt, peak, raw } = decode(fs.readFileSync(process.argv[2]), process.argv[3])
  console.log(JSON.stringify({ raw, peak, ...verify(receipt, process.argv[3]) }, null, 2))
}
