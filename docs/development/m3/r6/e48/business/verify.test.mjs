import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { verify as check } from './verify.mjs'

const raw = fs.readFileSync(process.env.E48_H6_LOG)
const target = process.env.E48_PROFILE ?? 'G6'
const verify = bytes => check(bytes, target)
test('reject unknown or different candidate', () => {
  assert.throws(() => check(raw, 'AUTO'))
  for (const profile of ['G6', 'Q8', 'Q8_MAPPING', 'Q8_STORAGE'])
    if (profile !== target) assert.throws(() => check(raw, profile))
})
const lines = raw.toString().split('\n')
const prefix = 'E48_PLAN_A_RECEIPT '
const slot = lines.findIndex(line => line.startsWith(prefix))
const source = JSON.parse(lines[slot].slice(prefix.length))
test('original complete diagnostic receipt', () => {
  assert.equal(verify(raw).broker.vol, 'not established')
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
  'missing denial': c => { c.projections.detail.auditDenied = null },
  'missing inner blocker': c => { c.alipay.run.innerBlockers.pop() },
  'forced exit': c => { c.exit.forcedKill = true },
  'unexpected plan': c => { c.tableCounts.after.counts.PortfolioAllocationPlanVersion = 1 },
  ...(target.startsWith('Q8_') ? {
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
