// 窄负例与边界：变更闸门必须在触碰 work 之前拒绝；整 C 含 dist 之外件时只在声明路径上应用变更并可复原。
// 本文件不含任何成功值、回执或替身工程。
import assert from 'node:assert/strict'
import test from 'node:test'
import { applyChanges } from '../bplus-bundle.mjs'
import { applyHistoryChanges, deriveHistoryPlan } from './candidate-plan.mjs'
import { HISTORY_DIR, HISTORY_SCOPE, HISTORY_TARGETS } from './history-assembly.mjs'

const WORK = '/nonexistent-history-plan-work'
const digest = n => String(n).padStart(64, '0')
const entry = n => ({ sha256: digest(n), bytes: n })
const stem = name => 'backend/dist/services/review/' + name.slice(HISTORY_DIR.length + 1, -3)
const first = stem(HISTORY_TARGETS[0].name) + '.js'
const second = stem(HISTORY_TARGETS[1].name) + '.js'
const change = (path, i = 1) => ({ path, before: entry(i), after: entry(i + 1000) })
const rejects = (scope, changes, pattern) => assert.rejects(() => deriveHistoryPlan(WORK, scope, changes), pattern)
const allowedSet = () => new Set(HISTORY_TARGETS.flatMap(target => {
  const base = stem(target.name)
  return [base + '.js', base + '.js.map', base + '.d.ts', base + '.d.ts.map']
}))

test('scope 必须是钉死的 HISTORY_SCOPE', async () => {
  await rejects('0'.repeat(64), [change(first)], /pinned HISTORY_SCOPE/)
  await rejects(undefined, [change(first)], /pinned HISTORY_SCOPE/)
})

test('变更表必须是非空数组且每项是对象', async () => {
  await rejects(HISTORY_SCOPE, [], /non-empty array/)
  await rejects(HISTORY_SCOPE, null, /non-empty array/)
  await rejects(HISTORY_SCOPE, [null], /history change must be an object/)
})

test('键型、越界、三源外与单调唯一一律拒绝', async () => {
  await rejects(HISTORY_SCOPE, [{ ...change(first), extra: 1 }], /history change shape/)
  await rejects(HISTORY_SCOPE, [{ path: first }], /history change shape/)
  await rejects(HISTORY_SCOPE, [change('backend/src/services/review/x.ts')], /outside backend\/dist or frontend\/dist/)
  await rejects(HISTORY_SCOPE, [change('backend/dist/services/review/../x.js')], /outside backend\/dist or frontend\/dist/)
  await rejects(HISTORY_SCOPE, [change('frontend/dist/index.html')], /outside the three revised sources/)
  await rejects(HISTORY_SCOPE, [change('backend/dist/services/review/other.js')], /outside the three revised sources/)
  await rejects(HISTORY_SCOPE, [change(second), change(first)], /strictly ascending/)
  await rejects(HISTORY_SCOPE, [change(first), change(first)], /strictly ascending/)
})

test('无新增删除、必须真变化、条目形状精确', async () => {
  await rejects(HISTORY_SCOPE, [{ path: first, before: null, after: entry(1001) }], /must not add a file/)
  await rejects(HISTORY_SCOPE, [{ path: first, before: entry(1), after: null }], /must not remove a file/)
  await rejects(HISTORY_SCOPE, [{ path: first, before: entry(1), after: entry(1) }], /no-op change/)
  await rejects(HISTORY_SCOPE, [{ path: first, before: entry(1), after: { ...entry(1001), extra: 1 } }], /entry shape/)
  await rejects(HISTORY_SCOPE, [{ path: first, before: entry(1), after: { sha256: 'x', bytes: 1001 } }], /entry sha256/)
  await rejects(HISTORY_SCOPE, [{ path: first, before: entry(1), after: { sha256: digest(1001), bytes: 1.5 } }], /entry bytes/)
})

test('整 C 含 dist 之外件：只在声明路径上应用变更，其余原样且可复原', () => {
  const allowed = allowedSet()
  const full = new Map([
    ['scripts/fams-task-recovery-lifecycle.mjs', entry(1)],
    ['frontend/dist/index.html', entry(2)],
    [first, entry(3)],
    ['backend/dist/services/review/other.js', entry(4)],
  ])
  const changes = [{ path: first, before: entry(3), after: entry(103) }]
  // 根因：整 C 直接交给 applyChanges 会被 dropPlaceholders 拒绝。
  assert.throws(() => applyChanges(full, changes), /path outside backend\/dist or frontend\/dist/)
  const next = applyHistoryChanges(full, changes, allowed)
  assert.deepEqual([...next.keys()].sort(), [...full.keys()].sort())
  assert.deepEqual(next.get('scripts/fams-task-recovery-lifecycle.mjs'), entry(1))
  assert.deepEqual(next.get('frontend/dist/index.html'), entry(2))
  assert.deepEqual(next.get('backend/dist/services/review/other.js'), entry(4))
  assert.deepEqual(next.get(first), entry(103))
  assert.deepEqual(full.get(first), entry(3), '原树不得被改写')
  const back = applyHistoryChanges(next, [{ path: first, before: entry(103), after: entry(3) }], allowed)
  assert.deepEqual(back, full)
})

test('应用边界拒绝：三源外路径、缺件、空表与假变化', () => {
  const allowed = allowedSet()
  const full = new Map([[first, entry(3)]])
  assert.throws(() => applyHistoryChanges(full,
    [{ path: 'backend/dist/services/review/other.js', before: entry(4), after: entry(104) }], allowed),
  /outside the three revised sources/)
  assert.throws(() => applyHistoryChanges(full, [{ path: second, before: entry(5), after: entry(105) }], allowed),
  /needs a sealed 126 C file/)
  assert.throws(() => applyHistoryChanges(full, [], allowed), /non-empty array/)
  assert.throws(() => applyHistoryChanges(full, [{ path: first, before: entry(3), after: entry(3) }], allowed),
  /no-op change/)
})
