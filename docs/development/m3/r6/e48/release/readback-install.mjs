// Rebuild the C60 candidate in an empty D47f slot. No live-service entry here.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { sha } from '../integration/plan.mjs'
import { publishedAnalysis, readbackControls } from '../regression/position/published-analysis.mjs'
import { contract60, digest, review60 } from './candidate60.mjs'
import { installation60, pinned } from './install48.mjs'
import { withProbes } from './installed-probes.mjs'
import { withProbeBudget } from './probe-budget.mjs'
import { readbackTools } from './readback-build.mjs'
import { withRuntimeLayer } from './runtime-layer.mjs'
import { installationTools } from './source-delta.mjs'
import { stageTools } from './stage-tools.mjs'
import { targetedInputsFromBundle } from './targeted-inputs.mjs'

const distinct = (input, before, after) => {
  assert.equal(input.split(before).length, 2)
  return input.replace(before, () => after)
}

export function upgradeProbes(previous, shell, fixtures) {
  const original = previous['source-rebuild.sh'].toString()
  const copy = 'analysis-conflict.mjs}'
  const expanded = 'analysis-conflict.mjs,transition-readback.mjs}'
  assert.equal(distinct(original, copy, expanded), shell)
  const { shell: probes, runner } = withProbes({ shell: original, fixtures })
  const driver = withProbeBudget(withRuntimeLayer(probes))
  assert.equal(sha(driver), 'a3db255b884eab74fd85529d25f69daddde9e6e9cecf380182a4834676809337')
  const before = sha(runner)
  assert.equal(before, '8c0a77fcb234d97be1802dce2f76ca74245d91c52a5eff8041be13be855590c0')

  // Keep eight fixture bodies and every timing/cleanup assertion byte-stable.
  const main = fixtures['r6alipayAnalysis.test.ts']
  const check = readbackControls(publishedAnalysis(main))
  const dist = check.replaceAll('../src/', '../dist/')
  assert.equal(sha(check), '7981aff7d9370b817c9d6c7f914cbcce83c0e392ebd89ca0d33155d5c30d0e5a')
  assert.equal(sha(dist), '453e2f0cc23d679979843404693bd6b4f1ac397427d361580013fd0fc5d2735c')
  assert(!dist.includes('../src/'))
  const oldBody = JSON.stringify(main.replaceAll('../src/', '../dist/'))
  const next = distinct(distinct(runner, oldBody, JSON.stringify(dist)), pinned.contractFile, digest)
  return {
    runner: next,
    shell: distinct(distinct(driver, copy, expanded), before, sha(next)),
  }
}

export async function installTools(work) {
  const contract = await review60(work)
  const tools = await readbackTools({ typed: true })
  const installed = installation60({
    build: tools['assignment-build.mjs'].toString(),
    assemble: tools['source-assemble.mjs'].toString(),
    shell: tools['source-rebuild.sh'].toString(),
    contract,
  })
  const probes = upgradeProbes(await installationTools(), installed.shell,
    targetedInputsFromBundle(work + '/d47/bundle'))
  const result = {
    ...tools,
    'scope-contract.json': contract60(),
    'assignment-build.mjs': Buffer.from(installed.build),
    'source-assemble.mjs': Buffer.from(installed.assemble),
    'installed-probes.mjs': Buffer.from(probes.runner),
    'source-rebuild.sh': Buffer.from(probes.shell),
  }
  for (const [name, input] of Object.entries(result)) {
    if (name.endsWith('.mjs')) execFileSync(process.execPath, ['--input-type=module', '--check'], { input })
  }
  execFileSync('/bin/bash', ['-n'], { input: result['source-rebuild.sh'] })
  return result
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [,, work, space, mode] = process.argv
  assert.equal(process.argv.length, 5)
  const tools = await installTools(work)
  await stageTools(work, space, 'source-61', mode, () => tools, 'source-rebuild.sh')
}
