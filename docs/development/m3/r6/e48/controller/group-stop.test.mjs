import assert from 'node:assert/strict'
import { compileFunction } from 'node:vm'
import fs from 'node:fs'
import test from 'node:test'
import { script, patchGroupStop } from './group-stop.mjs'
import { maintenanceSafety } from './maintenance-kit.mjs'

const base = fs.readFileSync(process.env.E48_SAFETY_INPUT ||
  new URL('../../../../../../scripts/' + script, import.meta.url))
const patched = patchGroupStop(base)
const operator = maintenanceSafety(patched.toString())
const leader = { pid: 23, pgid: 23, uid: 400, startTime: '42', cwd: '/a', exe: '/b', command: ['n', 's'] }
const child = { ...leader, pid: 24 }
const initial = [leader]

function snapshot(source, {gone=false, state='S', start='42', pgid=23, argv='n\0s\0', endArgv=argv}={}) {
  const body=source.slice(source.indexOf('export function processIdentity'),source.indexOf('export function assertProcessIdentity'))
  const identity=compileFunction(body.replace('export ', '')+'\nreturn processIdentity', ['fs','assert'])
  let calls=0, commands=0, exiting=false
  const stat=(flag,group,time)=>`23 (proc) ${flag} 1 ${group} ${'0 '.repeat(16)}${time}`
  return identity({
    readFileSync(file) {
      if (file==='/proc/23/stat') return ++calls===1 ? stat('S',23,'42') : stat(state,pgid,start)
      if (file==='/proc/23/status') return 'Uid: 400'
      assert.equal(file,'/proc/23/cmdline')
      exiting=gone
      return ++commands===1 ? argv : endArgv
    },
    readlinkSync(file) {
      if (exiting) throw Object.assign(Error('gone'),{code:'ENOENT'})
      if (file==='/proc/23/cwd') return '/a'
      assert.equal(file,'/proc/23/exe')
      return '/b'
    },
  },assert)(23)
}

test('operator: torn argv observation during exit is not a live identity',()=>{
  const torn={argv:'',gone:true}
  assert.deepEqual(snapshot(patched.toString(),torn).command,[])
  assert.equal(snapshot(operator,torn),null)
  assert.equal(snapshot(operator,{argv:'',state:'Z'}),null)
  assert.deepEqual(snapshot(operator).command,leader.command)
  assert.throws(()=>snapshot(operator,{state:'Z',start:'43'}),/PROCESS_IDENTITY_CONFLICT:startTime/)
  assert.throws(()=>snapshot(operator,{pgid:24}),/PROCESS_IDENTITY_CONFLICT:pgid/)
  assert.throws(()=>maintenanceSafety(operator),/SAFETY_PREIMAGE/)
})

test('operator: same generation with a changed live command fails before signalling',()=>{
  for (const endArgv of ['n\0other\0','']) {
    assert.throws(()=>snapshot(operator,{endArgv}),/PROCESS_IDENTITY_CONFLICT:argv/)
  }
  assert.equal(snapshot(operator,{endArgv:'',state:'Z'}),null)
})

test('operator: a live empty command still fails, disappearance requires another scan',async()=>{
  const live=snapshot(operator,{argv:''})
  const pre=subject(operator,[[live]],[leader])
  await assert.rejects(pre.run,/PROCESS_IDENTITY_CONFLICT:argv/)
  assert.deepEqual(pre.signals,[])
  for (const s of [subject(operator,[initial,[live]],[leader,leader]),
    subject(operator,[initial,initial],[leader,leader,live])]) {
    await assert.rejects(s.run,/PROCESS_IDENTITY_CONFLICT:argv/)
    assert.deepEqual(s.signals,[[-23,'SIGTERM']])
  }
  const gone=snapshot(operator,{argv:'',state:'Z'})
  const rescan=subject(operator,[initial,initial,[child]],[leader,leader,gone])
  await assert.rejects(rescan.run,/UNKNOWN_GROUP_MEMBER/)
  assert.deepEqual(rescan.signals,[[-23,'SIGTERM']])
})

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
