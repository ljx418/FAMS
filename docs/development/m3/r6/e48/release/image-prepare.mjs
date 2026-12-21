import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { read } from '../integration/plan.mjs'
import { k11Identity } from './identity.mjs'
import { stageTools } from './stage-tools.mjs'

const driver = 'image-driver.mjs'
const here = file => fileURLToPath(new URL(file, import.meta.url))
export function imageInputs(work) {
  const base = work + '/d47/'
  const previous = work + '/e48/plan-a-integration/'
  const inputs = {}
  const pins = JSON.parse(read(here('k11-inputs.json'))).controller
  for (const name of ['e48-g5.mjs', 'e48-cgroup-probe.mjs', 'e48-layer-cli.mjs', 'e48-layer.mjs', 'e48-closure-check.sh']) {
    assert(pins[name])
    inputs[name] = read(previous + 'controller-11/' + name, pins[name])
  }
  read(previous + 'k11-run-01/entry.sh', k11Identity().entry)
  inputs['retained-kernel.js'] = read(base + 'final/build.ready/services/investment-workflow/currentAdviceReadKernel.js',
    '9f9a6830e81fd264044aea9cc30efd10f0fcee14ee84dd80fa05186a0974e4e2')
  inputs['phase-read-manifest.json'] = read(base + 'release-tools/increment/payload/root/build.ready/phase-read-manifest.json',
    '6aed268bbbcf82acd718ccb0849493c4b6363a69814617cb4ab7d9f2fc5a3403')
  inputs[driver] = read(here(driver))
  execFileSync(process.execPath, ['--input-type=module', '--check'], { input: inputs[driver] })
  return inputs
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , work, space, batch, mode] = process.argv
  assert.match(batch, /^image-\d{2}$/)
  await stageTools(work, space, batch, mode, imageInputs, driver)
}
