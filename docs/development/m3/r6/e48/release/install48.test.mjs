// install48.test.mjs —— P9 自测：生成结果语法、接线结构与变异反例；不执行真实装配，
// 真实 prior、真实装配与三段验收由 L0 执行，因此本自测不构成实际验收。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { installation, pinned, anchors } from './install48.mjs'
import { sourceTools } from './source-delta.mjs'

const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const tools = await sourceTools('source-48')
const file = fs.readFileSync(new URL('./candidate-48.json', import.meta.url))
const build = tools['assignment-build.mjs'].toString()
const assemble = tools['source-assemble.mjs'].toString()
const shell = tools['source-rebuild.sh'].toString()
const contract = JSON.parse(file)
const base = { build, assemble, shell, contract }
const out = installation(base)
const copy = value => structuredClone(value)
const MARK = '\u0000'
const fails = (run, text) => {
  try {
    run()
  } catch (error) {
    assert.ok(String(error.message).includes(text), 'got: ' + error.message)
    return
  }
  assert.fail('未拒绝: ' + text)
}
const syntax = text => {
  const result = spawnSync(process.execPath, ['--input-type=module', '--check'], { input: text, encoding: 'utf8' })
  return result.status === 0 ? '' : String(result.stderr)
}

test('预批准哈希与三件输入前像等于真实文件', () => {
  assert.equal(sha(file), pinned.contractFile)
  assert.equal(sha(Buffer.from(JSON.stringify(contract, null, 2) + '\n')), pinned.contractFile)
  assert.equal(sha(tools['assignment-build.mjs']), pinned.inputs.build)
  assert.equal(sha(tools['source-assemble.mjs']), pinned.inputs.assemble)
  assert.equal(sha(tools['source-rebuild.sh']), pinned.inputs.shell)
  assert.equal(contract.scope, pinned.scope)
  assert.equal(contract.ledgerBefore, pinned.oldLedger)
  assert.equal(contract.contract.rows.sha256, pinned.newLedger)
  assert.equal(contract.contract.rows.bytes, pinned.ledgerBytes)
  assert.equal(contract.contract.count, pinned.ledgerRows)
  assert.deepEqual(pinned.changes, contract.changes)
})

test('生成结果语法可解析', () => {
  assert.equal(syntax(out.build), '')
  assert.equal(syntax(out.assemble), '')
})

test('build 只多导入与断言后调用两处', () => {
  assert.equal(out.build.split("import { install } from './source-assemble.mjs'\n").length, 2)
  assert.equal(out.build.split('  install(outputs, changed)\n').length, 2)
  assert.equal(out.build
    .replace("import { install } from './source-assemble.mjs'\n", '')
    .replace('  install(outputs, changed)\n', ''), build)
  assert.ok(out.build.includes(anchors.buildMain))
})

test('assemble 包成同步导出且其余逐字保留', () => {
  assert.equal(out.assemble.split('export function install(outputs, changed) {').length, 2)
  const pieces = assemble.split(anchors.assembleImport).join(MARK)
    .split(anchors.assembleSlotsRows).join(MARK)
    .split(anchors.assembleBranch).join(MARK)
    .split(MARK)
  assert.equal(pieces.length, 4)
  for (const piece of pieces) assert.ok(out.assemble.includes(piece), '原文被改动')
})

test('shell 只去掉独立装配命令', () => {
  assert.equal(out.shell, shell.replace(anchors.shellAssemble, ''))
  assert.ok(!out.shell.includes('node /work/source-assemble.mjs'))
  assert.equal(out.shell.split(anchors.shellBuild).length, 2)
  assert.equal(out.shell.split(anchors.shellCopy).length, 2)
})

test('生成装配保留守卫并安装五件候选后像', () => {
  const text = out.assemble
  for (const kept of [
    "assert.equal(import.meta.url,'file:///work/source-assemble.mjs')",
    'assert.equal(fs.statfsSync(root).type,0x01021994)',
    'function space() {',
    "read('inventory.json','6fac3f4b537822673c5e462a781f2ac11c89354c494b04646a9a1a3261afc74b')",
    'E48_SOURCE_SLOT',
    "fs.writeFileSync(to+'/'+name,data,{mode:0o400,flag:'wx'})",
    'fs.mkdirSync(dir)',
  ]) assert.ok(text.includes(kept), '丢失: ' + kept)
  for (const added of [
    "read('/work/scope-contract.json','" + pinned.contractFile + "')",
    "read(root+'ledger.json','" + pinned.oldLedger + "')",
    "assert.equal(sha(nextLedger),'" + pinned.newLedger + "')",
    'outputs.get(hit.name)',
    "fs.writeFileSync(dir+'/'+name,bytes,{mode:0o400,flag:'wx'})",
    'E48_CANDIDATE_INSTALLED',
    'assert.equal(writes,pinned.size',
  ]) assert.ok(text.includes(added), '缺少: ' + added)
  assert.ok(!text.includes('5c9f8e6d7e7498df0e695394872dfc6f0619bd32750d8ca540f2b3d1993ceb1d'))
  assert.ok(!text.includes("read(root+'ledger.json',slots.contract.rows.sha256)"))
  const log = text.slice(text.indexOf('E48_CANDIDATE_INSTALLED'))
  assert.ok(!log.includes('/work'), '脱敏记录含绝对路径')
})

test('变异反例：类型、锚点、重复与输入前像', () => {
  fails(() => installation(), '输入必须是对象')
  fails(() => installation({ ...base, build: 1 }), 'build 必须是字符串')
  fails(() => installation({ ...base, assemble: null }), 'assemble 必须是字符串')
  fails(() => installation({ ...base, shell: {} }), 'shell 必须是字符串')
  fails(() => installation({ ...base, build: build + build }), '锚点: 构建导入')
  fails(() => installation({ ...base, build: build.replace(anchors.buildImport, '') }), '锚点: 构建导入')
  fails(() => installation({ ...base, build: build.replace(anchors.buildTail, '') }), '锚点: 构建收尾')
  fails(() => installation({ ...base, build: build.replace(anchors.buildMain, '') }), '锚点: 主程序身份')
  fails(() => installation({ ...base, assemble: assemble.replace(anchors.assembleImport, '') }), '锚点: 装配导入')
  fails(() => installation({ ...base, assemble: assemble.replace(anchors.assembleSlotsRows, '') }), '锚点: 合同与底账读取')
  fails(() => installation({ ...base, assemble: assemble.replace(anchors.assembleBranch, '') }), '锚点: C 逐件安装分支')
  fails(() => installation({ ...base, assemble: assemble + anchors.assembleBranch }), '锚点: C 逐件安装分支')
  fails(() => installation({ ...base, assemble: assemble.replace('const sha', 'export const sha') }), '装配脚本已含导出')
  fails(() => installation({ ...base, assemble: assemble + '// E48_CANDIDATE_INSTALLED\n' }), '装配脚本已含候选安装记录')
  fails(() => installation({ ...base, shell: shell.replace(anchors.shellAssemble, '') }), '锚点: 独立装配命令')
  fails(() => installation({ ...base, shell: shell.replace(anchors.shellBuild, anchors.shellBuild + '\n' + anchors.shellBuild) }), '锚点: 构建命令')
  fails(() => installation({ ...base, shell: shell.replace(anchors.shellCopy, '') }), '锚点: 脚本拷贝')
  fails(() => installation({ ...base, build: build + '\n' }), '输入前像: build')
  fails(() => installation({ ...base, assemble: assemble.replace('// Only install', '// Install') }), '输入前像: assemble')
  fails(() => installation({ ...base, shell: shell.replace('#!/bin/bash', '#!/bin/sh') }), '输入前像: shell')
})

test('坏合同一律拒绝', () => {
  const bad = patch => {
    const mutated = copy(contract)
    patch(mutated)
    assert.notDeepEqual(mutated, contract, '变异未生效')
    return () => installation({ ...base, contract: mutated })
  }
  const cases = [
    c => { c.scope = 'K11L-R rollback route only' },
    c => { c.ledgerBefore = pinned.newLedger },
    c => { c.contract.rows.sha256 = pinned.oldLedger },
    c => { c.contract.rows.bytes += 1 },
    c => { c.contract.count -= 1 },
    c => { c.changes[0].after.sha256 = pinned.oldLedger },
    c => { c.changes[0].after.bytes += 1 },
    c => { c.changes[0].before.bytes -= 1 },
    c => { c.changes.pop() },
    c => { c.changes[1] = copy(c.changes[0]) },
    c => { c.changes[0].extra = 1 },
    c => { delete c.slots.add },
    c => { c.slots.C.kib4 = -1 },
    c => { c.budget.moves = [580, 657] },
    c => { c.contract.legs.pop() },
    c => { c.C.digest = 'x' },
    c => { c.contract.trees.N = 'x' },
    c => { c.contract.legs[1].actions += 1 },
    c => { c.slots.C.hash = 'a'.repeat(64) },
    c => { c.budget.kib = 1 },
  ]
  for (const patch of cases) fails(bad(patch), '坏合同')
  fails(() => installation({ ...base, contract: null }), '坏合同')
  fails(() => installation({ ...base, contract: [] }), '坏合同')
})
