// BP2 定向自测（结果文案）：直接调用 work/frontend/src/lib/alipayResultView.ts。
import test from 'node:test'
import assert from 'node:assert/strict'

const view = await import('../work/frontend/src/lib/alipayResultView.ts')

test('成功不等于有草案：按业务事实分别给结论', () => {
  assert.equal(view.runResultMessage({ status: 'completed', reused: false, availability: 'manual_confirmation_required' }).text,
    '本轮复盘已完成：草案待人工核对，未交易。')
  assert.equal(view.runResultMessage({ status: 'completed', reused: false, availability: 'no_action' }).text,
    '本轮复盘已完成：依据核验后本次无操作。')
  assert.equal(view.runResultMessage({ status: 'completed', reused: false, availability: 'blocked_by_risk_freeze' }).tone, 'warning')
  assert.equal(view.runResultMessage({ status: 'completed', reused: true, availability: null }).text,
    '同一业务键重放：复用既有复盘，未新建。')
  assert.equal(view.runResultMessage({ status: 'completed', reused: false, availability: null }).text,
    '本轮复盘已完成；是否有可核对草案以本轮结果为准。')
})

test('失败不归因于模型，未完成不写已生成', () => {
  const failed = view.runResultMessage({ status: 'failed', reused: false, availability: null })
  assert.equal(failed.tone, 'error')
  assert.equal(failed.text.includes('LLM'), false)
  assert.equal(failed.text.includes('模型'), false)
  const running = view.runResultMessage({ status: 'running', reused: false, availability: 'in_progress' })
  assert.equal(running.tone, 'warning')
  assert.equal(running.text, '本轮复盘已受理，当前状态 running；完成前不会显示为已生成。')
  assert.equal(view.runResultMessage({ status: 'queued', reused: false, availability: null }).tone, 'warning')
})

test('草案可用性只从服务端 context 读取', () => {
  assert.equal(view.readRunDraftAvailability({ context: { draftAvailability: 'no_action' } }), 'no_action')
  assert.equal(view.readRunDraftAvailability({ context: {} }), null)
  assert.equal(view.readRunDraftAvailability({ context: 'x' }), null)
  assert.equal(view.readRunDraftAvailability(null), null)
  assert.equal(view.readRunDraftAvailability({ context: { draftAvailability: 3 } }), null)
})
