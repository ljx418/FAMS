// s1-generation.mjs —— S1 正式规划生成：离线、纯内存、只生成不签发。
// 三层生成：L1 无授权也可复算阶段/规划输入；L2 由记录实际字节与生成物计算文件集与清单；
// L3 才要求完整独立材料、声明与一致性，并必须交本目录原版 assemblePlanning 做真 P28 复核。
// 不要求外部声明/锚点预先覆盖未知摘要，不接受已写好的 facts、源集 SHA、manifest 或伪授权；
// facts 由 fams.sb-fixed-fact.v1 原始记录按实际合同投影，源集摘要由 canonical+hash 复算。
// 失败只输出固定原因码，不泄露路径、敏感事实或 pin；准备结果永不返回 available: true。
import { createHash } from 'node:crypto'
import path from 'node:path'
import { assemblePlanning, inspectRequest } from './planning-assembly.mjs'

const BS = String.fromCharCode(92)
const NUL = String.fromCharCode(0)
const STRATEGY = 'permanent_portfolio'
const REQUIRED_USE = 'manual_plan'
const STAGE_ID = 'S1_CONSERVATIVE_REBUILD'
const REQUEST_SCHEMA = 'fams.s1-generation-request.v1'
const DIGEST_SCHEMA = 'fams.s1-verification-digest.v1'
const DECLARATION_SCHEMA = 'fams.sb-source-use.v1'
const DECLARATION_STAGE = 'S-B'
const STAGE_INPUT_SCHEMA = 'fams.sb-pp-stage-input.v1'
const PLANNING_INPUT_SCHEMA = 'fams.sb-fixed-planning-input.v1'
const MANIFEST_SCHEMA = 'fams.sb-fixed-planning.v1'
const PREDICATE_SCHEMA = 'fams.sb-qualification-predicate.v1'
const PROVENANCE_SCHEMA = 'fams.sb-planning-provenance.v1'
const BINDING_SCHEMA = 'fams.sb-qualification-binding.v1'
const RESULT_SCHEMA = 'fams.sb-qualification-result.v1'
const CHECK_SCHEMA = 'fams.sb-fixed-check-evidence.v1'
const ENGINE_SCHEMA = 'fams.sb-fixed-engine-output.v1'
const EXPECTED_SCHEMA = 'fams.sb-fixed-planning-expected.v1'
const RECEIPT_SCHEMA = 'fams.sb-scoped-manual-plan-receipt.v1'
const FACT_SCHEMA = 'fams.sb-fixed-fact.v1'
const ADVICE_RISK_SCHEMA = 'fams.sb-current-advice-risk.v1'
const ORIGINAL_CONTRACT_SCHEMA = PREDICATE_SCHEMA
const PURPOSES = ['implementation', 'research', 'human_acceptance', 'forward', 'forward_not_applicable']
const ROLES = ['source_manifest', 'receipt', 'observation', 'reference_only', 'qualification', 'predicate',
  'predicate_result', 'check_evidence', 'engine_output', 'expected', 'registry', 'planning_input', 'pp_execution']
const SCOPE_KEYS = ['strategyKey', 'releaseId', 'ruleSha256', 'registrySha256', 'principalId', 'accountId',
  'basketId', 'instanceId', 'policyHash', 'snapshotHash', 'assignmentHash']
const SOURCE_KEYS = ['root', 'declarationPath', 'declarationBytes', 'declarationSha256', 'expectedPrincipalId',
  'expectedAccountIds', 'requiredUse']
const REQUEST_KEYS = ['schemaVersion', 'scope', 'source', 'declaration', 'records', 'stage', 'planning',
  'generated', 'qualification', 'control']
const DECLARATION_KEYS = ['schemaVersion', 'stageId', 'consumerPrincipal', 'userEvidenceRef', 'allowedAccountIds',
  'allowedActions', 'issuedAt', 'validUntil', 'inputFiles']
const FILE_KEYS = ['path', 'bytes', 'sha256', 'role']
const REF_KEYS = ['ref', 'path', 'sha256']
const RECORD_KEYS = ['ref', 'path', 'bytes', 'sha256', 'role', 'content']
const GENERATED_KEYS = ['manifest', 'planningInput', 'stageInput']
const GENERATED_ITEM_KEYS = ['ref', 'path']
const STAGE_KEYS = ['accountPolicyBinding', 'activeStrategyConfig', 'selectedStage', 'exposure', 'execution']
const CONFIG_KEYS = ['version', 'configHash', 'artifact']
const SELECTED_KEYS = ['stageId', 'confirmedAt', 'policyVersion', 'confirmation', 'effectiveFrom', 'effectiveUntil']
const EXPOSURE_KEYS = ['snapshotId', 'asOf', 'accountTotal', 'basketTotal', 'accountWeights', 'basketWeights',
  'availableCash', 'lookthrough', 'priorEndpoint']
const EXECUTION_KEYS = ['asOf', 'completeFrom', 'completeUntil', 'batchLedger', 'originalPlans', 'openShareTerms',
  'coverage', 'commonSessions', 'fundingLinks', 'marketRisk', 'freeCash', 'defensiveGaps']
const EXECUTION_REF_KEYS = ['batchLedger', 'originalPlans', 'openShareTerms', 'coverage', 'commonSessions',
  'fundingLinks', 'marketRisk']
const PLANNING_KEYS = ['meta', 'artifacts']
const META_KEYS = ['asOf', 'expiresAt', 'latestCompleteSession', 'qualificationId']
const ARTIFACT_KEYS = ['instruments', 'quotes', 'executionTerms', 'risk', 'calendars']
const QUALIFICATION_KEYS = ['binding', 'result', 'engine', 'expected', 'originalContract', 'checks']
const CONTROL_KEYS = ['predicate', 'provenance']
const PREDICATE_PIN_KEYS = ['ref', 'path', 'bytes', 'sha256', 'content']
const PROVENANCE_PIN_KEYS = ['path', 'bytes', 'sha256', 'content']
const INSTRUMENT_FACT_KEYS = ['instrumentId', 'symbol', 'assetType', 'quantityScale', 'lotSize', 'market', 'currency',
  'effectiveFrom', 'effectiveUntil']
const QUOTE_FACT_KEYS = ['instrumentId', 'price', 'kind', 'observedAt', 'publishedAt', 'sessionId']
const TERMS_FACT_KEYS = ['instrumentId', 'feeAmount', 'settlement', 'cooling', 'maxSlippageBps']
const RISK_FACT_KEYS = ['snapshotId', 'missingDimensions', 'withinLimits', 'projectedMaximumLossPercent']
const CALENDAR_FACT_KEYS = ['market', 'asOf', 'validUntil', 'latestCompleteSession', 'tradingIntervals']
const INTERVAL_KEYS = ['opensAt', 'closesAt']
const ADVICE_RISK_KEYS = ['schemaVersion', 'valuationSha256', 'exposureMaterialSha256', 'legsSha256', 'asOf', 'validUntil']
const ADVICE_RISK_OPTIONAL = ['actualAccountNav', 'mappingQualification', 'perLegStress']
const NAV_KEYS = ['asOfDate', 'sourceRef', 'currentValue', 'highWatermarkValue', 'drawdownPct', 'cashflowAdjusted']
const MAPPING_KEYS = ['sourceHash', 'qualifiedBuckets']
const STRESS_KEYS = ['approvalInputHash', 'reviewedLegIds']
const ENGINE_OUTPUT_KEYS = ['inputHash', 'ruleSha256', 'registrySha256', 'legs', 'portfolio']
const PORTFOLIO_KEYS = ['accountTotal', 'currentWeights']
const WEIGHT_KEYS = ['cash', 'gold', 'bond', 'equity']
const ASSET_TYPES = ['ETF', 'fund', 'stock', 'cash']
const CURRENCIES = ['CNY', 'USD', 'HKD']
const QUOTE_KINDS = ['quote', 'close', 'nav']
const SETTLEMENTS = ['known', 'unknown']
const COOLINGS = ['known', 'not_applicable', 'unknown']
const BUCKETS = ['cash', 'gold', 'bond', 'equity']
const EVIDENCE_SCHEMA = 'fams.sb-fixed-pp-evidence.v1'
const KNOWN_KINDS = ['active_config', 'stage_confirmation', 'scope_lookthrough', 'account_transition_policy_binding',
  'prior_endpoint', 'batch_ledger', 'original_plans', 'open_share_terms', 'complete_execution_coverage',
  'independent_free_cash', 'common_sessions', 'funding_links', 'market_risk', 'defensive_product_gaps']
const EXECUTION_KINDS = { batchLedger: ['batch_ledger', 'array'], originalPlans: ['original_plans', 'array'],
  openShareTerms: ['open_share_terms', 'array'], coverage: ['complete_execution_coverage', 'object'],
  commonSessions: ['common_sessions', 'object'], fundingLinks: ['funding_links', 'array'], marketRisk: ['market_risk', 'object'] }
const OPTIONAL_KINDS = { freeCash: ['independent_free_cash', 'object'], defensiveGaps: ['defensive_product_gaps', 'object'] }
const EXPOSURE_MIRROR_KEYS = ['snapshotId', 'asOf', 'accountTotal', 'basketTotal', 'accountWeights', 'basketWeights', 'availableCash']
const LOOKTHROUGH_KEYS = [...EXPOSURE_MIRROR_KEYS, 'instruments', 'obligationsReconciled', 'currency',
  'valuationSha256', 'rows', 'accountCash', 'basketCash']
const POLICY_BINDING_KEYS = ['policyId', 'policyVersion', 'payloadSha256', 'confirmedAt', 'stageId', 'effectiveFrom',
  'validUntil', 'instancePolicyVersion', 'stageConfirmationSha256', 'lookthroughSha256', 'valuationSha256']
const MAX_CONTROL_BYTES = 64 * 1024
const MAX_TOTAL_BYTES = 64 * 1024 * 1024
const MAX_PATH_BYTES = 4096
const MAX_TEXT_BYTES = 4096
const MAX_RECORDS = 500
const MAX_DEPTH = 32
const MAX_MANIFEST_FILES = 499
const SHA = /^[a-f0-9]{64}$/
const CODE = /^[A-Z][A-Z0-9_]{1,63}$/
const ISO = /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:[.][0-9]{1,3})?(?:Z|[+-][0-9]{2}:[0-9]{2})$/
const SESSION = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/
const DECIMAL = /^(?:0|[1-9][0-9]*)(?:[.][0-9]{0,7}[1-9])?$/
const EVIDENCE_REF = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/
const CONTROL_CHARS = new RegExp('[' + BS + 'p{Cc}' + BS + 'p{Cf}]', 'u')
const SURROGATE = new RegExp('[' + BS + 'uD800-' + BS + 'uDFFF]', 'u')
const ID_FORBIDDEN = new RegExp('[/' + BS + BS + ':*?"<>|%]', 'u')
const CANONICAL_INVALID = 'CANONICAL_JSON_INVALID'

const isPlain = (value) => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}
const isText = (value) => typeof value === 'string' && value.length > 0
const isSha = (value) => typeof value === 'string' && SHA.test(value)
const isCount = (value, max) => Number.isSafeInteger(value) && value > 0 && value <= max
const isBytes = (value) => value instanceof Uint8Array
const isFiniteNumber = (value) => typeof value === 'number' && Number.isFinite(value)
const isPercent = (value) => isFiniteNumber(value) && value >= 0 && value <= 100
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')
const roleLimit = (role) => role === 'source_manifest' || role === 'predicate' ? MAX_CONTROL_BYTES
  : role === 'predicate_result' || role === 'engine_output' || role === 'expected' ? 1024 * 1024 : 8 * 1024 * 1024
const sorted = (values) => [...values].sort()
const hasControl = (value) => {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    if (code < 32 || code === 127) return true
  }
  return false
}
// 与 contracts.ts 的 idSchema 同口径：非空、<=128 字节、首尾无空白、无控制/格式字符、无孤立代理、
// 无 /  : * ? " < > | % ，且不是 . 或 ..
const isId = (value) => typeof value === 'string' && value.length > 0
  && Buffer.byteLength(value, 'utf8') <= 128 && value.trim() === value
  && !CONTROL_CHARS.test(value) && !SURROGATE.test(value) && !ID_FORBIDDEN.test(value)
  && value !== '.' && value !== '..'
// 实例键按 instanceIdSchema：idSchema 或 legacy 前缀加 24 位小写十六进制。
const LEGACY_INSTANCE = new RegExp('^legacy:[a-f0-9]{24}$')
const isInstanceId = (value) => typeof value === 'string' && (isId(value) || LEGACY_INSTANCE.test(value))
const isDecimal = (value) => typeof value === 'string' && DECIMAL.test(value)
const isLongText = (value) => typeof value === 'string' && value.trim() === value && value.length > 0
  && Buffer.byteLength(value, 'utf8') <= MAX_TEXT_BYTES
const toMs = (value) => {
  if (typeof value !== 'string' || !ISO.test(value)) return NaN
  const date = value.slice(0, 10)
  const days = new Date(date + 'T00:00:00Z')
  if (!Number.isFinite(days.getTime()) || days.toISOString().slice(0, 10) !== date) return NaN
  const hour = Number(value.slice(11, 13))
  const minute = Number(value.slice(14, 16))
  const second = Number(value.slice(17, 19))
  if (hour > 23 || minute > 59 || second > 59) return NaN
  if (!value.endsWith('Z')) {
    const tail = value.slice(-6)
    if (Number(tail.slice(1, 3)) > 23 || Number(tail.slice(4, 6)) > 59) return NaN
  }
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) ? parsed : NaN
}
// 会话日期按实际合同只核 ^\d{4}-\d{2}-\d{2}$；不做日历有效性判断，避免比 P28 更严而误拒。
const isSessionDate = (value) => typeof value === 'string' && SESSION.test(value)
// 只认规范相对路径：与本目录原版同口径，禁 NUL/控制符/反斜杠/冒号/绝对路径/空段与 . ..
const isSafeRelative = (value) => isText(value) && Buffer.byteLength(value, 'utf8') <= MAX_PATH_BYTES
  && !value.includes(NUL) && !hasControl(value) && !value.includes(BS) && !value.includes(':')
  && !path.isAbsolute(value)
  && value.split('/').every((segment) => segment !== '' && segment !== '.' && segment !== '..')
const isCanonicalAbsolute = (value) => isText(value) && !value.includes(NUL) && path.isAbsolute(value)
  && path.resolve(value) === value

const compareKeys = (left, right) => {
  const a = Array.from(left, (character) => character.codePointAt(0))
  const b = Array.from(right, (character) => character.codePointAt(0))
  const shared = Math.min(a.length, b.length)
  for (let index = 0; index < shared; index += 1) {
    if (a[index] !== b[index]) return a[index] - b[index]
  }
  return a.length - b.length
}
// 与 contracts.ts 的 canonical 同口径：键按码点升序、拒绝孤立代理/符号键/访问器/环/非普通原型。
const canonical = (value) => {
  const ancestors = new Set()
  const encode = (item) => {
    if (item === null) return 'null'
    if (typeof item === 'boolean') return item ? 'true' : 'false'
    if (typeof item === 'string') {
      if (SURROGATE.test(item)) throw new Error(CANONICAL_INVALID)
      return JSON.stringify(item)
    }
    if (typeof item === 'number') {
      if (!Number.isFinite(item)) throw new Error(CANONICAL_INVALID)
      return JSON.stringify(item)
    }
    if (typeof item !== 'object' || ancestors.has(item)) throw new Error(CANONICAL_INVALID)
    const array = Array.isArray(item)
    const proto = Object.getPrototypeOf(item)
    if (!array && proto !== Object.prototype && proto !== null) throw new Error(CANONICAL_INVALID)
    if (Object.getOwnPropertySymbols(item).length) throw new Error(CANONICAL_INVALID)
    const descriptors = Object.getOwnPropertyDescriptors(item)
    const keys = Object.keys(descriptors).filter((key) => !(array && key === 'length'))
    for (const key of keys) {
      if (SURROGATE.test(key) || !descriptors[key].enumerable || !Object.hasOwn(descriptors[key], 'value')) {
        throw new Error(CANONICAL_INVALID)
      }
    }
    ancestors.add(item)
    try {
      if (array) {
        if (keys.length !== item.length) throw new Error(CANONICAL_INVALID)
        const elements = []
        for (let index = 0; index < item.length; index += 1) {
          const descriptor = descriptors[String(index)]
          if (!descriptor) throw new Error(CANONICAL_INVALID)
          elements.push(encode(descriptor.value))
        }
        return '[' + elements.join(',') + ']'
      }
      return '{' + keys.sort(compareKeys)
        .map((key) => JSON.stringify(key) + ':' + encode(descriptors[key].value)).join(',') + '}'
    } finally { ancestors.delete(item) }
  }
  return encode(value)
}
const hash = (value) => sha256(Buffer.from(canonical(value), 'utf8'))
const sameJson = (left, right) => {
  try { return canonical(left) === canonical(right) } catch { return false }
}
// 原始字节载荷（记录/声明/控制件 content）按设计随请求提供，不算非 JSON；facts 等纯 JSON 位置禁止字节。
const hasNonJson = (value, allowBytes = true) => {
  if (value instanceof Uint8Array) return !allowBytes
  if (Array.isArray(value)) return value.some((item) => hasNonJson(item, allowBytes))
  if (isPlain(value)) return Object.values(value).some((item) => hasNonJson(item, allowBytes))
  return !(value === null || typeof value === 'string' || typeof value === 'boolean'
    || (typeof value === 'number' && Number.isFinite(value)))
}
// 与原版 parseControlJson 同口径：UTF-8 严格解码、禁 BOM、禁重复键、限深度、限有限数、禁尾随内容。
const parseStrict = (bytes) => {
  let source
  try { source = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes) } catch { return null }
  if (source.length === 0 || source.charCodeAt(0) === 0xfeff) return null
  let parsed
  try { parsed = JSON.parse(source) } catch { return null }
  const state = { at: 0, ok: true }
  const skip = () => {
    while (state.at < source.length) {
      const code = source.charCodeAt(state.at)
      if (code === 32 || code === 9 || code === 10 || code === 13) state.at += 1
      else break
    }
  }
  const scanString = () => {
    if (source.charCodeAt(state.at) !== 34) { state.ok = false; return }
    state.at += 1
    while (state.at < source.length) {
      const code = source.charCodeAt(state.at)
      if (code === 92) { state.at += 2; continue }
      if (code === 34) { state.at += 1; return }
      if (code < 32) { state.ok = false; return }
      state.at += 1
    }
    state.ok = false
  }
  const scanValue = (depth) => {
    if (!state.ok) return
    if (depth > MAX_DEPTH) { state.ok = false; return }
    skip()
    if (state.at >= source.length) { state.ok = false; return }
    const code = source.charCodeAt(state.at)
    if (code === 123) {
      state.at += 1
      skip()
      const keys = new Set()
      if (source.charCodeAt(state.at) === 125) { state.at += 1; return }
      for (;;) {
        skip()
        if (source.charCodeAt(state.at) !== 34) { state.ok = false; return }
        const start = state.at
        scanString()
        if (!state.ok) return
        const key = JSON.parse(source.slice(start, state.at))
        if (keys.has(key)) { state.ok = false; return }
        keys.add(key)
        skip()
        if (source.charCodeAt(state.at) !== 58) { state.ok = false; return }
        state.at += 1
        scanValue(depth + 1)
        if (!state.ok) return
        skip()
        const next = source.charCodeAt(state.at)
        if (next === 44) { state.at += 1; continue }
        if (next === 125) { state.at += 1; return }
        state.ok = false
        return
      }
    }
    if (code === 91) {
      state.at += 1
      skip()
      if (source.charCodeAt(state.at) === 93) { state.at += 1; return }
      for (;;) {
        scanValue(depth + 1)
        if (!state.ok) return
        skip()
        const next = source.charCodeAt(state.at)
        if (next === 44) { state.at += 1; continue }
        if (next === 93) { state.at += 1; return }
        state.ok = false
        return
      }
    }
    if (code === 34) { scanString(); return }
    if (code === 116 || code === 102 || code === 110) {
      const literal = code === 116 ? 'true' : code === 102 ? 'false' : 'null'
      if (source.slice(state.at, state.at + literal.length) !== literal) { state.ok = false; return }
      state.at += literal.length
      return
    }
    const start = state.at
    while (state.at < source.length) {
      const digit = source.charCodeAt(state.at)
      if (digit === 44 || digit === 93 || digit === 125 || digit === 32 || digit === 9 || digit === 10 || digit === 13) break
      state.at += 1
    }
    if (state.at === start) state.ok = false
  }
  scanValue(0)
  if (!state.ok) return null
  skip()
  if (state.at !== source.length) return null
  const finite = (value) => {
    if (typeof value === 'number') return Number.isFinite(value)
    if (Array.isArray(value)) return value.every(finite)
    if (isPlain(value)) return Object.values(value).every(finite)
    return true
  }
  return finite(parsed) ? parsed : null
}

const refusal = (codes) => ({ ok: false, codes: sorted(new Set(codes)) })

const checkKeys = (codes, value, allowed, tag, optional = []) => {
  if (!isPlain(value)) { codes.add(tag + '_INVALID'); return false }
  for (const key of Object.keys(value)) if (!allowed.includes(key)) codes.add(tag + '_FIELD_UNKNOWN')
  for (const key of allowed) if (value[key] === undefined && !optional.includes(key)) codes.add(tag + '_INCOMPLETE')
  return true
}
const checkShape = (codes, value, required, optional, tag) => {
  if (!isPlain(value)) { codes.add(tag + '_INVALID'); return false }
  for (const key of Object.keys(value)) if (!required.includes(key) && !optional.includes(key)) codes.add(tag + '_FIELD_UNKNOWN')
  for (const key of required) if (value[key] === undefined) codes.add(tag + '_INCOMPLETE')
  return true
}
const checkRef = (codes, value, tag) => {
  if (value === null || value === undefined) return null
  if (!checkKeys(codes, value, REF_KEYS, tag)) return null
  if (value.ref !== undefined && !isText(value.ref)) codes.add(tag + '_REF_INVALID')
  if (value.path !== undefined && !isSafeRelative(value.path)) codes.add(tag + '_PATH_REJECTED')
  if (value.sha256 !== undefined && !isSha(value.sha256)) codes.add(tag + '_DIGEST_INVALID')
  return value
}
// 引用槽位：未提供（undefined）与显式 null 语义不同，只有 nullable 槽位允许 null。
const checkSlot = (codes, value, tag, nullable) => {
  if (value === undefined) return null
  if (value === null) { if (!nullable) codes.add(tag + '_NULL_NOT_ALLOWED'); return null }
  return checkRef(codes, value, tag)
}
// 与 ppStageEvidence 的 weights 同口径：严格四桶、有限 number、0..100、和为 100（容差 0.0001）。
const isWeights = (value) => {
  if (!isPlain(value) || Object.keys(value).length !== 4) return false
  if (!BUCKETS.every((key) => Object.hasOwn(value, key))) return false
  const numbers = BUCKETS.map((key) => value[key])
  if (numbers.some((item) => typeof item !== 'number' || !Number.isFinite(item) || item < 0 || item > 100)) return false
  return Math.abs(numbers.reduce((sum, item) => sum + item, 0) - 100) < 0.0001
}
const pick = (value, keys) => Object.fromEntries(keys.map((key) => [key, value[key]]))

export function inspectS1Request(request) {
  const codes = new Set()
  if (!isPlain(request)) return ['S1_REQUEST_NOT_OBJECT']
  if (hasNonJson(request, true)) codes.add('S1_REQUEST_NOT_JSON')
  for (const key of Object.keys(request)) if (!REQUEST_KEYS.includes(key)) codes.add('S1_REQUEST_FIELD_UNKNOWN')
  if (request.schemaVersion === undefined) codes.add('S1_REQUEST_SCHEMA_MISSING')
  else if (request.schemaVersion !== REQUEST_SCHEMA) codes.add('S1_REQUEST_SCHEMA_UNSUPPORTED')

  const scope = request.scope
  if (scope === undefined || scope === null) codes.add('S1_REQUEST_SCOPE_MISSING')
  else if (checkKeys(codes, scope, SCOPE_KEYS, 'S1_REQUEST_SCOPE')) {
    if (scope.strategyKey !== STRATEGY) codes.add('S1_SCOPE_STRATEGY_NOT_PERMANENT_PORTFOLIO')
    if (scope.registrySha256 !== null) codes.add('S1_SCOPE_REGISTRY_NOT_NULL')
    for (const key of ['ruleSha256', 'policyHash', 'snapshotHash', 'assignmentHash']) {
      if (scope[key] !== undefined && !isSha(scope[key])) codes.add('S1_SCOPE_DIGEST_INVALID')
    }
    for (const key of ['releaseId', 'principalId', 'accountId', 'basketId']) {
      if (scope[key] !== undefined && !isId(scope[key])) codes.add('S1_SCOPE_FIELD_INVALID')
    }
    if (scope.instanceId !== undefined && !isInstanceId(scope.instanceId)) codes.add('S1_SCOPE_FIELD_INVALID')
  }

  const source = request.source
  if (source !== undefined && source !== null && checkKeys(codes, source, SOURCE_KEYS, 'S1_REQUEST_SOURCE')) {
    if (source.root !== undefined && !isCanonicalAbsolute(source.root)) codes.add('S1_PATH_ROOT_NOT_CANONICAL')
    if (source.declarationPath !== undefined && !isCanonicalAbsolute(source.declarationPath)) codes.add('S1_PATH_DECLARATION_NOT_CANONICAL')
    if (source.declarationBytes !== undefined && !isCount(source.declarationBytes, MAX_CONTROL_BYTES)) codes.add('S1_SOURCE_BYTES_INVALID')
    if (source.declarationSha256 !== undefined && !isSha(source.declarationSha256)) codes.add('S1_SOURCE_DIGEST_INVALID')
    if (source.expectedPrincipalId !== undefined && !isId(source.expectedPrincipalId)) codes.add('S1_SOURCE_PRINCIPAL_INVALID')
    if (source.requiredUse !== undefined && source.requiredUse !== REQUIRED_USE) codes.add('S1_SOURCE_USE_NOT_MANUAL_PLAN')
    const accounts = source.expectedAccountIds
    if (accounts !== undefined) {
      if (!Array.isArray(accounts) || accounts.length !== 1 || !isId(accounts[0])) codes.add('S1_SOURCE_ACCOUNT_NOT_UNIQUE')
      else if (isText(scope && scope.accountId) && accounts[0] !== scope.accountId) codes.add('S1_IDENTITY_ACCOUNT_MISMATCH')
    }
    if (isText(source.expectedPrincipalId) && isText(scope && scope.principalId)
      && source.expectedPrincipalId !== scope.principalId) codes.add('S1_IDENTITY_PRINCIPAL_MISMATCH')
    if (isCanonicalAbsolute(source.root) && isCanonicalAbsolute(source.declarationPath)
      && !path.relative(source.root, source.declarationPath).startsWith('../')) codes.add('S1_PATH_DECLARATION_INSIDE_ROOT')
  }

  const declaration = request.declaration
  if (declaration !== undefined && declaration !== null && checkKeys(codes, declaration, ['content'], 'S1_REQUEST_DECLARATION')) {
    if (declaration.content !== undefined && !isBytes(declaration.content)) codes.add('S1_REQUEST_DECLARATION_CONTENT_INVALID')
  }

  const records = request.records
  if (records === undefined || records === null) codes.add('S1_REQUEST_RECORDS_MISSING')
  else if (!Array.isArray(records) || records.length === 0 || records.length > MAX_RECORDS) codes.add('S1_REQUEST_RECORDS_INVALID')
  else {
    const paths = new Set()
    const refs = new Map()
    for (const record of records) {
      const tag = 'S1_REQUEST_RECORD'
      if (!checkKeys(codes, record, RECORD_KEYS, tag)) continue
      if (!isText(record.ref)) codes.add(tag + '_REF_INVALID')
      if (!isSafeRelative(record.path)) codes.add('S1_PATH_RECORD_REJECTED')
      if (!isSha(record.sha256)) codes.add(tag + '_DIGEST_INVALID')
      if (!ROLES.includes(record.role)) codes.add(tag + '_ROLE_INVALID')
      if (!isBytes(record.content)) codes.add(tag + '_CONTENT_INVALID')
      if (!isCount(record.bytes, roleLimit(record.role))) codes.add(tag + '_BYTES_INVALID')
      if (isText(record.path)) {
        if (paths.has(record.path)) codes.add('S1_RECORD_PATH_DUPLICATE')
        paths.add(record.path)
      }
      if (isText(record.ref)) {
        const prior = refs.get(record.ref)
        if (prior !== undefined && (prior.path !== record.path || prior.sha256 !== record.sha256)) codes.add('S1_RECORD_REF_ALIAS')
        refs.set(record.ref, { path: record.path, sha256: record.sha256 })
      }
      if (isBytes(record.content) && isSha(record.sha256) && sha256(record.content) !== record.sha256) {
        codes.add('S1_RECORD_DIGEST_MISMATCH')
      }
      if (isBytes(record.content) && isCount(record.bytes, roleLimit(record.role)) && record.content.length !== record.bytes) {
        codes.add('S1_RECORD_BYTES_MISMATCH')
      }
    }
  }

  const stage = request.stage
  if (stage === undefined || stage === null) codes.add('S1_REQUEST_STAGE_MISSING')
  else if (checkKeys(codes, stage, STAGE_KEYS, 'S1_REQUEST_STAGE', ['accountPolicyBinding'])) {
    checkSlot(codes, stage.accountPolicyBinding, 'S1_STAGE_POLICY_BINDING', false)
    const config = stage.activeStrategyConfig
    if (config !== undefined && checkKeys(codes, config, CONFIG_KEYS, 'S1_STAGE_CONFIG')) {
      if (config.version !== undefined && !(Number.isSafeInteger(config.version) && config.version > 0)) codes.add('S1_STAGE_CONFIG_VERSION_INVALID')
      if (config.configHash !== undefined && !isSha(config.configHash)) codes.add('S1_STAGE_CONFIG_DIGEST_INVALID')
      checkSlot(codes, config.artifact, 'S1_STAGE_CONFIG_ARTIFACT', false)
    }
    const selected = stage.selectedStage
    if (selected !== undefined && checkKeys(codes, selected, SELECTED_KEYS, 'S1_STAGE_SELECTED')) {
      if (selected.stageId !== undefined && selected.stageId !== STAGE_ID) codes.add('S1_STAGE_ID_NOT_S1_CONSERVATIVE_REBUILD')
      if (selected.policyVersion !== undefined && !(Number.isSafeInteger(selected.policyVersion) && selected.policyVersion > 0)) codes.add('S1_STAGE_POLICY_VERSION_INVALID')
      for (const key of ['confirmedAt', 'effectiveFrom', 'effectiveUntil']) {
        if (selected[key] !== undefined && !Number.isFinite(toMs(selected[key]))) codes.add('S1_STAGE_TIME_INVALID')
      }
      checkSlot(codes, selected.confirmation, 'S1_STAGE_CONFIRMATION', false)
    }
    const exposure = stage.exposure
    if (exposure !== undefined && checkKeys(codes, exposure, EXPOSURE_KEYS, 'S1_STAGE_EXPOSURE')) {
      // 三个金额按 ppStageEvidence 的 exposure schema 统一走 decimalSchema；snapshotId 走 idSchema。
      for (const key of ['accountTotal', 'basketTotal', 'availableCash']) {
        if (exposure[key] !== undefined && !isDecimal(exposure[key])) codes.add('S1_STAGE_EXPOSURE_AMOUNT_INVALID')
      }
      if (exposure.snapshotId !== undefined && !isId(exposure.snapshotId)) codes.add('S1_STAGE_EXPOSURE_SNAPSHOT_INVALID')
      for (const key of ['accountWeights', 'basketWeights']) {
        if (exposure[key] !== undefined && !isWeights(exposure[key])) codes.add('S1_STAGE_EXPOSURE_WEIGHTS_INVALID')
      }
      if (exposure.asOf !== undefined && !Number.isFinite(toMs(exposure.asOf))) codes.add('S1_STAGE_TIME_INVALID')
      checkSlot(codes, exposure.lookthrough, 'S1_STAGE_LOOKTHROUGH', false)
      checkSlot(codes, exposure.priorEndpoint, 'S1_STAGE_PRIOR_ENDPOINT', true)
    }
    const execution = stage.execution
    if (execution !== undefined && checkKeys(codes, execution, EXECUTION_KEYS, 'S1_STAGE_EXECUTION')) {
      for (const key of ['asOf', 'completeFrom', 'completeUntil']) {
        if (execution[key] !== undefined && !Number.isFinite(toMs(execution[key]))) codes.add('S1_STAGE_TIME_INVALID')
      }
      for (const key of EXECUTION_REF_KEYS) checkSlot(codes, execution[key], 'S1_STAGE_EXECUTION_' + key.toUpperCase(), false)
      for (const key of ['freeCash', 'defensiveGaps']) {
        checkSlot(codes, execution[key], 'S1_STAGE_EXECUTION_' + key.toUpperCase(), true)
      }
    }
  }

  const planning = request.planning
  if (planning === undefined || planning === null) codes.add('S1_REQUEST_PLANNING_MISSING')
  else if (checkKeys(codes, planning, PLANNING_KEYS, 'S1_REQUEST_PLANNING')) {
    const meta = planning.meta
    if (meta !== undefined && checkKeys(codes, meta, META_KEYS, 'S1_PLANNING_META')) {
      for (const key of ['asOf', 'expiresAt']) {
        if (meta[key] !== undefined && !Number.isFinite(toMs(meta[key]))) codes.add('S1_PLANNING_META_TIME_INVALID')
      }
      if (meta.latestCompleteSession !== undefined && !isSessionDate(meta.latestCompleteSession)) {
        codes.add('S1_PLANNING_META_SESSION_INVALID')
      }
      if (meta.qualificationId !== undefined && !isId(meta.qualificationId)) codes.add('S1_PLANNING_META_QUALIFICATION_INVALID')
    }
    const artifacts = planning.artifacts
    if (artifacts !== undefined && checkKeys(codes, artifacts, ARTIFACT_KEYS, 'S1_PLANNING_ARTIFACTS')) {
      for (const key of ARTIFACT_KEYS) {
        const rows = artifacts[key]
        if (rows === undefined) continue
        if (!Array.isArray(rows) || rows.length > MAX_RECORDS) { codes.add('S1_PLANNING_ARTIFACTS_' + key.toUpperCase() + '_INVALID'); continue }
        rows.forEach((row) => checkRef(codes, row, 'S1_PLANNING_ARTIFACT_' + key.toUpperCase()))
      }
    }
  }

  const generated = request.generated
  if (generated === undefined || generated === null) codes.add('S1_REQUEST_GENERATED_MISSING')
  else if (checkKeys(codes, generated, GENERATED_KEYS, 'S1_REQUEST_GENERATED')) {
    for (const key of GENERATED_KEYS) {
      const item = generated[key]
      if (item === undefined) continue
      if (!checkKeys(codes, item, GENERATED_ITEM_KEYS, 'S1_GENERATED_' + key.toUpperCase())) continue
      if (item.ref !== undefined && !isText(item.ref)) codes.add('S1_GENERATED_' + key.toUpperCase() + '_REF_INVALID')
      if (item.path !== undefined && !isSafeRelative(item.path)) codes.add('S1_PATH_GENERATED_' + key.toUpperCase() + '_REJECTED')
    }
  }

  const qualification = request.qualification
  if (qualification !== undefined && qualification !== null) {
    for (const key of Object.keys(qualification)) if (!QUALIFICATION_KEYS.includes(key)) codes.add('S1_REQUEST_QUALIFICATION_FIELD_UNKNOWN')
    for (const key of ['binding', 'result', 'engine', 'expected', 'originalContract']) {
      if (qualification[key] !== undefined && qualification[key] !== null) {
        checkRef(codes, qualification[key], 'S1_QUALIFICATION_' + key.toUpperCase())
      }
    }
    const checks = qualification.checks
    if (checks !== undefined && checks !== null) {
      if (!Array.isArray(checks) || checks.length > MAX_RECORDS) codes.add('S1_QUALIFICATION_CHECKS_INVALID')
      else checks.forEach((row) => checkRef(codes, row, 'S1_QUALIFICATION_CHECK'))
    }
  }

  const control = request.control
  if (control !== undefined && control !== null && checkKeys(codes, control, CONTROL_KEYS, 'S1_REQUEST_CONTROL')) {
    const predicate = control.predicate
    if (predicate !== undefined && predicate !== null && checkKeys(codes, predicate, PREDICATE_PIN_KEYS, 'S1_CONTROL_PREDICATE')) {
      if (predicate.ref !== undefined && !isText(predicate.ref)) codes.add('S1_CONTROL_PREDICATE_REF_INVALID')
      if (predicate.path !== undefined && !isCanonicalAbsolute(predicate.path)) codes.add('S1_PATH_PREDICATE_NOT_CANONICAL')
      if (predicate.bytes !== undefined && !isCount(predicate.bytes, MAX_CONTROL_BYTES)) codes.add('S1_CONTROL_PREDICATE_BYTES_INVALID')
      if (predicate.sha256 !== undefined && !isSha(predicate.sha256)) codes.add('S1_CONTROL_PREDICATE_DIGEST_INVALID')
      if (predicate.content !== undefined && !isBytes(predicate.content)) codes.add('S1_CONTROL_PREDICATE_CONTENT_INVALID')
    }
    const provenance = control.provenance
    if (provenance !== undefined && provenance !== null && checkKeys(codes, provenance, PROVENANCE_PIN_KEYS, 'S1_CONTROL_PROVENANCE')) {
      if (provenance.path !== undefined && !isCanonicalAbsolute(provenance.path)) codes.add('S1_PATH_PROVENANCE_NOT_CANONICAL')
      if (provenance.bytes !== undefined && !isCount(provenance.bytes, MAX_CONTROL_BYTES)) codes.add('S1_CONTROL_PROVENANCE_BYTES_INVALID')
      if (provenance.sha256 !== undefined && !isSha(provenance.sha256)) codes.add('S1_CONTROL_PROVENANCE_DIGEST_INVALID')
      if (provenance.content !== undefined && !isBytes(provenance.content)) codes.add('S1_CONTROL_PROVENANCE_CONTENT_INVALID')
    }
  }
  return sorted(codes)
}

const recordByPath = (records) => new Map(records.map((record) => [record.path, record]))
const fileRow = (record) => ({ path: record.path, bytes: record.bytes, sha256: record.sha256, role: record.role })
const byPath = (left, right) => left.path.localeCompare(right.path)
const sameScope = (left, right) => isPlain(left) && isPlain(right)
  && JSON.stringify(Object.keys(left).sort()) === JSON.stringify(Object.keys(right).sort())
  && SCOPE_KEYS.every((key) => left[key] === right[key])
const LEG_KEYS = ['id', 'instrumentId', 'holdingId', 'direction', 'quantity', 'price', 'fee', 'amount', 'sourceRef']
const DIRECTIONS = ['buy', 'sell']

export function prepareS1(request, options = {}) {
  const structural = inspectS1Request(request)
  if (structural.length) return refusal(structural)
  const now = options && Number.isFinite(options.now) ? options.now : Date.now()
  const codes = new Set()
  const gaps = new Set()
  const warnings = new Set()
  const unverified = new Set([
    'S1_UNVERIFIED_PP_EVIDENCE_SCHEMA',
  ])
  const scope = request.scope
  const source = request.source
  const records = recordByPath(request.records)

  // 0) 记录内容：严格控制 JSON，畸形/重复键/BOM/混域一律稳定拒收。
  const parsed = new Map()
  for (const record of request.records) {
    const value = parseStrict(record.content)
    if (value === null) { codes.add('S1_RECORD_CONTENT_NOT_CONTROL_JSON'); continue }
    parsed.set(record.path, value)
    if (isPlain(value) && isPlain(value.scope) && !sameScope(value.scope, scope)) {
      codes.add('S1_IDENTITY_RECORD_SCOPE_MISMATCH')
    }
  }
  if (codes.size) return refusal([...codes])

  const resolve = (ref, tag) => {
    if (ref === null || ref === undefined) return null
    const record = records.get(ref.path)
    if (!record) { gaps.add(tag + '_RECORD_MISSING'); return null }
    if (record.sha256 !== ref.sha256 || record.ref !== ref.ref) { codes.add(tag + '_RECORD_BINDING_MISMATCH'); return null }
    return record
  }

  // 1) 阶段输入（我方生成物）。子证据缺件只列缺口，不阻断其它层的可复算输出。
  const stage = request.stage
  const stageRefs = []
  const pushRef = (ref) => { if (ref) stageRefs.push(ref) }
  pushRef(stage.accountPolicyBinding)
  pushRef(stage.activeStrategyConfig.artifact)
  pushRef(stage.selectedStage.confirmation)
  pushRef(stage.exposure.lookthrough)
  pushRef(stage.exposure.priorEndpoint)
  for (const key of EXECUTION_REF_KEYS) pushRef(stage.execution[key])
  pushRef(stage.execution.freeCash)
  pushRef(stage.execution.defensiveGaps)
  let stageReady = true
  for (const ref of stageRefs) {
    const record = resolve(ref, 'S1_STAGE_REF')
    if (!record) { stageReady = false; continue }
    if (record.role !== 'pp_execution') { codes.add('S1_STAGE_REF_ROLE_INVALID'); stageReady = false }
  }
  // 1b) 阶段子证据：必须是真实 fams.sb-fixed-pp-evidence.v1 信封（严格四键）、同 scope、kind 与槽位一致；
  //     假 {} 与异种件一律拒收；行项对账、额度与批次一致性等复杂业务仍交原 P28。
  const evidenceOf = (ref, kind, container) => {
    if (!ref) return null
    const record = records.get(ref.path)
    if (!record) return null
    const value = parsed.get(record.path)
    if (!isPlain(value) || Object.keys(value).sort().join(',') !== 'evidence,kind,schemaVersion,scope'
      || value.schemaVersion !== EVIDENCE_SCHEMA || !sameScope(value.scope, scope)) {
      codes.add('S1_STAGE_EVIDENCE_ENVELOPE_INVALID'); stageReady = false; return null
    }
    if (kind === null ? (!isId(value.kind) || KNOWN_KINDS.includes(value.kind)) : value.kind !== kind) {
      codes.add('S1_STAGE_EVIDENCE_KIND_MISMATCH'); stageReady = false; return null
    }
    if (container === 'array' ? !Array.isArray(value.evidence) : !isPlain(value.evidence)) {
      codes.add('S1_STAGE_EVIDENCE_CONTENT_INVALID'); stageReady = false; return null
    }
    return value.evidence
  }
  const configEvidence = evidenceOf(stage.activeStrategyConfig.artifact, 'active_config', 'object')
  if (configEvidence) {
    if (!checkShape(codes, configEvidence, ['version', 'configHash', 'config', 'terminalWeights', 'state', 'template'], [], 'S1_STAGE_CONFIG_EVIDENCE')
      || !(Number.isSafeInteger(configEvidence.version) && configEvidence.version > 0)
      || !isSha(configEvidence.configHash) || !isWeights(configEvidence.terminalWeights)
      || configEvidence.state !== 'active' || configEvidence.template !== 'v5_balanced') {
      codes.add('S1_STAGE_CONFIG_EVIDENCE_INVALID'); stageReady = false
    } else if (configEvidence.configHash !== stage.activeStrategyConfig.configHash
      || configEvidence.version !== stage.activeStrategyConfig.version) {
      codes.add('S1_STAGE_CONFIG_EVIDENCE_BINDING_MISMATCH'); stageReady = false
    } else {
      let computed = null
      try { computed = hash(configEvidence.config) } catch { computed = null }
      if (computed !== configEvidence.configHash) { codes.add('S1_STAGE_CONFIG_EVIDENCE_HASH_MISMATCH'); stageReady = false }
    }
  }
  const confirmationEvidence = evidenceOf(stage.selectedStage.confirmation, 'stage_confirmation', 'object')
  if (confirmationEvidence) {
    const selected = stage.selectedStage
    const stageKeys = ['stageId', 'confirmedAt', 'policyVersion', 'effectiveFrom', 'effectiveUntil']
    if (!checkShape(codes, confirmationEvidence, stageKeys.concat(['configHash', 'terminalAcceptedAt']), [], 'S1_STAGE_CONFIRMATION_EVIDENCE')
      || !isId(confirmationEvidence.stageId) || !isSha(confirmationEvidence.configHash)
      || !Number.isFinite(toMs(confirmationEvidence.confirmedAt)) || !Number.isFinite(toMs(confirmationEvidence.effectiveFrom))
      || !Number.isFinite(toMs(confirmationEvidence.effectiveUntil))
      || !(confirmationEvidence.terminalAcceptedAt === null || Number.isFinite(toMs(confirmationEvidence.terminalAcceptedAt)))) {
      codes.add('S1_STAGE_CONFIRMATION_EVIDENCE_INVALID'); stageReady = false
    } else if (!sameJson(pick(confirmationEvidence, stageKeys), pick(selected, stageKeys))
      || (configEvidence && isSha(configEvidence.configHash) && confirmationEvidence.configHash !== configEvidence.configHash)) {
      codes.add('S1_STAGE_CONFIRMATION_EVIDENCE_BINDING_MISMATCH'); stageReady = false
    }
  }
  const lookthroughEvidence = evidenceOf(stage.exposure.lookthrough, 'scope_lookthrough', 'object')
  if (lookthroughEvidence) {
    const instrumentsOk = Array.isArray(lookthroughEvidence.instruments) && lookthroughEvidence.instruments.length >= 1
      && lookthroughEvidence.instruments.every((row) => isPlain(row)
        && Object.keys(row).sort().join(',') === 'bucket,instrumentId,symbol'
        && isId(row.instrumentId) && isId(row.symbol) && BUCKETS.includes(row.bucket))
      && new Set(lookthroughEvidence.instruments.map((row) => row.instrumentId)).size === lookthroughEvidence.instruments.length
    const rowsOk = Array.isArray(lookthroughEvidence.rows) && lookthroughEvidence.rows.every((row) => isPlain(row)
      && Object.keys(row).sort().join(',') === 'amounts,basketQuantity,holdingId,instrumentId,quantity,sourceSha256,version'
      && isId(row.holdingId) && isId(row.instrumentId) && Number.isSafeInteger(row.version) && row.version > 0
      && isDecimal(row.quantity) && isDecimal(row.basketQuantity) && isSha(row.sourceSha256)
      && isPlain(row.amounts) && Object.keys(row.amounts).length === 4
      && BUCKETS.every((key) => isDecimal(row.amounts[key])))
      && new Set(lookthroughEvidence.rows.map((row) => row.holdingId)).size === lookthroughEvidence.rows.length
    if (!checkShape(codes, lookthroughEvidence, LOOKTHROUGH_KEYS, [], 'S1_STAGE_LOOKTHROUGH_EVIDENCE')
      || !isId(lookthroughEvidence.snapshotId) || !Number.isFinite(toMs(lookthroughEvidence.asOf))
      || !isDecimal(lookthroughEvidence.accountTotal) || !isDecimal(lookthroughEvidence.basketTotal)
      || !isWeights(lookthroughEvidence.accountWeights) || !isWeights(lookthroughEvidence.basketWeights)
      || !isDecimal(lookthroughEvidence.availableCash) || !isDecimal(lookthroughEvidence.accountCash)
      || !isDecimal(lookthroughEvidence.basketCash) || !isSha(lookthroughEvidence.valuationSha256)
      || lookthroughEvidence.obligationsReconciled !== true || lookthroughEvidence.currency !== 'CNY'
      || !instrumentsOk || !rowsOk) {
      codes.add('S1_STAGE_LOOKTHROUGH_EVIDENCE_INVALID'); stageReady = false
    } else if (!sameJson(pick(lookthroughEvidence, EXPOSURE_MIRROR_KEYS), pick(stage.exposure, EXPOSURE_MIRROR_KEYS))) {
      codes.add('S1_STAGE_LOOKTHROUGH_EXPOSURE_MISMATCH'); stageReady = false
    }
  }
  const bindingEvidence = stage.accountPolicyBinding
    ? evidenceOf(stage.accountPolicyBinding, 'account_transition_policy_binding', 'object') : null
  if (bindingEvidence) {
    if (!checkShape(codes, bindingEvidence, POLICY_BINDING_KEYS, [], 'S1_STAGE_POLICY_BINDING_EVIDENCE')
      || !isId(bindingEvidence.policyId) || !isSha(bindingEvidence.payloadSha256) || !isId(bindingEvidence.stageId)
      || !(Number.isSafeInteger(bindingEvidence.policyVersion) && bindingEvidence.policyVersion > 0)
      || !(Number.isSafeInteger(bindingEvidence.instancePolicyVersion) && bindingEvidence.instancePolicyVersion > 0)
      || !isSha(bindingEvidence.stageConfirmationSha256) || !isSha(bindingEvidence.lookthroughSha256)
      || !isSha(bindingEvidence.valuationSha256) || !Number.isFinite(toMs(bindingEvidence.confirmedAt))
      || !Number.isFinite(toMs(bindingEvidence.effectiveFrom)) || !Number.isFinite(toMs(bindingEvidence.validUntil))) {
      codes.add('S1_STAGE_POLICY_BINDING_EVIDENCE_INVALID'); stageReady = false
    } else if (bindingEvidence.stageId !== stage.selectedStage.stageId
      || bindingEvidence.instancePolicyVersion !== stage.selectedStage.policyVersion
      || bindingEvidence.stageConfirmationSha256 !== stage.selectedStage.confirmation.sha256
      || bindingEvidence.lookthroughSha256 !== stage.exposure.lookthrough.sha256
      || (lookthroughEvidence && isSha(lookthroughEvidence.valuationSha256)
        && bindingEvidence.valuationSha256 !== lookthroughEvidence.valuationSha256)) {
      codes.add('S1_STAGE_POLICY_BINDING_EVIDENCE_BINDING_MISMATCH'); stageReady = false
    }
  }
  const priorEvidence = stage.exposure.priorEndpoint
    ? evidenceOf(stage.exposure.priorEndpoint, 'prior_endpoint', 'object') : null
  if (priorEvidence && (!checkShape(codes, priorEvidence, ['snapshotHash', 'asOf', 'accountTotal'], [], 'S1_STAGE_PRIOR_ENDPOINT_EVIDENCE')
    || !isSha(priorEvidence.snapshotHash) || !Number.isFinite(toMs(priorEvidence.asOf)) || !isDecimal(priorEvidence.accountTotal))) {
    codes.add('S1_STAGE_PRIOR_ENDPOINT_EVIDENCE_INVALID'); stageReady = false
  }
  for (const key of Object.keys(EXECUTION_KINDS)) evidenceOf(stage.execution[key], EXECUTION_KINDS[key][0], EXECUTION_KINDS[key][1])
  for (const key of Object.keys(OPTIONAL_KINDS)) {
    if (stage.execution[key]) evidenceOf(stage.execution[key], OPTIONAL_KINDS[key][0], OPTIONAL_KINDS[key][1])
  }
  if (stage.selectedStage.stageId !== STAGE_ID) codes.add('S1_STAGE_ID_NOT_S1_CONSERVATIVE_REBUILD')
  const stageFrom = toMs(stage.selectedStage.effectiveFrom)
  const stageUntil = toMs(stage.selectedStage.effectiveUntil)
  if (!Number.isFinite(stageFrom) || !Number.isFinite(stageUntil) || stageUntil <= stageFrom) codes.add('S1_STAGE_WINDOW_INVALID')
  else if (now < stageFrom) gaps.add('S1_TIMELINESS_STAGE_NOT_YET_VALID')
  else if (now >= stageUntil) gaps.add('S1_TIMELINESS_STAGE_EXPIRED')
  if (Number.isFinite(toMs(stage.selectedStage.confirmedAt)) && toMs(stage.selectedStage.confirmedAt) > now) {
    gaps.add('S1_TIMELINESS_STAGE_CONFIRMATION_IN_FUTURE')
  }
  const stageInputValue = {
    schemaVersion: STAGE_INPUT_SCHEMA,
    scope: scope,
    activeStrategyConfig: {
      version: stage.activeStrategyConfig.version,
      configHash: stage.activeStrategyConfig.configHash,
      artifact: stage.activeStrategyConfig.artifact,
    },
    selectedStage: {
      stageId: stage.selectedStage.stageId,
      confirmedAt: stage.selectedStage.confirmedAt,
      policyVersion: stage.selectedStage.policyVersion,
      confirmation: stage.selectedStage.confirmation,
      effectiveFrom: stage.selectedStage.effectiveFrom,
      effectiveUntil: stage.selectedStage.effectiveUntil,
    },
    exposure: {
      snapshotId: stage.exposure.snapshotId,
      asOf: stage.exposure.asOf,
      accountTotal: stage.exposure.accountTotal,
      basketTotal: stage.exposure.basketTotal,
      accountWeights: stage.exposure.accountWeights,
      basketWeights: stage.exposure.basketWeights,
      availableCash: stage.exposure.availableCash,
      lookthrough: stage.exposure.lookthrough,
      priorEndpoint: stage.exposure.priorEndpoint,
    },
    execution: {
      asOf: stage.execution.asOf,
      completeFrom: stage.execution.completeFrom,
      completeUntil: stage.execution.completeUntil,
      batchLedger: stage.execution.batchLedger,
      originalPlans: stage.execution.originalPlans,
      openShareTerms: stage.execution.openShareTerms,
      coverage: stage.execution.coverage,
      commonSessions: stage.execution.commonSessions,
      fundingLinks: stage.execution.fundingLinks,
      marketRisk: stage.execution.marketRisk,
      freeCash: stage.execution.freeCash,
      defensiveGaps: stage.execution.defensiveGaps,
    },
  }
  if (stage.accountPolicyBinding) stageInputValue.accountPolicyBinding = stage.accountPolicyBinding

  // 2) 规划输入：facts 由 fams.sb-fixed-fact.v1 原始记录投影，不接受调用方自报 facts 或源集摘要。
  const planning = request.planning
  const meta = planning.meta
  const artifacts = planning.artifacts
  const artifactRefs = ARTIFACT_KEYS.flatMap((key) => artifacts[key])
  if (new Set(artifactRefs.map((ref) => ref.ref)).size !== artifactRefs.length) codes.add('S1_PLANNING_ARTIFACT_REF_DUPLICATE')
  if (new Set(artifactRefs.map((ref) => ref.path)).size !== artifactRefs.length) codes.add('S1_PLANNING_ARTIFACT_PATH_DUPLICATE')
  let planningReady = true
  if (artifacts.risk.length !== 1) { gaps.add('S1_RISK_INPUT_INSUFFICIENT'); planningReady = false }

  const factOf = (ref) => {
    const record = resolve(ref, 'S1_PLANNING_REF')
    if (!record) { planningReady = false; return null }
    if (record.role !== 'planning_input') { codes.add('S1_PLANNING_REF_ROLE_INVALID'); planningReady = false; return null }
    const value = parsed.get(record.path)
    if (!checkShape(codes, value, ['schemaVersion', 'scope', 'fact'], [], 'S1_PLANNING_FACT')) { planningReady = false; return null }
    if (value.schemaVersion !== FACT_SCHEMA) { codes.add('S1_PLANNING_FACT_VERSION_UNSUPPORTED'); planningReady = false; return null }
    if (!sameScope(value.scope, scope)) { codes.add('S1_IDENTITY_FACT_SCOPE_MISMATCH'); planningReady = false; return null }
    return { ref: ref, fact: value.fact }
  }

  const instrumentRows = []
  for (const ref of artifacts.instruments) {
    const row = factOf(ref)
    if (!row) continue
    const fact = row.fact
    if (!checkShape(codes, fact, INSTRUMENT_FACT_KEYS, [], 'S1_PLANNING_INSTRUMENT')) { planningReady = false; continue }
    if (!isId(fact.instrumentId) || !isId(fact.symbol) || !isId(fact.market)
      || !ASSET_TYPES.includes(fact.assetType) || !CURRENCIES.includes(fact.currency)
      || !(Number.isSafeInteger(fact.quantityScale) && fact.quantityScale >= 0 && fact.quantityScale <= 8)
      || !isDecimal(fact.lotSize) || !Number.isFinite(toMs(fact.effectiveFrom))
      || !(fact.effectiveUntil === null || Number.isFinite(toMs(fact.effectiveUntil)))) {
      codes.add('S1_PLANNING_INSTRUMENT_INVALID')
      planningReady = false
      continue
    }
    instrumentRows.push({
      instrumentId: fact.instrumentId, symbol: fact.symbol, assetType: fact.assetType,
      quantityScale: fact.quantityScale, lotSize: fact.lotSize, market: fact.market, currency: fact.currency,
      sourceSha256: ref.sha256,
    })
  }

  const quoteRows = []
  for (const ref of artifacts.quotes) {
    const row = factOf(ref)
    if (!row) continue
    const fact = row.fact
    if (!checkShape(codes, fact, QUOTE_FACT_KEYS, [], 'S1_PLANNING_QUOTE')) { planningReady = false; continue }
    if (!isId(fact.instrumentId) || !isDecimal(fact.price) || !QUOTE_KINDS.includes(fact.kind)
      || !Number.isFinite(toMs(fact.observedAt)) || !Number.isFinite(toMs(fact.publishedAt)) || !isText(fact.sessionId)) {
      codes.add('S1_PLANNING_QUOTE_INVALID')
      planningReady = false
      continue
    }
    if (toMs(fact.observedAt) > toMs(fact.publishedAt)) {
      codes.add('S1_PLANNING_QUOTE_ORDER_INVALID')
      planningReady = false
      continue
    }
    quoteRows.push({
      instrumentId: fact.instrumentId, price: fact.price, kind: fact.kind, observedAt: fact.observedAt,
      publishedAt: fact.publishedAt, sessionId: fact.sessionId, sourceSha256: ref.sha256,
    })
  }

  const termRows = []
  for (const ref of artifacts.executionTerms) {
    const row = factOf(ref)
    if (!row) continue
    const fact = row.fact
    if (!checkShape(codes, fact, TERMS_FACT_KEYS, [], 'S1_PLANNING_TERMS')) { planningReady = false; continue }
    if (!isId(fact.instrumentId) || !isDecimal(fact.feeAmount) || !SETTLEMENTS.includes(fact.settlement)
      || !COOLINGS.includes(fact.cooling) || !isPercent(fact.maxSlippageBps)) {
      codes.add('S1_PLANNING_TERMS_INVALID')
      planningReady = false
      continue
    }
    termRows.push({
      instrumentId: fact.instrumentId, feeAmount: fact.feeAmount, settlement: fact.settlement,
      cooling: fact.cooling, maxSlippageBps: fact.maxSlippageBps, evidenceRef: ref.ref,
    })
  }

  const checkAdvice = (advice) => {
    if (!checkShape(codes, advice, ADVICE_RISK_KEYS, ADVICE_RISK_OPTIONAL, 'S1_CURRENT_ADVICE_RISK')) return false
    if (advice.schemaVersion !== ADVICE_RISK_SCHEMA) { codes.add('S1_CURRENT_ADVICE_RISK_VERSION_UNSUPPORTED'); return false }
    for (const key of ['valuationSha256', 'exposureMaterialSha256', 'legsSha256']) {
      if (!isSha(advice[key])) { codes.add('S1_CURRENT_ADVICE_RISK_DIGEST_INVALID'); return false }
    }
    const asOf = toMs(advice.asOf)
    const until = toMs(advice.validUntil)
    if (!Number.isFinite(asOf) || !Number.isFinite(until) || until <= asOf) {
      codes.add('S1_CURRENT_ADVICE_RISK_WINDOW_INVALID')
      return false
    }
    if (advice.actualAccountNav === undefined) {
      // 缺扣款调整后的实际净值：保留冻结，不补 0、不解除冻结。
      warnings.add('S1_CURRENT_ADVICE_RISK_NAV_FROZEN')
    } else {
      const nav = advice.actualAccountNav
      if (!checkShape(codes, nav, NAV_KEYS, [], 'S1_CURRENT_ADVICE_RISK_NAV')) return false
      if (!isSessionDate(nav.asOfDate) || !isLongText(nav.sourceRef)
        || !(isFiniteNumber(nav.currentValue) && nav.currentValue > 0)
        || !(isFiniteNumber(nav.highWatermarkValue) && nav.highWatermarkValue > 0)
        || !isFiniteNumber(nav.drawdownPct) || nav.cashflowAdjusted !== true) {
        codes.add('S1_CURRENT_ADVICE_RISK_NAV_INVALID')
        return false
      }
    }
    if (advice.mappingQualification !== undefined) {
      const mapping = advice.mappingQualification
      if (!checkShape(codes, mapping, MAPPING_KEYS, [], 'S1_CURRENT_ADVICE_RISK_MAPPING')) return false
      if (!isSha(mapping.sourceHash) || !Array.isArray(mapping.qualifiedBuckets)
        || mapping.qualifiedBuckets.length > 4 || mapping.qualifiedBuckets.some((item) => !BUCKETS.includes(item))) {
        codes.add('S1_CURRENT_ADVICE_RISK_MAPPING_INVALID')
        return false
      }
    }
    if (advice.perLegStress !== undefined) {
      const stress = advice.perLegStress
      if (!checkShape(codes, stress, STRESS_KEYS, [], 'S1_CURRENT_ADVICE_RISK_STRESS')) return false
      if (!isSha(stress.approvalInputHash) || !Array.isArray(stress.reviewedLegIds)
        || stress.reviewedLegIds.length > 128 || stress.reviewedLegIds.some((item) => !isId(item))) {
        codes.add('S1_CURRENT_ADVICE_RISK_STRESS_INVALID')
        return false
      }
    }
    return true
  }

  let riskRow = null
  let adviceDecision = null
  let advicePresent = false
  for (const ref of artifacts.risk) {
    const row = factOf(ref)
    if (!row) continue
    const fact = row.fact
    if (!checkShape(codes, fact, RISK_FACT_KEYS, ['currentAdviceDecision'], 'S1_PLANNING_RISK')) { planningReady = false; continue }
    if (!isId(fact.snapshotId) || !Array.isArray(fact.missingDimensions)
      || fact.missingDimensions.some((item) => typeof item !== 'string')
      || typeof fact.withinLimits !== 'boolean' || !isPercent(fact.projectedMaximumLossPercent)) {
      codes.add('S1_PLANNING_RISK_INVALID')
      planningReady = false
      continue
    }
    // 风险投影剔除 currentAdviceDecision，并按实际合同把 evidenceRefs 填成该风险记录的引用。
    riskRow = {
      snapshotId: fact.snapshotId, missingDimensions: fact.missingDimensions, withinLimits: fact.withinLimits,
      projectedMaximumLossPercent: fact.projectedMaximumLossPercent, evidenceRefs: [ref.ref],
    }
    if (fact.currentAdviceDecision !== undefined) {
      advicePresent = true
      adviceDecision = fact.currentAdviceDecision
      if (!checkAdvice(adviceDecision)) { adviceDecision = null; planningReady = false }
    }
  }
  // 缺决策：仍生成标明不可用的阶段与规划输入供复算绑定；最终核验与准入由 gaps 与 finalize 硬拒。
  if (!advicePresent) gaps.add('S1_CURRENT_ADVICE_RISK_DECISION_MISSING')

  const calendarRows = []
  for (const ref of artifacts.calendars) {
    const row = factOf(ref)
    if (!row) continue
    const fact = row.fact
    if (!checkShape(codes, fact, CALENDAR_FACT_KEYS, [], 'S1_PLANNING_CALENDAR')) { planningReady = false; continue }
    if (!isId(fact.market) || !Number.isFinite(toMs(fact.asOf)) || !Number.isFinite(toMs(fact.validUntil))
      || !isSessionDate(fact.latestCompleteSession) || !Array.isArray(fact.tradingIntervals)) {
      codes.add('S1_PLANNING_CALENDAR_INVALID')
      planningReady = false
      continue
    }
    let intervalsOk = true
    for (const interval of fact.tradingIntervals) {
      if (!checkShape(codes, interval, INTERVAL_KEYS, ['sessionId'], 'S1_PLANNING_CALENDAR_INTERVAL')) { intervalsOk = false; break }
      if (!Number.isFinite(toMs(interval.opensAt)) || !Number.isFinite(toMs(interval.closesAt))
        || toMs(interval.opensAt) >= toMs(interval.closesAt)
        || (interval.sessionId !== undefined && !isText(interval.sessionId))) { intervalsOk = false; break }
    }
    if (!intervalsOk) { codes.add('S1_PLANNING_CALENDAR_INTERVAL_INVALID'); planningReady = false; continue }
    calendarRows.push({ market: fact.market, asOf: fact.asOf, validUntil: fact.validUntil,
      latestCompleteSession: fact.latestCompleteSession, tradingIntervals: fact.tradingIntervals, ref: ref })
  }
  if (new Set(calendarRows.map((row) => row.market)).size !== calendarRows.length) {
    codes.add('S1_PLANNING_CALENDAR_MARKET_DUPLICATE')
  }
  const calendarMarkets = new Set(calendarRows.map((row) => row.market))
  for (const row of instrumentRows) if (!calendarMarkets.has(row.market)) gaps.add('S1_MARKET_CALENDAR_REQUIRED')

  let sourceSetSha256 = null
  try {
    sourceSetSha256 = hash(Object.fromEntries(ARTIFACT_KEYS.map((key) => [key,
      [...artifacts[key]].sort((left, right) => left.ref.localeCompare(right.ref))])))
  } catch { codes.add('S1_CANONICAL_JSON_INVALID'); planningReady = false }

  const facts = {
    instanceScope: {
      instanceId: scope.instanceId, basketId: scope.basketId, policyHash: scope.policyHash,
      snapshotHash: scope.snapshotHash, assignmentHash: scope.assignmentHash,
      basketTotal: stage.exposure.basketTotal,
    },
    accountId: scope.accountId,
    snapshotHash: scope.snapshotHash,
    policyHash: scope.policyHash,
    strategyKey: scope.strategyKey,
    releaseId: scope.releaseId,
    ruleSha256: scope.ruleSha256,
    registrySha256: scope.registrySha256,
    asOf: meta.asOf,
    expiresAt: meta.expiresAt,
    latestCompleteSession: meta.latestCompleteSession,
    sourceSha256: sourceSetSha256,
    qualificationId: meta.qualificationId,
    instruments: instrumentRows,
    quotes: quoteRows,
    executionTerms: termRows,
    risk: riskRow,
  }
  if (Number.isFinite(toMs(meta.expiresAt)) && now >= toMs(meta.expiresAt)) gaps.add('S1_TIMELINESS_FACTS_EXPIRED')
  const planningInputValue = {
    schemaVersion: PLANNING_INPUT_SCHEMA,
    scope: scope,
    facts: facts,
    artifacts: {
      instruments: artifacts.instruments,
      quotes: artifacts.quotes,
      executionTerms: artifacts.executionTerms,
      risk: artifacts.risk,
      calendars: artifacts.calendars,
    },
  }

  // 3) 包外控制锚点（可选）：缺件只列缺口；内容矛盾一律拒收。
  const control = request.control
  const qualification = request.qualification
  let forwardRequirement = null
  let predicateValue = null
  let provenanceEntry = null
  const requiredRules = new Map()
  if (!control || !control.predicate) gaps.add('S1_CONTROL_PREDICATE_MISSING')
  else {
    if (sha256(control.predicate.content) !== control.predicate.sha256) codes.add('S1_CONTROL_PREDICATE_DIGEST_MISMATCH')
    if (control.predicate.content.length !== control.predicate.bytes) codes.add('S1_CONTROL_PREDICATE_BYTES_MISMATCH')
    const predicate = parseStrict(control.predicate.content)
    if (!isPlain(predicate)) codes.add('S1_CONTROL_PREDICATE_NOT_CONTROL_JSON')
    else {
      predicateValue = predicate
      if (predicate.schemaVersion !== PREDICATE_SCHEMA) codes.add('S1_CONTROL_PREDICATE_VERSION_UNSUPPORTED')
      if (predicate.strategyKey !== scope.strategyKey || predicate.releaseId !== scope.releaseId
        || predicate.ruleSha256 !== scope.ruleSha256 || predicate.registrySha256 !== scope.registrySha256) {
        codes.add('S1_IDENTITY_PREDICATE_RELEASE_MISMATCH')
      }
      if (predicate.forwardRequirement !== 'required' && predicate.forwardRequirement !== 'not_applicable') {
        codes.add('S1_CONTROL_PREDICATE_FORWARD_REQUIREMENT_INVALID')
      } else forwardRequirement = predicate.forwardRequirement
      if (!Array.isArray(predicate.requiredChecks) || predicate.requiredChecks.length === 0) {
        codes.add('S1_CONTROL_PREDICATE_CHECKS_INVALID')
      } else {
        for (const rule of predicate.requiredChecks) {
          if (!isPlain(rule) || !isId(rule.id) || !isId(rule.formulaRef) || !isId(rule.evidenceKind)
            || !isId(rule.ruleVersion) || requiredRules.has(rule.id)) {
            codes.add('S1_CONTROL_PREDICATE_CHECKS_INVALID')
            continue
          }
          requiredRules.set(rule.id, rule)
        }
      }
    }
    if (source && isCanonicalAbsolute(source.root) && isCanonicalAbsolute(control.predicate.path)
      && !path.relative(source.root, control.predicate.path).startsWith('../')) codes.add('S1_PATH_PREDICATE_INSIDE_ROOT')
  }
  if (!control || !control.provenance) gaps.add('S1_CONTROL_PROVENANCE_MISSING')
  else {
    if (sha256(control.provenance.content) !== control.provenance.sha256) codes.add('S1_CONTROL_PROVENANCE_DIGEST_MISMATCH')
    if (control.provenance.content.length !== control.provenance.bytes) codes.add('S1_CONTROL_PROVENANCE_BYTES_MISMATCH')
    const provenance = parseStrict(control.provenance.content)
    if (!isPlain(provenance)) codes.add('S1_CONTROL_PROVENANCE_NOT_CONTROL_JSON')
    else {
      if (provenance.schemaVersion !== PROVENANCE_SCHEMA) codes.add('S1_CONTROL_PROVENANCE_VERSION_UNSUPPORTED')
      if (provenance.inputKind !== 'authorized_original') codes.add('S1_CONTROL_SYNTHETIC_REJECTED')
      if (control.predicate && provenance.predicateSha256 !== control.predicate.sha256) {
        codes.add('S1_BINDING_DRIFT_PROVENANCE_PREDICATE')
      }
      const entries = Array.isArray(provenance.entries) ? provenance.entries : []
      const hit = entries.filter((row) => isPlain(row) && isPlain(row.scope) && sameScope(row.scope, scope))
      if (hit.length !== 1) codes.add('S1_IDENTITY_PROVENANCE_SCOPE_NOT_UNIQUE')
      else provenanceEntry = hit[0]
      if (!isPlain(provenance.originalContract)) codes.add('S1_CONTROL_PROVENANCE_ORIGINAL_CONTRACT_MISSING')
      else if (isPlain(qualification && qualification.originalContract)
        && (provenance.originalContract.ref !== qualification.originalContract.ref
          || provenance.originalContract.path !== qualification.originalContract.path
          || provenance.originalContract.sha256 !== qualification.originalContract.sha256)) {
        codes.add('S1_BINDING_DRIFT_PROVENANCE_ORIGINAL_CONTRACT')
      }
    }
    if (source && isCanonicalAbsolute(source.root) && isCanonicalAbsolute(control.provenance.path)
      && !path.relative(source.root, control.provenance.path).startsWith('../')) codes.add('S1_PATH_PROVENANCE_INSIDE_ROOT')
  }
  const controlPaths = []
  if (source) controlPaths.push(source.declarationPath)
  if (control && control.predicate) controlPaths.push(control.predicate.path)
  if (control && control.provenance) controlPaths.push(control.provenance.path)
  if (new Set(controlPaths.map((item) => path.resolve(item))).size !== controlPaths.length) codes.add('S1_PATH_NOT_DISTINCT')

  // 4) 独立资格原件（可选）：只核存在与一致性，不签发；清单条目所需原件缺件只列缺口。
  const bindingRef = qualification ? qualification.binding : null
  const resultRef = qualification ? qualification.result : null
  const engineRef = qualification ? qualification.engine : null
  const expectedRef = qualification ? qualification.expected : null
  const contractRef = qualification ? qualification.originalContract : null
  const checkRefs = qualification && Array.isArray(qualification.checks) ? qualification.checks : []
  let entryReady = true
  for (const [ref, tag] of [[bindingRef, 'S1_QUALIFICATION_BINDING'], [resultRef, 'S1_QUALIFICATION_RESULT'],
    [engineRef, 'S1_QUALIFICATION_ENGINE'], [expectedRef, 'S1_QUALIFICATION_EXPECTED']]) {
    if (!isPlain(ref)) { gaps.add(tag + '_MISSING'); entryReady = false; continue }
    const record = records.get(ref.path)
    if (!record) { gaps.add(tag + '_RECORD_MISSING'); entryReady = false }
    else if (record.sha256 !== ref.sha256 || record.ref !== ref.ref) { codes.add(tag + '_RECORD_BINDING_MISMATCH'); entryReady = false }
  }

  const bindingRecord = isPlain(bindingRef) ? records.get(bindingRef.path) : null
  const binding = bindingRecord ? parsed.get(bindingRecord.path) : null
  if (bindingRecord && !isPlain(binding)) codes.add('S1_QUALIFICATION_BINDING_NOT_CONTROL_JSON')
  if (isPlain(binding)) {
    if (binding.schemaVersion !== BINDING_SCHEMA) codes.add('S1_QUALIFICATION_BINDING_VERSION_UNSUPPORTED')
    if (!sameScope(binding.scope, scope)) codes.add('S1_IDENTITY_BINDING_SCOPE_MISMATCH')
    if (binding.strategyKey !== scope.strategyKey || binding.releaseId !== scope.releaseId
      || binding.ruleSha256 !== scope.ruleSha256 || binding.registrySha256 !== scope.registrySha256) {
      codes.add('S1_IDENTITY_BINDING_RELEASE_MISMATCH')
    }
    if (binding.status !== 'active') codes.add('S1_QUALIFICATION_BINDING_NOT_ACTIVE')
    if (!Array.isArray(binding.allowedAccounts) || binding.allowedAccounts.length < 1
      || !binding.allowedAccounts.includes(scope.accountId)
      || new Set(binding.allowedAccounts).size !== binding.allowedAccounts.length
      || binding.allowedAccounts.some((id) => !isId(id) || id !== scope.accountId)) {
      codes.add('S1_QUALIFICATION_BINDING_ACCOUNT_NOT_ALLOWED')
    }
    if (!Array.isArray(binding.allowedMarkets) || binding.allowedMarkets.length < 1
      || binding.allowedMarkets.some((market) => !isId(market))
      || new Set(binding.allowedMarkets).size !== binding.allowedMarkets.length) {
      codes.add('S1_QUALIFICATION_BINDING_MARKETS_INVALID')
    }
    if (!Array.isArray(binding.allowedCapabilities) || binding.allowedCapabilities.length !== 1
      || binding.allowedCapabilities[0] !== REQUIRED_USE) codes.add('S1_QUALIFICATION_BINDING_CAPABILITY_INVALID')
    const validFrom = toMs(binding.validFrom)
    const validUntil = toMs(binding.validUntil)
    if (!Number.isFinite(validFrom) || !Number.isFinite(validUntil) || validUntil <= validFrom) {
      codes.add('S1_QUALIFICATION_BINDING_WINDOW_INVALID')
    } else if (now < validFrom) gaps.add('S1_TIMELINESS_QUALIFICATION_NOT_YET_VALID')
    else if (now >= validUntil) gaps.add('S1_TIMELINESS_QUALIFICATION_EXPIRED')
    if (meta.qualificationId !== binding.id) codes.add('S1_IDENTITY_QUALIFICATION_ID_MISMATCH')
    if (isPlain(binding.independentExpected) && isPlain(expectedRef)
      && (binding.independentExpected.ref !== expectedRef.ref
        || binding.independentExpected.path !== expectedRef.path
        || binding.independentExpected.sha256 !== expectedRef.sha256)) {
      codes.add('S1_BINDING_DRIFT_INDEPENDENT_EXPECTED')
    }
    const required = forwardRequirement === 'not_applicable' ? 'forwardNotApplicableEvidence' : 'forwardReceipt'
    const forbidden = forwardRequirement === 'not_applicable' ? 'forwardReceipt' : 'forwardNotApplicableEvidence'
    if (forwardRequirement !== null) {
      if (binding[forbidden] !== null && binding[forbidden] !== undefined) codes.add('S1_QUALIFICATION_FORWARD_EXEMPTION_CONFLICT')
      if (!isPlain(binding[required])) gaps.add(forwardRequirement === 'not_applicable'
        ? 'S1_QUALIFICATION_FORWARD_NOT_APPLICABLE_EVIDENCE_MISSING' : 'S1_QUALIFICATION_FORWARD_RECEIPT_MISSING')
    }
    for (const [key, code] of [['implementationReceipt', 'S1_QUALIFICATION_IMPLEMENTATION_RECEIPT_MISSING'],
      ['researchReceipt', 'S1_QUALIFICATION_RESEARCH_RECEIPT_MISSING'],
      ['humanResearchAcceptance', 'S1_QUALIFICATION_HUMAN_ACCEPTANCE_MISSING'],
      ['independentExpected', 'S1_QUALIFICATION_INDEPENDENT_EXPECTED_MISSING']]) {
      if (!isPlain(binding[key])) gaps.add(code)
    }
    for (const key of ['implementationReceipt', 'researchReceipt', 'humanResearchAcceptance']) {
      const ref = binding[key]
      if (!isPlain(ref)) continue
      const record = records.get(ref.path)
      if (!record || record.sha256 !== ref.sha256 || record.role !== 'receipt') {
        gaps.add('S1_QUALIFICATION_RECEIPT_RECORD_MISSING')
        continue
      }
      const receipt = parsed.get(record.path)
      if (!isPlain(receipt) || receipt.schemaVersion !== RECEIPT_SCHEMA) { codes.add('S1_QUALIFICATION_RECEIPT_VERSION_UNSUPPORTED'); continue }
      if (!sameScope(receipt.scope, scope)) codes.add('S1_IDENTITY_RECEIPT_SCOPE_MISMATCH')
      if (receipt.disposition !== 'accepted' || receipt.use !== REQUIRED_USE) codes.add('S1_QUALIFICATION_RECEIPT_NOT_ACCEPTED')
      const from = toMs(receipt.validFrom)
      const until = toMs(receipt.validUntil)
      if (!Number.isFinite(from) || !Number.isFinite(until)) codes.add('S1_QUALIFICATION_RECEIPT_TIME_INVALID')
      else if (now < from) gaps.add('S1_TIMELINESS_RECEIPT_NOT_YET_VALID')
      else if (now >= until) gaps.add('S1_TIMELINESS_RECEIPT_EXPIRED')
    }
    for (const row of instrumentRows) {
      if (!binding.allowedMarkets.includes(row.market)) codes.add('S1_QUALIFICATION_BINDING_MARKET_NOT_ALLOWED')
    }
  }

  const resultRecord = isPlain(resultRef) ? records.get(resultRef.path) : null
  const result = resultRecord ? parsed.get(resultRecord.path) : null
  if (resultRecord && !isPlain(result)) codes.add('S1_QUALIFICATION_RESULT_NOT_CONTROL_JSON')
  if (isPlain(result)) {
    if (result.schemaVersion !== RESULT_SCHEMA) codes.add('S1_QUALIFICATION_RESULT_VERSION_UNSUPPORTED')
    if (!sameScope(result.scope, scope)) codes.add('S1_IDENTITY_RESULT_SCOPE_MISMATCH')
    if (control && control.predicate && result.predicateSha256 !== control.predicate.sha256) {
      codes.add('S1_BINDING_DRIFT_RESULT_PREDICATE')
    }
    if (result.status !== 'passed') gaps.add('S1_QUALIFICATION_RESULT_NOT_PASSED')
  }

  const purposes = new Set()
  const receiptOriginals = new Map()
  const seenResultChecks = new Set()
  const checkAnchors = new Map()
  if (isPlain(provenanceEntry) && Array.isArray(provenanceEntry.checks)) {
    for (const anchor of provenanceEntry.checks) {
      if (!isPlain(anchor) || !isId(anchor.id) || checkAnchors.has(anchor.id)) {
        codes.add('S1_BINDING_DRIFT_PROVENANCE_CHECKS')
        continue
      }
      checkAnchors.set(anchor.id, anchor)
    }
    if (requiredRules.size && checkAnchors.size !== requiredRules.size) codes.add('S1_BINDING_DRIFT_PROVENANCE_CHECKS')
  }
  for (const ref of checkRefs) {
    const record = resolve(ref, 'S1_QUALIFICATION_CHECK')
    if (!record) continue
    const check = parsed.get(record.path)
    if (!isPlain(check)) { codes.add('S1_QUALIFICATION_CHECK_NOT_CONTROL_JSON'); continue }
    if (check.schemaVersion !== CHECK_SCHEMA) codes.add('S1_QUALIFICATION_CHECK_VERSION_UNSUPPORTED')
    if (!sameScope(check.scope, scope)) codes.add('S1_IDENTITY_CHECK_SCOPE_MISMATCH')
    if (record.role !== 'check_evidence') codes.add('S1_QUALIFICATION_CHECK_ROLE_INVALID')
    if (!isId(check.runId)) codes.add('S1_QUALIFICATION_CHECK_RUN_INVALID')
    const evidenceAt = toMs(check.evidenceAt)
    if (!Number.isFinite(evidenceAt)) codes.add('S1_QUALIFICATION_CHECK_TIME_INVALID')
    else if (evidenceAt > now) gaps.add('S1_TIMELINESS_CHECK_EVIDENCE_IN_FUTURE')
    if (!Array.isArray(check.allowedMarkets) || check.allowedMarkets.length < 1
      || check.allowedMarkets.some((market) => !isId(market))
      || (isPlain(binding) && Array.isArray(binding.allowedMarkets)
        && binding.allowedMarkets.some((market) => !check.allowedMarkets.includes(market)))) {
      codes.add('S1_QUALIFICATION_CHECK_MARKETS_INVALID')
    }
    const rule = requiredRules.size ? requiredRules.get(check.checkId) : undefined
    if (requiredRules.size && !rule) codes.add('S1_QUALIFICATION_CHECK_RULE_UNKNOWN')
    else if (rule && (check.formulaRef !== rule.formulaRef || check.evidenceKind !== rule.evidenceKind
      || check.ruleVersion !== rule.ruleVersion)) codes.add('S1_QUALIFICATION_CHECK_RULE_MISMATCH')
    const evidence = check.evidence
    if (!isPlain(evidence)) { codes.add('S1_QUALIFICATION_CHECK_EVIDENCE_INVALID'); continue }
    // permanent_portfolio 只认回执类证据；ETF 净值证据属于另一策略，本包一律拒收。
    if (evidence.type !== 'receipt') { codes.add('S1_QUALIFICATION_CHECK_EVIDENCE_TYPE_UNSUPPORTED'); continue }
    if (rule && evidence.type !== rule.evidenceKind) codes.add('S1_QUALIFICATION_CHECK_RULE_MISMATCH')
    if (evidence.use !== REQUIRED_USE) codes.add('S1_QUALIFICATION_CHECK_USE_INVALID')
    if (!PURPOSES.includes(evidence.purpose)) codes.add('S1_QUALIFICATION_CHECK_PURPOSE_INVALID')
    else if (purposes.has(evidence.purpose)) codes.add('S1_QUALIFICATION_CHECK_PURPOSE_DUPLICATE')
    else purposes.add(evidence.purpose)
    if (evidence.outcome !== 'accepted') gaps.add('S1_QUALIFICATION_CHECK_NOT_ACCEPTED')
    if (!isPlain(evidence.original)) codes.add('S1_QUALIFICATION_CHECK_ORIGINAL_MISSING')
    else {
      const original = resolve(evidence.original, 'S1_QUALIFICATION_CHECK_ORIGINAL')
      if (original && original.role !== 'receipt') codes.add('S1_QUALIFICATION_CHECK_ORIGINAL_ROLE_INVALID')
      if (PURPOSES.includes(evidence.purpose)) receiptOriginals.set(evidence.purpose, evidence.original)
    }
    if (isPlain(provenanceEntry) && requiredRules.size) {
      const anchor = checkAnchors.get(check.checkId)
      if (!anchor) codes.add('S1_BINDING_DRIFT_PROVENANCE_CHECKS')
      else {
        if (anchor.runId !== check.runId || anchor.evidenceAt !== check.evidenceAt) codes.add('S1_BINDING_DRIFT_PROVENANCE_CHECK')
        if (anchor.window !== null) codes.add('S1_BINDING_DRIFT_PROVENANCE_CHECK')
        if (!isPlain(anchor.original) || !isPlain(evidence.original)
          || !sameJson(anchor.original, evidence.original)) codes.add('S1_BINDING_DRIFT_PROVENANCE_CHECK')
      }
    }
    const effectiveFrom = toMs(check.effectiveFrom)
    const effectiveUntil = toMs(check.effectiveUntil)
    if (!Number.isFinite(effectiveFrom) || !Number.isFinite(effectiveUntil)) codes.add('S1_QUALIFICATION_CHECK_TIME_INVALID')
    else if (now < effectiveFrom) gaps.add('S1_TIMELINESS_CHECK_NOT_YET_VALID')
    else if (now >= effectiveUntil) gaps.add('S1_TIMELINESS_CHECK_EXPIRED')
  }
  if (checkRefs.length === 0) gaps.add('S1_QUALIFICATION_CHECKS_MISSING')
  if (isPlain(result) && Array.isArray(result.checks)) {
    const declaredChecks = new Set(checkRefs.map((ref) => ref.ref + '|' + ref.path + '|' + ref.sha256))
    for (const row of result.checks) {
      if (!isPlain(row) || !isPlain(row.artifact)) { codes.add('S1_QUALIFICATION_RESULT_CHECK_INVALID'); continue }
      if (!declaredChecks.has(row.artifact.ref + '|' + row.artifact.path + '|' + row.artifact.sha256)) {
        codes.add('S1_BINDING_DRIFT_RESULT_CHECK')
      }
      if (requiredRules.size) {
        if (!isId(row.id) || !requiredRules.has(row.id)) codes.add('S1_QUALIFICATION_RESULT_CHECK_RULE_UNKNOWN')
        else if (row.status !== 'passed') gaps.add('S1_QUALIFICATION_RESULT_CHECK_NOT_PASSED')
        if (seenResultChecks.has(row.id)) codes.add('S1_QUALIFICATION_RESULT_CHECK_DUPLICATE')
        else seenResultChecks.add(row.id)
      }
    }
  }
  for (const purpose of ['implementation', 'research', 'human_acceptance']) {
    if (!purposes.has(purpose)) gaps.add('S1_QUALIFICATION_' + purpose.toUpperCase() + '_RECEIPT_MISSING')
  }
  if (isPlain(binding)) {
    // 回执槽位与检查证据原件的一致性不依赖包外 predicate：前向要求未知时仍核三个已知槽位与已填的前向槽位。
    const slots = [['implementation', binding.implementationReceipt], ['research', binding.researchReceipt],
      ['human_acceptance', binding.humanResearchAcceptance]]
    if (forwardRequirement === 'required') slots.push(['forward', binding.forwardReceipt])
    else if (forwardRequirement === 'not_applicable') slots.push(['forward_not_applicable', binding.forwardNotApplicableEvidence])
    else if (isPlain(binding.forwardReceipt)) slots.push(['forward', binding.forwardReceipt])
    for (const [purpose, ref] of slots) {
      if (!isPlain(ref)) continue
      const original = receiptOriginals.get(purpose)
      if (!original) continue
      if (original.ref !== ref.ref || original.path !== ref.path || original.sha256 !== ref.sha256) {
        codes.add('S1_BINDING_DRIFT_RECEIPT_PURPOSE')
      }
    }
  }
  if (forwardRequirement === 'required' && !purposes.has('forward')) gaps.add('S1_QUALIFICATION_FORWARD_RECEIPT_MISSING')
  if (forwardRequirement === 'not_applicable' && !purposes.has('forward_not_applicable')) {
    gaps.add('S1_QUALIFICATION_FORWARD_NOT_APPLICABLE_EVIDENCE_MISSING')
  }
  if (forwardRequirement === null) gaps.add('S1_QUALIFICATION_FORWARD_REQUIREMENT_UNKNOWN')

  const engineRecord = isPlain(engineRef) ? records.get(engineRef.path) : null
  const engine = engineRecord ? parsed.get(engineRecord.path) : null
  let engineLegsHash = null
  if (engineRecord && !isPlain(engine)) codes.add('S1_QUALIFICATION_ENGINE_NOT_CONTROL_JSON')
  if (isPlain(engine)) {
    if (engine.schemaVersion !== ENGINE_SCHEMA) codes.add('S1_QUALIFICATION_ENGINE_VERSION_UNSUPPORTED')
    if (!sameScope(engine.scope, scope)) codes.add('S1_IDENTITY_ENGINE_SCOPE_MISMATCH')
    const output = engine.output
    if (!checkShape(codes, output, ENGINE_OUTPUT_KEYS, [], 'S1_QUALIFICATION_ENGINE_OUTPUT')) {
      codes.add('S1_QUALIFICATION_ENGINE_OUTPUT_INVALID')
    } else if (!isSha(output.inputHash) || !isSha(output.ruleSha256)
      || !(output.registrySha256 === null || isSha(output.registrySha256)) || !Array.isArray(output.legs)) {
      codes.add('S1_QUALIFICATION_ENGINE_OUTPUT_INVALID')
    } else {
      if (output.inputHash !== scope.snapshotHash || output.ruleSha256 !== scope.ruleSha256
        || output.registrySha256 !== scope.registrySha256) codes.add('S1_IDENTITY_ENGINE_OUTPUT_MISMATCH')
      let legsOk = true
      const normalizedLegs = []
      for (const leg of output.legs) {
        if (!checkShape(codes, leg, LEG_KEYS, ['allocationSliceId'], 'S1_QUALIFICATION_ENGINE_LEG')) { legsOk = false; break }
        if (!isId(leg.id) || !isId(leg.instrumentId)
          || !(leg.holdingId === null || isId(leg.holdingId))
          || !(leg.allocationSliceId === undefined || leg.allocationSliceId === null || isId(leg.allocationSliceId))
          || !DIRECTIONS.includes(leg.direction) || !isDecimal(leg.quantity) || !isDecimal(leg.price)
          || !isDecimal(leg.fee) || !isDecimal(leg.amount) || !isLongText(leg.sourceRef)) { legsOk = false; break }
        normalizedLegs.push({ ...leg, allocationSliceId: leg.allocationSliceId === undefined ? null : leg.allocationSliceId })
      }
      if (!legsOk) codes.add('S1_QUALIFICATION_ENGINE_LEG_INVALID')
      else {
        try { engineLegsHash = hash(normalizedLegs) } catch { codes.add('S1_CANONICAL_JSON_INVALID') }
      }
      if (output.portfolio !== null) {
        if (!checkShape(codes, output.portfolio, PORTFOLIO_KEYS, [], 'S1_QUALIFICATION_ENGINE_PORTFOLIO')
          || !isDecimal(output.portfolio.accountTotal)
          || !checkShape(codes, output.portfolio.currentWeights, WEIGHT_KEYS, [], 'S1_QUALIFICATION_ENGINE_WEIGHTS')
          || Object.values(output.portfolio.currentWeights).some((item) => !isFiniteNumber(item))) {
          codes.add('S1_QUALIFICATION_ENGINE_PORTFOLIO_INVALID')
        }
      }
    }
    const emittedAt = toMs(engine.emittedAt)
    if (!Number.isFinite(emittedAt)) codes.add('S1_QUALIFICATION_ENGINE_TIME_INVALID')
    else {
      if (Number.isFinite(toMs(meta.asOf)) && emittedAt < toMs(meta.asOf)) codes.add('S1_QUALIFICATION_ENGINE_BEFORE_FACTS')
      if (emittedAt > now) gaps.add('S1_TIMELINESS_ENGINE_IN_FUTURE')
      for (const row of quoteRows) if (toMs(row.publishedAt) > emittedAt) codes.add('S1_QUALIFICATION_QUOTE_AFTER_EMITTED')
      for (const row of calendarRows) if (toMs(row.asOf) > emittedAt) codes.add('S1_QUALIFICATION_CALENDAR_AFTER_EMITTED')
      if (adviceDecision && toMs(adviceDecision.asOf) > emittedAt) codes.add('S1_CURRENT_ADVICE_RISK_AFTER_EMITTED')
    }
  }
  if (adviceDecision) {
    if (engineLegsHash === null) gaps.add('S1_CURRENT_ADVICE_RISK_LEGS_HASH_UNVERIFIED')
    else if (engineLegsHash !== adviceDecision.legsSha256) codes.add('S1_BINDING_DRIFT_CURRENT_ADVICE_LEGS')
  }

  const expectedRecord = isPlain(expectedRef) ? records.get(expectedRef.path) : null
  const expected = expectedRecord ? parsed.get(expectedRecord.path) : null
  if (expectedRecord && !isPlain(expected)) codes.add('S1_QUALIFICATION_EXPECTED_NOT_CONTROL_JSON')
  if (isPlain(expected)) {
    if (expected.schemaVersion !== EXPECTED_SCHEMA) codes.add('S1_QUALIFICATION_EXPECTED_VERSION_UNSUPPORTED')
    if (!sameScope(expected.scope, scope)) codes.add('S1_IDENTITY_EXPECTED_SCOPE_MISMATCH')
    if (isPlain(engineRef) && isPlain(expectedRef)
      && (engineRef.ref === expectedRef.ref || engineRef.sha256 === expectedRef.sha256)) {
      codes.add('S1_QUALIFICATION_INDEPENDENT_EXPECTED_REQUIRED')
    }
    const evaluatedAt = toMs(expected.evaluatedAt)
    if (!Number.isFinite(evaluatedAt)) codes.add('S1_QUALIFICATION_EXPECTED_TIME_INVALID')
    else {
      if (evaluatedAt > now) gaps.add('S1_TIMELINESS_EXPECTED_IN_FUTURE')
      if (Number.isFinite(toMs(meta.asOf)) && evaluatedAt < toMs(meta.asOf)) codes.add('S1_QUALIFICATION_EXPECTED_BEFORE_FACTS')
    }
    if (Array.isArray(expected.blockers) && expected.blockers.length > 0) gaps.add('S1_QUALIFICATION_EXPECTED_BLOCKERS')
    if (isPlain(engine) && isPlain(engine.output) && isPlain(expected.output) && !sameJson(engine.output, expected.output)) {
      codes.add('S1_ENGINE_EXPECTED_MISMATCH')
    }
    if (riskRow && isPlain(expected.risk) && !sameJson(riskRow, expected.risk)) codes.add('S1_ENGINE_EXPECTED_RISK_MISMATCH')
  }

  const contractRecord = isPlain(contractRef) ? records.get(contractRef.path) : null
  const contract = contractRecord ? parsed.get(contractRecord.path) : null
  if (contractRecord && !isPlain(contract)) codes.add('S1_QUALIFICATION_ORIGINAL_CONTRACT_NOT_CONTROL_JSON')
  if (isPlain(contract)) {
    if (contract.schemaVersion !== ORIGINAL_CONTRACT_SCHEMA) codes.add('S1_QUALIFICATION_ORIGINAL_CONTRACT_VERSION_UNSUPPORTED')
    if (predicateValue && !sameJson(contract, predicateValue)) codes.add('S1_BINDING_DRIFT_ORIGINAL_CONTRACT')
  } else if (!isPlain(contractRef)) {
    gaps.add('S1_QUALIFICATION_ORIGINAL_CONTRACT_MISSING')
  }
  if (contractRecord && contractRecord.role !== 'receipt') codes.add('S1_QUALIFICATION_ORIGINAL_CONTRACT_ROLE_INVALID')

  if (isPlain(provenanceEntry)) {
    if (provenanceEntry.registry !== null) codes.add('S1_BINDING_DRIFT_PROVENANCE_REGISTRY')
    if (!isId(provenanceEntry.engineProducerRef) || !isId(provenanceEntry.independentEvaluatorRef)
      || provenanceEntry.engineProducerRef === provenanceEntry.independentEvaluatorRef) {
      codes.add('S1_QUALIFICATION_INDEPENDENT_EXPECTED_REQUIRED')
    }
    if (isPlain(provenanceEntry.engine) && isPlain(engineRef)
      && (provenanceEntry.engine.ref !== engineRef.ref || provenanceEntry.engine.path !== engineRef.path
        || provenanceEntry.engine.sha256 !== engineRef.sha256)) codes.add('S1_BINDING_DRIFT_PROVENANCE_ENGINE')
    if (isPlain(provenanceEntry.expected) && isPlain(expectedRef)
      && (provenanceEntry.expected.ref !== expectedRef.ref || provenanceEntry.expected.path !== expectedRef.path
        || provenanceEntry.expected.sha256 !== expectedRef.sha256)) codes.add('S1_BINDING_DRIFT_PROVENANCE_EXPECTED')
    if (isPlain(engine) && isText(provenanceEntry.emittedAt) && engine.emittedAt !== provenanceEntry.emittedAt) {
      codes.add('S1_BINDING_DRIFT_PROVENANCE_ENGINE')
    }
    if (isPlain(expected)) {
      if (expected.evaluatorRef !== provenanceEntry.independentEvaluatorRef) codes.add('S1_QUALIFICATION_INDEPENDENT_EXPECTED_REQUIRED')
      if (isText(provenanceEntry.evaluatedAt) && expected.evaluatedAt !== provenanceEntry.evaluatedAt) {
        codes.add('S1_BINDING_DRIFT_PROVENANCE_EXPECTED')
      }
    }
  }

  if (codes.size) return refusal([...codes])

  // 5) 生成物：规范字节 + 真实摘要（不依赖外部声明或锚点）。
  const generated = request.generated
  let stageBytes = null
  let stageSha = null
  let planningBytes = null
  let planningSha = null
  if (stageReady) {
    try { stageBytes = Buffer.from(canonical(stageInputValue), 'utf8'); stageSha = sha256(stageBytes) }
    catch { codes.add('S1_CANONICAL_JSON_INVALID') }
  }
  if (planningReady) {
    try { planningBytes = Buffer.from(canonical(planningInputValue), 'utf8'); planningSha = sha256(planningBytes) }
    catch { codes.add('S1_CANONICAL_JSON_INVALID') }
  }
  if (codes.size) return refusal([...codes])

  // 6) 清单：只依赖记录实际字节、生成物与清单条目原件；不要求声明或 provenance 预先覆盖未知摘要。
  const generatedRows = []
  if (stageBytes) generatedRows.push({ path: generated.stageInput.path, bytes: stageBytes.length, sha256: stageSha, role: 'pp_execution' })
  if (planningBytes) generatedRows.push({ path: generated.planningInput.path, bytes: planningBytes.length, sha256: planningSha, role: 'planning_input' })
  const recordRows = request.records.map(fileRow)
  let manifestBytes = null
  let manifestSha = null
  if (stageBytes && planningBytes && entryReady) {
    const files = [...recordRows, ...generatedRows]
      .filter((row) => row.path !== generated.manifest.path)
      .sort(byPath)
    if (files.length > MAX_MANIFEST_FILES) codes.add('S1_MANIFEST_FILES_EXCEEDED')
    else {
      const manifestValue = {
        schemaVersion: MANIFEST_SCHEMA,
        files: files,
        entries: [{
          scope: scope,
          input: { ref: generated.planningInput.ref, path: generated.planningInput.path, sha256: planningSha },
          binding: bindingRef,
          result: resultRef,
          engine: engineRef,
          expected: expectedRef,
          registry: null,
          pp: { ref: generated.stageInput.ref, path: generated.stageInput.path, sha256: stageSha },
        }],
      }
      try { manifestBytes = Buffer.from(canonical(manifestValue), 'utf8'); manifestSha = sha256(manifestBytes) }
      catch { codes.add('S1_CANONICAL_JSON_INVALID') }
    }
  } else {
    gaps.add('S1_MANIFEST_NOT_READY')
  }
  if (manifestBytes) generatedRows.push({ path: generated.manifest.path, bytes: manifestBytes.length, sha256: manifestSha, role: 'source_manifest' })

  // 7) 尚未固定的包外锚点：只列缺口，由受信方据此固定授权与 pins。
  const sameRef = (left, right) => isPlain(left) && isPlain(right) && left.ref === right.ref
    && left.path === right.path && left.sha256 === right.sha256
  if (isPlain(provenanceEntry)) {
    if (!sameRef(provenanceEntry.input, { ref: generated.planningInput.ref, path: generated.planningInput.path, sha256: planningSha })) {
      gaps.add('S1_PROVENANCE_INPUT_NOT_PINNED')
    }
    if (!sameRef(provenanceEntry.pp, { ref: generated.stageInput.ref, path: generated.stageInput.path, sha256: stageSha })) {
      gaps.add('S1_PROVENANCE_PP_NOT_PINNED')
    }
    if (sourceSetSha256 !== provenanceEntry.sourceSetSha256) gaps.add('S1_PROVENANCE_SOURCE_SET_NOT_PINNED')
  }
  if (isPlain(engine) && engine.planningInputSha256 !== planningSha) gaps.add('S1_ENGINE_INPUT_NOT_PINNED')
  if (isPlain(expected) && expected.planningInputSha256 !== planningSha) gaps.add('S1_EXPECTED_INPUT_NOT_PINNED')

  // 8) 声明（可选）：身份与矛盾拒收；覆盖不足只列缺口，不阻断已生成字节。
  const generatedPaths = new Set([generated.stageInput.path, generated.planningInput.path, generated.manifest.path])
  if (!source || !request.declaration) {
    gaps.add('S1_SOURCE_DECLARATION_MISSING')
  } else {
    const declarationContent = request.declaration.content
    if (sha256(declarationContent) !== source.declarationSha256) codes.add('S1_SOURCE_DECLARATION_DIGEST_MISMATCH')
    if (declarationContent.length !== source.declarationBytes) codes.add('S1_SOURCE_DECLARATION_BYTES_MISMATCH')
    const declaration = parseStrict(declarationContent)
    if (!isPlain(declaration) || Object.keys(declaration).sort().join(',') !== DECLARATION_KEYS.slice().sort().join(',')) {
      codes.add('S1_SOURCE_DECLARATION_SHAPE_INVALID')
    } else {
      if (declaration.schemaVersion !== DECLARATION_SCHEMA) codes.add('S1_SOURCE_DECLARATION_VERSION_UNSUPPORTED')
      if (declaration.stageId !== DECLARATION_STAGE) codes.add('S1_SOURCE_DECLARATION_STAGE_INVALID')
      if (declaration.consumerPrincipal !== source.expectedPrincipalId) codes.add('S1_IDENTITY_DECLARATION_PRINCIPAL_MISMATCH')
      if (!Array.isArray(declaration.allowedAccountIds) || declaration.allowedAccountIds.length !== 1
        || declaration.allowedAccountIds[0] !== scope.accountId) codes.add('S1_IDENTITY_DECLARATION_ACCOUNT_MISMATCH')
      if (!Array.isArray(declaration.allowedActions) || !declaration.allowedActions.includes(REQUIRED_USE)
        || new Set(declaration.allowedActions).size !== declaration.allowedActions.length
        || declaration.allowedActions.length < 1 || declaration.allowedActions.length > 4) {
        codes.add('S1_SOURCE_DECLARATION_USE_INVALID')
      }
      if (typeof declaration.userEvidenceRef !== 'string' || !EVIDENCE_REF.test(declaration.userEvidenceRef)) {
        codes.add('S1_SOURCE_DECLARATION_EVIDENCE_REF_INVALID')
      }
      if (!Array.isArray(declaration.inputFiles) || declaration.inputFiles.length < 1
        || declaration.inputFiles.length > MAX_RECORDS) codes.add('S1_SOURCE_DECLARATION_FILES_INVALID')
      const issuedAt = toMs(declaration.issuedAt)
      const validUntil = toMs(declaration.validUntil)
      if (!Number.isFinite(issuedAt) || !Number.isFinite(validUntil)) codes.add('S1_SOURCE_DECLARATION_TIME_INVALID')
      else if (now < issuedAt) gaps.add('S1_TIMELINESS_DECLARATION_NOT_YET_VALID')
      else if (now >= validUntil) gaps.add('S1_TIMELINESS_DECLARATION_EXPIRED')
    }
    const declared = new Map()
    if (isPlain(declaration) && Array.isArray(declaration.inputFiles)) {
      for (const row of declaration.inputFiles) {
        if (!isPlain(row) || Object.keys(row).sort().join(',') !== FILE_KEYS.slice().sort().join(',')) {
          codes.add('S1_SOURCE_DECLARATION_FILE_ROW_INVALID')
          continue
        }
        if (!isSafeRelative(row.path) || !isSha(row.sha256) || !ROLES.includes(row.role)
          || !isCount(row.bytes, roleLimit(row.role))) { codes.add('S1_SOURCE_DECLARATION_FILE_ROW_INVALID'); continue }
        if (declared.has(row.path)) { codes.add('S1_SOURCE_DECLARATION_FILE_DUPLICATE'); continue }
        declared.set(row.path, row)
      }
    }
    let declaredBytes = 0
    for (const row of declared.values()) declaredBytes += row.bytes
    if (declaredBytes > MAX_TOTAL_BYTES) codes.add('S1_SOURCE_TOTAL_BYTES_EXCEEDED')
    for (const record of request.records) {
      const row = declared.get(record.path)
      if (!row) { gaps.add('S1_SOURCE_DECLARATION_RECORD_UNDECLARED'); continue }
      if (row.sha256 !== record.sha256 || row.bytes !== record.bytes || row.role !== record.role) {
        codes.add('S1_SOURCE_DECLARATION_RECORD_MISMATCH')
      }
    }
    for (const row of generatedRows) {
      const declaredRow = declared.get(row.path)
      if (!declaredRow) { gaps.add('S1_SOURCE_DECLARATION_GENERATED_UNDECLARED'); continue }
      if (declaredRow.sha256 !== row.sha256 || declaredRow.bytes !== row.bytes || declaredRow.role !== row.role) {
        codes.add('S1_SOURCE_DECLARATION_GENERATED_MISMATCH')
      }
    }
    const known = new Set([...records.keys(), ...generatedPaths])
    for (const row of declared.values()) if (!known.has(row.path)) gaps.add('S1_SOURCE_DECLARATION_ENTRY_UNKNOWN')
  }

  if (codes.size) return refusal([...codes])

  const inputFiles = [...recordRows, ...generatedRows].sort(byPath)
  // verificationDigest 绑定完整规范 source pin 与外部 predicate/provenance 的 ref/path/bytes/sha256（不含内容）；
  // 字节与摘要已在上方核对，这里在核对之后计算，单换路径或同换控制字节与摘要都会改变摘要。
  const digestValue = {
    schemaVersion: DIGEST_SCHEMA,
    scope: scope,
    source: source
      ? {
        root: source.root, declarationPath: source.declarationPath, declarationBytes: source.declarationBytes,
        declarationSha256: source.declarationSha256, expectedPrincipalId: source.expectedPrincipalId,
        expectedAccountIds: source.expectedAccountIds, requiredUse: source.requiredUse,
      }
      : null,
    predicate: control && control.predicate
      ? { ref: control.predicate.ref, path: control.predicate.path, bytes: control.predicate.bytes, sha256: control.predicate.sha256 }
      : null,
    provenance: control && control.provenance
      ? { path: control.provenance.path, bytes: control.provenance.bytes, sha256: control.provenance.sha256 }
      : null,
    generated: generatedRows.slice().sort(byPath),
    records: recordRows.slice().sort(byPath),
  }
  let verificationDigest = null
  try { verificationDigest = sha256(Buffer.from(canonical(digestValue), 'utf8')) }
  catch { return refusal(['S1_CANONICAL_JSON_INVALID']) }

  return {
    ok: true,
    available: false,
    nextGate: 'P28_ASSEMBLE',
    codes: [],
    gaps: sorted(gaps),
    warnings: sorted(warnings),
    unverified: sorted(unverified),
    layers: {
      stageInput: stageBytes !== null,
      planningInput: planningBytes !== null,
      fileSet: manifestBytes !== null,
      authorized: false,
    },
    prepared: {
      stageInput: stageBytes
        ? { ref: generated.stageInput.ref, path: generated.stageInput.path, role: 'pp_execution', bytes: stageBytes, sha256: stageSha }
        : null,
      planningInput: planningBytes
        ? { ref: generated.planningInput.ref, path: generated.planningInput.path, role: 'planning_input', bytes: planningBytes, sha256: planningSha }
        : null,
      manifest: manifestBytes
        ? { ref: generated.manifest.ref, path: generated.manifest.path, role: 'source_manifest', bytes: manifestBytes, sha256: manifestSha }
        : null,
      inputFiles: inputFiles,
      verificationDigest: verificationDigest,
    },
  }
}

// 交接：重算生成物并强制与 prepared 一致，再交本目录原版 assemblePlanning 做真 P28；不注入 validator、不接受 synthetic 开关。
export async function finalizeS1(request, prepared, options = {}) {
  // 交接不接受任何注入：合成时钟、validator、synthetic 开关一律拒收，重算只用真实时间。
  if (!isPlain(options) || options.now !== undefined || options.clock !== undefined
    || options.validator !== undefined || options.synthetic !== undefined) {
    return refusal(['S1_FINALIZE_INJECTION_REJECTED'])
  }
  // 交接前对 prepared 做稠密逐项校验：精确键集、角色与字节类型；畸形一律固定原因码，绝不抛异常。
  const left = isPlain(prepared) ? prepared.prepared : null
  const exactKeys = (value, keys) => isPlain(value) && Object.keys(value).sort().join(',') === keys.slice().sort().join(',')
  const isDense = (value) => {
    if (!Array.isArray(value)) return false
    for (let index = 0; index < value.length; index += 1) {
      if (!(index in value) || value[index] === undefined || value[index] === null) return false
    }
    return true
  }
  const validArtifact = (value) => value === null || (exactKeys(value, ['bytes', 'path', 'ref', 'role', 'sha256'])
    && isText(value.ref) && isText(value.path) && isText(value.role) && isBytes(value.bytes) && isSha(value.sha256))
  const validRow = (value) => exactKeys(value, ['bytes', 'path', 'role', 'sha256']) && isText(value.path)
    && isSha(value.sha256) && ROLES.includes(value.role) && Number.isSafeInteger(value.bytes) && value.bytes > 0
  const shape = isPlain(prepared) && exactKeys(prepared, ['available', 'codes', 'gaps', 'layers', 'nextGate', 'ok',
    'prepared', 'unverified', 'warnings']) && prepared.ok === true && isPlain(left)
    && validArtifact(left.stageInput) && validArtifact(left.planningInput) && validArtifact(left.manifest)
    && isDense(left.inputFiles) && left.inputFiles.every(validRow) && isSha(left.verificationDigest)
  if (!shape) return refusal(['S1_FINALIZE_PREPARED_INVALID'])
  const control = isPlain(request) ? request.control : null
  if (!isPlain(control) || !isPlain(control.predicate) || !isPlain(control.provenance)) {
    return refusal(['S1_FINALIZE_CONTROL_MISSING'])
  }
  const again = prepareS1(request, {})
  if (!again.ok) return refusal(again.codes.map((code) => 'S1_FINALIZE_' + code.slice(3)))
  const right = again.prepared
  const sameArtifact = (a, b) => {
    if (a === null || b === null) return a === b
    return isPlain(a) && isPlain(b) && a.sha256 === b.sha256 && a.path === b.path && a.ref === b.ref && a.role === b.role
      && isBytes(a.bytes) && isBytes(b.bytes) && a.bytes.length === b.bytes.length
      && Buffer.compare(a.bytes, b.bytes) === 0
  }
  if (!sameArtifact(left.stageInput, right.stageInput) || !sameArtifact(left.planningInput, right.planningInput)) {
    return refusal(['S1_BINDING_DRIFT_ARTIFACT'])
  }
  if (!sameArtifact(left.manifest, right.manifest)) return refusal(['S1_BINDING_DRIFT_MANIFEST'])
  if (left.verificationDigest !== right.verificationDigest) return refusal(['S1_BINDING_DRIFT_DIGEST'])
  let sameFiles = isDense(left.inputFiles) && isDense(right.inputFiles) && left.inputFiles.length === right.inputFiles.length
  if (sameFiles) {
    for (let index = 0; index < left.inputFiles.length; index += 1) {
      const row = left.inputFiles[index]
      const other = right.inputFiles[index]
      if (!isPlain(row) || !isPlain(other) || row.path !== other.path || row.bytes !== other.bytes
        || row.sha256 !== other.sha256 || row.role !== other.role) { sameFiles = false; break }
    }
  }
  if (!sameFiles) return refusal(['S1_BINDING_DRIFT_INPUT_FILES'])
  if (again.gaps.length) return refusal(again.gaps.map((code) => 'S1_FINALIZE_' + code.slice(3)))
  if (right.manifest === null) return refusal(['S1_FINALIZE_MANIFEST_MISSING'])

  const assembled = {
    scope: request.scope,
    source: request.source,
    manifest: { ref: right.manifest.ref, path: right.manifest.path, sha256: right.manifest.sha256 },
    predicate: {
      strategyKey: request.scope.strategyKey,
      releaseId: request.scope.releaseId,
      ruleSha256: request.scope.ruleSha256,
      registrySha256: request.scope.registrySha256,
      ref: control.predicate.ref,
      file: { path: control.predicate.path, bytes: control.predicate.bytes, sha256: control.predicate.sha256 },
    },
    provenance: { path: control.provenance.path, bytes: control.provenance.bytes, sha256: control.provenance.sha256 },
  }
  let structural
  try { structural = inspectRequest(assembled) } catch { return refusal(['S1_FINALIZE_REQUEST_NOT_JSON']) }
  if (structural.length) return refusal(structural.map((code) => 'S1_P28_' + code))
  let reviewed
  try { reviewed = await assemblePlanning(assembled) } catch { return refusal(['S1_FINALIZE_ASSEMBLE_FAILED']) }
  if (!reviewed || reviewed.ok !== true || !Array.isArray(reviewed.planning)) {
    const origin = reviewed && Array.isArray(reviewed.codes) ? reviewed.codes : ['PLANNING_ASSEMBLE_REFUSED']
    return refusal(origin.filter((code) => isText(code) && CODE.test(code)).map((code) => 'S1_P28_' + code))
  }
  return { ok: true, planning: reviewed.planning }
}

// 原件直组入口：按 kind 唯一取 pp_execution 原件投影 stage，planning.sourceRefs 按 records 的 ref 解析成 artifacts；
// 不接受旧 stage、artifacts 或多余注入字段；投影后完全交回原 prepareS1 / finalizeS1 边界，不改原 P28。
const SOURCES_REQUEST_KEYS = REQUEST_KEYS.filter((key) => key !== 'stage')
const SOURCES_PLANNING_KEYS = ['meta', 'sourceRefs']
const REQUIRED_KINDS = ['active_config', 'stage_confirmation', 'scope_lookthrough', 'complete_execution_coverage',
  'batch_ledger', 'original_plans', 'open_share_terms', 'common_sessions', 'funding_links', 'market_risk']

const buildFromSources = (req) => {
  const codes = new Set()
  if (!isPlain(req)) return { codes: ['S1_SOURCES_REQUEST_NOT_OBJECT'] }
  for (const key of Object.keys(req)) {
    if (key === 'stage') codes.add('S1_SOURCES_STAGE_NOT_ACCEPTED')
    else if (!SOURCES_REQUEST_KEYS.includes(key)) codes.add('S1_SOURCES_REQUEST_FIELD_UNKNOWN')
  }
  if (hasNonJson(req, true)) codes.add('S1_SOURCES_REQUEST_NOT_JSON')
  if (req.schemaVersion === undefined) codes.add('S1_SOURCES_SCHEMA_MISSING')
  else if (req.schemaVersion !== REQUEST_SCHEMA) codes.add('S1_REQUEST_SCHEMA_UNSUPPORTED')
  const planning = req.planning
  const sourceRefs = isPlain(planning) ? planning.sourceRefs : null
  if (!isPlain(planning)) codes.add('S1_SOURCES_PLANNING_INVALID')
  else {
    for (const key of Object.keys(planning)) {
      if (key === 'artifacts') codes.add('S1_SOURCES_ARTIFACTS_NOT_ACCEPTED')
      else if (!SOURCES_PLANNING_KEYS.includes(key)) codes.add('S1_SOURCES_PLANNING_FIELD_UNKNOWN')
    }
    if (!isPlain(planning.meta)) codes.add('S1_SOURCES_META_INVALID')
    if (!isPlain(sourceRefs) || Object.keys(sourceRefs).length !== ARTIFACT_KEYS.length
      || !ARTIFACT_KEYS.every((key) => Array.isArray(sourceRefs[key]) && sourceRefs[key].every((item) => isText(item)))) {
      codes.add('S1_SOURCES_REFS_INVALID')
    }
  }
  const records = req.records
  if (!Array.isArray(records) || records.length === 0 || records.length > MAX_RECORDS) codes.add('S1_SOURCES_RECORDS_INVALID')
  if (codes.size) return { codes: sorted(codes) }

  const byRef = new Map()
  for (const record of records) {
    if (!isPlain(record) || !isText(record.ref)) { codes.add('S1_SOURCES_RECORD_INVALID'); continue }
    if (byRef.has(record.ref)) codes.add('S1_SOURCES_REF_AMBIGUOUS')
    else byRef.set(record.ref, record)
  }
  const refOf = (ref) => {
    const record = byRef.get(ref)
    if (!record) { codes.add('S1_SOURCES_REF_MISSING'); return null }
    return { ref: record.ref, path: record.path, sha256: record.sha256 }
  }
  const artifacts = {}
  for (const key of ARTIFACT_KEYS) {
    artifacts[key] = sourceRefs[key].map((ref) => refOf(ref))
    if (artifacts[key].some((item) => item === null)) return { codes: sorted(codes) }
  }

  const byKind = new Map()
  for (const record of records) {
    if (!isPlain(record) || record.role !== 'pp_execution') continue
    const value = parseStrict(record.content)
    if (!isPlain(value) || Object.keys(value).sort().join(',') !== 'evidence,kind,schemaVersion,scope'
      || value.schemaVersion !== EVIDENCE_SCHEMA || !sameScope(value.scope, req.scope) || !isText(value.kind)) {
      codes.add('S1_SOURCES_EVIDENCE_ENVELOPE_INVALID')
      continue
    }
    if (!KNOWN_KINDS.includes(value.kind)) { codes.add('S1_SOURCES_KIND_UNKNOWN'); continue }
    if (byKind.has(value.kind)) { codes.add('S1_SOURCES_KIND_DUPLICATE'); continue }
    byKind.set(value.kind, { record, evidence: value.evidence })
  }
  for (const kind of REQUIRED_KINDS) if (!byKind.has(kind)) codes.add('S1_SOURCES_KIND_MISSING')
  if (codes.size) return { codes: sorted(codes) }

  const hit = (kind) => byKind.get(kind) || null
  const link = (kind) => {
    const found = hit(kind)
    return found ? { ref: found.record.ref, path: found.record.path, sha256: found.record.sha256 } : null
  }
  const project = (kind, keys) => {
    const found = hit(kind)
    if (!found || !isPlain(found.evidence)) { codes.add('S1_SOURCES_EVIDENCE_PROJECTION_INVALID'); return null }
    const out = {}
    for (const key of keys) {
      if (found.evidence[key] === undefined) { codes.add('S1_SOURCES_EVIDENCE_PROJECTION_INVALID'); return null }
      out[key] = found.evidence[key]
    }
    return out
  }
  const config = project('active_config', ['version', 'configHash'])
  const confirmation = project('stage_confirmation', ['stageId', 'confirmedAt', 'policyVersion', 'effectiveFrom', 'effectiveUntil'])
  const exposure = project('scope_lookthrough', EXPOSURE_MIRROR_KEYS)
  const window = project('complete_execution_coverage', ['asOf', 'from', 'until'])
  if (codes.size) return { codes: sorted(codes) }

  const stage = {
    activeStrategyConfig: { version: config.version, configHash: config.configHash, artifact: link('active_config') },
    selectedStage: { ...confirmation, confirmation: link('stage_confirmation') },
    exposure: { ...exposure, lookthrough: link('scope_lookthrough'), priorEndpoint: link('prior_endpoint') },
    execution: {
      asOf: window.asOf, completeFrom: window.from, completeUntil: window.until,
      batchLedger: link('batch_ledger'), originalPlans: link('original_plans'),
      openShareTerms: link('open_share_terms'), coverage: link('complete_execution_coverage'),
      commonSessions: link('common_sessions'), fundingLinks: link('funding_links'), marketRisk: link('market_risk'),
      freeCash: link('independent_free_cash'), defensiveGaps: link('defensive_product_gaps'),
    },
  }
  const policyBinding = link('account_transition_policy_binding')
  if (policyBinding) stage.accountPolicyBinding = policyBinding

  const built = { scope: req.scope, records, stage, planning: { meta: planning.meta, artifacts }, generated: req.generated }
  if (req.schemaVersion !== undefined) built.schemaVersion = req.schemaVersion
  for (const key of ['source', 'declaration', 'qualification', 'control']) {
    if (req[key] !== undefined) built[key] = req[key]
  }
  return { request: built }
}

export function prepareS1FromSources(req, options = {}) {
  const built = buildFromSources(req)
  if (!built.request) return refusal(built.codes)
  return prepareS1(built.request, options)
}

export async function finalizeS1FromSources(req, prepared, options = {}) {
  if (!isPlain(options) || options.now !== undefined || options.clock !== undefined
    || options.validator !== undefined || options.synthetic !== undefined) {
    return refusal(['S1_FINALIZE_INJECTION_REJECTED'])
  }
  const built = buildFromSources(req)
  if (!built.request) return refusal(built.codes)
  return finalizeS1(built.request, prepared)
}

// 供外部独立核验者复算：与 contracts.ts 的 canonical / hash 同口径。
export const canonicalJson = canonical
export const hashJson = hash

export const S1_CONTRACT = Object.freeze({
  strategyKey: STRATEGY,
  requiredUse: REQUIRED_USE,
  stageId: STAGE_ID,
  requestSchema: REQUEST_SCHEMA,
  stageInputSchema: STAGE_INPUT_SCHEMA,
  planningInputSchema: PLANNING_INPUT_SCHEMA,
  manifestSchema: MANIFEST_SCHEMA,
  factSchema: FACT_SCHEMA,
  roles: Object.freeze([...ROLES]),
  scopeKeys: Object.freeze([...SCOPE_KEYS]),
  artifactKeys: Object.freeze([...ARTIFACT_KEYS]),
  purposes: Object.freeze([...PURPOSES]),
})
