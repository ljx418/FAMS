// 历史修订槽位入口的窄测试：只核 selectHistory 的选中与拒绝边界，以及模块不外传任何钉。
// 依赖同目录 candidate-plan.mjs / s1-assembly.mjs / history-assembly.mjs 与 ../../integration/plan.mjs，
// 写域内不存在，故本件在写域内不可运行；真实装配由总控实测。
import assert from 'node:assert/strict'
import test from 'node:test'
import * as slot from './slot-assembly.mjs'
import { selectHistory } from './slot-assembly.mjs'

const plan = { priorBytes: Buffer.from('[]'), rows: [], artifacts: new Map(), manifest: {} }
const ok = { history: true, plan, priorScope: 'a'.repeat(64) }

test('only an explicit control.history === true selects the history slots', () => {
  assert.equal(selectHistory(ok), true)
  for (const history of [false, 'true', 1, 0, null, undefined, {}, [], '626']) {
    assert.throws(() => selectHistory({ ...ok, history }), /control\.history === true/)
  }
  assert.throws(() => selectHistory({ plan, priorScope: ok.priorScope }),
    /exactly history, plan and priorScope/)
})

test('refuse any external threshold, digest or path in the history control', () => {
  for (const extra of [{ changes: [] }, { rows: 'x' }, { kib: 1 }, { slots: {} },
    { paths: [] }, { scope: 'x' }, { deltaSha: 'x' }, { work: '/tmp' }, { prior: [] }]) {
    assert.throws(() => selectHistory({ ...ok, ...extra }), /exactly history, plan and priorScope/)
  }
  assert.throws(() => selectHistory({ ...ok, plan: null }), /plan object/)
  assert.throws(() => selectHistory({ ...ok, plan: [] }), /plan object/)
  assert.throws(() => selectHistory({ ...ok, priorScope: 626 }), /priorScope string/)
})

test('refuse a history control that is not a plain object', () => {
  for (const control of [null, undefined, 'history', 626, []]) {
    assert.throws(() => selectHistory(control), /must be an object/)
  }
})

test('the module must not export any pinned threshold, digest or path', () => {
  assert.deepEqual(Object.keys(slot).sort(),
    ['assembly', 'checkRollback', 'deltaOf', 'reconstruct', 'selectHistory'])
})
