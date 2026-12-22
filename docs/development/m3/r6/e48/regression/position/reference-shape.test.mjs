// reference-shape.test.mjs
// 合成六行单测：形状生成、同形异值、拒绝、原样返回与第一处定位。
import test from 'node:test'
import assert from 'node:assert/strict'
import { referenceFormat, referenceAudit } from './reference-shape.mjs'
import { auditCode } from './draft-contract.mjs'

const REF = 'screenshot_capture:r6-isolated-draft'
const SYMBOLS = ['999981', '999982', '999983', '999984', '999985', '999986']
const expected = ref => SYMBOLS.map(symbol => ({ symbol, evidenceRefs: [ref || REF] }))
const rowOf = (symbol, refs) => ({ symbol, summary: '走势平稳', reasons: [], watchItems: [], risk: '波动有限', evidenceRefs: refs })
const good = () => SYMBOLS.map(symbol => rowOf(symbol, [REF]))
const doc = (rows, over) => JSON.stringify(Object.assign({ headline: '草案已生成', overview: '六行摘要', attentionSummaries: rows, orderExplanations: [] }, over || {}))
const hasCode = code => e => e.code === code && e.message === code
const patternOf = format => format.json_schema.schema.properties.attentionSummaries.items.properties.evidenceRefs.items.pattern

test('referenceFormat：只改引用 pattern，其余约束原样', () => {
  const format = referenceFormat(expected())
  assert.equal(patternOf(format), '^screenshot_capture:[A-Za-z]{1}[0-9]{1}[-_]{1}[A-Za-z]{8}[-_]{1}[A-Za-z]{5}$')
  const arr = format.json_schema.schema.properties.attentionSummaries
  assert.equal(arr.minItems, 6)
  assert.equal(arr.maxItems, 6)
  assert.equal(arr.items.properties.symbol.pattern, '^[0-9]{6}$')
  assert.equal(format.json_schema.name, 'fams_draft')
  assert.equal(format.json_schema.strict, true)
})

test('同形异值可匹配，核验仍拒', () => {
  const re = new RegExp(patternOf(referenceFormat(expected())))
  assert.ok(re.test('screenshot_capture:q7-isolated-draft'))
  assert.equal(re.test('screenshot_capture:r6-isolated-draf'), false)
  const rows = good()
  rows[1] = rowOf(SYMBOLS[1], ['screenshot_capture:q7-isolated-draft'])
  assert.equal(auditCode(expected(), doc(rows)), 'DRAFT_ROW_REF_VALUE')
  assert.equal(referenceAudit(expected(), doc(rows)), 'DRAFT_ROW_REF_2_VALUE')
  rows[1].evidenceRefs = ['screenshot_capture:77-isolated-draft']
  assert.equal(referenceAudit(expected(), doc(rows)), 'DRAFT_ROW_REF_2_SHAPE')
  assert.deepEqual(referenceFormat(expected()), referenceFormat(expected('screenshot_capture:q7_isolated_draft')))
})

test('拒绝：非六行一律 REFERENCE_ROWS_INVALID，非法引用被原校验拦下', () => {
  assert.throws(() => referenceFormat(expected().slice(0, 5)), hasCode('REFERENCE_ROWS_INVALID'))
  assert.throws(() => referenceFormat(expected().concat(expected()[0])), hasCode('REFERENCE_ROWS_INVALID'))
  assert.throws(() => referenceFormat(null), hasCode('REFERENCE_ROWS_INVALID'))
  assert.throws(() => referenceFormat(expected('screenshot_capture:a.*(x)')))
})

test('形状不含具体字符，也不拼入原始后缀', () => {
  const pattern = patternOf(referenceFormat(expected()))
  for (const leak of ['r6', 'isolated', 'draft', '999981']) {
    assert.equal(pattern.indexOf(leak), -1)
  }
})

test('referenceAudit：成功 null 与其它码原样返回', () => {
  assert.equal(referenceAudit(expected(), doc(good())), null)
  assert.equal(referenceAudit(expected(), doc(good(), { headline: '草案1' })), 'DRAFT_HEADLINE')
  assert.equal(referenceAudit(expected(), doc(good().slice(0, 5))), 'DRAFT_ROWS_COUNT')
  assert.equal(referenceAudit(expected(), '[]'), 'DRAFT_ROOT_TYPE')
  assert.equal(referenceAudit(expected(), 123), 'DRAFT_CONTENT_TYPE')
})

test('定位第一处：值不同与形状非法按位置给码', () => {
  const rows = good()
  rows[2] = rowOf(SYMBOLS[2], ['screenshot_capture:other-cap-01'])
  rows[4] = rowOf(SYMBOLS[4], ['screenshot_capture:x'])
  assert.equal(referenceAudit(expected(), doc(rows)), 'DRAFT_ROW_REF_3_LENGTH')
  const shape = good()
  shape[1] = rowOf(SYMBOLS[1], ['screenshot_capture:bad.suffix'])
  assert.equal(referenceAudit(expected(), doc(shape)), 'DRAFT_ROW_REF_2_SHAPE')
  const len = good()
  len[3] = rowOf(SYMBOLS[3], [])
  assert.equal(referenceAudit(expected(), doc(len)), 'DRAFT_ROW_REF_COUNT')
})

test('定位码不暴露引用与原文', () => {
  const rows = good()
  rows[5] = rowOf(SYMBOLS[5], ['screenshot_capture:leak-me-please'])
  const code = referenceAudit(expected(), doc(rows))
  assert.equal(code, 'DRAFT_ROW_REF_6_LENGTH')
  for (const leak of ['leak', '999986', 'screenshot']) {
    assert.equal(code.indexOf(leak), -1)
  }
})
