import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { decode as parse, verify as check } from './verify.mjs'

const target = process.argv[3] ?? 'G6'
const decode = bytes => parse(bytes, target)
const verify = receipt => check(receipt, target)

const raw = fs.readFileSync(process.argv[2])
const { receipt } = decode(raw)
test('reject unknown profile', () => assert.throws(() => parse(raw, 'AUTO')))
test('reject other profile', () => {
  const other = target === 'Q8' ? 'G6' : 'Q8'
  assert.throws(() => parse(raw, other))
  assert.throws(() => check(receipt, other))
})
test('reject mixed K11 control', () => {
  const other = target === 'K11' ? 'G6' : 'K11'
  assert.throws(() => parse(raw,other))
  assert.throws(() => check(receipt,other))
})
test('N/C/R/C', () => assert.equal(verify(receipt).checks, 54))
for (const [name, change] of Object.entries({
  wrongLedgerBytes: r => { r.boot.isolatedLedger.bytes++ },
  wrongFiles: r => { r.lifecycle[2].loaded.files-- },
  wrongVolume: r => { r.lifecycle[6].loaded.bytes-- },
  missingHeader: r => delete r.projectionsR.reportHtml.metadataReviewId,
  wrongPage: r => { r.initialProjection.reportHtml.metadataReviewId = 'buy' },
  wrongFlow: r => { r.projections.thsNewId.workflow.reviewId = 'vol' },
  differentOwner: r => { r.projectionsR.detail.userId = 'other' },
  staleWriter: r => { r.lifecycle[2].writerLock.pid = r.lifecycle[0].pid },
  busyAfterStop: r => { r.lifecycle[3].gateBusy = true },
  noDrain: r => { r.lifecycle[5].statuses = ['stopping', 'succeeded'] },
  wrongRollback: r => { r.lifecycle[4].loaded.digest = r.lifecycle[0].loaded.digest },
  stillListening: r => { r.lifecycle[5].backendPort = [{}] },
  repeatedCommand: r => { r.lifecycle[3].commandId = r.lifecycle[0].commandId },
  replayWrites: r => { r.rollback.continuation.replay.sideEffects.total = 1 },
  changedAccepted: r => { r.rollback.continuation.changedConstraint.http = 200 },
  extraOperation: r => { r.independentReadback.operations.push(...r.independentReadback.operations) },
  falseAlipay: r => { r.alipay.riskRefusal.businessId = 'fake' },
  failedRetirement: r => { r.controller.stopped = false },
  missingControl: r => { r.checks.pop() },
})) {
  test(name, () => {
    const changed = structuredClone(receipt)
    change(changed)
    assert.throws(() => verify(changed))
  })
}
test('duplicate unit receipt', () => assert.throws(() => decode(Buffer.concat([raw, raw]))))
test('resource event', () => assert.throws(() => decode(raw.toString().replace('"max":0', '"max":1'))))

if (target === 'K11' || target === 'K11L') {
  const lines = raw.toString().split('\n')
  const trace = lines.find(line => line.startsWith('{"phase":"stop-trace",'))
  const stop = lines.find(line => line.startsWith('{"phase":"controller-stop",'))
  const altered = (line, patch) => JSON.stringify({ ...JSON.parse(line), ...patch })
  for (const [name, from, to] of [
    ['missing stop trace', trace, ''],
    ['duplicate stop trace', trace, trace + '\n' + trace],
    ['stop exception hidden by a later exit', trace, altered(trace, { result: 'threw' })],
    ['inconsistent confirmation mode', trace, altered(trace, { mode: 'unknown' })],
    ['controller-stop missing', stop, ''],
    ['controller-stop contradicts receipt', stop, altered(stop, { controller: { stopped: false } })],
  ]) {
    test(name, () => {
      assert(from && lines.filter(line => line === from).length === 1)
      const changed = lines.map(line => line === from ? to : line).join('\n')
      assert.throws(() => decode(changed))
    })
  }
}
