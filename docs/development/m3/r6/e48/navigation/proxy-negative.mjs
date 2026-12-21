// Mutate only copies of the private receipts. No service or network access.
import test from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { read, sha } from '../integration/plan.mjs'
import { decode } from '../controller/verify.mjs'
import { audit } from './proxy-audit.mjs'

const known = JSON.parse(read(fileURLToPath(new URL('./k11-proxy.json', import.meta.url))))
const failed = read(process.argv[2], known.failed.raw)
const passed = read(process.argv[3], known.verified.raw)
test('preserved original failure is never success', () => {
  const event = failed.toString().split('\n').find(l => l.startsWith('{"phase":"stop-trace",'))
  const trace = JSON.parse(event)
  assert(trace.pending && trace.refused && trace.wrapped && trace.kind === known.failed.kind)
  assert.equal(trace.reason, known.failed.reason)
  assert.throws(() => decode(failed, 'K11'))
  assert.throws(() => audit(failed))
})
test('verified result, no cross-credit', () => {
  const { driver, ...result } = known.verified
  assert.deepEqual(audit(passed), result)
  assert.throws(() => decode(passed, 'K11'))
})
const lines = passed.toString().split('\n')
const prefix = 'E48_PROXY '
const events = lines.flatMap((line, i) => line.startsWith(prefix) ? [i] : [])
function reject(rewrite) {
  const next = lines.slice()
  rewrite(next)
  const changed = Buffer.from(next.join('\n'))
  assert.notEqual(sha(changed), sha(passed))
  assert.throws(() => audit(changed))
}
for (const [label, n, patch] of [
  ['preview process changed', 2, { pid: 0 }], ['role changed', 0, { role: 'C' }],
  ['wrong index', 1, { index: 'same' }], ['asset omitted', 4, { files: 96 }],
  ['retained resources missing', 2, { retained: 38 }], ['reuse drift', 6, { reused: 95 }],
  ['authorization bypass', 2, { requests: Array(8).fill(200) }],
  ['false success during failure', 3, { status: 200 }], ['missing readback', 6, { continuation: null }],
  ['wrong review', 4, { continuation: 'wrong' }], ['write during read', 0, { unchanged: false }],
  ['port still bound', 8, { portFree: false }], ['process unconfirmed', 8, { exited: false }],
]) test(label, () => reject(rows => {
  const i = events[n]
  rows[i] = prefix + JSON.stringify({ ...JSON.parse(rows[i].slice(prefix.length)), ...patch })
}))
test('dropped Vite evidence', () => reject(r => r.splice(r.findIndex(line => line.startsWith('{"version":')), 1)))
test('repeated outage', () => reject(r => r.splice(events[1], 0, r[events[1]])))
test('event in wrong backend window', () => reject(r => {
  const i = events[1]
  ;[r[i], r[i + 1]] = [r[i + 1], r[i]]
}))
test('script substitution in both copies', () => reject(rows => {
  for (const [i, line] of rows.entries()) rows[i] = line.replaceAll(known.verified.maintenance, '0'.repeat(64))
}))
test('wrong control confirmation', () => reject(rows => {
  const i = rows.findIndex(l => l.startsWith('E48_K11L_CONTROL '))
  rows[i] = rows[i].replace('"verifiedBy":"lifecycle.stop"', '"verifiedBy":"unknown"')
}))
