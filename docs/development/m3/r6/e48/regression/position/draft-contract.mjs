// draft-contract.mjs
// P39 显式协议层：收紧生成 schema 的叙述约束，并把原审核异常映射为固定短码。
// 不改 expected、不改原函数、不预填答案；独立核验仍走原 auditDraft。

import { draftFormat, auditDraft } from './draft-format.mjs';

// 真实 U+4E00..U+9FFF 字符，不用反斜杠转义，避免部分解码器忽略 maxLength。
const HAN_PATTERN = '^[一-鿿]{1,8}$';

const NARR_PATHS = [
  ['json_schema', 'schema', 'properties', 'headline'],
  ['json_schema', 'schema', 'properties', 'overview'],
  ['json_schema', 'schema', 'properties', 'attentionSummaries', 'items', 'properties', 'summary'],
  ['json_schema', 'schema', 'properties', 'attentionSummaries', 'items', 'properties', 'risk'],
  ['json_schema', 'schema', 'properties', 'attentionSummaries', 'items', 'properties', 'reasons', 'items'],
  ['json_schema', 'schema', 'properties', 'attentionSummaries', 'items', 'properties', 'watchItems', 'items'],
  ['json_schema', 'schema', 'properties', 'orderExplanations', 'items']
];

// 原异常 message 的 E_ 常量逐个白名单映射，总长不超 48 字符。
export const CODES = Object.freeze({
  E_EXPECTED_TYPE: 'DRAFT_EXPECTED_TYPE',
  E_EXPECTED_COUNT: 'DRAFT_EXPECTED_COUNT',
  E_EXPECTED_ROW_TYPE: 'DRAFT_EXPECTED_ROW_TYPE',
  E_EXPECTED_ROW_KEYS: 'DRAFT_EXPECTED_ROW_KEYS',
  E_EXPECTED_SYMBOL: 'DRAFT_EXPECTED_SYMBOL',
  E_EXPECTED_DUPLICATE: 'DRAFT_EXPECTED_DUPLICATE',
  E_EXPECTED_REF_COUNT: 'DRAFT_EXPECTED_REF_COUNT',
  E_EXPECTED_REF_FORMAT: 'DRAFT_EXPECTED_REF_FORMAT',
  E_EXPECTED_REF_SHARED: 'DRAFT_EXPECTED_REF_SHARED',
  E_CONTENT_TYPE: 'DRAFT_CONTENT_TYPE',
  E_CONTENT_LENGTH: 'DRAFT_CONTENT_LENGTH',
  E_CONTENT_JSON: 'DRAFT_CONTENT_JSON',
  E_ROOT_TYPE: 'DRAFT_ROOT_TYPE',
  E_ROOT_KEYS: 'DRAFT_ROOT_KEYS',
  E_HEADLINE: 'DRAFT_HEADLINE',
  E_OVERVIEW: 'DRAFT_OVERVIEW',
  E_ORDER_EXPLANATIONS: 'DRAFT_ORDER_EXPLANATIONS',
  E_ROWS_TYPE: 'DRAFT_ROWS_TYPE',
  E_ROWS_COUNT: 'DRAFT_ROWS_COUNT',
  E_ROW_TYPE: 'DRAFT_ROW_TYPE',
  E_ROW_KEYS: 'DRAFT_ROW_KEYS',
  E_ROW_SYMBOL: 'DRAFT_ROW_SYMBOL',
  E_ROW_REF_COUNT: 'DRAFT_ROW_REF_COUNT',
  E_ROW_REF_VALUE: 'DRAFT_ROW_REF_VALUE',
  E_ROW_SUMMARY: 'DRAFT_ROW_SUMMARY',
  E_ROW_RISK: 'DRAFT_ROW_RISK',
  E_ROW_REASONS: 'DRAFT_ROW_REASONS',
  E_ROW_WATCH: 'DRAFT_ROW_WATCH',
  E_DUPLICATE_KEY: 'DRAFT_DUPLICATE_KEY'
});

const FALLBACK = 'DRAFT_CONTENT_MISMATCH';

function isObj(v) {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function drift(code) {
  throw new Error(code);
}

// 在深拷贝上替换全部叙述位；路径缺失或原类型漂移即拒绝。
export function tighten(format, count) {
  const out = JSON.parse(JSON.stringify(format));
  const env = out.json_schema;
  if (out.type !== 'json_schema' || !isObj(env) || env.name !== 'fams_draft' || env.strict !== true) drift('CONTRACT_ENVELOPE');
  if (!isObj(env.schema) || !isObj(env.schema.properties)) drift('CONTRACT_SCHEMA_PATH');
  const arr = env.schema.properties.attentionSummaries;
  if (!isObj(arr) || arr.minItems !== count || arr.maxItems !== count) drift('CONTRACT_SCHEMA_COUNT');
  for (const path of NARR_PATHS) {
    let cur = out;
    for (let i = 0; i < path.length - 1; i += 1) {
      cur = isObj(cur) ? cur[path[i]] : null;
      if (!isObj(cur)) drift('CONTRACT_SCHEMA_PATH');
    }
    const leaf = path[path.length - 1];
    const node = cur[leaf];
    if (!isObj(node)) drift('CONTRACT_SCHEMA_PATH');
    if (Object.keys(node).length !== 3 || node.type !== 'string' || node.minLength !== 1 || node.maxLength !== 8) drift('CONTRACT_SCHEMA_TYPE');
    cur[leaf] = { type: 'string', pattern: HAN_PATTERN };
  }
  return out;
}

// 全新同格式对象：保留原 shape、顺序、计数与 symbols/refs 非答案约束。
export function strictFormat(expected) {
  return tighten(draftFormat(expected), expected.length);
}

// 只在原 auditDraft 严格 true 时返回 null；否则固定短码，不带正文与异常字段。
export function auditCode(expected, content) {
  try {
    return auditDraft(expected, content) === true ? null : FALLBACK;
  } catch (e) {
    const msg = e && typeof e.message === 'string' ? e.message : '';
    return Object.prototype.hasOwnProperty.call(CODES, msg) ? CODES[msg] : FALLBACK;
  }
}
