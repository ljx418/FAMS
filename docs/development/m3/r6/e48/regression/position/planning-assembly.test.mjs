// planning-assembly.test.mjs —— P28/B1 修订版：结构层脱敏负例、快照对照与真实候选负例；不注入校验器，不伪造成功。
import test from 'node:test'
import assert from 'node:assert/strict'
import { assemblePlanning, inspectRequest } from './planning-assembly.mjs'

const VALIDATOR_MODULE = '../dist/platform/account-context/normalSources.js'
let validatorAvailable = false
try { await import(VALIDATOR_MODULE); validatorAvailable = true } catch { validatorAvailable = false }

const CODE = /^[A-Z][A-Z0-9_]{1,63}$/
const sha = ch => ch.repeat(64)
const NUL = String.fromCharCode(0)
const BACKSLASH = String.fromCharCode(92)

const base = () => ({
  scope: {
    strategyKey: 'permanent_portfolio', releaseId: 'rel-1', ruleSha256: sha('a'), registrySha256: null,
    principalId: 'principal-1', accountId: 'account-1', basketId: 'basket-1', instanceId: 'instance-1',
    policyHash: sha('b'), snapshotHash: sha('c'), assignmentHash: sha('d'),
  },
  source: {
    root: '/candidate/source-root', declarationPath: '/candidate/control/declaration.json',
    declarationBytes: 1024, declarationSha256: sha('e'), expectedPrincipalId: 'principal-1',
    expectedAccountIds: ['account-1'], requiredUse: 'manual_plan',
  },
  manifest: { ref: 'manifest-1', path: 'planning/manifest.json', sha256: sha('f') },
  predicate: {
    strategyKey: 'permanent_portfolio', releaseId: 'rel-1', ruleSha256: sha('a'), registrySha256: null,
    ref: 'predicate-1', file: { path: '/candidate/control/predicate.json', bytes: 2048, sha256: sha('9') },
  },
  provenance: { path: '/candidate/control/provenance.json', bytes: 4096, sha256: sha('8') },
})

const withPart = (name, patch) => { const request = base(); Object.assign(request[name], patch); return request }
const without = name => { const request = base(); delete request[name]; return request }
const expectCodes = (request, expected) => {
  const codes = inspectRequest(request)
  for (const code of expected) assert.ok(codes.includes(code), '缺少错误码: ' + code)
  for (const code of codes) assert.match(code, CODE, '错误码须为固定码')
  return codes
}

test('P28 结构层：完整脱敏请求零错误码', () => {
  assert.deepEqual(inspectRequest(base()), [])
})

test('P28 结构层：缺件一次列齐且不接受只给六键的 scope', () => {
  const empty = base()
  for (const name of ['scope', 'source', 'manifest', 'predicate', 'provenance']) delete empty[name]
  const all = inspectRequest(empty)
  assert.equal(all.length, 5)
  for (const code of ['REQUEST_SCOPE_MISSING', 'REQUEST_SOURCE_MISSING', 'REQUEST_MANIFEST_MISSING',
    'REQUEST_PREDICATE_MISSING', 'REQUEST_PROVENANCE_MISSING']) assert.ok(all.includes(code), '缺少错误码: ' + code)
  expectCodes(without('predicate'), ['REQUEST_PREDICATE_MISSING'])
  expectCodes(without('provenance'), ['REQUEST_PROVENANCE_MISSING'])
  const sixKeys = base()
  for (const key of ['strategyKey', 'ruleSha256', 'registrySha256', 'basketId', 'assignmentHash']) delete sixKeys.scope[key]
  expectCodes(sixKeys, ['REQUEST_SCOPE_INCOMPLETE'])
  const noFile = base()
  delete noFile.predicate.file
  expectCodes(noFile, ['REQUEST_PREDICATE_FILE_MISSING'])
})

test('P28 结构层：未知字段、越权入参与非 JSON 值一律拒绝', () => {
  expectCodes({ ...base(), syntheticControl: true }, ['REQUEST_FIELD_UNKNOWN'])
  expectCodes({ ...base(), clock: '2026-01-01T00:00:00Z' }, ['REQUEST_FIELD_UNKNOWN'])
  const scope = base()
  scope.scope.extra = 1
  expectCodes(scope, ['REQUEST_SCOPE_FIELD_UNKNOWN'])
  const source = base()
  source.source.syntheticControl = true
  expectCodes(source, ['REQUEST_SOURCE_FIELD_UNKNOWN'])
  const file = base()
  file.predicate.file.clock = '2026-01-01T00:00:00Z'
  expectCodes(file, ['REQUEST_PREDICATE_FILE_FIELD_UNKNOWN'])
  const manifest = base()
  manifest.manifest.bytes = 10
  expectCodes(manifest, ['REQUEST_MANIFEST_FIELD_UNKNOWN'])
  for (const value of [null, [], 'x', 7]) assert.deepEqual(inspectRequest(value), ['REQUEST_NOT_OBJECT'])
  const nonPlain = base()
  nonPlain.scope = new Date()
  expectCodes(nonPlain, ['REQUEST_SCOPE_INVALID'])
  const dated = base()
  dated.scope.issuedAt = new Date()
  expectCodes(dated, ['REQUEST_NOT_JSON', 'REQUEST_SCOPE_FIELD_UNKNOWN'])
  const functional = base()
  functional.source.root = () => '/candidate/source-root'
  expectCodes(functional, ['REQUEST_NOT_JSON', 'ROOT_NOT_ABSOLUTE'])
})

test('P28 结构层：主体与账户唯一且不越户', () => {
  expectCodes(withPart('scope', { principalId: '' }), ['PRINCIPAL_UNBOUND'])
  expectCodes(withPart('source', { expectedPrincipalId: 'principal-2' }), ['PRINCIPAL_MISMATCH'])
  expectCodes(withPart('source', { expectedAccountIds: ['account-1', 'account-2'] }), ['ACCOUNT_NOT_UNIQUE'])
  expectCodes(withPart('source', { expectedAccountIds: [] }), ['ACCOUNT_NOT_UNIQUE'])
  expectCodes(withPart('source', { expectedAccountIds: 'account-1' }), ['ACCOUNT_NOT_UNIQUE'])
  expectCodes(withPart('source', { expectedAccountIds: ['account-2'] }), ['ACCOUNT_MISMATCH'])
  // 只改 scope 不改 source：必须判越户，不得放行。
  const crossed = base()
  crossed.scope.principalId = 'principal-2'
  crossed.scope.accountId = 'account-2'
  expectCodes(crossed, ['PRINCIPAL_MISMATCH', 'ACCOUNT_MISMATCH'])
  // 同主体同步改两处的预检对照。
  const paired = base()
  paired.scope.principalId = 'principal-2'
  paired.scope.accountId = 'account-2'
  paired.source.expectedPrincipalId = 'principal-2'
  paired.source.expectedAccountIds = ['account-2']
  assert.deepEqual(inspectRequest(paired), [])
})

test('P28 结构层：策略、用途、登记摘要与 predicate 身份', () => {
  expectCodes(withPart('scope', { strategyKey: 'industry_etf_rotation_cn' }), ['STRATEGY_NOT_PERMANENT_PORTFOLIO'])
  expectCodes(withPart('source', { requiredUse: 'observe_account' }), ['SOURCE_USE_NOT_MANUAL_PLAN'])
  expectCodes(withPart('scope', { registrySha256: sha('a') }), ['SCOPE_REGISTRY_NOT_NULL'])
  expectCodes(withPart('predicate', { strategyKey: 'industry_etf_rotation_cn' }), ['PREDICATE_STRATEGY_MISMATCH'])
  expectCodes(withPart('predicate', { releaseId: 'rel-2' }), ['PREDICATE_RELEASE_MISMATCH'])
  expectCodes(withPart('predicate', { ruleSha256: sha('7') }), ['PREDICATE_RULE_MISMATCH'])
  expectCodes(withPart('predicate', { registrySha256: sha('a') }), ['PREDICATE_REGISTRY_MISMATCH'])
})

test('P28 结构层：摘要与长度边界', () => {
  expectCodes(withPart('scope', { policyHash: 'z'.repeat(64) }), ['SCOPE_DIGEST_INVALID'])
  expectCodes(withPart('scope', { snapshotHash: 'a'.repeat(63) }), ['SCOPE_DIGEST_INVALID'])
  expectCodes(withPart('source', { declarationSha256: 'A'.repeat(64) }), ['SOURCE_DIGEST_INVALID'])
  expectCodes(withPart('manifest', { sha256: 'f'.repeat(63) }), ['MANIFEST_DIGEST_INVALID'])
  const predicate = base()
  predicate.predicate.file.sha256 = '9'.repeat(63)
  expectCodes(predicate, ['PREDICATE_DIGEST_INVALID'])
  expectCodes(withPart('provenance', { sha256: '8'.repeat(65) }), ['PROVENANCE_DIGEST_INVALID'])
  for (const bytes of [0, -1, 1.5, 64 * 1024 + 1, '1024']) {
    expectCodes(withPart('source', { declarationBytes: bytes }), ['SOURCE_BYTES_INVALID'])
    expectCodes(withPart('provenance', { bytes }), ['PROVENANCE_BYTES_INVALID'])
  }
  const file = base()
  file.predicate.file.bytes = 0
  expectCodes(file, ['PREDICATE_BYTES_INVALID'])
  assert.deepEqual(inspectRequest(withPart('source', { declarationBytes: 64 * 1024 })), [])
  assert.deepEqual(inspectRequest(withPart('provenance', { bytes: 1 })), [])
})

test('P28 结构层：只认绝对规范路径且互异约束不可绕过', () => {
  expectCodes(withPart('source', { root: 'source-root' }), ['ROOT_NOT_ABSOLUTE'])
  expectCodes(withPart('source', { declarationPath: 'declaration.json' }), ['DECLARATION_PATH_NOT_ABSOLUTE'])
  const predicate = base()
  predicate.predicate.file.path = 'predicate.json'
  expectCodes(predicate, ['PREDICATE_PATH_NOT_ABSOLUTE'])
  expectCodes(withPart('provenance', { path: 'provenance.json' }), ['PROVENANCE_PATH_NOT_ABSOLUTE'])
  expectCodes(withPart('source', { root: '/candidate/source-root/' }), ['PATH_NOT_CANONICAL'])
  expectCodes(withPart('source', { declarationPath: '/candidate/control/../control/declaration.json' }), ['PATH_NOT_CANONICAL'])
  expectCodes(withPart('source', { declarationPath: '/candidate//control/declaration.json' }), ['PATH_NOT_CANONICAL'])
  expectCodes(withPart('source', { declarationPath: '/candidate/control/declaration.json/' }), ['PATH_NOT_CANONICAL'])
  expectCodes(withPart('source', { declarationPath: '/candidate/control/' + NUL + 'declaration.json' }), ['PATH_CONTAINS_NUL'])
  const bypass = base()
  bypass.provenance.path = '/candidate/control/../control/predicate.json'
  expectCodes(bypass, ['PATH_NOT_CANONICAL', 'PATH_NOT_DISTINCT'])
  expectCodes(withPart('source', { declarationPath: '/candidate/source-root/declaration.json' }), ['PATH_INSIDE_ROOT'])
  expectCodes(withPart('source', { declarationPath: '/candidate/source-root' }), ['PATH_INSIDE_ROOT'])
  const inside = base()
  inside.predicate.file.path = '/candidate/source-root/predicate.json'
  expectCodes(inside, ['PATH_INSIDE_ROOT'])
  const sameAsDeclaration = base()
  sameAsDeclaration.provenance.path = base().source.declarationPath
  expectCodes(sameAsDeclaration, ['PATH_NOT_DISTINCT'])
  const sameAsPredicate = base()
  sameAsPredicate.provenance.path = base().predicate.file.path
  expectCodes(sameAsPredicate, ['PATH_NOT_DISTINCT'])
  const sibling = base()
  sibling.predicate.file.path = '/candidate/source-root-2/predicate.json'
  assert.deepEqual(inspectRequest(sibling), [])
})

test('P28 结构层：manifest.path 为包内相对路径', () => {
  assert.deepEqual(inspectRequest(base()), [])
  expectCodes(withPart('manifest', { path: '/planning/manifest.json' }), ['MANIFEST_PATH_ABSOLUTE'])
  expectCodes(withPart('manifest', { path: 'planning' + BACKSLASH + 'manifest.json' }), ['MANIFEST_PATH_FORBIDDEN_CHAR'])
  expectCodes(withPart('manifest', { path: 'C:planning/manifest.json' }), ['MANIFEST_PATH_FORBIDDEN_CHAR'])
  expectCodes(withPart('manifest', { path: 'planning/' + NUL + 'manifest.json' }), ['MANIFEST_PATH_FORBIDDEN_CHAR'])
  expectCodes(withPart('manifest', { path: 'planning//manifest.json' }), ['MANIFEST_PATH_BAD_SEGMENT'])
  expectCodes(withPart('manifest', { path: './planning/manifest.json' }), ['MANIFEST_PATH_BAD_SEGMENT'])
  expectCodes(withPart('manifest', { path: '../planning/manifest.json' }), ['MANIFEST_PATH_BAD_SEGMENT'])
  expectCodes(withPart('manifest', { path: 'planning/./manifest.json' }), ['MANIFEST_PATH_BAD_SEGMENT'])
  expectCodes(withPart('manifest', { path: 'planning/manifest.json/' }), ['MANIFEST_PATH_BAD_SEGMENT'])
  expectCodes(withPart('manifest', { path: '文'.repeat(1366) }), ['MANIFEST_PATH_TOO_LONG'])
  expectCodes(withPart('manifest', { path: ' planning/manifest.json' }), ['MANIFEST_PATH_FORBIDDEN_CHAR'])
  expectCodes(withPart('manifest', { path: 'p'.repeat(4097) }), ['MANIFEST_PATH_TOO_LONG'])
  assert.deepEqual(inspectRequest(withPart('manifest', { path: 'p'.repeat(4096) })), [])
})

test('P28 快照：调用后改写原对象不得换成另一请求', async () => {
  const request = base()
  const pending = assemblePlanning(request)
  request.source.expectedAccountIds = ['account-2']
  request.scope.strategyKey = 'industry_etf_rotation_cn'
  const result = await pending
  assert.deepEqual(Object.keys(result).sort(), ['codes', 'ok'])
  assert.equal(result.ok, false)
  for (const code of ['ACCOUNT_MISMATCH', 'STRATEGY_NOT_PERMANENT_PORTFOLIO']) {
    assert.ok(!result.codes.includes(code), '不得采用调用后被改写的请求: ' + code)
  }
})

test('P28 结构层失败即返回固定码且不暴露 pin', async () => {
  const extra = JSON.parse('{"__proto__":null}')
  const malformed = await assemblePlanning({ ...base(), ...extra })
  assert.deepEqual(malformed, { ok: false, codes: ['REQUEST_FIELD_UNKNOWN'] })
  const request = without('predicate')
  const result = await assemblePlanning(request)
  assert.deepEqual(result, { ok: false, codes: inspectRequest(request) })
  const refused = await assemblePlanning(withPart('source', { expectedAccountIds: ['account-2'] }))
  assert.deepEqual(Object.keys(refused).sort(), ['codes', 'ok'])
  assert.equal(refused.ok, false)
})

test('P28 脱敏完整请求不得被当作成功', async () => {
  const result = await assemblePlanning(base())
  assert.deepEqual(Object.keys(result).sort(), ['codes', 'ok'])
  assert.equal(result.ok, false)
  assert.ok(result.codes.length > 0)
  for (const code of result.codes) assert.match(code, CODE)
  assert.ok(!JSON.stringify(result).includes('/candidate'))
  assert.ok(!JSON.stringify(result).includes('principal-1'))
})

test('P28 真实候选负例：正常绑定但无来源', { skip: !validatorAvailable }, async () => {
  const request = base()
  request.source.root = '/nonexistent/fams-p28/source-root'
  request.source.declarationPath = '/nonexistent/fams-p28/control/declaration.json'
  request.predicate.file.path = '/nonexistent/fams-p28/control/predicate.json'
  request.provenance.path = '/nonexistent/fams-p28/control/provenance.json'
  assert.deepEqual(inspectRequest(request), [])
  const result = await assemblePlanning(request)
  assert.deepEqual(Object.keys(result).sort(), ['codes', 'ok'])
  assert.equal(result.ok, false)
  for (const code of ['PLANNING_SOURCE_INVALID', 'PLANNING_TARGET_MISSING']) {
    assert.ok(result.codes.includes(code), '缺少错误码: ' + code)
  }
  for (const code of ['VALIDATOR_UNAVAILABLE', 'PLANNING_PIN_SCHEMA_INVALID', 'PLANNING_LOAD_FAILED',
    'PLANNING_RESULT_INVALID', 'PLANNING_MODE_INVALID']) {
    assert.ok(!result.codes.includes(code), '不得因其它原因过关: ' + code)
  }
  for (const code of result.codes) assert.match(code, CODE)
  assert.ok(!JSON.stringify(result).includes('nonexistent'))
})
