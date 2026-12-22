// planning-assembly.mjs —— P28/B1 修订版：把同一范围的正式原件组装为 settings.planning；只组装，不签发。
// 已核验 pin 不等于正式建议：不输出净值、估值或敞口结论，不生成或补造任何原件、资格、审批、风险或日期。
import path from 'node:path'

const VALIDATOR_MODULE = '../dist/platform/account-context/normalSources.js'
const REQUEST_KEYS = ['scope', 'source', 'manifest', 'predicate', 'provenance']
const SCOPE_KEYS = ['strategyKey', 'releaseId', 'ruleSha256', 'registrySha256', 'principalId', 'accountId',
  'basketId', 'instanceId', 'policyHash', 'snapshotHash', 'assignmentHash']
const SOURCE_KEYS = ['root', 'declarationPath', 'declarationBytes', 'declarationSha256', 'expectedPrincipalId',
  'expectedAccountIds', 'requiredUse']
const MANIFEST_KEYS = ['ref', 'path', 'sha256']
const PREDICATE_KEYS = ['strategyKey', 'releaseId', 'ruleSha256', 'registrySha256', 'ref', 'file']
const EXTERNAL_KEYS = ['path', 'bytes', 'sha256']
const SHA = /^[a-f0-9]{64}$/
const CODE = /^[A-Z][A-Z0-9_]{1,63}$/
const MAX_CONTROL_BYTES = 64 * 1024
const MAX_MANIFEST_PATH = 4096
const STRATEGY = 'permanent_portfolio'
const REQUIRED_USE = 'manual_plan'
const PP_STAGE_ID = 'S1_CONSERVATIVE_REBUILD'
const FUNDING_FIELDS = ['scopeSha256', 'stageInputSha256', 'ledgerSha256', 'commonSessionsSha256',
  'lookthroughSha256', 'asOf']
const NUL = String.fromCharCode(0)
const BACKSLASH = String.fromCharCode(92)

const isPlain = value => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}
const isText = value => typeof value === 'string' && value.length > 0
const isSha = value => typeof value === 'string' && SHA.test(value)
const isBytes = value => Number.isSafeInteger(value) && value > 0 && value <= MAX_CONTROL_BYTES
const isJsonLeaf = value => value === null || typeof value === 'string' || typeof value === 'boolean'
  || (typeof value === 'number' && Number.isFinite(value))
const hasNonJson = value => {
  if (Array.isArray(value)) return value.some(hasNonJson)
  if (isPlain(value)) return Object.values(value).some(hasNonJson)
  return !isJsonLeaf(value)
}
// 只认绝对规范路径：与 C84 stablePath 一致，禁止 NUL 与非规范写法绕过互异约束。
const isCanonicalAbsolute = value => isText(value) && !value.includes(NUL) && path.isAbsolute(value)
  && path.resolve(value) === value
const toMs = value => value instanceof Date ? value.getTime()
  : typeof value === 'number' ? value : isText(value) ? Date.parse(value) : NaN

const sameJson = (left, right) => {
  if (left === right) return true
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left) && Array.isArray(right) && left.length === right.length
      && left.every((item, index) => sameJson(item, right[index]))
  }
  if (!isPlain(left) || !isPlain(right)) return false
  const leftKeys = Object.keys(left).sort()
  const rightKeys = Object.keys(right).sort()
  return leftKeys.length === rightKeys.length
    && leftKeys.every((key, index) => key === rightKeys[index] && sameJson(left[key], right[key]))
}

export function inspectRequest(request) {
  const codes = new Set()
  if (!isPlain(request)) return ['REQUEST_NOT_OBJECT']
  if (hasNonJson(request)) codes.add('REQUEST_NOT_JSON')
  for (const key of Object.keys(request)) if (!REQUEST_KEYS.includes(key)) codes.add('REQUEST_FIELD_UNKNOWN')
  const part = (name, allowed) => {
    const value = request[name]
    const tag = 'REQUEST_' + name.toUpperCase()
    if (value === undefined || value === null) { codes.add(tag + '_MISSING'); return null }
    if (!isPlain(value)) { codes.add(tag + '_INVALID'); return null }
    for (const key of Object.keys(value)) if (!allowed.includes(key)) codes.add(tag + '_FIELD_UNKNOWN')
    for (const key of allowed) if (value[key] === undefined) codes.add(tag + '_INCOMPLETE')
    return value
  }
  const scope = part('scope', SCOPE_KEYS)
  const source = part('source', SOURCE_KEYS)
  const manifest = part('manifest', MANIFEST_KEYS)
  const predicate = part('predicate', PREDICATE_KEYS)
  const provenance = part('provenance', EXTERNAL_KEYS)

  const principalId = scope ? scope.principalId : undefined
  const accountId = scope ? scope.accountId : undefined
  if (scope) {
    if (!isText(principalId)) codes.add('PRINCIPAL_UNBOUND')
    if (scope.strategyKey !== undefined && scope.strategyKey !== STRATEGY) codes.add('STRATEGY_NOT_PERMANENT_PORTFOLIO')
    for (const key of ['releaseId', 'accountId', 'basketId', 'instanceId']) {
      if (scope[key] !== undefined && !isText(scope[key])) codes.add('REQUEST_SCOPE_FIELD_INVALID')
    }
    for (const key of ['ruleSha256', 'policyHash', 'snapshotHash', 'assignmentHash']) {
      if (scope[key] !== undefined && !isSha(scope[key])) codes.add('SCOPE_DIGEST_INVALID')
    }
    if (scope.registrySha256 !== undefined && scope.registrySha256 !== null) codes.add('SCOPE_REGISTRY_NOT_NULL')
  }

  const absolute = (value, notAbsoluteCode) => {
    if (value === undefined) return false
    if (isText(value) && value.includes(NUL)) { codes.add('PATH_CONTAINS_NUL'); return false }
    if (!isText(value) || !path.isAbsolute(value)) { codes.add(notAbsoluteCode); return false }
    if (!isCanonicalAbsolute(value)) { codes.add('PATH_NOT_CANONICAL'); return false }
    return true
  }

  let root
  let declarationPath
  let predicatePath
  let provenancePath
  if (source) {
    root = source.root
    declarationPath = source.declarationPath
    absolute(root, 'ROOT_NOT_ABSOLUTE')
    absolute(declarationPath, 'DECLARATION_PATH_NOT_ABSOLUTE')
    if (source.declarationBytes !== undefined && !isBytes(source.declarationBytes)) codes.add('SOURCE_BYTES_INVALID')
    if (source.declarationSha256 !== undefined && !isSha(source.declarationSha256)) codes.add('SOURCE_DIGEST_INVALID')
    if (source.expectedPrincipalId !== undefined && !isText(source.expectedPrincipalId)) codes.add('SOURCE_PRINCIPAL_INVALID')
    if (source.requiredUse !== undefined && source.requiredUse !== REQUIRED_USE) codes.add('SOURCE_USE_NOT_MANUAL_PLAN')
    const accounts = source.expectedAccountIds
    if (accounts !== undefined) {
      if (!Array.isArray(accounts) || accounts.length !== 1 || !isText(accounts[0])) codes.add('ACCOUNT_NOT_UNIQUE')
      else if (isText(accountId) && accounts[0] !== accountId) codes.add('ACCOUNT_MISMATCH')
    }
    if (isText(source.expectedPrincipalId) && isText(principalId) && source.expectedPrincipalId !== principalId) {
      codes.add('PRINCIPAL_MISMATCH')
    }
  }
  if (manifest) {
    for (const key of ['ref', 'path']) {
      if (manifest[key] !== undefined && !isText(manifest[key])) codes.add('REQUEST_MANIFEST_FIELD_INVALID')
    }
    if (manifest.sha256 !== undefined && !isSha(manifest.sha256)) codes.add('MANIFEST_DIGEST_INVALID')
    const value = manifest.path
    if (value !== undefined) {
      if (!isText(value)) codes.add('REQUEST_MANIFEST_FIELD_INVALID')
      else if (Buffer.byteLength(value) > MAX_MANIFEST_PATH) codes.add('MANIFEST_PATH_TOO_LONG')
      else if (value !== value.trim() || /[\u0000-\u001f\u007f]/u.test(value)
        || value.includes(BACKSLASH) || value.includes(':')) codes.add('MANIFEST_PATH_FORBIDDEN_CHAR')
      else if (path.isAbsolute(value)) codes.add('MANIFEST_PATH_ABSOLUTE')
      else if (value.split('/').some(segment => segment === '' || segment === '.' || segment === '..')) {
        codes.add('MANIFEST_PATH_BAD_SEGMENT')
      }
    }
  }
  if (predicate) {
    if (predicate.strategyKey !== undefined && predicate.strategyKey !== STRATEGY) codes.add('PREDICATE_STRATEGY_MISMATCH')
    for (const key of ['releaseId', 'ref']) {
      if (predicate[key] !== undefined && !isText(predicate[key])) codes.add('REQUEST_PREDICATE_FIELD_INVALID')
    }
    if (predicate.ruleSha256 !== undefined && !isSha(predicate.ruleSha256)) codes.add('PREDICATE_DIGEST_INVALID')
    if (predicate.registrySha256 !== undefined && predicate.registrySha256 !== null && !isSha(predicate.registrySha256)) {
      codes.add('PREDICATE_DIGEST_INVALID')
    }
    // 读取前核等：predicate 与 scope 的四项身份必须一致。
    if (scope) {
      if (predicate.strategyKey !== undefined && scope.strategyKey !== undefined
        && predicate.strategyKey !== scope.strategyKey) codes.add('PREDICATE_STRATEGY_MISMATCH')
      if (predicate.releaseId !== undefined && scope.releaseId !== undefined
        && predicate.releaseId !== scope.releaseId) codes.add('PREDICATE_RELEASE_MISMATCH')
      if (predicate.ruleSha256 !== undefined && scope.ruleSha256 !== undefined
        && predicate.ruleSha256 !== scope.ruleSha256) codes.add('PREDICATE_RULE_MISMATCH')
      if (predicate.registrySha256 !== undefined && scope.registrySha256 !== undefined
        && predicate.registrySha256 !== scope.registrySha256) codes.add('PREDICATE_REGISTRY_MISMATCH')
    }
    const file = predicate.file
    if (file === undefined || file === null) codes.add('REQUEST_PREDICATE_FILE_MISSING')
    else if (!isPlain(file)) codes.add('REQUEST_PREDICATE_FILE_INVALID')
    else {
      for (const key of Object.keys(file)) if (!EXTERNAL_KEYS.includes(key)) codes.add('REQUEST_PREDICATE_FILE_FIELD_UNKNOWN')
      for (const key of EXTERNAL_KEYS) if (file[key] === undefined) codes.add('REQUEST_PREDICATE_FILE_INCOMPLETE')
      predicatePath = file.path
      absolute(predicatePath, 'PREDICATE_PATH_NOT_ABSOLUTE')
      if (file.bytes !== undefined && !isBytes(file.bytes)) codes.add('PREDICATE_BYTES_INVALID')
      if (file.sha256 !== undefined && !isSha(file.sha256)) codes.add('PREDICATE_DIGEST_INVALID')
    }
  }
  if (provenance) {
    provenancePath = provenance.path
    absolute(provenancePath, 'PROVENANCE_PATH_NOT_ABSOLUTE')
    if (provenance.bytes !== undefined && !isBytes(provenance.bytes)) codes.add('PROVENANCE_BYTES_INVALID')
    if (provenance.sha256 !== undefined && !isSha(provenance.sha256)) codes.add('PROVENANCE_DIGEST_INVALID')
  }

  const provided = [declarationPath, predicatePath, provenancePath].filter(isText)
  if (new Set(provided.map(item => path.resolve(item))).size !== provided.length) codes.add('PATH_NOT_DISTINCT')
  if (isCanonicalAbsolute(root)) {
    for (const item of provided) {
      if (isCanonicalAbsolute(item) && !path.relative(root, item).startsWith('../')) codes.add('PATH_INSIDE_ROOT')
    }
  }
  return [...codes].sort()
}

function verifyLoaded(validator, loaded, scope, pin) {
  const codes = new Set()
  const planning = isPlain(loaded) ? loaded.planning : null
  if (!isPlain(planning)) return ['PLANNING_RESULT_INVALID']
  if (planning.normalMode !== true || planning.syntheticControl !== false) codes.add('PLANNING_MODE_INVALID')
  for (const layer of [planning.planningBlockers, planning.planningEntryBlockers]) {
    if (!(layer instanceof Map)) { codes.add('PLANNING_RESULT_INVALID'); continue }
    for (const list of layer.values()) {
      for (const code of Array.isArray(list) ? list : [list]) {
        codes.add(typeof code === 'string' && CODE.test(code) ? code : 'PLANNING_SOURCE_INVALID')
      }
    }
  }
  const verifiedPlanning = planning.verifiedPlanning
  if (!(verifiedPlanning instanceof Map)) { codes.add('PLANNING_RESULT_INVALID'); return [...codes].sort() }
  if (verifiedPlanning.size !== 1) codes.add('PLANNING_TARGET_NOT_UNIQUE')
  const targetKey = validator.normalPlanningKey(scope)
  const verified = verifiedPlanning.get(targetKey)
  if (!isPlain(verified)) { codes.add('PLANNING_TARGET_MISSING'); return [...codes].sort() }
  if (!sameJson(verified.scope, scope)) codes.add('PLANNING_SCOPE_MISMATCH')
  if (verified.provenanceSha256 !== pin.provenance.sha256) codes.add('PLANNING_PROVENANCE_MISMATCH')
  if (verified.predicateSha256 !== pin.predicate.file.sha256) codes.add('PLANNING_PREDICATE_MISMATCH')

  const qualifications = planning.qualifications
  if (!(qualifications instanceof Map) || qualifications.size !== 1) codes.add('PLANNING_QUALIFICATION_NOT_UNIQUE')
  else {
    const [id, qualification] = [...qualifications.entries()][0]
    const rebound = planning.verifiedByQualification instanceof Map ? planning.verifiedByQualification.get(id) : undefined
    if (rebound !== verified || !isPlain(qualification)) codes.add('PLANNING_QUALIFICATION_MISMATCH')
    else if (qualification.strategyKey !== scope.strategyKey || qualification.releaseId !== scope.releaseId
      || qualification.ruleSha256 !== scope.ruleSha256 || qualification.registrySha256 !== scope.registrySha256
      || qualification.predicateSha256 !== verified.predicateSha256 || qualification.status !== 'active'
      || !Array.isArray(qualification.allowedAccounts) || !qualification.allowedAccounts.includes(scope.accountId)) {
      codes.add('PLANNING_QUALIFICATION_MISMATCH')
    }
  }
  const evidence = planning.evidence instanceof Map ? planning.evidence.get(targetKey) : undefined
  if (!isPlain(evidence)) codes.add('PLANNING_EVIDENCE_MISSING')

  const pp = verified.pp
  let ppUntilMs = NaN
  if (!isPlain(pp)) codes.add('PP_STAGE_MISSING')
  else {
    if (!isPlain(pp.stage) || pp.stage.stageId !== PP_STAGE_ID) codes.add('PP_STAGE_MISMATCH')
    ppUntilMs = toMs(pp.validityUntil)
    if (!Number.isFinite(ppUntilMs)) codes.add('PP_VALIDITY_INVALID')
  }

  const funding = verified.ppFunding
  if (!isPlain(funding)) codes.add('PP_FUNDING_MISSING')
  else if (!FUNDING_FIELDS.every(key => isText(funding[key])) || !Array.isArray(funding.redemptions)) {
    codes.add('PP_FUNDING_INVALID')
  }

  if (verified.currentAdviceRiskIssue !== undefined) codes.add('RISK_BINDING_MISMATCH')
  const risk = verified.currentAdviceRisk
  let asOfMs = NaN
  let riskUntilMs = NaN
  if (!isPlain(risk) || !isText(risk.ref) || !isSha(risk.sha256) || !isPlain(risk.evidence)) {
    codes.add('RISK_EVIDENCE_MISSING')
  } else {
    // 风险 proof 不能只查存在：refs 必须把 risk.ref 绑到同一摘要，时间窗必须可解析。
    if (!(verified.refs instanceof Map) || verified.refs.get(risk.ref) !== risk.sha256) codes.add('RISK_PROOF_MISMATCH')
    if (!isText(risk.evidence.asOf) || !isText(risk.evidence.validUntil)) codes.add('RISK_EVIDENCE_TIME_INVALID')
    else {
      asOfMs = Date.parse(risk.evidence.asOf)
      riskUntilMs = Date.parse(risk.evidence.validUntil)
      if (!Number.isFinite(asOfMs) || !Number.isFinite(riskUntilMs)) codes.add('RISK_EVIDENCE_TIME_INVALID')
    }
  }

  // 校验完再采当前时刻核未过期。
  const checkedAt = Date.now()
  if (!Number.isFinite(verified.useValidUntil) || verified.useValidUntil <= checkedAt) codes.add('PLANNING_USE_EXPIRED')
  if (Number.isFinite(ppUntilMs) && ppUntilMs <= checkedAt) codes.add('PP_VALIDITY_EXPIRED')
  if (Number.isFinite(asOfMs) && Number.isFinite(riskUntilMs)) {
    if (asOfMs > checkedAt) codes.add('RISK_EVIDENCE_NOT_YET_VALID')
    else if (checkedAt >= riskUntilMs) codes.add('RISK_EVIDENCE_EXPIRED')
  }
  return [...codes].sort()
}

export async function assemblePlanning(request) {
  // Preserve unknown own keys and take the snapshot before the first await.
  let snapshot
  try {
    const structural = inspectRequest(request)
    if (structural.length) return { ok: false, codes: structural }
    snapshot = structuredClone(request)
  } catch { return { ok: false, codes: ['REQUEST_NOT_JSON'] } }
  let validator
  try { validator = await import(VALIDATOR_MODULE) } catch { return { ok: false, codes: ['VALIDATOR_UNAVAILABLE'] } }
  let scope
  let pin
  try {
    scope = validator.planningScopeSchema.parse(snapshot.scope)
    pin = validator.planningPinSchema.parse({
      source: snapshot.source,
      strategyKey: scope.strategyKey,
      manifest: snapshot.manifest,
      predicate: snapshot.predicate,
      provenance: snapshot.provenance,
    })
  } catch { return { ok: false, codes: ['PLANNING_PIN_SCHEMA_INVALID'] } }
  const now = new Date()
  let loaded
  try { loaded = validator.loadNormalSources({ planning: [pin] }, now) }
  catch { return { ok: false, codes: ['PLANNING_LOAD_FAILED'] } }
  const codes = verifyLoaded(validator, loaded, scope, pin)
  if (codes.length) return { ok: false, codes }
  return { ok: true, planning: [pin] }
}
