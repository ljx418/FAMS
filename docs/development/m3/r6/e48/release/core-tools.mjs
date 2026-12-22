// Integrate the reviewed source-only patch into C82 without altering its sealed inputs.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { read, sha } from '../integration/plan.mjs'
import { stageBuildTools } from './stage-build.mjs'
import { stageTools } from './stage-tools.mjs'
import { withCoreBuild, withCoreShell } from './core-build.mjs'

export async function coreBuildTools() {
  const tools = await stageBuildTools()
  const patch = fileURLToPath(new URL('../regression/volatile/core-scope.mjs', import.meta.url))
  const source = read(patch, 'e7b0011d2b1688e493fc75e8cd7634c47ad0892449d67e2d5e857cc5c2f36ae7')
  const build = Buffer.from(withCoreBuild(tools['assignment-build.mjs'].toString()))
  const shell = Buffer.from(withCoreShell(tools['source-rebuild.sh'].toString()))
  assert.equal(sha(build), '7f11a73ceb252cf7f3f9c64a003d25e905afd84f496cc3b5a9a35d86ffb720a8')
  assert.equal(sha(shell), '144ed3ed98fb0b46153eda4976913348cd8d5f59d548d7c01284c07d2ca83d1d')
  for (const input of [build, source])
    execFileSync(process.execPath, ['--check', '--input-type=module'], { input })
  execFileSync('/bin/bash', ['-n'], { input: shell })
  return { ...tools, 'assignment-build.mjs': build, 'source-rebuild.sh': shell, 'core-scope.mjs': source }
}

// The permanent command only verifies the existing package and original receipt.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [,, work, space, mode] = process.argv
  assert.equal(process.argv.length, 5)
  assert(['--verify', '--receipt'].includes(mode), 'source-84 is sealed evidence only')
  const tools = await coreBuildTools()
  await stageTools(work, space, 'source-84', '--verify', () => tools, 'source-rebuild.sh')
  if (mode === '--receipt') {
    const { accepted84 } = await import('./core-review.mjs')
    const { scope, contract, slots, changes, budget } = await accepted84(work)
    console.log(JSON.stringify({ scope, ledger: contract.rows, slots, changes: changes.length,
      actions: contract.legs.map(leg => leg.actions), budget, installed: false }))
  }
}
