// Independent review against the archived build output, not a release or an install.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { pin, plan, read } from '../integration/plan.mjs'
import { rollbackIdentity } from './identity.mjs'
import { derive, layer } from './rollback-plan.mjs'
import { compact } from './compact.mjs'
import { layout } from './slots.mjs'
import { deriveCandidate } from './candidate48.mjs'

function receipt(root, batch, digest) {
  const dir = root + '/source-result-' + batch
  assert.equal(fs.realpathSync(dir), dir)
  const pattern = new RegExp('^fams-d47f-e48-source-' + batch + String.raw`-\d{8}T\d{6}Z-\d+\.log\.pipe$`)
  const names = fs.readdirSync(dir).filter(n => pattern.test(n))
  assert.equal(names.length, 1, 'expected one original source-' + batch + ' receipt')
  const file = dir + '/' + names[0]
  const raw = read(file, digest)
  assert.equal(read(file.replace(/\.pipe$/, '.status')).toString().trim(),
    'Result=success\nExecMainCode=0\nExecMainStatus=0\nActiveState=inactive')
  return raw.toString().trimEnd().split('\n')
}

export function installedReceipt(root) {
  return receipt(root, 61, 'b3fe750ef0405fb21c8c03bbddb74dcc888fc2a7480e8db29185188bd9bf2f1b')
}

export function detachedReceipt(root) {
  return receipt(root, 78, '8546da8da49c38d21f9354aca2620e7e0e481ed8126f4ba3fec1220021495b09')
}

export function installed84Receipt(root) {
  return receipt(root, 86, '2d2977f85792cb42937462d5a4176512fd4138e21ea83ed01a7e2c117158c95b')
}

export function readBuild(root, batch, digest, unchanged) {
  const prefix = 'E48_ASSIGNMENT_BUILD '
  const lines = receipt(root, batch, digest).filter(line => line.startsWith(prefix))
  assert.equal(lines.length, 1)
  const build = JSON.parse(lines[0].slice(prefix.length))
  assert.deepEqual([build.strictErrors,build.emitted,build.unchanged,build.diskUntouched,build.route.diskUntouched],
    [0,1704,unchanged,true,true])
  return build
}

export function readChanges(root) {
  return readBuild(root, 48, '557ae48536d33d4f402eb20e8aaaf3a885b0392eb675b37ed33430b43faa29d5', 1699).changed
}

export function readTypedBuild(root) {
  return readBuild(root, 60, 'c355965a0b7d239a3afff585537fbe2fcdaaab2465296cd2bf8c889d8884fbea', 1689)
}

export async function reviewInputs(work) {
  const prior = rollbackIdentity()
  const {manifest, file} = await derive(work)
  assert.deepEqual(manifest, prior)
  const root = work + '/e48/plan-a-integration'
  const rows = JSON.parse(read(root + '/k11-run-01/rows.json', prior.ledgerBefore))
  const matches = rows.filter(r => r.path === prior.route)
  assert.equal(matches.length, 1)
  assert.deepEqual(matches[0].R, prior.preimage)
  matches[0].R = pin(file)
  const priorBytes = Buffer.from(JSON.stringify(rows))
  assert.deepEqual(pin(priorBytes), prior.contract.rows)
  const tools = work + '/d47/final/C/backend/tests/retire19/frontend'
  // derive() has verified the original compare/steps pair via plan().
  const {steps} = await import(pathToFileURL(tools + '/steps.mjs'))
  return {priorBytes, changesObserved: readChanges(root), tools, plan, steps, layout, compact, layer}
}

export function candidateIdentity() {
  const path = fileURLToPath(new URL('./candidate-48.json', import.meta.url))
  return JSON.parse(read(path, 'eceba89fb86a9b8ee08f428d6f5cc15848e1bbd2fd28a685e1798718fe6fed5e'))
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  assert.equal(process.argv.length, 3)
  const inputs = await reviewInputs(process.argv[2])
  const {rows, manifest} = await deriveCandidate(inputs)
  assert.deepEqual(pin(Buffer.from(JSON.stringify(rows))), manifest.contract.rows)
  assert.deepEqual(manifest, candidateIdentity())
  console.log(JSON.stringify(manifest, null, 2))
}
