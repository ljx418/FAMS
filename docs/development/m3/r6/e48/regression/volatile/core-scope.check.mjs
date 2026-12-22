// P20 离线单测：只对文本做断言，并在内存中执行从前后真实 TS 切出的片段。
// 不导入变换后的模块，不造资格；输入均为最小合成变量。本窗未运行（Node 被禁）。
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { DECLARATION, ORIGINAL_BLOCK, PINNED, SCOPED_BLOCK, patchSource } from './core-scope.mjs'

const inputPath = process.env.FAMS_P20_INPUT ?? new URL('../../../../../../../backend/src/platform/account-context/planCoordination.ts', import.meta.url)
const original = readFileSync(inputPath, 'utf8')
const patched = patchSource(original)

const SECTION = '  // ------------------------------------------------------------------ core directive'
const CONFLICTS = '  // ------------------------------------------------------------------ role conflicts'
const EMPTY = '  // A qualified run whose advice is empty'
const PAUSED = '  for (const role of roleRows) {'
const SELLS = '  for (const leg of finalLegs) {'

const sectionOf = (text) => {
  const start = text.indexOf(SECTION)
  const end = text.indexOf(CONFLICTS)
  assert.ok(start >= 0 && end > start)
  return text.slice(start, end)
}
const cut = (text, from, to) => {
  const section = sectionOf(text)
  const start = section.indexOf(from)
  const end = to === null ? section.length : section.indexOf(to)
  assert.ok(start >= 0 && end > start)
  return section.slice(start, end)
}
const emptyFragment = (text) => cut(text, EMPTY, PAUSED)
const pausedFragment = (text) => cut(text, PAUSED, null)
const sellFragment = (text) => cut(text, SELLS, EMPTY)

// 原版片段引用 coreHoldings，声明一并从真实原文取出；修后片段不再需要它。
const originalBody = DECLARATION + emptyFragment(original)
const patchedBody = emptyFragment(patched)

const NAMES = ['runs', 'evidenceByRun', 'viewByRun', 'roleRows', 'accountId', 'directiveByHolding',
  'finalLegs', 'roleById', 'roleSell', 'units']
const run = (body, scope) => {
  const factory = new Function(NAMES.join(', '), body)
  factory(...NAMES.map((name) => scope[name]))
  return scope.directiveByHolding
}

const ACCOUNT = 'acct-1'
const baseScope = () => ({
  runs: [{ id: 'run-a', instanceId: 'inst-a', status: 'succeeded', advice: { legs: [] } }],
  evidenceByRun: new Map([['run-a', { sourceSha256: 'synthetic' }]]),
  viewByRun: new Map([['run-a', {
    instanceId: 'inst-a',
    assignment: { allocations: [{ sliceId: 'slice-a', holdingId: 'hold-a', accountId: ACCOUNT }] },
  }]]),
  roleRows: [
    { roleId: 'role-a', holdingId: 'hold-a', role: 'core', managementState: 'managed', managedSliceId: 'slice-a' },
    { roleId: 'role-b', holdingId: 'hold-b', role: 'core', managementState: 'managed', managedSliceId: 'slice-b' },
  ],
  accountId: ACCOUNT,
  directiveByHolding: new Map(),
  finalLegs: [],
  roleById: new Map(),
  roleSell: new Map(),
  units: (value) => BigInt(value),
})

test('输入即钉住原文，变换只动两处，其余逐字不动', () => {
  assert.equal(createHash('sha256').update(original).digest('hex'), PINNED)
  assert.equal(patched.includes('coreHoldings'), false)
  assert.equal(patched.includes(DECLARATION), false)
  assert.equal(patched.split(ORIGINAL_BLOCK).length - 1, 0)
  assert.equal(patched.split(SCOPED_BLOCK).length - 1, 1)
  assert.equal(sellFragment(patched), sellFragment(original))
  assert.equal(pausedFragment(patched), pausedFragment(original))
  const start = original.indexOf(SECTION)
  assert.equal(patched.slice(0, start), original.slice(0, start))
  assert.equal(patched.slice(patched.indexOf(CONFLICTS)), original.slice(original.indexOf(CONFLICTS)))
})

test('原版反例：空建议替第二持仓背书', () => {
  const directive = run(originalBody, baseScope())
  assert.equal(directive.get('hold-a'), 'maintain')
  assert.equal(directive.get('hold-b'), 'maintain')
})

test('修后：第二持仓保持 pending，本实例单一匹配仍 maintain', () => {
  const directive = run(patchedBody, baseScope())
  assert.equal(directive.get('hold-a'), 'maintain')
  assert.equal(directive.has('hold-b'), false)
})

test('单一同实例正例', () => {
  const scope = baseScope()
  scope.roleRows = [scope.roleRows[0]]
  const directive = run(patchedBody, scope)
  assert.deepEqual([...directive], [['hold-a', 'maintain']])
})

test('错误绑定、无证据、重复角色与无绑定都不推断', () => {
  const cases = {
    '切片不在该实例视图': (scope) => { scope.roleRows[0].managedSliceId = 'slice-z' },
    '分配持仓不一致': (scope) => { scope.viewByRun.get('run-a').assignment.allocations[0].holdingId = 'hold-x' },
    '分配账户不一致': (scope) => { scope.viewByRun.get('run-a').assignment.allocations[0].accountId = 'acct-2' },
    '视图实例与 run 不一致': (scope) => { scope.viewByRun.get('run-a').instanceId = 'inst-b' },
    '无证据': (scope) => { scope.evidenceByRun = new Map() },
    '重复角色': (scope) => { scope.roleRows.push({ roleId: 'role-a2', holdingId: 'hold-a', role: 'core', managementState: 'managed', managedSliceId: 'slice-a' }) },
    '无绑定': (scope) => { scope.roleRows[0].managedSliceId = null },
    '建议非空': (scope) => { scope.runs[0].advice = { legs: [{ id: 'leg-1' }] } },
    '无视图': (scope) => { scope.viewByRun = new Map() },
  }
  for (const [name, mutate] of Object.entries(cases)) {
    const scope = baseScope()
    mutate(scope)
    const directive = run(patchedBody, scope)
    assert.equal(directive.has('hold-a'), false, name)
  }
})

test('暂停覆盖优先', () => {
  const scope = baseScope()
  scope.roleRows[0].managementState = 'paused'
  const directive = run(patchedBody, scope)
  assert.equal(directive.get('hold-a'), 'maintain')
  run(pausedFragment(patched), scope)
  assert.equal(directive.get('hold-a'), 'suspend')
  assert.equal(directive.has('hold-b'), false)
})

test('不覆盖显式卖出', () => {
  const sellLeg = () => [{ sourceKind: 'core', roleId: 'role-a', leg: { holdingId: 'hold-a', direction: 'sell' } }]
  const reduced = baseScope()
  reduced.finalLegs = sellLeg()
  reduced.roleById = new Map([['role-a', { roleId: 'role-a', quantity: '100' }]])
  reduced.roleSell = new Map([['role-a', 40n]])
  run(sellFragment(patched), reduced)
  assert.equal(reduced.directiveByHolding.get('hold-a'), 'reduce')
  run(patchedBody, reduced)
  assert.equal(reduced.directiveByHolding.get('hold-a'), 'reduce')

  const exited = baseScope()
  exited.finalLegs = sellLeg()
  exited.roleById = new Map([['role-a', { roleId: 'role-a', quantity: '100' }]])
  exited.roleSell = new Map([['role-a', 100n]])
  run(sellFragment(patched), exited)
  assert.equal(exited.directiveByHolding.get('hold-a'), 'exit')
  run(patchedBody, exited)
  assert.equal(exited.directiveByHolding.get('hold-a'), 'exit')
})

test('异源与二次变换拒绝', () => {
  for (const foreign of ['', 'not the pinned source', original + '\n', patched]) {
    assert.throws(() => patchSource(foreign), /expected the pinned planCoordination source/)
  }
})
