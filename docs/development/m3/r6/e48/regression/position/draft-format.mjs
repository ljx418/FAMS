const SYM_RE = /^[0-9]{6}$/;
const REF_RE = /^screenshot_capture:[A-Za-z0-9_-]{1,64}$/;
const ROOT_KEYS = ['headline', 'overview', 'attentionSummaries', 'orderExplanations'];
const ROW_KEYS = ['symbol', 'summary', 'reasons', 'watchItems', 'risk', 'evidenceRefs'];
const NARR = Object.freeze({ type: 'string', minLength: 1, maxLength: 8 });

function fail(code) {
  throw new Error(code);
}

function isPlainObject(v) {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function hasExactKeys(v, keys) {
  const own = Object.keys(v);
  if (own.length !== keys.length) return false;
  for (const k of keys) {
    if (!Object.prototype.hasOwnProperty.call(v, k)) return false;
  }
  return true;
}

// 独立核验 expected：0..6 行、6 位数字 symbol 不重号、单条截图引用且全行同一截图。
// 返回全行共用的那条截图引用；空表返回 null。
export function assertExpected(expected) {
  if (!Array.isArray(expected)) fail('E_EXPECTED_TYPE');
  if (expected.length > 6) fail('E_EXPECTED_COUNT');
  const seen = new Set();
  let shared = null;
  for (const row of expected) {
    if (!isPlainObject(row)) fail('E_EXPECTED_ROW_TYPE');
    if (!hasExactKeys(row, ['symbol', 'evidenceRefs'])) fail('E_EXPECTED_ROW_KEYS');
    if (typeof row.symbol !== 'string' || !SYM_RE.test(row.symbol)) fail('E_EXPECTED_SYMBOL');
    if (seen.has(row.symbol)) fail('E_EXPECTED_DUPLICATE');
    seen.add(row.symbol);
    const refs = row.evidenceRefs;
    if (!Array.isArray(refs) || refs.length !== 1) fail('E_EXPECTED_REF_COUNT');
    if (typeof refs[0] !== 'string' || !REF_RE.test(refs[0])) fail('E_EXPECTED_REF_FORMAT');
    if (shared === null) shared = refs[0];
    else if (shared !== refs[0]) fail('E_EXPECTED_REF_SHARED');
  }
  return shared;
}

// 本地 llama-server 用的 response_format；只约束结构与长度，无预填叙述、无标的常量。
export function draftFormat(expected) {
  assertExpected(expected);
  const n = expected.length;
  return {
    type: 'json_schema',
    json_schema: {
      name: 'fams_draft',
      strict: true,
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ROOT_KEYS.slice(),
        properties: {
          headline: NARR,
          overview: NARR,
          attentionSummaries: {
            type: 'array',
            minItems: n,
            maxItems: n,
            items: {
              type: 'object',
              additionalProperties: false,
              required: ROW_KEYS.slice(),
              properties: {
                symbol: { type: 'string', pattern: SYM_RE.source },
                summary: NARR,
                reasons: { type: 'array', minItems: 0, maxItems: 1, items: NARR },
                watchItems: { type: 'array', minItems: 0, maxItems: 1, items: NARR },
                risk: NARR,
                evidenceRefs: { type: 'array', minItems: 1, maxItems: 1, items: { type: 'string', pattern: REF_RE.source } }
              }
            }
          },
          orderExplanations: { type: 'array', maxItems: 0, items: NARR }
        }
      }
    }
  };
}

// 1..8 个汉字的纯叙述：拒占位、拒符号、拒数字、拒控制符。
function isNarrative(v) {
  if (typeof v !== 'string') return false;
  const n = v.length;
  if (n < 1 || n > 8) return false;
  for (let i = 0; i < n; i += 1) {
    const c = v.charCodeAt(i);
    if (c < 0x4e00 || c > 0x9fff) return false;
  }
  return v.indexOf('待填写') === -1 && v.indexOf('请填写') === -1;
}

function checkList(v, code) {
  if (!Array.isArray(v) || v.length > 1) fail(code);
  for (const item of v) {
    if (!isNarrative(item)) fail(code);
  }
}

// 逐项独立核对模型原始回复；全过返回 true，任何拒绝抛固定英文码，不拼内容。
export function auditDraft(expected, content) {
  const shared = assertExpected(expected);
  if (typeof content !== 'string') fail('E_CONTENT_TYPE');
  if (content.length > 65536) fail('E_CONTENT_LENGTH');
  let doc;
  try {
    doc = JSON.parse(content);
  } catch {
    fail('E_CONTENT_JSON');
  }
  if (!isPlainObject(doc)) fail('E_ROOT_TYPE');
  if (!hasExactKeys(doc, ROOT_KEYS)) fail('E_ROOT_KEYS');
  if (!isNarrative(doc.headline)) fail('E_HEADLINE');
  if (!isNarrative(doc.overview)) fail('E_OVERVIEW');
  if (!Array.isArray(doc.orderExplanations) || doc.orderExplanations.length !== 0) fail('E_ORDER_EXPLANATIONS');
  const rows = doc.attentionSummaries;
  if (!Array.isArray(rows)) fail('E_ROWS_TYPE');
  if (rows.length !== expected.length) fail('E_ROWS_COUNT');
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    if (!isPlainObject(row)) fail('E_ROW_TYPE');
    if (!hasExactKeys(row, ROW_KEYS)) fail('E_ROW_KEYS');
    if (row.symbol !== expected[i].symbol) fail('E_ROW_SYMBOL');
    const refs = row.evidenceRefs;
    if (!Array.isArray(refs) || refs.length !== 1) fail('E_ROW_REF_COUNT');
    if (refs[0] !== expected[i].evidenceRefs[0] || refs[0] !== shared) fail('E_ROW_REF_VALUE');
    if (!isNarrative(row.summary)) fail('E_ROW_SUMMARY');
    if (!isNarrative(row.risk)) fail('E_ROW_RISK');
    checkList(row.reasons, 'E_ROW_REASONS');
    checkList(row.watchItems, 'E_ROW_WATCH');
  }
  // After shape validation the only objects are the root and the rows.
  // JSON.parse keeps only the last duplicate key; count the original member tokens too.
  const fields = content.match(/"(?:\\.|[^"\\])*"\s*:/g);
  if (fields?.length !== ROOT_KEYS.length + ROW_KEYS.length * rows.length) fail('E_DUPLICATE_KEY');
  return true;
}
