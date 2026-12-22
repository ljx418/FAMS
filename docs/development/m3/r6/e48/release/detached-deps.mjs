// Stage only the portable dependency installer and D47f's original link auditor.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { read } from '../integration/plan.mjs'
import { stageTools } from './stage-tools.mjs'

const local = name => fileURLToPath(new URL(name, import.meta.url))
const driver = 'detached-deps.sh'

export function detached() {
  const list = read(local('c60-inputs.sha256'), 'c03d2ad406d6c94f2ea333958d0ad17a6fc19eaf483b31ee3120c68c71b9ed09')
  const audit = read(local('../../retirement/transaction/bundle/tools/d47f-linkaudit.mjs'),
    '53889607cae7b2950e43ec5ffc375112638ea8f8d138db24f3df539e6c7e6c70')
  const source = read(local(driver)).toString()
  assert.equal(source.split('@C60_INPUTS@').length, 2)
  const shell = Buffer.from(source.replace('@C60_INPUTS@', () => list.toString().trimEnd()))
  execFileSync('/bin/bash', ['-n'], { input: shell })
  return { [driver]: shell, 'd47f-linkaudit.mjs': audit }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [,,work,space,mode] = process.argv
  assert.equal(process.argv.length,5)
  await stageTools(work, space, 'source-76', mode, detached, driver)
}
