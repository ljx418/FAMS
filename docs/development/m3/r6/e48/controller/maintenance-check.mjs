// Isolated, synthetic history only. Run inside the loopback /work fixture
// after collecting the 658 and 359 business receipts. Never start a host app.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import { createHash } from 'node:crypto'
import { bootIdentity, lockLifecycle, normalRuntime, portRows } from '../scripts/fams-lifecycle-coordination.mjs'
import { dbSnapshot } from './maintenance-reader.mjs'
import { ticks } from './maintenance-start.mjs'
import { checkClosed, openAfterReadback } from './maintenance-session.mjs'

const database = '/work/C/test.db'
const env = process.env
assert.equal(env.FAMS_ENVIRONMENT, 'development')
assert.equal(env.FAMS_SQLITE_DATABASE_PATH, database)
assert.equal(fs.realpathSync(database), database)
assert.deepEqual(Object.keys(os.networkInterfaces()), ['lo'])
assert(!fs.existsSync('/mnt/c'))
const read = name => fs.readFileSync('/work/' + name)
const ledger = read('ledger.json')
const { plan } = JSON.parse(read('release/bplus/assembly-242.json'))
const legacy = JSON.parse(read('legacy.json'))
assert.equal(legacy.tonghuashun.reviewId, 'synthetic-conflict-review')
const boot = bootIdentity()
const sha = v => createHash('sha256').update(v).digest('hex')
const digest = dbSnapshot(database)
const pending = process.argv[2] === '--pending'
assert.deepEqual(process.argv.slice(2), pending ? ['--pending'] : [])
let expectedWatermark

async function closedFailures(options) {
  const { input } = options
  const reject = async (patch, error, seen = []) => {
    const events = []
    await assert.rejects(openAfterReadback({ ...options, effect:row => events.push(Object.keys(row)[0]),
      ...patch }), error)
    assert.deepEqual(events, seen)
    assert.equal(dbSnapshot(database), digest)
    assert.equal(portRows(4000).length, 0)
    assert(!fs.existsSync(database + '.writer.lock'))
  }
  if (pending) {
    await reject({}, /RECOVERY_WORK_PENDING/)
    console.log('pending refused')
    return
  }
  await reject({ fence:() => false }, /FENCE_DRIFT/)
  await reject({ input:{ ...input, role:'N' } }, /^Error: ROLE$/)
  await reject({ input:{ ...input, mode:'strict' } }, /STRICT_ONLY/)
  const mismatch = structuredClone(input.loaded)
  mismatch.web.startTicks = '1'
  await reject({ input:{ ...input, loaded:mismatch } }, /CHECK_FAILED/)
  const changed = structuredClone(input.pins)
  changed.tonghuashun.reportSha256 = 'd'.repeat(64)
  await reject({ input:{ ...input, pins:changed } }, /UNBOUND_SCOPE/)
  const { acquireGate } = await import('../scripts/fams-writer-admission-gate.mjs')
  const busy = acquireGate(database)
  try { await reject({}, /ADMISSION_NOT_CLEAR/) }
  finally { busy.release() }
  let valid = true
  const effects = []
  await reject({
    fence:() => valid && options.fence(),
    effect:row => { valid = false; effects.push(Object.keys(row)[0]) },
  }, /FENCE_DRIFT/)
  assert.deepEqual(effects, ['readback'])
  console.log('refusals', 7)
}

for (const role of pending ? ['C'] : ['N','R','C']) {
  const root = '/work/' + role
  const runtime = root + '/.runtime', lease = root + '/.maintenance-lease'
  fs.mkdirSync(runtime, { mode:0o700 })
  fs.mkdirSync(root + '/logs', { recursive:true, mode:0o700 })
  const life = normalRuntime(root, { env, lease })
  const lock = lockLifecycle(runtime)
  const verify = () => { lock.verify(); return true }
  try {
    const web = await life.launch('frontend', { fence:verify, timeout:8000 })
    const loaded = {
      bootId:boot.bootId, web:{ pid:web.info.pid, startTicks:web.info.startTime },
      slot:plan.slots[role].hash, ledger:plan.contract.rows.sha256, backend:plan[role].digest,
    }
    for (const mode of role === 'C' && !pending ? ['archive','strict'] : ['archive']) {
      const pins = { ...(mode === 'archive' ? legacy : JSON.parse(read('pins.json'))), backend:loaded.backend }
      const authority = {
        schemaVersion:'fams.readback-custody.v1', pid:process.pid, startTicks:ticks(process.pid), ...boot,
        root, mode, authorizedPins:sha(JSON.stringify({ alipay:pins.alipay, tonghuashun:pins.tonghuashun })),
      }
      fs.mkdirSync(lease, { mode:0o700 })
      fs.writeFileSync(lease + '/owner.json', JSON.stringify(authority), { flag:'wx', mode:0o600 })
      const input = { role, pins, loaded, mode, ledger }
      const options = { root, env, lease, fence:verify, input, database, digest, expectedWatermark }
      if (role === 'C' && mode === 'archive') await closedFailures(options)
      if (mode === 'strict') {
        const events = []
        const { receipt, normal, ready } = await openAfterReadback({ ...options, timeout:12000,
          effect:row => events.push(Object.keys(row)[0]) })
        assert.deepEqual(events, ['readback','spawnPid','handoff'])
        console.log('normal', receipt.verdict, normal.verdict, normal.requests, events)
        await life.stop('backend', ready, verify)
        assert.equal(portRows(4000).length, 0)
        assert(!fs.existsSync(database + '.writer.lock'))
      } else if (!pending) {
        const result = await checkClosed(options)
        console.log(role, mode, result.verdict, result.requests, result.released, result.watermark.slice(0,8))
        expectedWatermark = result.watermark
        assert.equal(dbSnapshot(database), digest)
      }
      fs.unlinkSync(lease + '/owner.json')
      fs.rmdirSync(lease)
    }
    await life.stop('frontend', web, verify)
    assert.equal(portRows(3000).length, 0)
  } finally { lock.release() }
}
