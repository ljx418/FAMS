import assert from 'node:assert/strict'
import { api, origin, pages, navigationBuild } from './guard.mjs'
import { positionChecks } from './position-checks.mjs'

const widths = [390, 768, 1440]
const versions = ['N', 'C']
const evidence = [
  ['boundAccount', 'holdingsVisible'],
  ['listAndDetail', 'workflowSameId', 'buyIdentity'],
  ['listAndDetail', 'workflowSameId', 'volIdentity'],
  ['taskList', 'scheduler', 'freshness', 'opBuyDetail'],
  ['reviewList', 'firstVisibleId', 'workflowSameId'],
]

// Within each width five NC and five CN pairs. Cold starts use separate
// profiles, and are not included in warm-up or hot samples.
export function plan(target) {
  const {ledger:ledgerSha} = navigationBuild(target)
  const rows = []
  for (const phase of ['cold', 'hot']) {
    for (let pass = 0; pass < (phase === 'hot' ? 10 : 1); pass++) {
      for (let w = 0; w < widths.length; w++) {
        for (let j = 0; j < pages.length; j++) {
          const page = pages[(j + pass + w) % pages.length]
          const order = (pages.indexOf(page) + w + pass) % 2 ? ['C','N'] : versions
          for (const key of order) rows.push({
            seq:rows.length + 1, phase, page, width:widths[w], client:key, server:key,
            origin, api, subject:'synthetic:default', ledgerSha,
          })
        }
      }
    }
  }
  return rows
}

function p95(xs) {
  assert.equal(xs.length, 30)
  return xs.toSorted((a,b) => a-b)[Math.ceil(0.95 * xs.length)-1]
}

// Scores the time budget only. A trace ID must be independently matched
// against actual browser evidence; this function cannot approve a release.
export function score(rows, expectedSnapshot, target) {
  const targets = plan(target)
  assert(Array.isArray(rows))
  assert.equal(rows.length, targets.length)
  const traces = new Set()
  const cold = []
  const hot = new Map(pages.map(page => [page, { N:[], C:[] }]))
  const failures = []
  for (const [i, t] of targets.entries()) {
    const r = rows[i]
    assert.deepEqual(r.target, t)
    assert(typeof r.traceId === 'string' && r.traceId.trim() === r.traceId && r.traceId && !traces.has(r.traceId))
    traces.add(r.traceId)
    const required = ['noReplay','identity','zeroWrite','assetsVerified','cleanExit',
      t.phase === 'hot' ? 'warmed' : 'freshProfile', ...evidence[pages.indexOf(t.page)]]
    const observed = t.page === '/positions'
      ? positionChecks(expectedSnapshot, r.position?.capabilities, r.position?.result, r.position?.visibleRows)
      : null
    const missing = required.filter(k => r.checks?.[k] !== true || (observed && Object.hasOwn(observed,k) && observed[k] !== true))
    const valid = n => Number.isFinite(n) && n > 0
    if (r.error !== null || !valid(r.contentMs) || !valid(r.readyMs) || r.contentMs < r.readyMs || missing.length) {
      failures.push({ seq:t.seq, error:r.error ?? 'INVALID_CONTENT_OR_TRACE', missing })
      continue
    }
    if (t.phase === 'cold') {
      cold.push({ seq:t.seq, readyMs:r.readyMs, contentMs:r.contentMs })
      if (r.readyMs > 3000) failures.push({seq:t.seq, error:'COLD_READY'})
    } else hot.get(t.page)[t.client].push(r.contentMs)
  }
  const metrics = []
  for (const [page, samples] of hot) {
    if ([samples.N, samples.C].some(x => x.length !== 30)) continue
    const N = p95(samples.N), C = p95(samples.C)
    const limit = Math.min(1000, 1.2 * N)
    metrics.push({page, N, C, limit})
    if (C > limit) failures.push({page, error:'HOT_P95'})
  }
  return { timingsWithinBudget:!failures.length, cold, metrics, failures }
}
