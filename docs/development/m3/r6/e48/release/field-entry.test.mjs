import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createHash } from 'node:crypto'
import { fileIdentity } from '../controller/maintenance-reader.mjs'
import { prepareHandoff, verifyRelease } from './field-entry.mjs'

const root = process.env.E48_PACKAGED_RUNS_340_ROOT
const sha = b => createHash('sha256').update(b).digest('hex')

// No runtime, real database or signal. The last callback always fails before
// it could request a stop. This tests dispatch, NOT successful maintenance.
function sample(t) {
  const dir = fs.mkdtempSync('/dev/shm/e48-entry-')
  t.after(() => fs.rmSync(dir, { recursive:true }))
  const sub = n => { fs.mkdirSync(dir + '/' + n); return dir + '/' + n }
  const lease = sub('lease'), backupDir = sub('backup'), journal = sub('journal')
  const database = dir + '/data.db', bytes = Buffer.alloc(4096, 65)
  fs.writeFileSync(database, bytes)
  fs.writeFileSync(lease + '/owner.json', '{}')
  for (let i=0; i<3; i++) {
    const backupPath = backupDir + '/' + i + '.db'
    fs.writeFileSync(backupPath, bytes)
    fs.writeFileSync(backupPath + '.manifest.json', JSON.stringify({
      schemaVersion:'fams.sqlite-verified-backup.v1', databasePath:database,
      backupPath, backupSizeBytes:bytes.length, integrityCheck:'ok',
      foreignKeyViolationCount:0, sha256:sha(bytes),
    }))
  }
  const witness = Object.fromEntries(['preimage','config','dependencies','backups','history','controller','machine']
    .map(k => [k, sha(k)]))
  const observe = () => witness
  const expected = { info:{pid:17} }, auth = sha('not an approval')
  const publisher = prepareHandoff(root)
  const approved = { ...publisher.inspect({database,backupDir,observe}),
    scope:'FAMS-340-343-only', installation:'7fba0338196f65cb1d9643192ee1ba06e8e5566c99fa6fe7a0282f077483b39d',
    operator:'929799c482db0aac96009a6abf753b021b319760dc8782e190e9c2fde3d33ad1', authorization:auth, trade:false, replay:false,
    owner:fileIdentity(lease + '/owner.json'), database, backupDir, lease, journal,
    backend:sha(JSON.stringify(expected)) }
  const write = () => {
    const file = dir + '/exercise.json', body = JSON.stringify(approved)
    fs.writeFileSync(file, body)
    return { path:file, sha256:sha(body) }
  }
  const state = { ready:expected, calls:0, permitted:true }
  const runtime = { observe:() => state.ready,
    stopReviewed:async (target, custody, remaining) => {
      ++state.calls
      assert.deepEqual(target,expected)
      assert(custody() && remaining() > 0)
      throw Error('EXERCISE_NO_SIGNAL')
    } }
  const instruction = write()
  const attempt = () => publisher.begin({ database, backupDir, lease, expected, runtime,
    instruction, observe, fence:(a,h) => state.permitted && a === auth && h === instruction.sha256 })
  return { attempt, write, approved, instruction, state, witness, journal, database, backupDir }
}

test('the release desk cannot self-issue a valid budget from an empty directory', t => {
  const dir = fs.mkdtempSync('/dev/shm/e48-missing-')
  t.after(() => fs.rmdirSync(dir))
  assert.throws(() => verifyRelease(dir), /ENOENT/)
})

test('review raw evidence and dispatch once, no signal', { skip:!root }, async t => {
  const p = verifyRelease(root)
  assert.equal(p.scope,'offline-review-only')
  assert(p.budget.cutoffMs <= 120000 && p.budget.headroomMs > 0)
  const s = sample(t)
  for (const name of Object.keys(s.witness)) {
    const original = s.witness[name]
    s.witness[name] = sha('different')
    assert.throws(s.attempt,/FIELD_WITNESS_DRIFT/)
    s.witness[name] = original
  }
  for (const [key, value] of Object.entries({ release:sha('old'), files:sha('other'),
      database:'different', owner:'different', sealed:sha('wrong'), installation:sha('242'), operator:sha('superseded'),
      trade:true, replay:true, scope:'242', backend:sha('wrong') })) {
    const saved = s.approved[key]
    s.approved[key] = value
    Object.assign(s.instruction, s.write())
    assert.throws(s.attempt, /FIELD_/)
    s.approved[key] = saved
  }
  Object.assign(s.instruction, s.write())
  s.state.permitted = false
  assert.throws(s.attempt, /FIELD_LEASE_DRIFT/)
  s.state.permitted = true
  s.state.ready = null
  assert.throws(s.attempt, /FIELD_RUNTIME/)
  s.state.ready = { info:{pid:17} }
  assert.equal(s.state.calls, 0)
  assert.deepEqual(fs.readdirSync(s.journal), [])
  await assert.rejects(s.attempt(), /EXERCISE_NO_SIGNAL/)
  const stamp = JSON.parse(fs.readFileSync(s.journal + '/field-stop.json'))
  assert.equal(stamp.sealed, s.approved.sealed)
  assert(Math.abs(stamp.recoverBy-stamp.t0-300000) < 0.001)
  assert(Math.abs(stamp.decideBy-stamp.t0-p.budget.cutoffMs) < 0.001)
  assert.throws(s.attempt, /FIELD_ALREADY_DISPATCHED/)
  assert.equal(s.state.calls, 1)
})

test('changed batch, ledger or backup never reaches stop', { skip:!root }, t => {
  const s = sample(t)
  fs.appendFileSync(s.instruction.path,' ')
  assert.throws(s.attempt,/FIELD_CONTENT/)
  Object.assign(s.instruction,s.write())
  fs.appendFileSync(s.database,'x')
  assert.throws(s.attempt, /FIELD_NOT_COVERED/)
  fs.truncateSync(s.database,4096)
  assert.throws(s.attempt,/FIELD_FILES_DRIFT/)
  fs.unlinkSync(s.backupDir+'/1.db.manifest.json')
  fs.unlinkSync(s.backupDir+'/1.db')
  assert.throws(s.attempt,/FIELD_COUNT/)
  assert.equal(s.state.calls,0)
  assert.deepEqual(fs.readdirSync(s.journal),[])
})
