// Release desk for 340 + 343. The CLI only checks evidence, never starts a service.
// A live call needs the maintenance owner's *separate* one-batch preflight.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { inspectOriginalReceipts } from './readback.mjs'
import { fileIdentity } from '../controller/maintenance-reader.mjs'
import { fieldFiles, stopForHandoff } from '../controller/maintenance-session.mjs'
import { evaluateField } from '../controller/windows.mjs'

const receipt = 'd0dfc957d246a3373d57928e423211962f4e37eb95f8be1c9db0e9c9f06c2a46'
const operator = '929799c482db0aac96009a6abf753b021b319760dc8782e190e9c2fde3d33ad1'
const installation = '7fba0338196f65cb1d9643192ee1ba06e8e5566c99fa6fe7a0282f077483b39d'
const ledger = '6ce190918a4f9b929fdb68d13086a589a6df525b27448b4c6f5b20ed018aa352'
const sha = b => createHash('sha256').update(b).digest('hex')
const digest = value => sha(JSON.stringify(value))

// Relative imports have to be the exact modules from the reviewed archive.
const dependencies = {
  'controller/maintenance-probe.mjs': '2199cf19396bb5676efbd194f975e90fd0d59c4ae44e5a09931a7c7c0da97ef9',
  'controller/maintenance-reader.mjs': 'b8e29ea5bd921d811aa3a53a4a5965717e5e48216dd361faa641494089d28b6e',
  'controller/maintenance-session.mjs': '0468ccafca15ceb315117e2fe71241866c4b4ec1a5c46a641980afcdeb683af0',
  'controller/maintenance-start.mjs': '5f05946ed2276623a1a47a797bd768dd58671b8002484f116b439014025006d6',
  'controller/windows.mjs': 'c64b53e8b27925d712b9c56a973d701567640b99c64211482c71a24faf6176e8',
  'release/legacy-history.mjs': '1297bde59a5cd1b2c908dcfca9885cb5232c57ae25f9ff25a740135e3384b1f2',
  'release/readback.mjs': 'a23650f429e27df8214daad39de6ed7bc8483b8e8bbfa7993c975233a3d96bcd',
  'release/served-readback.mjs': '5df1dc04192e9ee697dfc2f6cda2514da57bdf76bd1e4bcc42bc844005ab1b68',
}

function verifyKit() {
  const dir = path.dirname(import.meta.dirname)
  for (const [file, hash] of Object.entries(dependencies)) checked(path.join(dir, file), hash)
}

function checked(file, expected, limit = 2 * 1024 * 1024) {
  const stamp = fileIdentity(file)
  assert(fs.statSync(file).size <= limit && /^[a-f0-9]{64}$/.test(expected), 'FIELD_SIZE_OR_PIN')
  const bytes = fs.readFileSync(file)
  assert(sha(bytes) === expected && fileIdentity(file) === stamp, 'FIELD_CONTENT')
  return bytes
}

// Trace every timed sample to the independent review, host DDL and raw log.
// Do not accept timings from a summary or a caller-supplied "pass".
function evidence(root) {
  const dir = root + '/handover-340-proof-6f7df7de/'
  const file = (name, hash) => JSON.parse(checked(dir + name, hash))
  const record = file('343-volume-budget.json', receipt)
  const read = name => file(name, record.source[name])
  const identity = read('343-volume-identity.json')
  const binding = read('343-volume-binding.json')
  const input = read('343-volume-receipts-8.json')
  const chain = read('343-volume-chain-8.json')
  const target = file('343-volume-reviewed-target.json', record.target)
  for (const [k,v] of Object.entries(identity))
    assert.equal(typeof v === 'string' ? v : digest(v), binding[k], 'FIELD_COMPONENT')
  assert.equal(identity.controller.operator, operator)
  assert.equal(binding.installation, installation)
  assert.equal(binding.ledger, ledger)
  const runs = [...input.calibration, ...input.runs]
  assert.equal(runs.length, 8)
  assert.equal(chain.keys.length, 8)
  assert.equal(new Set([...chain.hashes, target.proof]).size, 9)
  const verify = (key, hash) => {
    assert(/^[a-z0-9-]+$/.test(key))
    const r = file(key + '.review.json', hash)
    assert(r.key === key && r.seal === operator && r.retirement.doRetire === true, 'FIELD_REVIEW')
    assert.deepEqual(r.run.binding, binding)
    const lines = checked(dir + key + '.log', r.log).toString().split('\n')
    let text = ''
    for (const row of lines) if (row.startsWith('SECTION ')) {
      const [, at, data] = row.split(' ')
      assert.equal(+at, text.length)
      text += data
    }
    const raw = Buffer.from(text, 'base64')
    assert.equal(sha(raw), r.run.receipt)
    assert.deepEqual(JSON.parse(raw).workload, r.run.workload)
    const { ms, ...ddl } = r.run.workload.indexBuild
    assert.deepEqual(ddl, r.host.receipt)
    return r.run
  }
  runs.forEach((r, i) => assert.deepEqual(verify(chain.keys[i], chain.hashes[i]), r))
  const sample = verify('318-target343-2-idle-independent', target.proof)
  assert.equal(new Set([...runs, sample].map(r => r.receipt)).size, 9)
  for (const key of ['ledgerBytes','backupBytes','backupCount','readsMs','closedPairMs','openMs','timing','fixture','indexBuild'])
    assert.deepEqual(target[key], sample.workload[key], 'FIELD_BASELINE:' + key)
  assert.equal(input.calibration[0].recovered, 'N')
  const baseline = input.calibration[0].workload
  assert.deepEqual(target.noWriteOpening, { role:'N', proof:chain.hashes[0],
    openMs:baseline.openMs, timing:baseline.timing }, 'FIELD_ORIGINAL')
  assert.equal(digest([input, target]), record.sealed, 'FIELD_COMBINATION')
  const budget = evaluateField(input, binding, target)
  assert.deepEqual(budget, record.budget, 'FIELD_TIMING')
  return { review:{ binding, input, target }, budget, sealed:record.sealed }
}

function load(root) {
  verifyKit()
  assert(path.isAbsolute(root) && fs.realpathSync(root) === root, 'FIELD_PRIVATE_ROOT')
  const owner = fs.statSync(root)
  assert(owner.isDirectory() && owner.uid === process.getuid() && !(owner.mode & 0o077), 'FIELD_OWNER')
  checked(root + '/handover-340-6f7df7de/C-source-340.tar.xz',
    '85d59219251c6e54ac4332b34b0b4ad15111da5213c8e21a2353525a3ce3d309', 3 << 20)
  checked(root + '/handover-340-release-6f7df7de/FAMS-340-NCR.tar.xz', installation, 20 << 20)
  checked(root + '/handover-343-maintenance-6f7df7de/FAMS-340-maintenance.tar.xz', operator)
  return evidence(root)
}

export function verifyRelease(root) {
  const { sealed, budget } = load(root)
  return { scope:'offline-review-only', sealed, receipt, budget }
}


// The witness is taken by the single publisher AFTER independent package,
// preimage, history, dependency, three full backup and ownership checks.
// Keep the installation/host identity separate from synthetic timing inputs.
function exactTarget(review, size) {
  const { target } = review
  assert.equal(size.backupCount, target.backupCount, 'FIELD_COUNT')
  for (const key of ['ledgerBytes', 'backupBytes']) {
    assert(Number.isSafeInteger(size[key]) && size[key] > 0 && size[key] % 4096 === 0 &&
      size[key] <= target[key], 'FIELD_NOT_COVERED:' + key)
  }
  // Narrow the size comparison only. Carry all observed slow timings forward.
  const { ledgerBytes, backupCount, backupBytes } = size
  return { ...target, ledgerBytes, backupCount, backupBytes }
}

const witnessKeys = ['preimage','config','dependencies','backups','history','controller','machine']
function currentWitness(observe) {
  const snapshot = structuredClone(observe())
  assert.deepEqual(Object.keys(snapshot).sort(), [...witnessKeys].sort(), 'FIELD_WITNESS_SHAPE')
  for (const k of witnessKeys) assert.match(snapshot[k], /^[a-f0-9]{64}$/, 'FIELD_WITNESS:' + k)
  return digest(snapshot)
}

// Import from the verified private kit, in the same process that holds the
// launcher lock. No direct command-line switch, no default live target.
export function prepareHandoff(root) {
  const { review, sealed, budget } = load(root)
  function inspect({ database, backupDir, observe }) {
    const size = fieldFiles({ database, backupDir })
    const target = exactTarget(review, size)
    const live = evaluateField(review.input, review.binding, target)
    assert.equal(live.cutoffMs, budget.cutoffMs)
    assert.equal(live.slowestMs, budget.slowestMs)
    return { release:sealed, witness:currentWitness(observe), files:size.files,
      sealed:digest([review.input, target]), binding:structuredClone(review.binding) }
  }
  function begin({ instruction, expected, lease, runtime, fence, database, backupDir, observe }) {
    // The publisher independently pins the batch file under the owner lock.
    // It is not reconstructed from the files at the point of stopping.
    const { path:file, sha256:pin } = instruction
    const stamp = fileIdentity(file)
    const a = JSON.parse(checked(file, pin, 16384))
    assert.equal(a.scope, 'FAMS-340-343-only', 'FIELD_BATCH')
    assert.equal(a.database, database, 'FIELD_DATABASE')
    assert.equal(a.backupDir, backupDir, 'FIELD_BACKUP_ROOT')
    assert.equal(a.lease, lease, 'FIELD_LEASE_PATH')
    assert.equal(a.backend, digest(expected), 'FIELD_BACKEND')
    const generation = structuredClone(expected)
    assert.equal(a.release, sealed, 'FIELD_RELEASE')
    assert.deepEqual(a.binding, review.binding, 'FIELD_SCOPE')
    assert.equal(a.operator, operator, 'FIELD_KIT')
    assert.equal(a.installation, installation, 'FIELD_INSTALLATION')
    assert.match(a.authorization, /^[a-f0-9]{64}$/, 'FIELD_AUTHORITY')
    assert.equal(a.trade, false, 'FIELD_TRADE')
    assert.equal(a.replay, false, 'FIELD_REPLAY')
    assert.equal(a.owner, fileIdentity(lease + '/owner.json'), 'FIELD_LEASE')
    const target = exactTarget(review, fieldFiles({ database, backupDir }))
    const liveBinding = () => {
      assert.equal(currentWitness(observe), a.witness, 'FIELD_WITNESS_DRIFT')
      assert.deepEqual(runtime.observe('backend', { ignoreStopping:true }), generation, 'FIELD_RUNTIME')
      return structuredClone(review.binding)
    }
    return stopForHandoff({ review:{ ...review, target }, approved:a, expected:generation, lease, runtime,
      database, backupDir, liveBinding, fence:() => fileIdentity(file) === stamp && fence(a.authorization, pin) === true })
  }
  return Object.freeze({ inspect, begin })
}

// Read captured responses only; no GET, no repeat POST, no fallback to old history.
export function checkCurrent(pins, responses) {
  verifyKit()
  return inspectOriginalReceipts(pins, responses, 340)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , mode, input] = process.argv
  try {
    assert.equal(process.argv.length, 4)
    if (mode === '--review-only') {
      console.log(JSON.stringify(verifyRelease(input)))
    } else {
      assert.equal(mode, '--receipts-only')
      assert(!process.stdin.isTTY)
      const before = fileIdentity(input)
      assert(fs.statSync(input).size <= 16384)
      const pins = JSON.parse(fs.readFileSync(input))
      assert.equal(before, fileIdentity(input))
      const chunks = []
      let size = 0
      for await (const data of process.stdin) {
        size += data.length
        assert(size <= 32 * 1024 * 1024)
        chunks.push(data)
      }
      const report = checkCurrent(pins, JSON.parse(Buffer.concat(chunks)))
      console.log(JSON.stringify(report))
      if (!report.matched) process.exitCode = 1
    }
  } catch {
    console.error('Refused: --review-only PRIVATE_ARTIFACT_ROOT or --receipts-only PINS.json < RESPONSES.json')
    process.exitCode = 2
  }
}
