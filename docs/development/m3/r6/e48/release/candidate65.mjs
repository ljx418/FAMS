import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { read } from '../integration/plan.mjs'
import { unit } from '../regression/research/history-schema.mjs'
import { readBuild } from './candidate-review.mjs'
import { rebuild } from './candidate48.mjs'
import { inspect60 } from './candidate60.mjs'

// A separate diagnostic candidate: C60 stays available as the control.
async function deriveUnit(work, batch, hash, addedBytes, stem) {
  const { manifest, inputs, rows, next: prior } = await inspect60(work)
  const build = readBuild(work + '/e48/plan-a-integration', batch, hash, 1686)
  assert.equal(build.roots, 405)
  const changes = build.changed.concat(build.added)
  const extra = item => item.name.startsWith(stem + '.')
  assert.deepEqual(changes.filter(c => !extra(c)), manifest.changes)
  const additions = changes.filter(extra)
  assert.deepEqual(additions.map(c => c.name).sort(), ['.d.ts.map','.js','.js.map'].map(ext => stem + ext))
  const targets = new Set()
  for (const { name, before, after } of additions) {
    const path = 'backend/dist/' + name
    const row = rows.find(r => r.path === path)
    assert.deepEqual(row.C, before)
    assert.notEqual(before.sha256, after.sha256)
    Object.assign(row.C, after)
    targets.add(path)
  }
  const next = await rebuild(inputs, rows)
  for (const role of ['N','R']) assert.deepEqual(next.layers[role], prior.layers[role])
  assert.equal(next.layers.C.bytes - manifest.C.bytes, addedBytes)
  assert.equal(next.layers.C.files, manifest.C.files)
  assert.notEqual(next.layers.C.digest, manifest.C.digest)
  assert.equal(next.summary.count, manifest.contract.count)
  assert.equal(next.summary.rows.bytes, manifest.contract.rows.bytes)
  assert.equal(next.legs.length, prior.legs.length)
  const same = change => !targets.has(change.path)
  next.legs.forEach((leg,i) => {
    const old = prior.legs[i]
    assert.deepEqual(leg.changes.map(c => c.path), old.changes.map(c => c.path))
    assert.deepEqual(leg.changes.filter(same), old.changes.filter(same))
    for (const key of ['reuse','retain']) assert.deepEqual(leg[key], old[key])
  })
  for (const slot of ['N','R','add','save']) assert.deepEqual(next.slots[slot], prior.slots[slot])
  assert.equal(next.slots.C.files, prior.slots.C.files)
  assert.deepEqual(next.budget, prior.budget)
  return { ...manifest, scope:'K11L-R + C'+batch, changes, C:next.layers.C, contract:next.summary, slots:next.slots }
}

export function derive65(work) {
  return deriveUnit(work, 65, 'a8c89cfc6727db464f75f2714a9e1956e427729b435744611be5cf5898863515', 283, unit)
}

export function derive69(work) {
  return deriveUnit(work, 69, 'c5bc1854258f0497d50b1e95fc10a91f30dab0d611c7d6b999f240dc246d947d', 1163, unit)
}

export function derive73(work) {
  return deriveUnit(work, 73, '3a81e2535a0dc3ef7867c5345873018d7e52c0cbf5600dbe62bd47d9acef67f4', 1353, unit)
}

// Same three-emit contract, applied to the phase reader instead of the history handler.
export async function review82(work) {
  const manifest = await deriveUnit(work, 82,
    '439ab4071b95f669c2c8d47ad15015b2f9c5dfbdf395c1982231ed638fb5b3b7', 1026,
    'platform/account-context/ppStageEvidence')
  assert.equal(manifest.C.digest, 'ceeea3653eb77bc6e24f1aa989063e195c535c28a0ca858bbac198491c464c45')
  assert.equal(manifest.slots.C.hash, '4aba13e5dd5c46081ecfc6cfc4021b89d92adc53ec60356f3c6bdb99ffa3fce1')
  assert.equal(manifest.contract.rows.sha256, '7c493da0610c3a4ec243c28dba59d7fe326a78d7a3ca4514ccd7a4ae6eaa3884')
  assert.deepEqual(manifest.contract.legs.map(leg => leg.actions), [1970, 1927, 1927])
  return manifest
}

export function contract73() {
  return read(fileURLToPath(new URL('./candidate-73.json', import.meta.url)),
    '01a2b799bb77c324a7fe9542019193f19d7f0bcfff4e1ea7edb244c56ca9d627')
}

export async function review73(work) {
  const manifest = JSON.parse(contract73())
  assert.deepEqual(await derive73(work), manifest)
  return manifest
}

export function contract65() {
  return read(fileURLToPath(new URL('./candidate-65.json', import.meta.url)),
    '1b9fa50725b002bd36d8af648a7e8ef868ce33b925ab2df7e8d8119028491325')
}

export async function review65(work) {
  const manifest = JSON.parse(contract65())
  assert.deepEqual(await derive65(work), manifest)
  return manifest
}

export function contract69() {
  return read(fileURLToPath(new URL('./candidate-69.json', import.meta.url)),
    '9479ca7f22095ea7166ea02ac1bce6593080695d699b5c371db1cb7ab3e99dd8')
}

export async function review69(work) {
  const manifest = JSON.parse(contract69())
  assert.deepEqual(await derive69(work), manifest)
  return manifest
}
