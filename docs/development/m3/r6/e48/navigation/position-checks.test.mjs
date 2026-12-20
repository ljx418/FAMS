import assert from 'node:assert/strict'
import test from 'node:test'
import { positionChecks } from './position-checks.mjs'

import { control } from './position-control.mjs'

test('both channels: visible rows match exactly, regardless of ordering', () => {
  for (const account of ['alipay','tonghuashun']) {
    const args = control(account)
    args[2].context.snapshot.holdings.reverse()
    assert.deepEqual(positionChecks(...args), {boundAccount:true, holdingsVisible:true})
  }
})
test('observations, wrong scope, missing storage and stale snapshots do not bind', () => {
  for (const mutate of [
    (c,r) => { r.context = null; r.observation = {holdings:[{}]} },
    c => { c.storageReady = false }, c => { c.allowedAccounts = ['alipay'] },
    c => { c.allowedAccounts.push('other') }, c => { c.principalId = 'other' },
    (c,r) => { r.status = 'insufficient' }, (c,r) => { r.principalId = 'other' },
    (c,r) => { r.snapshotId = 'old' }, (c,r) => { r.dataAsOf = 'old' },
    (c,r,s) => { s.accountGroup = 'alipay' }, (c,r,s) => { s.principalId = 'foreign' },
    (c,r,s) => { s.sourceSetSha256 = '2'.repeat(64) }, (c,r,s) => { s.holdings[1].quantity = '2' },
    (c,r,s) => { s.holdings[1].holdingId = 'h0' }, (c,r,s) => { s.holdings = [] },
  ]) {
    const args = control('tonghuashun')
    mutate(args[1], args[2], args[2].context.snapshot)
    assert.deepEqual(positionChecks(...args), {boundAccount:false, holdingsVisible:false})
  }
})
test('a selector, a dropped duplicate, zero units or rounded quantities are not holdings evidence', () => {
  const [e,c,r,cells] = control('alipay')
  for (const seen of [null, [], cells.slice(1), [...cells,cells[0]], [...cells.slice(0,2),{symbol:'fixture',quantity:'12'}]]) {
    assert.deepEqual(positionChecks(e,c,r,seen), {boundAccount:true, holdingsVisible:false})
  }
  for (const quantity of ['0','0.0','-1','1.123456789','1\n',1]) {
    const args = control('alipay')
    for (const rows of [args[0].holdings,args[2].context.snapshot.holdings,args[3]])
      for (const row of rows) row.quantity = quantity
    assert.deepEqual(positionChecks(...args), {boundAccount:false, holdingsVisible:false})
  }
})
