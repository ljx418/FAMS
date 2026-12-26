// BP2 定向自测（结果文案与报告状态读取）：直接调用 work/frontend/src/lib/alipayResultView.ts。
import test from 'node:test'
import assert from 'node:assert/strict'

const view = await import('../work/frontend/src/lib/alipayResultView.ts')

test('成功不等于有草案：按业务事实分别给结论', () => {
  assert.equal(view.runResultMessage({ status: 'completed', reused: false, availability: 'manual_confirmation_required' }).text,
    '本轮复盘已完成：草案待人工核对，未交易。')
  assert.equal(view.runResultMessage({ status: 'completed', reused: false, availability: 'no_action' }).text,
    '本轮复盘已完成：依据核验后本次无操作。')
  assert.equal(view.runResultMessage({ status: 'completed', reused: false, availability: 'blocked_by_risk_freeze' }).tone, 'warning')
  assert.equal(view.runResultMessage({ status: 'completed', reused: false, availability: 'blocked_by_business_facts' }).tone, 'warning')
})

test('复用不得遮盖风险冻结、失败与未知：未知可用性不再报成功', () => {
  // 旧预期把「复用」当成成功并遮盖未知可用性，已按真实业务事实改正。
  const reusedUnknown = view.runResultMessage({ status: 'completed', reused: true, availability: null })
  assert.equal(reusedUnknown.tone, 'warning')
  assert.equal(reusedUnknown.text.includes('复用'), true)
  assert.equal(reusedUnknown.text.includes('草案可用性未记录'), true)
  const unknown = view.runResultMessage({ status: 'completed', reused: false, availability: null })
  assert.equal(unknown.tone, 'warning')
  assert.equal(unknown.text, '本轮复盘已完成，但草案可用性未记录：请先核对本轮结果。')
  const reusedFrozen = view.runResultMessage({ status: 'completed', reused: true, availability: 'blocked_by_risk_freeze' })
  assert.equal(reusedFrozen.tone, 'warning')
  assert.equal(reusedFrozen.text.includes('风险冻结'), true)
  assert.equal(reusedFrozen.text.includes('复用'), true)
  const reusedFailed = view.runResultMessage({ status: 'failed', reused: true, availability: null })
  assert.equal(reusedFailed.tone, 'error')
  assert.equal(reusedFailed.text.includes('未通过业务校验'), true)
  const unrecognized = view.runResultMessage({ status: 'completed', reused: false, availability: 'blocked_by_unknown_code' })
  assert.equal(unrecognized.tone, 'warning')
  assert.equal(unrecognized.text.includes('未识别'), true)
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

test('报告状态只从 reportJson 读取：读不到算无法识别，旧报告无 status 不算坏', () => {
  assert.deepEqual(view.readRunReportStatus({ reportJson: JSON.stringify({ status: 'failed' }) }), { status: 'failed', unreadable: false })
  assert.deepEqual(view.readRunReportStatus({ reportJson: JSON.stringify({ oneClickWorkflow: {} }) }), { status: null, unreadable: false })
  assert.deepEqual(view.readRunReportStatus({ reportJson: '' }), { status: null, unreadable: true })
  assert.deepEqual(view.readRunReportStatus({}), { status: null, unreadable: true })
  assert.deepEqual(view.readRunReportStatus({ reportJson: '{not json' }), { status: null, unreadable: true })
  assert.deepEqual(view.readRunReportStatus({ reportJson: '"text"' }), { status: null, unreadable: true })
  assert.deepEqual(view.readRunReportStatus(null), { status: null, unreadable: true })
})
