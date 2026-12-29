// Exercise the real restart classifier against the complete candidate ledger.
// Paths, byte counts and hashes only: this is not an installation or a live switch.
import assert from 'node:assert/strict'
import { pin } from '../../integration/plan.mjs'
import { inventory, resumeAt } from '../compact.mjs'
import { reviewInputs } from '../candidate-review.mjs'
import { buildCapturePlan, buildCaptureRowPlan, buildChannelPlan, buildSleevePlan, buildReanchorPlan, buildHistoryPlan, buildPlan, buildS1Plan, historyCliArgs } from './candidate-plan.mjs'
import { S1_EXPECTED, s1CliArgs } from './s1-assembly.mjs'

// 裸参数闸门：未知选项、空值与缺参 UNKNOWN_ARGUMENT，叠参按原长度文案拒绝；先于文件访问。
function bareWork(argv) {
  const work = argv[2]
  assert(typeof work === 'string' && work.length > 0 && !work.startsWith('-'), 'UNKNOWN_ARGUMENT')
  assert.equal(argv.length, 3, 'node candidate-recovery.mjs [--s1|--history|--capture|--capture-row|--channel|--sleeves|--reanchor] WORK')
  return work
}

const s1 = s1CliArgs(process.argv, { changes: false })
const history = historyCliArgs(process.argv, { changes: false })
const [node, script, option, ...args] = process.argv
const capture = option === '--reanchor' ? buildReanchorPlan
  : option === '--sleeves' ? buildSleevePlan : option === '--channel' ? buildChannelPlan
  : option === '--capture-row' ? buildCaptureRowPlan : option === '--capture' ? buildCapturePlan : null
const work = s1 ? s1.work : history ? history.work : bareWork(capture ? [node, script, ...args] : process.argv)
const base = capture ? await capture(work) : s1 ? await buildS1Plan(work, S1_EXPECTED.scope)
  : history ? await buildHistoryPlan(work) : await buildPlan(work)
const { rows, artifacts, manifest } = base
const { steps, layout, compact } = s1 || history || capture ? base.deps : await reviewInputs(work)
const plan = layout(rows, steps)
assert.deepEqual(plan.summary, manifest.slots)
const { trees, moves, budget } = compact(plan)
assert.deepEqual(budget, manifest.budget)

const files = new Map()
for (const [slot, tree] of Object.entries(trees)) {
  for (const [path, meta] of Object.entries(tree)) {
    files.set(slot + '/' + path, { sha: meta.sha256, bytes: meta.bytes })
  }
}

function match(slot, role) {
  const prefix = slot + '/'
  const found = new Map()
  for (const [name, entry] of files) {
    if (name.startsWith(prefix)) found.set(name.slice(prefix.length), entry)
  }
  assert.equal(found.size, manifest.slots[role].files)
  for (const [path, meta] of Object.entries(plan[role])) {
    assert.deepEqual(found.get(path), { sha: meta.sha256, bytes: meta.bytes }, path)
  }
  if (role === 'R') {
    // Capture revisions also carry rollback pins that are materialized only at assembly.
    for (const { path, after } of manifest.rollback) {
      assert.deepEqual(found.get(path), { sha: after.sha256, bytes: after.bytes }, path)
    }
    for (const [path, bytes] of artifacts) {
      const file = found.get(path)
      assert.deepEqual(pin(bytes), { sha256: file.sha, bytes: file.bytes })
    }
  }
}

function move(state, step) {
  assert.equal(state.get(step.from)?.sha, step.sha)
  assert(!state.has(step.to))
  state.set(step.to, state.get(step.from))
  state.delete(step.from)
}

const checked = []
let refused = 0
match('base', 'N')
for (const [index, leg] of moves.entries()) {
  const before = inventory(files)
  const first = leg[0]
  function reject(change, cause) {
    const changed = new Map(files)
    change(changed)
    assert.throws(() => resumeAt(leg, changed, before), cause)
    refused++
  }
  reject(s => s.delete(first.from), /move missing or ambiguous/)
  reject(s => s.set(first.to, s.get(first.from)), /move missing or ambiguous/)
  const later = leg.slice(1).find(m => !files.has(m.to) && files.has(m.from) && m.from !== first.from)
  assert(later)
  reject(s => move(s, later), /non-contiguous move sequence/)
  const touched = new Set(leg.flatMap(m => [m.from, m.to]))
  const stable = [...files.keys()].find(k => !touched.has(k))
  assert(stable)
  reject(s => s.set(stable, { ...s.get(stable), sha: '0'.repeat(64) }), /preimage or inode changed/)
  for (let n = 0; n <= leg.length; n++) {
    assert.equal(resumeAt(leg, files, before), n)
    if (n < leg.length) move(files, leg[n])
  }
  const to = manifest.contract.legs[index].to
  match(to === 'R' ? 'base' : 'next', to)
  checked.push(leg.length + 1)
}
for (const [path, meta] of Object.entries(plan.save)) {
  assert.deepEqual(files.get('undo/' + path), { sha: meta.sha256, bytes: meta.bytes })
}
console.log(JSON.stringify({ scope: 'in-memory-ledger-only', rows: manifest.contract.rows.sha256,
  checked, refused, saved: Object.keys(plan.save).length }))
