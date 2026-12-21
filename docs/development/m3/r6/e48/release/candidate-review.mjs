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

export function readChanges(root) {
  const dir = root + '/source-result-48'
  assert.equal(fs.realpathSync(dir), dir)
  const names = fs.readdirSync(dir).filter(n => /^fams-d47f-e48-source-48-\d{8}T\d{6}Z-\d+\.log\.pipe$/.test(n))
  assert.equal(names.length, 1, 'expected one original source-48 receipt')
  const file = dir + '/' + names[0]
  const raw = read(file, '557ae48536d33d4f402eb20e8aaaf3a885b0392eb675b37ed33430b43faa29d5')
  assert.equal(read(file.replace(/\.pipe$/, '.status')).toString().trim(),
    'Result=success\nExecMainCode=0\nExecMainStatus=0\nActiveState=inactive')
  const prefix = 'E48_ASSIGNMENT_BUILD '
  const lines = raw.toString().split('\n').filter(line => line.startsWith(prefix))
  assert.equal(lines.length, 1)
  const build = JSON.parse(lines[0].slice(prefix.length))
  assert.deepEqual([build.strictErrors,build.emitted,build.unchanged,build.diskUntouched,build.route.diskUntouched],
    [0,1704,1699,true,true])
  return build.changed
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
