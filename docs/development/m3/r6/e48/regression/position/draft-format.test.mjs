// draft-format.test.mjs
// 纯合成单测，重点对抗错配；不触账户、不联网、不跑生产。
import test from 'node:test';
import assert from 'node:assert/strict';
import { draftFormat, auditDraft, assertExpected } from './draft-format.mjs';

const REF = 'screenshot_capture:cap-01';
const EXP = [
  { symbol: '510300', evidenceRefs: [REF] },
  { symbol: '600519', evidenceRefs: [REF] }
];

function rowOf(e) {
  return {
    symbol: e.symbol,
    summary: '走势平稳',
    reasons: ['量能一般'],
    watchItems: [],
    risk: '波动有限',
    evidenceRefs: e.evidenceRefs.slice()
  };
}

function doc(over) {
  return Object.assign({
    headline: '草案已生成',
    overview: '两行摘要',
    attentionSummaries: EXP.map(rowOf),
    orderExplanations: []
  }, over || {});
}

const reply = (over) => JSON.stringify(doc(over));

// 第二行保持合规，只替换首行以定位错配。
const rows = (first) => ({ attentionSummaries: [first, rowOf(EXP[1])] });

function code(fn) {
  try {
    fn();
  } catch (e) {
    return e.message;
  }
  return null;
}

function expectCode(fn, want) {
  assert.equal(code(fn), want);
}

const bad = (over, want) => expectCode(() => auditDraft(EXP, reply(over)), want);
const badRow = (first, want) => expectCode(() => auditDraft(EXP, reply(rows(first))), want);

test('draftFormat 返回 fams_draft 严格 schema', () => {
  const f = draftFormat(EXP);
  assert.equal(f.type, 'json_schema');
  assert.equal(f.json_schema.name, 'fams_draft');
  assert.equal(f.json_schema.strict, true);
  const s = f.json_schema.schema;
  assert.equal(s.additionalProperties, false);
  assert.deepEqual(s.required, ['headline', 'overview', 'attentionSummaries', 'orderExplanations']);
  const arr = s.properties.attentionSummaries;
  assert.equal(arr.minItems, 2);
  assert.equal(arr.maxItems, 2);
  const row = arr.items;
  assert.equal(row.additionalProperties, false);
  assert.deepEqual(row.required, ['symbol', 'summary', 'reasons', 'watchItems', 'risk', 'evidenceRefs']);
  assert.equal(row.properties.reasons.maxItems, 1);
  assert.equal(row.properties.watchItems.maxItems, 1);
  assert.equal(row.properties.evidenceRefs.maxItems, 1);
  assert.equal(s.properties.orderExplanations.maxItems, 0);
});

test('schema 无标的常量与预填叙述', () => {
  const text = JSON.stringify(draftFormat(EXP));
  assert.equal(text.indexOf('510300'), -1);
  assert.equal(text.indexOf('600519'), -1);
  assert.equal(text.indexOf('走势平稳'), -1);
  assert.equal(text.indexOf('待填写'), -1);
});

test('expected 形状独立核验', () => {
  assert.equal(assertExpected([]), null);
  assert.equal(assertExpected(EXP), REF);
  const badExp = (v, want) => expectCode(() => assertExpected(v), want);
  badExp('x', 'E_EXPECTED_TYPE');
  badExp([{ symbol: '51030', evidenceRefs: [REF] }], 'E_EXPECTED_SYMBOL');
  badExp([{ symbol: 510300, evidenceRefs: [REF] }], 'E_EXPECTED_SYMBOL');
  badExp([EXP[0], { symbol: '510300', evidenceRefs: [REF] }], 'E_EXPECTED_DUPLICATE');
  badExp([{ symbol: '510300', evidenceRefs: [] }], 'E_EXPECTED_REF_COUNT');
  badExp([{ symbol: '510300', evidenceRefs: ['capture:cap-01'] }], 'E_EXPECTED_REF_FORMAT');
  badExp([{ symbol: '510300', evidenceRefs: [REF], note: 1 }], 'E_EXPECTED_ROW_KEYS');
  badExp([EXP[0], { symbol: '600519', evidenceRefs: ['screenshot_capture:cap-02'] }], 'E_EXPECTED_REF_SHARED');
  badExp(new Array(7).fill(EXP[0]), 'E_EXPECTED_COUNT');
  expectCode(() => draftFormat([EXP[0], EXP[0]]), 'E_EXPECTED_DUPLICATE');
});

test('合规回复全过，含空 expected', () => {
  assert.equal(auditDraft(EXP, reply()), true);
  const empty = JSON.stringify({ headline: '无关注标的', overview: '今日无异动', attentionSummaries: [], orderExplanations: [] });
  assert.equal(auditDraft([], empty), true);
});

test('原始文本形态与根层结构', () => {
  expectCode(() => auditDraft(EXP, doc()), 'E_CONTENT_TYPE');
  expectCode(() => auditDraft(EXP, '{"headline":"草案'), 'E_CONTENT_JSON');
  expectCode(() => auditDraft(EXP, '[]'), 'E_ROOT_TYPE');
  expectCode(() => auditDraft(EXP, 'null'), 'E_ROOT_TYPE');
  bad({ extra: 1 }, 'E_ROOT_KEYS');
  expectCode(() => auditDraft(EXP, JSON.stringify({ headline: '草案已生成', overview: '两行摘要', attentionSummaries: EXP.map(rowOf) })), 'E_ROOT_KEYS');
  bad({ orderExplanations: ['多余解释'] }, 'E_ORDER_EXPLANATIONS');
  bad({ attentionSummaries: {} }, 'E_ROWS_TYPE');
});

test('行数、漏项、重复、错序、未绑定标的', () => {
  bad({ attentionSummaries: [rowOf(EXP[0])] }, 'E_ROWS_COUNT');
  bad({ attentionSummaries: [] }, 'E_ROWS_COUNT');
  bad({ attentionSummaries: [rowOf(EXP[0]), rowOf(EXP[0])] }, 'E_ROW_SYMBOL');
  bad({ attentionSummaries: [rowOf(EXP[1]), rowOf(EXP[0])] }, 'E_ROW_SYMBOL');
  bad({ attentionSummaries: [rowOf(EXP[0]), rowOf({ symbol: '000001', evidenceRefs: [REF] })] }, 'E_ROW_SYMBOL');
  expectCode(() => auditDraft([], reply({ attentionSummaries: [rowOf(EXP[0])] })), 'E_ROWS_COUNT');
});

test('证据绑定与行内字段', () => {
  badRow(Object.assign(rowOf(EXP[0]), { evidenceRefs: ['screenshot_capture:cap-02'] }), 'E_ROW_REF_VALUE');
  badRow(Object.assign(rowOf(EXP[0]), { evidenceRefs: [REF, REF] }), 'E_ROW_REF_COUNT');
  badRow(Object.assign(rowOf(EXP[0]), { evidenceRefs: REF }), 'E_ROW_REF_COUNT');
  badRow(Object.assign(rowOf(EXP[0]), { note: '多余' }), 'E_ROW_KEYS');
  const miss = rowOf(EXP[0]);
  delete miss.risk;
  badRow(miss, 'E_ROW_KEYS');
  badRow('x', 'E_ROW_TYPE');
});

test('叙述字段只收 1..8 汉字', () => {
  bad({ headline: '' }, 'E_HEADLINE');
  bad({ headline: '草案1' }, 'E_HEADLINE');
  bad({ headline: 'ABCDEFGH' }, 'E_HEADLINE');
  bad({ headline: '走\n势' }, 'E_HEADLINE');
  bad({ headline: '待填写' }, 'E_HEADLINE');
  bad({ overview: '请填写内容' }, 'E_OVERVIEW');
  bad({ overview: '一二三四五六七八九' }, 'E_OVERVIEW');
  bad({ overview: 12 }, 'E_OVERVIEW');
  badRow(Object.assign(rowOf(EXP[0]), { summary: '走势平稳。' }), 'E_ROW_SUMMARY');
  badRow(Object.assign(rowOf(EXP[0]), { risk: '-5%' }), 'E_ROW_RISK');
});

test('reasons 与 watchItems 为 0..1 项叙述数组', () => {
  badRow(Object.assign(rowOf(EXP[0]), { reasons: ['量能一般', '估值偏高'] }), 'E_ROW_REASONS');
  badRow(Object.assign(rowOf(EXP[0]), { reasons: '量能一般' }), 'E_ROW_REASONS');
  badRow(Object.assign(rowOf(EXP[0]), { watchItems: ['观察 5 日'] }), 'E_ROW_WATCH');
});

test('拒绝码固定，不外泄原文', () => {
  const cases = [reply({ headline: '510300' }), reply({ attentionSummaries: [] }), '{"a":1}'];
  for (const c of cases) {
    const got = code(() => auditDraft(EXP, c));
    assert.match(got, /^E_[A-Z_]+$/);
    assert.equal(got.indexOf('cap-01'), -1);
    assert.equal(got.indexOf('510300'), -1);
  }
});

test('不接受被 JSON.parse 吞掉的重名键，保留合法空白和转义', () => {
  const repeated = reply().replace('{"headline"', '{"headline":"错误","headline"');
  const escaped = reply().replace('"symbol":', '"\\u0073ymbol":"000000","symbol":');
  for (const input of [repeated, escaped]) {
    assert.deepEqual(JSON.parse(input), doc());
    expectCode(() => auditDraft(EXP, input), 'E_DUPLICATE_KEY');
  }
  assert.equal(auditDraft(EXP, JSON.stringify(doc(), null, 2).replace('草案', '\\u8349案')), true);
  expectCode(() => auditDraft(EXP, ' '.repeat(65537)), 'E_CONTENT_LENGTH');
});

test('修改单次 schema 不改变后续核验', () => {
  draftFormat(EXP).json_schema.schema.required.pop();
  assert.equal(draftFormat(EXP).json_schema.schema.required.length, 4);
  assert.equal(auditDraft(EXP, reply()), true);
});
