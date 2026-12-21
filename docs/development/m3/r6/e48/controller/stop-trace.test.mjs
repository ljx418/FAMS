import assert from 'node:assert/strict'
import test from 'node:test'
import { stopTrace } from './stop-trace.mjs'
import { verifyStop } from './verify.mjs'

test('a refused stop preserves the technical category without error payloads', () => {
  const pending = { code: 'SERVICE_STOP_PENDING', cause: {
    code: 'ERR_ASSERTION', message: 'PROCESS_IDENTITY_CONFLICT:argv\nunexpected payload' } }
  const result = stopTrace({ code: 'STOP_CONFIRMATION_REFUSED', reason: 'wrapped_cause_present',
    originalError: pending })
  assert.deepEqual(result, { result: 'threw', pending: true, refused: true, reason: 'wrapped_cause_present',
    wrapped: true, kind: 'PROCESS_IDENTITY_CONFLICT:argv', code: 'ERR_ASSERTION', syscall: null })
  assert.equal(stopTrace({ cause: Error('owned process disappeared') }).kind, 'owned process disappeared')
  assert.equal(stopTrace({ cause: Error('/private/log') }).kind, 'other')
  assert.equal(stopTrace({ cause: { code: 'ESRCH', syscall: 'kill' } }).syscall, 'kill')
})

test('a first-attempt stop cannot carry a failure or confirmation', () => {
  const stop = { stopped: true, verifiedBy: 'lifecycle.stop', mode: 'first-attempt',
    lifecycleStopError: null, confirmation: null }
  verifyStop(stop)
  assert.throws(() => verifyStop({ ...stop, lifecycleStopError: {} }))
  assert.throws(() => verifyStop({ ...stop, confirmation: {} }))
})

test('restricted confirmation stays bound to the original deadline, identity and retirement', () => {
  const error = { code: 'SERVICE_STOP_PENDING', message: 'Stop identity could not be verified: controller' }
  const mode = 'restricted-confirmation'
  const confirmation = { protocol: 'fams.c46.stop-confirmation.v2', mode, confirmed: true, side: 'controller',
    port: 4011, pid: 7, pgid: 7, observedMs: 17, budgetMs: 20000,
    checks: { fence: true, records: true, boot: true, members: 0, liveMembers: 0, ports: 0, pidState: null, lifecycleObserve: null },
    originalError: { ...error, cause: null, signalStarted: null } }
  const stop = { stopped: true, verifiedBy: mode, mode, pid: 7, lifecycleStopError: error, confirmation }
  verifyStop(stop)
  for (const change of [
    { protocol: 'v1' }, { confirmed: false }, { pid: 17 }, { pgid: 19 }, { side: 'backend' },
    { port: 4000 }, { budgetMs: 30000 }, { observedMs: 20000 }, { observedMs: -1 },
    { originalError: { ...confirmation.originalError, cause: {} } },
    { originalError: { ...confirmation.originalError, signalStarted: false } },
    { checks: { ...confirmation.checks, ports: 1 } }, { checks: { ...confirmation.checks, pidState: 'R' } },
    { checks: { ...confirmation.checks, fence: false } },
  ]) assert.throws(() => verifyStop({ ...stop, confirmation: { ...confirmation, ...change } }))
})
