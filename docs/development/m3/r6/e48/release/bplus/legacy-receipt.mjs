// Reproduce the N / original R tab's pending state, not a browser or upgrade pass.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import vm from 'node:vm'

const sha = data => createHash('sha256').update(data).digest('hex')
const chunks = []
let size = 0
for await (const chunk of process.stdin) {
  size += chunk.length
  assert(size <= 95849, 'unexpected baseline size')
  chunks.push(chunk)
}
const raw = Buffer.concat(chunks)
assert.equal(sha(raw), '0dc88581457877195e63748d5aa851e9c0ad1375e0f819d96f3e4013a4cff6b1', 'not the pinned N review chunk')
const js = raw.toString('utf8')
const keysAt = js.indexOf('const $t=s=>JSON.stringify([s.userId')
const keys = js.slice(keysAt, js.indexOf('const be=(s,a,l)=>s===a'))
const decode = js.slice(js.indexOf('const L=s=>s&&typeof s=="object"'), keysAt)
  + js.slice(js.indexOf('function Fe(s,a,l){'), js.indexOf('function zr(s)'))
assert.equal(sha(keys), '6c0b8f643618de6ddaf844c18d10dc0d57df9d22e99d533e81a40fc30519f7b3')
assert.equal(sha(decode), 'a296e764059c8586272c217b4ab3858cdf5e1b2739cbf08c40f0a748a26707cb')
const { $t, qr, Br, Sa } = vm.runInNewContext(
  keys + ';' + decode + ';({$t,qr,Br,Sa})', Object.create(null), { timeout: 500 })

const input = { userId: 'test', sessionType: 'manual', portfolioChangedSinceLastCapture: false }
const legacy = { required: true, passed: true, source: 'llm', status: 'available' }
const off = { required: false, passed: false, source: null, status: 'not_requested', attemptCount: 0, failureCode: null }
for (const [label, gate, status, operationId, expected, keep] of [
  ['legacy', legacy, 'completed', 'op', 'completed', false],
  ['no-explanation', off, 'completed', 'op', 'unknown', true],
  ['running', off, 'running', 'op', 'running', true],
  ['queued', off, 'queued', 'op', 'queued', true],
  ['mismatch', legacy, 'completed', 'other', 'unknown', true],
  ['failed', off, 'failed', 'op', 'failed', false],
]) {
  const pending = new Map()
  let issued = 0
  const generate = () => 'synthetic-' + (++issued)
  const body = qr(pending, input, generate)
  const report = { llmGate: gate, oneClickWorkflow: { currentAdvice: {}, readyForHumanReview: true } }
  const receipt = Sa({ started: true, operation: { id: operationId, status },
    review: { id: 'example', operationId: 'op', status, reportJson: JSON.stringify(report) } })
  assert.equal(receipt.state, expected, label)
  if (label !== 'mismatch') {
    assert.equal(receipt.reviewId, 'example')
    assert.equal(receipt.operationId, 'op')
  } else assert.equal(receipt.reviewId, undefined)
  Br(pending, body, receipt.state)
  assert.equal(pending.has($t(input)), keep)
  assert.equal(qr(pending, input, generate) === body, keep)
  assert.notEqual(qr(pending, { ...input, portfolioChangedSinceLastCapture: true }, generate).idempotencyKey, body.idempotencyKey)
  console.log('BASELINE_ONLY', label, receipt.state, keep ? 'held' : 'cleared')
}

// A surviving tab and a reloaded tab have different key lifetimes. Never send the test body.
const init = js.match(/\bqe=new Map;/g)
assert.deepEqual(init, ['qe=new Map;'])
assert(!js.includes('sessionStorage'))
const openTab = () => vm.runInNewContext(keys + ';' + decode + ';const ' + init[0] +
  '({pending:qe,qr,Br,Sa,St,ga})', Object.create(null), { timeout: 500 })
const old = openTab()
const body = old.qr(old.pending, input, () => 'key-1')
const progress = '当期建议复盘已完成'
const receipt = old.Sa({ started: true, operation: { id: 'op', status: 'completed', progressMessage: progress },
  review: { id: 'example', operationId: 'op', status: 'completed',
    report: { llmGate: off, oneClickWorkflow: { currentAdvice: { status: 'no_action' }, readyForHumanReview: true } } } })
assert.equal(receipt.progress, progress)
assert.equal(receipt.state, 'unknown')
assert(!old.St(off) && !old.ga(off))
old.Br(old.pending, body, receipt.state)
assert.equal(old.qr(old.pending, input, () => assert.fail('original tab reissued key')), body)
const reloaded = openTab()
assert.equal(reloaded.pending.size, 0)
assert.notEqual(reloaded.qr(reloaded.pending, input, () => 'key-2').idempotencyKey, body.idempotencyKey)
console.log('BASELINE_ONLY same-tab retained; reload lost key; no request sent')
