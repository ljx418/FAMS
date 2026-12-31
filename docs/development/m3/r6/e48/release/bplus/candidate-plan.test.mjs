import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createHash } from 'node:crypto'
import { changeInventory, parseArgs, reviewPreimage } from './change-inventory.mjs'
import { checkPhase } from './action-plan.mjs'

// Pure export-side vectors. No planner, no ledger, no I/O, no network.
const sha = value => createHash('sha256').update(value).digest('hex')
const pin = bytes => ({ sha256: sha(bytes), bytes: bytes.length })

test('phase reads reject a stale route even with a complete file inventory', () => {
  const row = (path, value) => ({ path, ...pin(Buffer.from(value)) })
  const artifact = row('backend/dist/phase.js','read')
  const route = 'backend/dist/routes/taskRecovery.js'
  const actual = new Map([[artifact.path,pin(Buffer.from('read'))],[route,pin(Buffer.from('new'))]])
  const check = (dependencies, artifacts = [artifact]) =>
    checkPhase(JSON.stringify({ mode:'formal', artifacts, dependencies }), actual)
  check([row(route,'new')])
  assert.throws(() => check([row(route,'old')]), /PHASE_MISMATCH/)
  assert.throws(() => check([row(route,'new')],[row(artifact.path,'drift')]), /PHASE_MISMATCH/)
  assert.throws(() => check([row(route,'new'),row(route,'new')]), /PHASE_DUPLICATE/)
  assert.throws(() => check([]), /PHASE_EMPTY/)
})

const rows = [
  { path: 'backend/dist/a.js', N: pin(Buffer.from('n-a')), C: pin(Buffer.from('c-a')), R: null, forward: 1, rollback: 0 },
  { path: 'frontend/dist/index.html', N: pin(Buffer.from('n-b')), C: pin(Buffer.from('c-b')), R: null, forward: 1, rollback: 0 },
]
const legs = [
  { from: 'N', to: 'C', changes: [{ path: 'backend/dist/a.js', before: pin(Buffer.from('n-a')), after: pin(Buffer.from('c-a')) }], reuse: ['backend/dist/keep.js'], retain: [] },
  { from: 'C', to: 'R', changes: [{ path: 'frontend/dist/index.html', before: pin(Buffer.from('c-b')), after: pin(Buffer.from('r-b')) }], reuse: [], retain: ['frontend/dist/keep.css'] },
  { from: 'R', to: 'C', changes: [{ path: 'backend/dist/a.js', before: pin(Buffer.from('r-a')), after: pin(Buffer.from('c-a')) }], reuse: ['backend/dist/keep.js'], retain: [] },
]
const move = (path, n) => ({ from: path, to: path, sha: sha('move-' + n) })
const makeMoves = () => ([
  [move('backend/dist/a.js', 1), move('backend/dist/b.js', 2)],
  [move('frontend/dist/index.html', 3)],
  [move('backend/dist/a.js', 4), move('backend/dist/b.js', 5), move('frontend/dist/index.html', 6)],
])
// budget.moves is the per-segment move count array, exactly as the real plan carries it.
const makeBudget = () => ({ bytes: 4096, files: 2, moves: [2, 1, 3] })
const slots = { slots: 3, files: 2 }

function plan() {
  const state = { moves: makeMoves(), budget: makeBudget() }
  const deps = {
    steps: ['N', 'C', 'R'],
    layout: (given, steps) => ({ summary: slots, rows: given, steps }),
    compact: () => ({ trees: { N: 1, C: 1, R: 1 }, moves: state.moves, budget: state.budget }),
  }
  const manifest = {
    status: 'ISOLATED_PLAN_ONLY',
    contract: {
      rows: pin(Buffer.from(JSON.stringify(rows))),
      count: rows.length,
      legs: legs.map(leg => ({ digest: sha(JSON.stringify(leg)), last: 'frontend/dist/index.html' })),
    },
    slots,
    budget: state.budget,
  }
  return {
    deps, state,
    rows: structuredClone(rows),
    legs: structuredClone(legs),
    manifest,
    artifacts: new Map([['backend/dist/a.js', Buffer.from('body')]]),
    priorBytes: '[{"path":"secret"}]',
  }
}
function rejected(fn) {
  let logged = 0
  const original = console.log
  console.log = () => { logged += 1 }
  let error = null
  try { fn() } catch (e) { error = e }
  console.log = original
  assert.ok(error, 'expected rejection')
  assert.equal(logged, 0, 'a failed export must not write to stdout')
  return error
}

test('export carries only scope plus manifest, rows, legs and moves', () => {
  const p = plan()
  const out = changeInventory(p, { pin, sha })
  assert.deepEqual(Object.keys(out), ['scope', 'manifest', 'rows', 'legs', 'moves'])
  assert.equal(out.scope, 'isolated-change-inventory')
  assert.equal(out.manifest, p.manifest)
  assert.equal(out.rows, p.rows)
  assert.equal(out.legs, p.legs)
  assert.equal(out.moves, p.state.moves)
  assert.equal('artifacts' in out, false)
  assert.equal('priorBytes' in out, false)
  assert.equal(JSON.stringify(out).includes(String.fromCharCode(10)), false)
})

test('export accepts any per-segment move counts that match the budget', () => {
  const p = plan()
  const first = p.state.moves[0]
  const third = p.state.moves[2]
  p.state.budget.moves = [1, 3, 2]
  p.state.moves = [[first[0]], [first[0], first[1], third[0]], [third[1], third[2]]]
  const out = changeInventory(p, { pin, sha })
  assert.equal(out.moves, p.state.moves)
  assert.deepEqual(out.moves.map(segment => segment.length), [1, 3, 2])
})

test('export refuses drift in rows, legs, leg digests, slots and budget', () => {
  const cases = [
    p => { p.rows[0].path = 'backend/dist/other.js' },
    p => { p.rows[0].C = pin(Buffer.from('tampered')) },
    p => { p.rows.pop() },
    p => { delete p.legs[1] },
    p => { p.legs[1].changes[0].path = 'frontend/dist/other.html' },
    p => { p.legs.reverse() },
    p => { p.legs.pop() },
    p => { p.legs[2].to = 'N' },
    p => { p.manifest.contract.legs[1] = undefined },
    p => { p.manifest.slots = { slots: 4, files: 2 } },
    p => { p.manifest.budget = { bytes: 1, files: 1, moves: [2, 1, 3] } },
  ]
  for (const mutate of cases) {
    const p = plan()
    mutate(p)
    rejected(() => changeInventory(p, { pin, sha }))
  }
})

test('export refuses every hole, count drift and missing field in the physical moves', () => {
  const cases = [
    p => { p.state.moves = [] },
    p => { delete p.state.moves[2] },
    p => { p.state.budget.moves = [1, 1, 1]; p.state.moves[1] = [] },
    p => { delete p.state.moves[0][1] },
    p => { delete p.state.moves[1][0].sha },
    p => { p.state.moves[2][2] = {} },
    p => { p.state.moves[2][2].sha = '' },
    p => { p.state.moves[0].push(move('backend/dist/c.js', 7)) },
    p => { delete p.state.budget.moves[1] },
    p => { p.state.budget.moves = [2, 1] },
    p => { p.deps.compact = () => ({ trees: {}, moves: null, budget: p.state.budget }) },
  ]
  for (const mutate of cases) {
    const p = plan()
    mutate(p)
    rejected(() => changeInventory(p, { pin, sha }))
  }
})

test('the original form and the single --changes form are the only accepted arguments', () => {
  assert.deepEqual(parseArgs(['node', 'candidate-plan.mjs', 'WORK']), { changes: false, work: 'WORK' })
  assert.deepEqual(parseArgs(['node', 'candidate-plan.mjs', '--changes', 'WORK']), { changes: true, work: 'WORK' })
  for (const argv of [
    ['node', 'candidate-plan.mjs'],
    ['node', 'candidate-plan.mjs', '--changes'],
    ['node', 'candidate-plan.mjs', 'WORK', 'extra'],
    ['node', 'candidate-plan.mjs', '--changes', 'WORK', 'extra'],
    ['node', 'candidate-plan.mjs', '--help'],
    ['node', 'candidate-plan.mjs', '--changes', '--changes'],
    ['node', 'candidate-plan.mjs', 'WORK', '--changes'],
    ['node', 'candidate-plan.mjs', ''],
  ]) {
    rejected(() => parseArgs(argv))
  }
})

test('original HTML and assets survive rollback without becoming candidate-owned', () => {
  const home = 'frontend/dist/index.html', page = 'frontend/dist/help.html'
  const asset = 'frontend/dist/assets/vendor.js', legacy = 'frontend/dist/old.html'
  const n = pin(Buffer.from('old')), c = pin(Buffer.from('new'))
  const index = (before, after) => ({ path: home, before, after })
  const add = path => ({ path, before: null, after: c })
  const inv = { scope: 'isolated-change-inventory', rows: [
    { path: home, N: n, C: c, R: n },
    ...[asset, page].map(path => ({ path, N: null, C: c, R: null })),
  ], legs: [
    { from: 'N', to: 'C', changes: [add(asset), add(page), index(n, c)], reuse: [], retain: [] },
    { from: 'C', to: 'R', changes: [{ path: page, before: c, after: null }, index(c, n)], reuse: [], retain: [asset] },
    { from: 'R', to: 'C', changes: [add(page), index(n, c)], reuse: [asset], retain: [] },
  ] }
  const receipt = sha(JSON.stringify(inv))
  const review = observed => reviewPreimage(inv, receipt, observed)
  const counts = result => result.stages.map(s => [s.changes, s.reuse, s.retain])
  const base = [[home, n]], actual = [...base, [page, c], [asset, c], [legacy, null]]
  const result = review(actual)
  assert.deepEqual(result.preserved, [asset, page])
  assert.equal(result.outsideNamesSha, sha(JSON.stringify([legacy])))
  assert.deepEqual(counts(result), [[1, 0, 0], [1, 0, 0], [1, 0, 0]])
  assert.deepEqual(counts(review(base)), [[3, 0, 0], [2, 0, 1], [2, 1, 0]])
  assert.throws(() => review([]), /N_PREIMAGE/)
  assert.throws(() => review([[home, c]]), /N_PREIMAGE/)
  for (const wrong of [n, { ...c, bytes: 0 }, null]) {
    assert.throws(() => review([...base, [page, wrong]]), /COLLISION/)
  }
  for (const path of [home, page + '/x', 'frontend/dist/assets', 'frontend/dist/ASSETS/x',
    'frontend/dist/HELP.html', 'frontend/dist/../dist/a', 'frontend/dist/nul.txt', 'backend/dist/old.js']) {
    assert.throws(() => review([...base, [path, c]]), /DUPLICATE|DIRECTORY|ALIAS|INVALID|EXECUTABLE/)
  }
  inv.legs[1].changes.shift()
  assert.throws(() => review(actual), /UNBOUND_INVENTORY/)
})
