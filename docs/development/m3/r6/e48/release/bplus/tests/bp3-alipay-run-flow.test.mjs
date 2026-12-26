// BP3 定向自测（支付宝运行流状态一致性）：实际调用 work/frontend/src/lib/alipayRunFlow.ts 的 createAlipayRunFlow。
// 包内未附 brokerRunConfirmation，这里只为其提供最小替身（核对与恢复分支不在本自测覆盖内，真实全流程由完整依赖验收）。
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { registerHooks } from 'node:module'

const STUB = 'data:text/javascript,' + encodeURIComponent(`
export const PENDING_MARKER_VERSION = 1
export function isPendingMarker(marker) {
  return Boolean(marker) && typeof marker === 'object' && marker.v === PENDING_MARKER_VERSION
    && typeof marker.idempotencyKey === 'string' && marker.idempotencyKey.length > 0
}
export function parseIntentKey(key) {
  if (typeof key !== 'string') return null
  const parts = key.split(':')
  if (parts.length < 3) return null
  return { channel: parts[0], sessionType: parts[1], sessionKnown: ['open', 'pre_close', 'manual'].includes(parts[1]) }
}
export function evaluateLookupEvidence() { return { kind: 'not_found' } }
`)

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.includes('brokerRunConfirmation')) return { url: STUB, shortCircuit: true }
    if (specifier.startsWith('.') && context.parentURL?.includes('/work/frontend/src/lib/')) {
      const candidate = new URL(specifier + '.ts', context.parentURL)
      if (existsSync(fileURLToPath(candidate))) return { url: candidate.href, shortCircuit: true }
    }
    return nextResolve(specifier, context)
  },
})

const flowModule = await import('../work/frontend/src/lib/alipayRunFlow.ts')

const KEY = 'alipay-one-click:manual:intent-123456'

// 传 null 表示「返回里没有这个字段」：解构默认值会把 undefined 补回默认完成值，必须真删键才能测缺证。
const payload = ({ reviewStatus = 'completed', operationStatus = 'completed', reportStatus = 'completed',
  reportJson, reviewId = 'rev-1', reused = false, availability = 'manual_confirmation_required', key = KEY,
  omitOperation = false } = {}) => {
  const review = {
    id: reviewId, userId: 'default', sessionType: 'manual', operationId: 'op-1', status: reviewStatus,
    reportJson: reportJson === undefined
      ? JSON.stringify({ status: reportStatus, oneClickWorkflow: { draftAvailability: availability } })
      : reportJson,
  }
  if (reviewStatus === null) delete review.status
  const operation = { id: 'op-1', userId: 'default', idempotencyKey: key, status: operationStatus }
  if (operationStatus === null) delete operation.status
  return {
    started: true,
    reused,
    review,
    ...(omitOperation ? {} : { operation }),
    context: { draftAvailability: availability },
  }
}

const makeFlow = (body, over = {}) => {
  const events = { navigate: [], success: [], warning: [], error: [], cleared: 0, saved: 0 }
  const flow = flowModule.createAlipayRunFlow({
    userId: 'default',
    now: () => 1_700_000_000_000,
    random: () => 'intent-123456',
    post: async () => body,
    navigate: (id) => { events.navigate.push(id) },
    refreshHistory: async () => {},
    markerStore: { save: () => { events.saved += 1 }, load: () => null, clear: () => { events.cleared += 1 } },
    notify: {
      success: (text) => { events.success.push(text) },
      warning: (text) => { events.warning.push(text) },
      error: (text) => { events.error.push(text) },
    },
    ...over,
  })
  return { flow, events }
}

const assertLocked = async (label, body, expectedReason) => {
  const { flow, events } = makeFlow(body)
  const result = await flow.run({ sessionType: 'manual', portfolioChanged: false })
  assert.equal(result.ok, false, label)
  assert.equal(result.kind, 'locked', label)
  if (expectedReason) assert.equal(result.reason, expectedReason, label)
  assert.equal(events.navigate.length, 0, label)
  assert.equal(events.success.length, 0, label)
  assert.equal(events.cleared, 0, label)
  assert.notEqual(flow.getLock(), null, label)
  assert.equal(flow.getLock().key, KEY, label)
  // 锁未解：不得改发新键。
  const second = await flow.run({ sessionType: 'manual', portfolioChanged: false })
  assert.equal(second.ok, false, label)
  assert.equal(second.kind, 'pending_intent', label)
  assert.equal(events.saved, 1, label)
}

test('L0 四反例：复盘行 completed 但操作失败、缺失、运行中或报告 failed 时，不清键、不导航、不报成功', async () => {
  await assertLocked('操作失败', payload({ operationStatus: 'failed' }), 'status_unverified:operation_not_completed:failed')
  await assertLocked('操作状态缺失', payload({ operationStatus: null }), 'status_unverified:operation_status_unrecognized')
  await assertLocked('操作运行中', payload({ operationStatus: 'running' }), 'status_unverified:operation_not_completed:running')
  await assertLocked('报告 failed', payload({ reportStatus: 'failed' }), 'status_unverified:report_not_completed:failed')
})

test('缺证与无法识别：报告缺失、不可解析、状态未知、错键与错身份一律保持锁定', async () => {
  await assertLocked('缺报告', payload({ reportJson: null }), 'status_unverified:report_evidence_unreadable')
  await assertLocked('报告不可解析', payload({ reportJson: '{not json' }), 'status_unverified:report_evidence_unreadable')
  await assertLocked('复盘状态未知', payload({ reviewStatus: 'weird' }), 'status_unverified:review_status_unrecognized')
  await assertLocked('报告状态未知', payload({ reportStatus: 'weird' }), 'status_unverified:report_status_unrecognized')
  await assertLocked('错键', payload({ key: 'alipay-one-click:manual:other-key' }), 'idempotency_key_not_this_intent')
  await assertLocked('部分完成', payload({ reviewStatus: 'partial' }), 'status_unverified:review_status_not_settled:partial')
  await assertLocked('复盘状态缺失', payload({ reviewStatus: null }), 'status_unverified:review_status_unrecognized')
  await assertLocked('操作行缺失', payload({ omitOperation: true }), 'operation_evidence_missing')
})

test('已一致排队或运行：保持原键与标记，不导航、不报成功', async () => {
  const { flow, events } = makeFlow(payload({ reviewStatus: 'running', operationStatus: 'running', reportStatus: 'running' }))
  const result = await flow.run({ sessionType: 'manual', portfolioChanged: false })
  assert.equal(result.ok, false)
  assert.equal(result.kind, 'locked')
  assert.equal(result.reason, 'accepted_in_progress')
  assert.equal(flow.getLock().kind, 'accepted_in_progress')
  assert.equal(events.navigate.length, 0)
  assert.equal(events.success.length, 0)
  assert.equal(events.cleared, 0)
})

test('已一致完成：结清、导航并按真实可用性提示；旧报告无 status 不判坏', async () => {
  const done = makeFlow(payload({}))
  const result = await done.flow.run({ sessionType: 'manual', portfolioChanged: false })
  assert.equal(result.ok, true)
  assert.equal(result.outcome.type, 'started')
  assert.deepEqual(done.events.navigate, ['rev-1'])
  assert.equal(done.events.cleared, 1)
  assert.equal(done.flow.getLock(), null)
  assert.equal(done.events.success.length, 1)

  const legacy = makeFlow(payload({ reportJson: JSON.stringify({ oneClickWorkflow: { draftAvailability: 'no_action' } }) }))
  const legacyResult = await legacy.flow.run({ sessionType: 'manual', portfolioChanged: false })
  assert.equal(legacyResult.ok, true)
  assert.equal(legacyResult.outcome.type, 'started')
  assert.deepEqual(legacy.events.navigate, ['rev-1'])

  const frozen = makeFlow(payload({ reused: true, availability: 'blocked_by_risk_freeze' }))
  const frozenResult = await frozen.flow.run({ sessionType: 'manual', portfolioChanged: false })
  assert.equal(frozenResult.ok, true)
  assert.equal(frozen.events.success.length, 0)
  assert.equal(frozen.events.warning.some((text) => text.includes('风险冻结')), true)
  assert.equal(frozen.events.warning.some((text) => text.includes('复用')), true)
})

test('已一致失败：可以结清，但一律不得报成功', async () => {
  const { flow, events } = makeFlow(payload({ reviewStatus: 'failed', operationStatus: 'failed', reportStatus: 'failed' }))
  const result = await flow.run({ sessionType: 'manual', portfolioChanged: false })
  assert.equal(result.ok, true)
  assert.equal(result.outcome.type, 'settled_failed')
  assert.equal(events.success.length, 0)
  assert.equal(events.error.length, 1)
  assert.equal(events.cleared, 1)
  assert.equal(flow.getLock(), null)
})

test('未启动与迟到分支不受影响：首发明确未启动才解锁', async () => {
  const notStarted = makeFlow(null, { post: async () => { throw { status: 409, payload: { started: false, preflight: { canRun: false, blockers: ['X'] } } } } })
  const result = await notStarted.flow.run({ sessionType: 'manual', portfolioChanged: false })
  assert.equal(result.ok, false)
  assert.equal(result.kind, 'not_started')
  assert.equal(notStarted.flow.getLock(), null)
})
