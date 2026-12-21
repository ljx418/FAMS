import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { profiles, verify as check } from './verify.mjs'
import { k11Identity } from '../release/identity.mjs'

const raw = fs.readFileSync(process.env.E48_H6_LOG)
const target = process.env.E48_PROFILE ?? 'G6'
const fixed = target === 'K11_VOL_FIXED'
const verify = bytes => check(bytes, target)
const lines = raw.toString().split('\n')
test('reject unknown or different candidate', () => {
  assert.throws(() => check(raw, 'AUTO'))
  for (const profile of profiles)
    if (profile !== target) assert.throws(() => check(raw, profile))
})
test('changing only the ledger cannot relabel a historical run as K11', () => {
  const {ledger} = k11Identity()
  const input = Buffer.from(raw.toString().replace(/^E48_G6_LEDGER_INSTALLED [a-f0-9]{64}$/m,
    'E48_G6_LEDGER_INSTALLED '+ledger))
  if (!target.startsWith('K11')) assert.throws(()=>check(input,'K11'),/digest/)
  else assert.throws(()=>check(raw,'Q8'))
})
test('backend file count must agree with the pinned build', () => {
  const prefix = 'D47E_LAYERS '
  const i = lines.findIndex(line=>line.startsWith(prefix))
  const layers = JSON.parse(lines[i].slice(prefix.length))
  layers.c.files--
  assert.throws(()=>verify(Buffer.from(lines.with(i,prefix+JSON.stringify(layers)).join('\n'))),/files/)
})
const prefix = fixed ? 'E48_VOL_DIAGNOSTIC ' : 'E48_PLAN_A_RECEIPT '
const slot = lines.findIndex(line => line.startsWith(prefix))
const source = JSON.parse(lines[slot].slice(prefix.length))
test('original complete diagnostic receipt', () => {
  const result = verify(raw)
  assert.equal(result.broker.vol, 'not established')
  assert.equal(result.normalExits, fixed ? 1 : 3)
  assert.equal(result.alipay.refusedRuns, fixed ? 2 : 4)
})
test('mixed receipt families must not be counted together', () => {
  const other = fixed ? 'E48_PLAN_A_RECEIPT ' : 'E48_VOL_DIAGNOSTIC '
  assert.throws(() => verify(Buffer.from([...lines, other + '{}'].join('\n'))))
})
if (fixed) test('the fixed future state cannot be relabeled as current', () => {
  const i = lines.findIndex(line => line.startsWith('{"phase":"fixed-state",'))
  assert(i >= 0)
  const original = JSON.parse(lines[i])
  for (const change of [{ sha256: 'a'.repeat(64) }, { syntheticOnly: false }]) {
    const input = lines.with(i, JSON.stringify({ ...original, ...change }))
    assert.throws(() => verify(Buffer.from(input.join('\n'))))
  }
})
test('absent, duplicate or interrupted envelope rejects', () => {
  for (const input of [lines.filter((_, i) => i !== slot), [...lines, lines[slot]], lines.slice(0, slot + 1)]) {
    assert.throws(() => verify(Buffer.from(input.join('\n'))))
  }
})
for (const [kind, alter] of Object.entries({
  'HTML identity': c => { c.projections.reportHtml.metadataReviewId = 'buy' },
  'operation identity': c => { c.independentReadback.operation.id = 'not this run' },
  'differing request returned success': c => { c.observedPosts[4].status = 200 },
  'same counts, changed contents': c => { c.observedPosts[3].change.digestAfter = 'changed' },
  'same contents, changed data version': c => { c.alipay.duplicate.change.dataVersionAfter++ },
  'unexpected confirmation write': c => { c.observedPosts[2].change.perTable.Other = 1 },
  'partial confirmation capture': c => { c.observedPosts[2].change.complete = false },
  'unexpected settlement write': c => { c.tableCounts.change.perTable.Other = 1 },
  'settlement total disagrees with deltas': c => { c.tableCounts.change.total++ },
  'settlement count disagrees with snapshots': c => { c.tableCounts.after.counts.Advice++ },
  'settlement digest not captured': c => { delete c.tableCounts.change.digestAfter },
  'snapshot and receipt disagree': c => { c.tableCounts.after.dataVersion++ },
  'zero writes reported against different snapshot': c => {
    const change = c.observedPosts[3].change
    change.digestBefore = change.digestAfter = c.tableCounts.before.digest
  },
  'missing denial': c => { c.projections.detail.auditDenied = null },
  'missing inner blocker': c => { c.alipay.run.innerBlockers.pop() },
  'forced exit': c => { c.exit.forcedKill = true },
  'unexpected plan': c => { c.tableCounts.after.counts.PortfolioAllocationPlanVersion = 1 },
  ...(fixed ? {
    'missing strategy state': c => { c.volDiagnosis.missingState = true },
    'unconfirmed ordinary orders': c => { c.volDiagnosis.readiness.captures.ordinaryOrders.zeroAccepted = false },
    'synthetic order': c => { c.volDiagnosis.actions = 1 },
    'falsely attributed eligibility': c => { c.volDiagnosis.activeStrategies = 1 },
    'automatic release': c => { c.volDiagnosis.automatic = true },
    'preflight blocker': c => { c.volDiagnosis.tests.preflightClear = false },
  } : {}),
  ...(target.startsWith('Q8_') || target === 'K11_STORAGE' ? {
    'additional authority': c => { c.evidence.grants++ },
    'wrong capture': c => { c.evidence.sourceRef = 'screenshot-capture:other' },
    'writable source': c => { c.mounts.observation = 'rw' },
    'erased identifier': c => { delete c.evidence.source },
  } : {}),
})) {
  test(kind + ' rejects even when the old verdict is retained', () => {
    const copy = structuredClone(source)
    alter(copy.cells[0])
    const input = lines.with(slot, prefix + JSON.stringify(copy))
    assert.throws(() => verify(Buffer.from(input.join('\n'))), assert.AssertionError)
  })
}
