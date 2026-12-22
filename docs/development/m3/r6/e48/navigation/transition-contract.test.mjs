// transition-contract.test.mjs —— P33：结构夹具单测；不联网、不执行、不回传业务成功。
import test from 'node:test'
import assert from 'node:assert/strict'
import { transitionChecks } from './transition-contract.mjs'

const rows = () => [{ symbol: '600000', quantity: 100 }, { symbol: '000001', quantity: 200 }]
const money = () => ({ currency: 'CNY', amount: 1000.5 })
const ASOF = '2026-01-02T03:04:05.000Z'
const edge = () => ({ formalTradingUnlocked: false, autoTradeUnlocked: false, canCreateOrder: false, orderCreateAllowed: false })
const bound = (id) => ({ workbench: id, factsStatus: 'confirmed', accounts: [{ accountId: id, accountGroup: id, currency: 'CNY', factsStatus: 'confirmed' }] })

function good() {
  return {
    expected: { principalId: 'default', accountId: 'alipay', accountGroup: 'alipay', snapshotId: 'snap-1', asOf: ASOF, sourceSetSha256: 'sha-1', holdings: rows(), cash: money(), nativeExtra: 'keep' },
    context: { snapshotVersion: 4, sliceVersion: 2, roleVersion: 1, snapshot: { snapshotId: 'snap-1', principalId: 'default', accountId: 'alipay', accountGroup: 'alipay', asOf: ASOF, sourceSetSha256: 'sha-1', holdings: rows(), cash: money() } },
    transition: { currency: 'CNY', factsStatus:'confirmed', strategyQualificationGrantedByMode:false, schemaVersion: 'fams.account-transition.v1', principalId: 'default', accountId: 'alipay', snapshotVersion: 4, sliceVersion: 2, roleVersion: 1, current: { asOf: ASOF, sourceSetSha256: 'sha-1', holdings: rows(), cash: money() }, executionBoundary: edge() },
    directory: { schemaVersion: 'fams.transition-workspaces.v1', principalId: 'default', unclassifiedAccounts: [], workspaces: [bound('alipay'), bound('tonghuashun'), { workbench: 'hk_us', factsStatus: 'unbound', accounts: [], unclassifiedAccounts: [] }], executionBoundary: edge() },
  }
}

function check(patch) {
  const base = good()
  if (patch) patch(base)
  const out = transitionChecks(base.expected, base.context, base.transition, base.directory)
  assert.equal(typeof out, 'boolean')
  return out
}

function rejectAll(cases) {
  for (const patch of cases) {
    assert.equal(check(patch), false)
  }
}

test('基准通过，键乱序仍通过，数组序变则拒绝', () => {
  assert.equal(check(), true)
  assert.equal(check((b) => { b.context.snapshot.cash = { amount: 1000.5, currency: 'CNY' } }), true)
  assert.equal(check((b) => { b.transition.current.holdings.reverse() }), false)
})

test('串户拒绝', () => {
  rejectAll([
    (b) => { b.expected.accountId = 'tonghuashun' },
    (b) => { b.expected.principalId = 'other' },
    (b) => { b.context.snapshot.accountId = 'tonghuashun' },
    (b) => { b.context.snapshot.accountGroup = 'tonghuashun' },
    (b) => { b.context.snapshot.principalId = 'other' },
    (b) => { b.transition.accountId = 'tonghuashun' },
    (b) => { b.transition.principalId = 'other' },
    (b) => { b.directory.principalId = 'other' },
    (b) => { b.directory.workspaces[0].accounts[0].accountId = 'tonghuashun' },
    (b) => { b.directory.workspaces[0].accounts[0].accountGroup = 'tonghuashun' },
  ])
})

test('事实漂移拒绝', () => {
  rejectAll([
    (b) => { b.context.snapshot.snapshotId = 'snap-2' },
    (b) => { b.context.snapshot.asOf = '2026-01-02T03:04:06.000Z' },
    (b) => { b.context.snapshot.sourceSetSha256 = 'sha-2' },
    (b) => { b.context.snapshot.holdings[0].quantity = 101 },
    (b) => { b.context.snapshot.cash.amount = 1000.6 },
    (b) => { b.transition.current.asOf = '2026-01-02T03:04:06.000Z' },
    (b) => { b.transition.current.sourceSetSha256 = 'sha-2' },
    (b) => { b.transition.current.holdings[1].symbol = '000002' },
    (b) => { b.transition.current.cash.amount = 0 },
    (b) => { b.transition.current = null },
  ])
})

test('放宽边界拒绝', () => {
  for (const key of ['formalTradingUnlocked', 'autoTradeUnlocked', 'canCreateOrder', 'orderCreateAllowed']) {
    assert.equal(check((b) => { b.transition.executionBoundary[key] = true }), false)
    assert.equal(check((b) => { b.directory.executionBoundary[key] = true }), false)
    assert.equal(check((b) => { delete b.transition.executionBoundary[key] }), false)
    assert.equal(check((b) => { delete b.directory.executionBoundary[key] }), false)
  }
  assert.equal(check((b) => { b.transition.executionBoundary = null }), false)
  assert.equal(check((b) => { b.directory.executionBoundary = {} }), false)
})

test('缺失版本与错配拒绝', () => {
  rejectAll([
    (b) => { delete b.context.snapshotVersion },
    (b) => { b.context.snapshotVersion = 0 },
    (b) => { b.context.snapshotVersion = 4.5 },
    (b) => { b.context.sliceVersion = -1 },
    (b) => { b.context.roleVersion = 1.5 },
    (b) => { delete b.transition.snapshotVersion },
    (b) => { delete b.transition.sliceVersion },
    (b) => { delete b.transition.roleVersion },
    (b) => { b.transition.snapshotVersion = 5 },
    (b) => { b.transition.sliceVersion = 3 },
  ])
  assert.equal(check((b) => { delete b.context.roleVersion; delete b.transition.roleVersion }), true)
  assert.equal(check((b) => { delete b.context.roleVersion; b.transition.roleVersion = 0 }), true)
})

test('异常绑定与目录形状拒绝', () => {
  rejectAll([
    (b) => { b.directory.schemaVersion = 'fams.transition-workspaces.v2' },
    (b) => { b.transition.schemaVersion = 'fams.account-transition.v2' },
    (b) => { b.directory.workspaces.pop() },
    (b) => { b.directory.workspaces.push({ workbench: 'hk_us', factsStatus: 'unbound', accounts: [] }) },
    (b) => { b.directory.workspaces[1].workbench = 'alipay' },
    (b) => { b.directory.workspaces[0].accounts = [] },
    (b) => { b.directory.workspaces[0].accounts.push({ accountId: 'alipay', accountGroup: 'alipay', currency: 'CNY', factsStatus: 'confirmed' }) },
    (b) => { b.directory.workspaces[0].accounts[0].currency = 'USD' },
    (b) => { b.directory.workspaces[0].factsStatus = 'unbound' },
    (b) => { b.directory.workspaces[0].accounts[0].factsStatus = 'unbound' },
    (b) => { b.directory.workspaces[2].accounts.push({ accountId: 'hk_us', accountGroup: 'hk_us', currency: 'CNY' }) },
    (b) => { b.directory.workspaces[2].factsStatus = 'confirmed' },
    (b) => { b.directory.unclassifiedAccounts = [{ accountId: 'x' }] },
    (b) => { b.directory.workspaces[2].unclassifiedAccounts = ['x'] },
    (b) => { delete b.directory.unclassifiedAccounts; delete b.directory.workspaces[2].unclassifiedAccounts },
  ])
})

test('异常输入只返回 false，不抛错', () => {
  for (const value of [null, undefined, 1, 'x', [], true]) {
    assert.equal(transitionChecks(value, value, value, value), false)
  }
  const base = good()
  assert.equal(transitionChecks(base.expected, base.context, null, base.directory), false)
  assert.equal(transitionChecks(base.expected, base.context, base.transition, undefined), false)
  assert.equal(transitionChecks(base.expected, base.context, base.transition, base.directory), true)
})

test('only the native snapshot and directory shape are authoritative', () => {
  assert.equal(check((b) => {
    for (const ws of b.directory.workspaces.slice(0, 2)) delete ws.factsStatus
    delete b.directory.workspaces[2].unclassifiedAccounts
  }), true)
  rejectAll([
    (b) => { b.context.snapshot.id = b.context.snapshot.snapshotId; delete b.context.snapshot.snapshotId },
    (b) => { delete b.directory.unclassifiedAccounts },
    (b) => { delete b.directory.workspaces[1].accounts[0].factsStatus },
    (b) => { b.transition.strategyQualificationGrantedByMode = true },
    (b) => { b.transition.currency = 'USD' },
    (b) => { b.transition.factsStatus = 'partial' },
  ])
})
