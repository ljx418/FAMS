// candidate48.test.mjs —— P8 自测：只用已核合同 与简单负例，不仿真 plan/layout/compact
// （真实三段与原始判据由 L0 跑），因此不构成实际验收。
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { changes, prior, scope, validateChanges, deriveFromRows, deriveCandidate } from './candidate48.mjs'

const DIST = 'backend/dist/'
const real = JSON.parse(readFileSync(new URL('./candidate-48.json', import.meta.url), 'utf8')).changes
const pinned = JSON.parse(readFileSync(new URL('./rollback-scope.json', import.meta.url), 'utf8'))
const copy = item => ({ name: item.name, before: { ...item.before }, after: { ...item.after } })
const observed = () => real.map(copy)
const patched = patch => {
  const list = observed()
  Object.assign(list[0], patch)
  return list
}
const fails = async (run, text) => {
  try {
    await run()
  } catch (error) {
    assert.ok(String(error.message).includes(text), 'got: ' + error.message)
    return
  }
  assert.fail('未拒绝: ' + text)
}
const never = () => { throw new Error('planner 不应被调用') }
const deps = () => ({ tools: '/fake/tools', plan: never, steps: never, layout: never, compact: never, layer: never })
const rowsOf = () => changes.map(change => ({ path: DIST + change.name, C: { ...change.before } }))

test('模块常量等于已核候选五件 且深冻结', () => {
  assert.equal(changes.length, 5)
  assert.deepEqual(changes.map(copy), real)
  assert.ok(Object.isFrozen(changes) && Object.isFrozen(changes[0]) && Object.isFrozen(changes[0].before))
  assert.throws(() => { changes[0].before.bytes = 1 }, TypeError)
  assert.equal(scope, 'K11L-R + C48')
})

test('prior 钉等于真实 rollback-scope.json 的 contract', () => {
  assert.equal(prior.sha256, pinned.contract.rows.sha256)
  assert.equal(prior.bytes, pinned.contract.rows.bytes)
  assert.equal(prior.count, pinned.contract.count)
})

test('validateChanges 顺序无关且只返回固定表项', () => {
  const forward = validateChanges(observed())
  const shuffled = [2, 0, 4, 1, 3].map(index => copy(real[index]))
  const backward = validateChanges(shuffled)
  assert.equal(forward.length, 5)
  assert.deepEqual(forward.map(item => item.name).sort(), backward.map(item => item.name).sort())
  assert.ok(forward.every(item => changes.includes(item)) && backward.every(item => changes.includes(item)))
  const prefixed = validateChanges(observed().map(item => ({ ...item, name: DIST + item.name })))
  assert.deepEqual(prefixed.map(item => item.name).sort(), forward.map(item => item.name).sort())
})

test('变更负控：重复/多余/缺件/越界/前后值/声明', async () => {
  const good = observed()
  await fails(() => validateChanges([good[0], good[0], good[1], good[2], good[3]]), '重复: ')
  await fails(() => validateChanges(patched({ name: 'routes/other.js' })), '多余: ')
  await fails(() => validateChanges(patched({ name: DIST + DIST + 'routes/position.js' })), '多余: ')
  await fails(() => validateChanges(good.slice(1)), '缺件: ')
  await fails(() => validateChanges(patched({ name: '../routes/position.js' })), '越界: ')
  await fails(() => validateChanges(patched({ name: '/etc/passwd' })), '越界: ')
  await fails(() => validateChanges(patched({ name: 'routes//position.js' })), '越界: ')
  await fails(() => validateChanges(patched({ name: 'C:\\routes\\position.js' })), '越界: ')
  await fails(() => validateChanges(patched({ before: { ...good[0].before, sha256: 'a'.repeat(64) } })), 'before 值不符: ')
  await fails(() => validateChanges(patched({ after: { ...good[0].after, bytes: good[0].after.bytes + 1 } })), 'after 值不符: ')
  await fails(() => validateChanges(patched({ after: { ...good[0].before } })), 'after 值不符: ')
  await fails(() => validateChanges(patched({ before: { sha256: 'zz', bytes: 1 } })), 'before 摘要格式: ')
  await fails(() => validateChanges(patched({ after: { sha256: good[0].after.sha256, bytes: -1 } })), 'after 尺寸越界: ')
  await fails(() => validateChanges('x'), 'changesObserved 必须是数组')
  await fails(() => validateChanges([null, ...good.slice(1)]), '变更项必须是对象')
})

test('输入不可变', async () => {
  const list = observed()
  const snapshot = JSON.stringify(list)
  validateChanges(list)
  await fails(() => validateChanges([list[0], list[0], ...list.slice(2)]), '重复: ')
  assert.equal(JSON.stringify(list), snapshot)
})

test('deriveCandidate 负控：类型/长度/错误底账', async () => {
  const base = { changesObserved: observed(), ...deps() }
  await fails(() => deriveCandidate({ ...base, priorBytes: 'x' }), 'priorBytes 必须是字节缓冲')
  await fails(() => deriveCandidate({ ...base, priorBytes: Buffer.alloc(prior.bytes - 1) }), '原字节长度不符')
  await fails(() => deriveCandidate({ ...base, priorBytes: Buffer.alloc(prior.bytes) }), '错误底账')
})

test('deriveFromRows 前置守卫与底账前像（不触发 planner）', async () => {
  const base = { changesObserved: observed(), ...deps() }
  await fails(() => deriveFromRows({ ...base, rows: 'x' }), 'rows 必须是数组')
  await fails(() => deriveFromRows({ ...base, rows: rowsOf(), plan: undefined }), 'plan 必须是函数')
  await fails(() => deriveFromRows({ ...base, rows: rowsOf(), tools: 1 }), 'tools 必须是字符串')
  await fails(() => deriveFromRows({ ...base, rows: [{ C: {} }] }), '行必须是带 path 的对象')
  const dup = rowsOf()
  dup.push({ ...dup[0] })
  await fails(() => deriveFromRows({ ...base, rows: dup }), '路径重复: ')
  await fails(() => deriveFromRows({ ...base, rows: rowsOf().slice(1) }), 'C 行不唯一: ')
  await fails(() => deriveFromRows({ ...base, rows: rowsOf() }), '行级底账不符')
  const stale = rowsOf()
  stale[0].C = { ...changes[0].after }
  const snapshot = JSON.stringify(stale)
  await fails(() => deriveFromRows({ ...base, rows: stale }), '修前值与 C 不符: ')
  assert.equal(JSON.stringify(stale), snapshot, '输入被改动')
})
