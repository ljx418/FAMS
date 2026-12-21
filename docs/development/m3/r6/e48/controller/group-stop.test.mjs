import assert from 'node:assert/strict'
import { compileFunction } from 'node:vm'
import fs from 'node:fs'
import test from 'node:test'
import { script, patchGroupStop } from './group-stop.mjs'

const base = fs.readFileSync(process.env.E48_SAFETY_INPUT ||
  new URL('../../../../../../scripts/' + script, import.meta.url))
const patched = patchGroupStop(base)
const leader = { pid: 23, pgid: 23, uid: 400, startTime: '42', cwd: '/a', exe: '/b', command: ['n', 's'] }
const child = { ...leader, pid: 24 }
const initial = [leader]

// Take the exact verified functions, but use an in-memory process table,
// monotonic test clock and signal sink. No /proc or actual kill is used.
function subject(bytes, groups, identities, members = initial) {
  const span = (from, to) => {
    const source = bytes.toString()
    const start = source.indexOf(from)
    const end = source.indexOf(to, start)
    assert(start >= 0 && end > start)
    return source.slice(start, end).replace(/^export /gm, '')
  }
  const load = compileFunction(span('export function assertProcessIdentity', 'export function groupMembers') +
    span('export async function stopOwnedGroup', '// Keep the child handle') + '\nreturn stopOwnedGroup',
    ['assert', 'processIdentity', 'groupMembers', 'process', 'delay', 'Date'])
  const signals = []
  let clock = 0
  const stop = load(assert, pid => {
    assert(identities.length, 'unexpected identity check')
    const current = identities.shift()
    if (current instanceof Error) throw current
    if (current) assert.equal(pid, current.pid)
    return current
  }, pgid => {
    assert.equal(pgid, leader.pid)
    assert(groups.length, 'unexpected group check')
    return groups.shift()
  }, { kill: (...pair) => signals.push(pair) }, ms => { clock += ms }, { now: () => clock })
  return { run: () => stop(leader, members, 100), signals, groups, identities }
}

test('original loses a member between enumeration and reread after TERM', async () => {
  const s = subject(base, [initial, initial, []], [leader, leader, null])
  await assert.rejects(s.run, /owned process disappeared/)
  assert.deepEqual(s.signals, [[-23, 'SIGTERM']])
  assert.deepEqual(s.groups, [[]])
})
test('patched: rescan, no second signal; cannot succeed on the null read alone', async () => {
  const s = subject(patched, [initial, initial, []], [leader, leader, null])
  await s.run()
  assert.deepEqual(s.signals, [[-23, 'SIGTERM']])
  assert.deepEqual(s.groups, [])
  assert.deepEqual(s.identities, [])
})
test('one disappearing worker cannot hide another member', async () => {
  const all = [leader, child]
  const s = subject(patched, [all, all, [child]], [leader, child, leader, null, child, child], all)
  await assert.rejects(s.run, /FRONTEND_STOP_NOT_CONFIRMED/)
  assert.deepEqual(s.signals, [[-23, 'SIGTERM']])
  assert.deepEqual(s.identities, [])
})
test('fresh scan finds a new unowned member', async () => {
  const s = subject(patched, [initial, initial, [child]], [leader, leader, null])
  await assert.rejects(s.run, /UNKNOWN_GROUP_MEMBER/)
  assert.equal(s.signals.length, 1)
})
test('pre-signal disappearance is never accepted', async () => {
  for (const records of [[null], [leader, null]]) {
    const s = subject(patched, [initial], records)
    await assert.rejects(s.run, /owned process disappeared/)
    assert.equal(s.signals.length, 0)
  }
})
test('pre-signal group mismatch cannot be hidden by a later matching identity', async () => {
  const s = subject(patched, [[{ ...leader, uid: 1 }]], [leader])
  await assert.rejects(s.run, /PROCESS_IDENTITY_CONFLICT:uid/)
  assert.equal(s.signals.length, 0)
})
for (const [key, value] of Object.entries({ uid: 2, startTime: '45', pgid: 4, cwd: '/', exe: '/d', command: [] })) {
  test(key + ' change on either post-signal observation is fatal', async () => {
    const drift = { ...leader, [key]: value }
    await assert.rejects(subject(patched, [initial, [drift]], [leader, leader, null]).run, /PROCESS_IDENTITY_CONFLICT/)
    await assert.rejects(subject(patched, [initial, initial], [leader, leader, drift]).run, /PROCESS_IDENTITY_CONFLICT/)
  })
}
test('permission and unrelated errors propagate unchanged', async () => {
  for (const code of ['EACCES', 'EIO', 'ESRCH']) {
    const e = Object.assign(Error('test'), { code })
    await assert.rejects(subject(patched, [initial, initial], [leader, leader, e]).run, thrown => thrown === e)
  }
})
test('nonempty group at deadline still fails even if members disappear on second reads', async () => {
  const s = subject(patched, [initial, initial, initial], [leader, leader, null, null])
  await assert.rejects(s.run, /FRONTEND_STOP_NOT_CONFIRMED/)
  assert.equal(s.signals.length, 1)
})
test('refuse drift and duplicate patch', () => {
  assert.throws(() => patchGroupStop(Buffer.concat([base, Buffer.from(' ')])))
  assert.throws(() => patchGroupStop(patched))
})
