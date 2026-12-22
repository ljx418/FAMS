// draft-contract.test.mjs
// 合成数据单测：真实双行、拒绝、深拷贝独立性、不泄漏、无答案、汉字边界与漂移拒绝。
import test from 'node:test';
import assert from 'node:assert/strict';
import { strictFormat, auditCode, tighten, CODES } from './draft-contract.mjs';
import { draftFormat, auditDraft } from './draft-format.mjs';

const REF = 'screenshot_capture:cap-01';
const EXP = [
  { symbol: '510300', evidenceRefs: [REF] },
  { symbol: '600519', evidenceRefs: [REF] }
];
const HAN = '^[一-鿿]{1,8}$';
const NARR = { type: 'string', pattern: HAN };

function rowOf(e) {
  return { symbol: e.symbol, summary: '走势平稳', reasons: ['量能一般'], watchItems: [], risk: '波动有限', evidenceRefs: e.evidenceRefs.slice() };
}

function doc(over) {
  return Object.assign({ headline: '草案已生成', overview: '两行摘要', attentionSummaries: EXP.map(rowOf), orderExplanations: [] }, over || {});
}

const reply = (over) => JSON.stringify(doc(over));

test('真实双行：叙述位收紧且独立审核通过', () => {
  const text = reply();
  assert.equal(auditDraft(EXP, text), true);
  assert.equal(auditCode(EXP, text), null);
  const f = strictFormat(EXP);
  assert.equal(f.type, 'json_schema');
  assert.equal(f.json_schema.name, 'fams_draft');
  assert.equal(f.json_schema.strict, true);
  const props = f.json_schema.schema.properties;
  const rp = props.attentionSummaries.items.properties;
  assert.deepEqual(props.headline, NARR);
  assert.deepEqual(props.overview, NARR);
  assert.deepEqual(rp.summary, NARR);
  assert.deepEqual(rp.risk, NARR);
  assert.deepEqual(rp.reasons.items, NARR);
  assert.deepEqual(rp.watchItems.items, NARR);
  assert.deepEqual(props.orderExplanations.items, NARR);
  assert.equal(rp.symbol.pattern, '^[0-9]{6}$');
  assert.equal(rp.evidenceRefs.items.pattern, '^screenshot_capture:[A-Za-z0-9_-]{1,64}$');
  assert.deepEqual(rp.reasons, { type: 'array', minItems: 0, maxItems: 1, items: NARR });
  assert.equal(props.attentionSummaries.minItems, 2);
  assert.equal(props.attentionSummaries.maxItems, 2);
  assert.equal(props.orderExplanations.maxItems, 0);
  assert.deepEqual(f.json_schema.schema.required, ['headline', 'overview', 'attentionSummaries', 'orderExplanations']);
});

test('拒绝：逐类映射为固定短码', () => {
  const cases = [
    [reply({ headline: '草案1' }), 'DRAFT_HEADLINE'],
    [reply({ headline: '待填写' }), 'DRAFT_HEADLINE'],
    [reply({ overview: 12 }), 'DRAFT_OVERVIEW'],
    [reply({ attentionSummaries: [rowOf(EXP[0])] }), 'DRAFT_ROWS_COUNT'],
    [reply({ attentionSummaries: [rowOf(EXP[1]), rowOf(EXP[0])] }), 'DRAFT_ROW_SYMBOL'],
    [reply({ extra: 1 }), 'DRAFT_ROOT_KEYS'],
    [reply({ orderExplanations: ['多余'] }), 'DRAFT_ORDER_EXPLANATIONS'],
    ['{"headline":"草案', 'DRAFT_CONTENT_JSON'],
    ['[]', 'DRAFT_ROOT_TYPE']
  ];
  for (const item of cases) {
    assert.equal(auditCode(EXP, item[0]), item[1]);
  }
  assert.equal(auditCode(EXP, null), 'DRAFT_CONTENT_TYPE');
  assert.equal(auditCode([{ symbol: '51030', evidenceRefs: [REF] }], reply()), 'DRAFT_EXPECTED_SYMBOL');
  assert.equal(auditCode('x', reply()), 'DRAFT_EXPECTED_TYPE');
});

test('深拷贝独立性：不改原函数输出与 expected', () => {
  const before = JSON.stringify(draftFormat(EXP));
  const expectedBefore = JSON.stringify(EXP);
  const f = strictFormat(EXP);
  f.json_schema.schema.properties.headline.pattern = 'X';
  f.json_schema.schema.properties.attentionSummaries.items.properties.summary.type = 'number';
  assert.equal(JSON.stringify(draftFormat(EXP)), before);
  assert.equal(JSON.stringify(EXP), expectedBefore);
  assert.equal(draftFormat(EXP).json_schema.schema.properties.headline.maxLength, 8);
  assert.notEqual(strictFormat(EXP).json_schema.schema.properties.headline, strictFormat(EXP).json_schema.schema.properties.headline);
  assert.deepEqual(strictFormat(EXP).json_schema.schema.properties.headline, NARR);
});

test('不泄漏：只回固定短码，非白名单回落', () => {
  const code = auditCode(EXP, reply({ headline: '510300' }));
  assert.equal(code, 'DRAFT_HEADLINE');
  assert.equal(code.indexOf('510300'), -1);
  assert.equal(code.indexOf('cap-01'), -1);
  const evil = [{ symbol: '510300', evidenceRefs: [REF] }];
  Object.defineProperty(evil[0], 'symbol', { get() { throw new Error('boom-secret'); }, enumerable: true });
  const fb = auditCode(evil, reply());
  assert.equal(fb, 'DRAFT_CONTENT_MISMATCH');
  assert.equal(fb.indexOf('boom'), -1);
  const keys = Object.keys(CODES);
  assert.equal(keys.length, 29);
  for (const k of keys) {
    assert.equal(CODES[k], 'DRAFT_' + k.slice(2));
    assert.ok(CODES[k].length <= 48);
  }
});

test('无答案：schema 不含 const、enum、示例、预填与标的', () => {
  const text = JSON.stringify(strictFormat(EXP));
  for (const bad of ['510300', '600519', 'cap-01', '走势平稳', '"const"', '"enum"', '"example"', '"default"', 'minLength', 'maxLength']) {
    assert.equal(text.indexOf(bad), -1);
  }
});

test('汉字边界：真实字符范围，非转义文本', () => {
  const p = strictFormat(EXP).json_schema.schema.properties.headline.pattern;
  assert.equal(p, HAN);
  assert.equal(p.charCodeAt(2), 0x4e00);
  assert.equal(p.charCodeAt(4), 0x9fff);
  assert.equal(p.indexOf('\\u'), -1);
  const re = new RegExp(p);
  assert.ok(re.test(String.fromCharCode(0x4e00)));
  assert.ok(re.test(String.fromCharCode(0x9fff)));
  assert.ok(re.test('一二三四五六七八'));
  assert.equal(re.test(String.fromCharCode(0x4dff)), false);
  assert.equal(re.test(String.fromCharCode(0xa000)), false);
  assert.equal(re.test(''), false);
  assert.equal(re.test('一二三四五六七八九'), false);
  assert.equal(re.test('草案1'), false);
  assert.ok(re.test('待填写'));
  assert.equal(auditCode(EXP, reply({ headline: '待填写' })), 'DRAFT_HEADLINE');
});

test('漂移拒绝：路径缺失、原类型变化、计数或信封不符即拒', () => {
  const base = draftFormat(EXP);
  const clone = () => JSON.parse(JSON.stringify(base));
  const a = clone();
  delete a.json_schema.schema.properties.headline;
  assert.throws(() => tighten(a, 2), (e) => e.message === 'CONTRACT_SCHEMA_PATH');
  const b = clone();
  b.json_schema.schema.properties.headline.maxLength = 16;
  assert.throws(() => tighten(b, 2), (e) => e.message === 'CONTRACT_SCHEMA_TYPE');
  const c = clone();
  c.json_schema.schema.properties.attentionSummaries.maxItems = 6;
  assert.throws(() => tighten(c, 2), (e) => e.message === 'CONTRACT_SCHEMA_COUNT');
  const d = clone();
  d.json_schema.strict = false;
  assert.throws(() => tighten(d, 2), (e) => e.message === 'CONTRACT_ENVELOPE');
});
