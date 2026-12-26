import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { comparePrestart } from './compare-prestart.mjs'
const A = 'a'.repeat(64), B = 'b'.repeat(64), C = 'c'.repeat(64)
let alive = false
function fixture() {
  const key = randomUUID(), busyId = randomUUID()
  const nStart = { version: 'N', commandId: randomUUID(),
    status: 'succeeded', pid: 4242, writerLock: { present: true,
    pid: 4242, nonce: 'n-1' }, gate: { busy: true },
    loaded: { version: 'N', digest: A } }
  const nStop = { label: 'N-before-C', previousPid: 4242,
    commandId: randomUUID(), status: 'succeeded',
    writerLockPresent: false, gateBusy: false, backendPort: [] }
  const ack = { status: 202, body: { status: 'queued',
    action: 'restart', target: 'backend', requestId: key,
    commandId: busyId, retryable: false } }
  const result = { status: 'failed', action: 'restart',
    target: 'backend', requestId: key, commandId: busyId,
    retryable: false, error: 'service_operation_failed',
    preStart: { stage: 'pre-spawn-log-open', code: 'EISDIR',
    requestId: key, commandId: busyId } }
  return { prior: { nStart: nStart, nStop: nStop, key: key,
    busyId: busyId, ledger: { dev: '2049', ino: '77', digest: C } },
    loaded: { version: 'C', digest: B, mountOptions: 'ro,relatime' },
    ack: ack, result: result,
    post: { dev: '2049', ino: '77', digest: C } }
}
const run = (f) => comparePrestart(f.prior, f.loaded, f.ack, f.result,
  f.post)
function globals(t) {
  const names = ['assert', 'DIST', 'EXPECTED_C', 'processIdentity']
  const keep = names.map((k) => [k, Object.getOwnPropertyDescriptor(
    globalThis, k)])
  globalThis.assert = assert
  globalThis.DIST = { N: { digest: A } }
  globalThis.EXPECTED_C = { digest: B }
  globalThis.processIdentity = () => (alive ? { pid: 4242 } : null)
  t.after(() => {
    alive = false
    for (const [k, d] of keep) {
      if (d) Object.defineProperty(globalThis, k, d)
      else delete globalThis[k]
    }
  })
}
test('legal synthetic stays diagnostic', (t) => {
  globals(t)
  const out = run(fixture())
  assert.equal(out.allowRollback, false)
  assert.equal(out.rollback, 'not-adjudicated')
  assert.equal(Object.hasOwn(out, 'nonce'), false)
})
test('rejects synthetic negatives', (t) => {
  globals(t)
  const cases = [
    ['wrong target', (f) => {
      f.ack.body.target = 'frontend'
      f.result.target = 'frontend' }],
    ['wrong action', (f) => {
      f.ack.body.action = 'stop'
      f.result.action = 'stop' }],
    ['wrong retryable', (f) => {
      f.ack.body.retryable = true
      f.result.retryable = true }],
    ['mixed batch id', (f) => { f.result.commandId = randomUUID() }],
    ['ledger drift', (f) => { f.post.digest = 'd'.repeat(64) }],
    ['mount alias ro', (f) => {
      f.loaded.mountOptions = 'errors=remount-ro' }],
    ['cleanupPending', (f) => { f.result.cleanupPending = true }],
    ['effects', (f) => { f.result.effects = [] }],
    ['writer not gone', () => { alive = true }]
  ]
  for (const [name, mutate] of cases) {
    const f = fixture()
    mutate(f)
    assert.throws(() => run(f), (e) => e && e.code === 'ERR_ASSERTION',
      name)
  }
})
