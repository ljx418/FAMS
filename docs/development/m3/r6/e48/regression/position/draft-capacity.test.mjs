// draft-capacity.test.mjs
// 合成单测：不可变、防副本、三模式及拒绝、实际路径、无真实输入、全长边界。
import test from 'node:test'
import assert from 'node:assert/strict'
import { fullDraft, fullScenario, draftLimit, verifyRoom } from './draft-capacity.mjs'
import { draftScenario } from './draft-sample.mjs'
import { strictFormat } from './draft-contract.mjs'

const u = (p, c, total) => ({ prompt_tokens: p, completion_tokens: c, total_tokens: total })
const hasCode = code => e => e.code === code && e.message === code

test('不可变：fullDraft 深冻结', () => {
  assert.ok(Object.isFrozen(fullDraft))
  assert.ok(Object.isFrozen(fullDraft.expected))
  for (const row of fullDraft.expected) {
    assert.ok(Object.isFrozen(row))
    assert.ok(Object.isFrozen(row.evidenceRefs))
  }
  assert.throws(() => { fullDraft.outputLimit = 512 }, TypeError)
  assert.throws(() => { fullDraft.expected.push({}) }, TypeError)
  assert.throws(() => { fullDraft.expected[0].symbol = '000000' }, TypeError)
  assert.throws(() => { fullDraft.expected[0].evidenceRefs[0] = 'x' }, TypeError)
  assert.equal(fullDraft.outputLimit, 1024)
  assert.equal(fullDraft.expected.length, 6)
})

test('防副本：每次新样本，互不影响', () => {
  const a = fullScenario()
  const b = fullScenario()
  assert.notEqual(a, b)
  assert.notEqual(a.decisionSummary, b.decisionSummary)
  assert.notEqual(a.decisionSummary.portfolioActionSummary.tradeDrafts, b.decisionSummary.portfolioActionSummary.tradeDrafts)
  a.decisionSummary.portfolioActionSummary.tradeDrafts[0].action = 'hold'
  a.attentionCandidates.push('x')
  assert.equal(b.decisionSummary.portfolioActionSummary.tradeDrafts[0].action, 'buy')
  assert.deepEqual(b.attentionCandidates, [])
  assert.equal(fullDraft.expected[0].symbol, '999981')
})

test('实际路径：与 draftScenario 同形，仅六项买卖', () => {
  const full = fullScenario()
  const base = draftScenario()
  assert.deepEqual(Object.keys(full), Object.keys(base))
  assert.deepEqual(full.strategyAssessment, base.strategyAssessment)
  const fa = full.decisionSummary.portfolioActionSummary
  const ba = base.decisionSummary.portfolioActionSummary
  assert.deepEqual(Object.keys(fa), Object.keys(ba))
  assert.equal(fa.account, ba.account)
  assert.deepEqual(fa.sourceSnapshot, ba.sourceSnapshot)
  assert.deepEqual(fa.allocation, ba.allocation)
  assert.deepEqual(fa.executionBoundary, ba.executionBoundary)
  assert.equal(fa.tradeDrafts.length, 6)
  assert.deepEqual(fa.tradeDrafts.map(d => d.action), ['buy', 'sell', 'sell', 'sell', 'sell', 'sell'])
  assert.deepEqual(fa.tradeDrafts.map(d => d.symbol), ['999981', '999982', '999983', '999984', '999985', '999986'])
  for (const d of fa.tradeDrafts) {
    assert.equal(d.title, d.symbol)
    assert.equal(d.currentState, 'manual_confirmation_required')
    assert.equal(d.laterTrancheState, 'not_applicable')
  }
  assert.deepEqual(full.attentionCandidates, [])
  assert.deepEqual(full.assets, [])
})

test('三模式及拒绝：只认 false、true 与 fullDraft 身份', () => {
  assert.equal(draftLimit(false), 512)
  assert.equal(draftLimit(true), 512)
  assert.equal(draftLimit(fullDraft), 1024)
  const bads = [null, undefined, 0, 1, 'full', {}, { ...fullDraft }, Object.freeze({ ...fullDraft }), [], fullDraft.expected, '1024']
  for (const bad of bads) {
    assert.throws(() => draftLimit(bad), hasCode('DRAFT_MODE_INVALID'))
  }
})

test('实际路径：三模式各按上限通过', () => {
  assert.equal(verifyRoom(false, u(2000, 512, 2512)), true)
  assert.equal(verifyRoom(true, u(2000, 512, 2512)), true)
  assert.equal(verifyRoom(fullDraft, u(3000, 1024, 4024)), true)
})

test('拒绝与全长边界', () => {
  assert.equal(verifyRoom(true, u(3584, 512, 4096)), true)
  assert.throws(() => verifyRoom(true, u(3585, 512, 4097)), hasCode('DRAFT_ROOM_INVALID'))
  assert.throws(() => verifyRoom(true, u(2000, 513, 2513)), hasCode('DRAFT_ROOM_INVALID'))
  assert.throws(() => verifyRoom(true, u(2000, 512, 2513)), hasCode('DRAFT_ROOM_INVALID'))
  assert.throws(() => verifyRoom(true, u(0, 512, 512)), hasCode('DRAFT_ROOM_INVALID'))
  assert.throws(() => verifyRoom(true, u(1.5, 512, 513.5)), hasCode('DRAFT_ROOM_INVALID'))
  assert.throws(() => verifyRoom(true, { prompt_tokens: 2 ** 53, completion_tokens: 1, total_tokens: 2 ** 53 + 1 }), hasCode('DRAFT_ROOM_INVALID'))
  assert.throws(() => verifyRoom(true, null), hasCode('DRAFT_ROOM_INVALID'))
  assert.equal(verifyRoom(fullDraft, u(3072, 1024, 4096)), true)
  assert.throws(() => verifyRoom(fullDraft, u(3073, 1023, 4096)), hasCode('DRAFT_ROOM_INVALID'))
  assert.throws(() => verifyRoom(fullDraft, u(2000, 1025, 3025)), hasCode('DRAFT_ROOM_INVALID'))
  assert.throws(() => verifyRoom({}, u(2000, 512, 2512)), hasCode('DRAFT_MODE_INVALID'))
  assert.throws(() => verifyRoom(null, u(2000, 512, 2512)), hasCode('DRAFT_MODE_INVALID'))
})

test('无真实输入：合成标的、固定 userHash 与同一引用', () => {
  assert.equal(fullDraft.userHash, '01f60169196e25b9fcfcfe63306a140f5cc27dad3c3c0e74af1ca7eacd3099e6')
  assert.deepEqual(fullDraft.expected.map(r => r.symbol), ['999981', '999982', '999983', '999984', '999985', '999986'])
  for (const row of fullDraft.expected) {
    assert.deepEqual(row.evidenceRefs, ['screenshot_capture:r6-isolated-draft'])
  }
  assert.deepEqual(fullScenario().decisionSummary.portfolioActionSummary.sourceSnapshot, { reconciliation: 'exact', captureId: 'r6-isolated-draft' })
})

test('strictFormat 六项且无预填标的与引用值', () => {
  const format = strictFormat(fullDraft.expected)
  const arr = format.json_schema.schema.properties.attentionSummaries
  assert.equal(arr.minItems, 6)
  assert.equal(arr.maxItems, 6)
  const text = JSON.stringify(format)
  for (const leak of ['999981', '999986', 'r6-isolated-draft', 'alipay']) {
    assert.equal(text.indexOf(leak), -1)
  }
})
