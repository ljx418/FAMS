import assert from 'node:assert/strict'

export const routes = ['query.holdings', 'review.detail.alipay', 'review.detail.tonghuashun',
  'query.taskStatus', 'history.list']
const valid = n => Number.isFinite(n) && n >= 0
export function rank(values, q) {
  assert(values.length && values.every(valid) && q > 0 && q <= 1)
  return values.slice().sort((a, b) => a - b)[Math.ceil(values.length * q) - 1]
}
function describe(values) {
  const half = values.length / 2
  return { n: values.length, p50: rank(values, 0.50), p90: rank(values, 0.90), p95: rank(values, 0.95),
    max: Math.max(...values), halvesP95: [rank(values.slice(0, half), 0.95), rank(values.slice(half), 0.95)] }
}

export function verifySeries(raw, order, tree) {
  assert.equal(raw.order, order)
  assert.equal(raw.tree, tree)
  assert.equal(raw.mode, 'installed')
  assert.equal(raw.raw, 'G6')
  assert.deepEqual(raw.names, routes)
  assert(valid(raw.readyMs))
  assert.equal(raw.samples.length, 311 * routes.length)
  let cursor = raw.readyMs
  let firstValid = null
  const byRoute = {}
  for (const name of routes) byRoute[name] = { cold: null, warm: [], hot: [], failures: [] }
  for (const [pos, point] of raw.samples.entries()) {
    assert.equal(point.length, 5)
    const [i, k, at, ms, error] = point
    assert.equal(i, Math.floor(pos / routes.length) - 11)
    assert.equal(k, (pos % routes.length + i + 11) % routes.length)
    assert(valid(at) && valid(ms) && at >= cursor)
    cursor = at + ms
    const group = byRoute[routes[k]]
    const phase = i === -11 ? 'cold' : i < 0 ? 'warm' : 'hot'
    if (error !== null) {
      assert(typeof error === 'string' && error.startsWith(phase + ':' + i + ':'))
      group.failures.push({ phase, i, ms, error })
    } else if (firstValid === null) firstValid = cursor
    if (i === -11) group.cold = ms
    else group[phase].push(ms)
  }
  assert.equal(raw.firstValidMs, firstValid)
  const coldOK = raw.readyMs <= 3000 && firstValid !== null && firstValid <= 3000 &&
    routes.every(name => byRoute[name].cold <= 3000)
  return { readyMs: raw.readyMs, firstValidMs: firstValid, coldOK, byRoute }
}

export function compare(inputs) {
  assert.equal(inputs.length, 4)
  const groups = {}
  const starts = []
  const failures = []
  const summary = []
  for (const [j, order] of ['NC', 'CN'].entries()) {
    const entries = groups[order] = {}
    for (const [i, tree] of [...order].entries()) {
      const { readyMs, firstValidMs, coldOK, byRoute } = verifySeries(inputs[j * 2 + i], order, tree)
      entries[tree] = byRoute
      starts.push({ order, tree, readyMs, firstValidMs, coldOK })
      for (const name of routes) {
        for (const sample of byRoute[name].failures) failures.push({ order, tree, name, ...sample })
      }
    }
  }
  for (const order of ['NC', 'CN', 'combined']) {
    for (const name of routes) {
      const values = tree => {
        const rows = (order === 'combined' ? ['NC', 'CN'] : [order]).map(k => groups[k][tree][name])
        return { ...describe(rows.flatMap(r => r.hot)), coldMs: rows.map(r => r.cold),
          failures: rows.reduce((n, r) => n + r.failures.length, 0) }
      }
      const n = values('N'), c = values('C')
      const limit = n.p95 * 1.2
      summary.push({ order, name, n, c, limit, relativeOK: n.p95 > 0 && c.p95 > 0 && c.p95 <= limit,
        navigationOK: c.p95 <= Math.min(1000, limit) })
    }
  }
  return { starts, failures, summary, relativeOK: !failures.length && summary.every(v => v.relativeOK),
    absoluteOK: !failures.length && starts.every(s => s.coldOK) && summary.every(v => v.navigationOK) }
}
