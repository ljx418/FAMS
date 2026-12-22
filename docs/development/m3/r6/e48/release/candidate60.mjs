import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { pin, read } from '../integration/plan.mjs'
import { candidateIdentity, installedReceipt, readTypedBuild, reviewInputs } from './candidate-review.mjs'
import { deriveCandidate, rebuild } from './candidate48.mjs'

export const digest = '8c676dd2b731dfb5f330220b3d3d5419d039c2b0178240182402a3ac2e7ca315'

export function contract60() {
  return read(fileURLToPath(new URL('./candidate-60.json', import.meta.url)), digest)
}

export const digest84 = 'e3f8f49ddb1ea9d9a05a4005384df305e5c502e69de3cfe5985111c07e164042'

export function contract84() {
  return read(fileURLToPath(new URL('./candidate-84.json', import.meta.url)), digest84)
}

// These are the only formerly identical paths that the readback changed.
// This same check runs inside the installer before the first slot write.
export function replaceHtmlMaps(rows) {
  for (const ext of ['.d.ts.map', '.js.map']) {
    const name = 'backend/dist/services/review/dailyReviewHtmlService' + ext
    const hits = rows.filter(row => row.path === name)
    assert.equal(hits.length, 1)
    const [row] = hits
    assert.deepEqual([row.forward, row.rollback], ['equal', 'equal'])
    assert.deepEqual(row.N, row.R)
    assert(row.C && row.N && row.C.sha256 !== row.N.sha256)
    row.forward = row.rollback = 'replace'
  }
}

export async function review60(work) {
  return (await inspect60(work)).manifest
}

export async function inspect60(work) {
  const inputs = await reviewInputs(work)
  const base = await deriveCandidate(inputs)
  assert.deepEqual(base.manifest, candidateIdentity())
  const build = readTypedBuild(work + '/e48/plan-a-integration')
  assert.equal(build.roots, 405)
  assert.deepEqual(build.changed, inputs.changesObserved)
  const manifest = JSON.parse(contract60())
  assert.equal(manifest.scope, 'K11L-R + C60')
  assert.equal(manifest.ledgerBefore, base.manifest.ledgerBefore)
  assert.equal(build.added.length, 10)
  assert.deepEqual(manifest.changes, base.manifest.changes.concat(build.added))
  const rows = structuredClone(base.rows)
  const targets = new Set()
  for (const item of build.added) {
    const name = 'backend/dist/' + item.name
    const row = rows.find(r => r.path === name)
    assert.deepEqual(row.C, item.before)
    assert.notDeepEqual(item.before, item.after)
    Object.assign(row.C, item.after)
    targets.add(name)
  }
  assert.equal(targets.size, 10)
  replaceHtmlMaps(rows)
  const prior = await rebuild(inputs, base.rows)
  const next = await rebuild(inputs, rows)
  assert.deepEqual(pin(Buffer.from(JSON.stringify(rows))), manifest.contract.rows)
  assert.deepEqual(next.layers, { N: manifest.N, C: manifest.C, R: manifest.R })
  for (const role of ['N', 'R']) assert.deepEqual(next.layers[role], prior.layers[role])
  assert.equal(next.layers.C.bytes - prior.layers.C.bytes, 7256)
  assert.equal(next.layers.C.files, prior.layers.C.files)
  assert.deepEqual(next.summary, manifest.contract)
  assert.deepEqual(next.slots, manifest.slots)
  assert.deepEqual(next.budget, manifest.budget)
  const samePath = change => !targets.has(change.path)
  next.legs.forEach((leg, i) => {
    const old = prior.legs[i]
    assert.equal(leg.changes.length, old.changes.length + 2)
    assert.deepEqual(leg.changes.filter(samePath), old.changes.filter(samePath))
    assert.deepEqual(leg.reuse, old.reuse)
    assert.deepEqual(leg.retain, old.retain)
  })
  return { manifest, inputs, rows, next }
}

// Empty-root assembly and installed business probes have separate verdicts.
export function checkAssembly(lines, manifest) {
  // A receipt must match one complete reviewed generation, not caller-selected totals.
  const is84 = manifest.scope === 'K11L-R + C84'
  assert.deepEqual(manifest, JSON.parse(is84 ? contract84() : contract60()))
  const writes = is84 ? 21 : 15
  assert.equal(manifest.changes.length, writes)
  const list = key => lines.filter(line => line.startsWith(key + ' ')).map(line => JSON.parse(line.slice(key.length + 1)))
  const one = key => {
    const hits = list(key)
    assert.equal(hits.length, 1, key)
    return hits[0]
  }
  const slots = ['N','C','R'].map(role => ({ role, ...manifest.slots[role] }))
  const build = one('E48_ASSIGNMENT_BUILD')
  assert.deepEqual([build.strictErrors, build.emitted, build.unchanged], [0, 1704, 1704 - writes])
  assert.deepEqual(build.changed.concat(build.added), manifest.changes)
  assert.deepEqual(list('E48_SOURCE_SLOT').map(({ free, ...row }) => row), slots)
  assert.deepEqual(one('E48_CANDIDATE_INSTALLED'), {
    scope: manifest.scope, ledger: manifest.contract.rows.sha256,
    files: manifest.changes.map(c => 'backend/dist/' + c.name).sort(), writes,
  })
  return { list, one, slots, contractHash: is84 ? digest84 : digest }
}

// Verify the retained installed run without invoking application or DB code.
export function checkInstalled(lines, manifest) {
  const { list, one, slots, contractHash } = checkAssembly(lines, manifest)
  const diagnostic = contractHash === digest84
  const cases = ['359','658','458','073']
  assert.deepEqual(lines.filter(l => /^E48_PROBE_(BEGIN|END) /.test(l)),
    cases.flatMap(n => ['E48_PROBE_BEGIN ' + n, 'E48_PROBE_END ' + n]))
  assert.deepEqual(list('E48_PROBE_READY').map(item => item.case), cases)
  const historyCount = diagnostic ? 9 : 8
  for (const key of ['tests','pass','fail','skipped','cancelled','todo']) {
    assert.deepEqual(list('# ' + key), ['tests','pass'].includes(key) ? [1,1,1,historyCount] : [0,0,0,0])
  }
  const casesPassed = lines.filter(s => /^ok \d+ - /.test(s))
  assert.equal(casesPassed.length, 3 + historyCount)
  assert.equal(casesPassed.filter(s => s === 'ok 4 - 873 installed thread and request diagnostic').length,
    Number(diagnostic))
  const publication = Object.values(one('# position-publication'))
  assert.equal(publication.length, 9)
  assert(publication.every(v => v === true))
  const reports = lines.filter(l => l.startsWith('# {')).map(l => JSON.parse(l.slice(2)))
  const vol = reports.find(r => r.parent && r.childDigest)
  assert.deepEqual([vol.batches, vol.fills, vol.sameRequest, vol.changedRequest, vol.wrongAccount], [2,3,true,409,403])
  const alipay = reports.find(r => r.reviewId && r.historyOnly)
  assert.deepEqual([alipay.gate.state, alipay.gate.multiplier, alipay.reused], ['frozen',0,true])
  const guard = reports.find(r => r.stage === 'S1_CONSERVATIVE_REBUILD' && r.review)
  assert.deepEqual(guard.review, ['CURRENT_ADVICE_ACTIVE_PLAN_REQUIRED','strict_llm_unavailable'])
  assert.deepEqual(one('E48_PROBE_VERIFY'), { contract: contractHash, slots })
  assert.equal(lines.at(-8), 'E48_PROBE_VERIFY_END')
  assert.match(lines.at(-7), /^C_UNIT_MEMORY_PEAK_BYTES=[1-9]\d*$/)
  assert(Number(lines.at(-7).split('=')[1]) < 4 * 1024 ** 3)
  assert.equal(lines.at(-6), 'Finished with result: success')
  assert.equal(lines.at(-5), 'Main processes terminated with: code=exited/status=0')
  assert.equal(lines.at(-1), 'Memory swap peak: 0B')
  const timings = reports.filter(r => r.hotReadsPerTree)
  assert.deepEqual(timings.map(r => r.path), ['/runs/classic','/alipay-comparison/runs/v3','/alipay-comparison/runs/v4'])
  for (const t of timings) {
    assert(t.nMs > 0 && t.cMs > 0 && t.hotReadsPerTree === 90)
    assert.equal(t.ratio, t.cMs / t.nMs)
    assert.equal(t.relativeGate, t.cMs <= 1.2 * t.nMs ? 'WITHIN' : 'BLOCK')
  }
  return { tests: 11, publication: publication.length, oneClickRefused: guard.review,
    ...(diagnostic ? { diagnostics: 1 } : {}),
    readings: timings.map(({ path, ratio, relativeGate }) => ({ path, ratio, relativeGate })),
    performanceBlocked: timings.some(t => t.relativeGate === 'BLOCK') }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [,, work, mode] = process.argv
  assert(process.argv.length === 3 || (process.argv.length === 4 && mode === '--receipt'))
  const manifest = await review60(work)
  const { scope, contract, slots, budget } = manifest
  const installed = mode && checkInstalled(installedReceipt(work + '/e48/plan-a-integration'), manifest)
  console.log(JSON.stringify({ scope, ledger: contract.rows, actions: contract.legs.map(leg => leg.actions),
    slots: [slots.N.files, slots.C.files, slots.R.files], budget, installed }))
  if (installed?.performanceBlocked) process.exitCode = 2
}
