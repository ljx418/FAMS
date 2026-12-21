import { test } from 'node:test'
import assert from 'node:assert/strict'
import { control } from './position-control.mjs'
import { plan, score as evaluate } from './plan.mjs'
import { pages } from './guard.mjs'

const [pin] = control('tonghuashun')
const score = rows => evaluate(rows, pin)
function position() {
  const [, capabilities, result, visibleRows] = control('tonghuashun')
  return { capabilities, result, visibleRows }
}
// Offline controls only; no browser requests.
function inputs(build) {
  const checks = Object.fromEntries(('noReplay identity zeroWrite assetsVerified cleanExit freshProfile warmed boundAccount '
    + 'holdingsVisible listAndDetail workflowSameId buyIdentity volIdentity taskList scheduler freshness opBuyDetail '
    + 'reviewList firstVisibleId').split(' ').map(key => [key, true]))
  return plan(build).map(target => ({
    position:target.page === pages[0] ? position() : undefined,
    target, traceId:'control-' + target.seq, error:null, checks:{...checks},
    readyMs:20, contentMs:target.client === 'N' ? 100 : 120,
  }))
}

test('rollback-only changes still require separate browser traces', () => {
  const current = inputs('K11LR')
  const old = inputs('K11')
  assert.equal(current.length, 330)
  assert.notEqual(current[0].target.ledgerSha, old[0].target.ledgerSha)
  assert.equal(evaluate(current,pin,'K11LR').metrics.length,5)
  assert.throws(()=>evaluate(current,pin,'K11'))
  assert.throws(()=>evaluate(old,pin,'K11LR'))
  current[329] = old[329]
  assert.throws(()=>evaluate(current,pin,'K11LR'))
})

test('the caller selects the build, not the trace; reject mixing either direction', () => {
  assert.throws(()=>plan('latest'), /unknown navigation build/)
  const old = inputs()
  const next = inputs('K11')
  assert.equal(next.length,330)
  assert(next.every(r=>r.target.ledgerSha.startsWith('2be785a9')))
  assert.throws(()=>evaluate(next,pin))
  assert.throws(()=>evaluate(old,pin,'K11'))
  assert.equal(evaluate(next,pin,'K11').metrics.length,5)
  next[329] = old[329]
  assert.throws(()=>evaluate(next,pin,'K11'))
})

test('each width has a separate cold pair and ten balanced hot pairs per page', () => {
  const rows = plan()
  assert.equal(rows.length, 330)
  for (const width of [390,768,1440]) for (const page of pages) {
    const group = rows.filter(r => r.width === width && r.page === page).map(r => r.client).join('')
    assert.match(group, /^(?:NC|CN)(?:(?:NCCN){5}|(?:CNNC){5})$/)
  }
})

test('missing, repeated, reordered or cross-build receipts cannot be pooled', () => {
  for (const mutate of [
    xs => xs.pop(),
    xs => { xs[1].traceId = xs[0].traceId },
    xs => xs.reverse(),
    xs => { xs[1].target.ledgerSha = 'old' },
    xs => { xs[30].target.server = 'R' },
    xs => { xs[0].target.api += '/' },
  ]) {
    const xs = inputs()
    mutate(xs)
    assert.throws(() => score(xs))
  }
})

test('a selector, wrong detail, skipped call or failed navigation cannot score', () => {
  const xs = inputs()
  for (const [i, key] of ['boundAccount','buyIdentity','workflowSameId','opBuyDetail','firstVisibleId'].entries()) {
    const r = xs.find(r => r.target.page === pages[i] && r.target.phase === 'hot')
    delete r.checks[key]
  }
  xs[1].error = 'driver'
  xs[2].contentMs = NaN
  xs[3].readyMs = -1
  const out = score(xs)
  assert.equal(out.timingsWithinBudget, false)
  assert.equal(out.failures.length, 8)
  assert.equal(out.metrics.length, 0)
})

test('cold ready and valid content are distinct; index 29 of 30, unrounded, both limits', () => {
  const xs = inputs()
  xs[0].readyMs = 3000
  xs[0].contentMs = 3500
  const c = xs.filter(r => r.target.page === pages[0] && r.target.phase === 'hot' && r.target.client === 'C')
  c[1].contentMs = 999
  const first = score(xs)
  assert.equal(first.timingsWithinBudget, true)
  assert.equal(first.cold[0].contentMs, 3500)
  assert.equal(first.metrics[0].limit, 120)
  c[2].contentMs = 120.001
  xs[0].readyMs += .001
  assert.deepEqual(score(xs).failures.map(f => f.error), ['COLD_READY','HOT_P95'])
  for (const row of xs) if (row.target.phase === 'hot') row.contentMs = 1000.001
  assert.equal(score(xs).failures.filter(f => f.error === 'HOT_P95').length, 5)
})

test('booleans alone cannot stand in for a pinned snapshot or visible rows', () => {
  const xs = inputs()
  const selected = xs.filter(r => r.target.page === '/positions')
  assert.equal(evaluate(xs).failures.length, 66)
  delete selected[0].position
  selected[1].position.visibleRows.pop()
  selected.at(-1).position.result.context.snapshot.sourceSetSha256 = '3'.repeat(64)
  const out = score(xs)
  assert.deepEqual(out.failures.map(f => f.missing), [
    ['boundAccount','holdingsVisible'], ['holdingsVisible'], ['boundAccount','holdingsVisible'],
  ])
  assert.equal(out.timingsWithinBudget, false)
  assert(!out.metrics.some(m => m.page === '/positions'))
})
