import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { bindDriverPath } from './sealed-candidate.mjs'
const NL = String.fromCharCode(10)
const head = ['#!/bin/bash',
  '# Isolated C84 assembly with ephemeral installed probes only.',
  'set -euo pipefail', 'echo ok'].join(NL) + NL
const run = (file, cwd) => {
  try { execFileSync('/bin/bash', [file], { cwd }); return 0 }
  catch (e) { assert.match(String(e.stderr), /REFUSE/); return e.status }
}
test('新批：同根通过，异根、替代、软链与错头拒绝', (t) => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'bound-'))
  const dirs = [path.join(work, 'e48/plan-a-integration/source-123'),
    path.join(work, 'e48/plan-a-integration'), path.join(work, 'e48')]
  const files = [], put = (p, b) => { fs.writeFileSync(p, b); files.push(p) }
  t.after(() => {
    for (const f of files) fs.unlinkSync(f)
    for (const d of dirs) fs.rmdirSync(d)
    fs.rmdirSync(work)
  })
  for (const d of dirs) fs.mkdirSync(d, { recursive: true })
  const file = path.join(dirs[0], 'bplus-check.sh')
  const bound = bindDriverPath(Buffer.from(head), '123', work, true)
  put(file, bound)
  assert.equal(run(file, work), 0)
  assert.equal(run(file, os.tmpdir()), 9)
  const other = path.join(work, 'other.sh'); put(other, bound)
  assert.equal(run(other, work), 9)
  const link = path.join(work, 'link.sh')
  fs.symlinkSync(file, link); files.push(link)
  assert.equal(run(link, work), 9)
  assert.throws(() => bindDriverPath(
    Buffer.from('set -euo pipefail' + NL), '123', work, true), /REFUSE/)
})
test('旧批、两位批号与纯装配逐字节不变，路径注入拒绝', () => {
  const script = Buffer.from(head)
  const work = path.join(os.tmpdir(), 'never')
  for (const id of ['107', '122', '99'])
    assert.equal(bindDriverPath(script, id, work, true).equals(script), true)
  assert.equal(bindDriverPath(script, '123', work, false).equals(script), true)
  assert.throws(() => bindDriverPath(script, '123', work + '/..', true),
    /REFUSE/)
})
