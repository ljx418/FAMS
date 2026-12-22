// P17 · 三路历史详情的一次可验证改动。
// 纯文本变换：只读 inputs-80 的七件输入，输出补丁后像、套件扩展与守卫严格变换。
// 不执行应用、不连数据库、不缓存响应、不改写原文件。
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { withDetailChecks } from './history-detail-checks.mjs'

const sha = (value) => createHash('sha256').update(value).digest('hex')

// 三个前像：SHA256SUMS 中的原始字节。
export const images = Object.freeze({
  route: '4b86ebe4c0eed327dd2e0d72caaf84b06671dd7b1a156d02100630e12407f2f8',
  src: '064d8e34a3a005353364b5c68b600158d55fdff59787f58308f66aafed317cd5',
  c60: '5497b9feada42b2e44c0d1e3bc2b9b4c02ba17321f60104e0c1d31f22f9e90b0',
})
export const guardsBefore = 'e84b1a9da42c025a44962f8ba463e3cb3fbd47a74ef565aa035eb94c08297028'
export const suiteDigest = 'f9ab7b335b7d0bf99731a7c0caa66a017cb66c4c2166df8a02de9b30b1520b92'

// 三个后像与守卫后像：首次实跑后钉住，之后每次套用都逐字节复核。
export const after = Object.freeze({
  '4b86ebe4c0eed327dd2e0d72caaf84b06671dd7b1a156d02100630e12407f2f8': '583ada696cb63099428ebaa95ee407fcb0064c00b585abc1a1fc8818b895ae12',
  '064d8e34a3a005353364b5c68b600158d55fdff59787f58308f66aafed317cd5': 'abfb6ee4e8ca5e04110e6d628449472a1507abafaf59de9f8d0baf3997d20310',
  '5497b9feada42b2e44c0d1e3bc2b9b4c02ba17321f60104e0c1d31f22f9e90b0': '294642a16514da74731c07e1d980e5006caa35697582182ffd99e57bbfd97731',
})
export const guardsAfter = 'fb0e09ac5220a4acfbc0f9d4410c7b4eb4d3547df60523f6eda89b98ebe4e3dc'
// 扩展套件后像：仅作回归锁，withChecks 自身不据此拒绝。
export const checksAfter = '6ece86c4b09379c925176a99467d762c2646763361c335c4d0a9b59c01d0290a'

function at(text, key) {
  const index = text.indexOf(key)
  assert(index >= 0 && index === text.lastIndexOf(key), 'anchor must occur exactly once: ' + key.slice(0, 48))
  return index
}

function splice(text, index, remove, insert) {
  return text.slice(0, index) + insert + text.slice(index + remove.length)
}

// ---- 服务前像：详情读改为按唯一 id 的合取查询 + 四字段投影；解压缓冲只作有上限的分配提示 ----

const DECODE_FN = 'function decodeStudy(payload: StoredPayload): AlipayPortfolioComparisonStudy {'
const GUNZIP_LINE = "  const plain = gunzipSync(Buffer.from(payload.data, 'base64'))"
const GUNZIP_NEW = "  const plain = gunzipSync(Buffer.from(payload.data, 'base64'), { chunkSize: decodeChunkSize(payload.uncompressedBytes) })"
const DECODE_HELPER = [
  '// 解压缓冲只是有上限的分配提示：uncompressedBytes 不可信，结果仍按 sha256 全量校验，不截短。',
  'function decodeChunkSize(uncompressedBytes: unknown): number {',
  '  const fallback = 16 * 1024',
  '  // 非数字、非安全正整数或不可转换的对象一律回默认块大小，绝不因元数据抛错。',
  "  if (typeof uncompressedBytes !== 'number' || !Number.isSafeInteger(uncompressedBytes) || uncompressedBytes <= 0) return fallback",
  '  return Math.min(fallback, Math.max(1024, uncompressedBytes))',
  '}',
  '',
  '',
].join('\n')

function patchDecode(text) {
  const fn = at(text, DECODE_FN)
  const line = at(text, GUNZIP_LINE)
  assert(fn < line)
  const withGunzip = splice(text, line, GUNZIP_LINE, GUNZIP_NEW)
  return withGunzip.slice(0, fn) + DECODE_HELPER + withGunzip.slice(fn)
}

const CLASS_HEAD = 'class AlipayResearchWorkflowService {'
const LOAD_HEAD = "  async loadStudy(operationId: string, userId = 'default') {"
const LOAD_QUERY = '    const operation = await prisma.operation.findFirst({ where: { id: operationId, userId, type: ALIPAY_COMPARISON_OPERATION_TYPE } })'
const LOAD_END = "\n  }\n\n  async getLatest(userId = 'default')"
const TYPES_HEAD = "type HistoryFields = Pick<Operation, 'id' | 'userId' | 'status' | 'resultJson'>\n\n" +
  'function decodeSavedStudy<T extends HistoryFields>(operation: T | null, userId: string) {\n'
const OVERLOADS = "  async loadStudy(operationId: string, userId: string, view: 'detail'): Promise<ReturnType<typeof decodeSavedStudy<HistoryFields>>>\n" +
  '  async loadStudy(operationId: string, userId?: string): Promise<ReturnType<typeof decodeSavedStudy<Operation>>>\n' +
  "  async loadStudy(operationId: string, userId = 'default', view?: 'detail') {\n"
const DETAIL_READ = '    const where = { id: operationId, userId, type: ALIPAY_COMPARISON_OPERATION_TYPE }\n' +
  "    const operation = view === 'detail'\n" +
  '      ? await prisma.operation.findUnique({ where, select: { id: true, userId: true, status: true, resultJson: true } })\n' +
  '      : await prisma.operation.findFirst({ where })\n' +
  '    return decodeSavedStudy(operation, userId)'

function patchService(text) {
  const cls = at(text, CLASS_HEAD)
  const start = at(text, LOAD_HEAD)
  const query = at(text, LOAD_QUERY)
  const end = at(text, LOAD_END)
  assert(cls < start && start < query && query < end)
  // 整体搬移原解码器（身份、摘要、v1 输入树与历史只读规则），不复制、不放宽。
  const decoder = text.slice(text.indexOf('\n', query) + 1, end).replace(/^ {2}/gm, '')
  const inputGuard = text.slice(text.indexOf('\n', start) + 1, query)
  const types = TYPES_HEAD + decoder + '\n}\n\n'
  const load = OVERLOADS + inputGuard + DETAIL_READ
  return "import type { Operation } from '@prisma/client'\n" +
    text.slice(0, cls) + types + text.slice(cls, start) + load + text.slice(end)
}

// ---- 路由前像：仅两处详情读收窄；报告路由与内部续办保持原语义 ----

const ALIPAY_DETAIL_START = "  app.get('/alipay-comparison/runs/:operationId',"
const ALIPAY_REPORT_START = "  app.get('/alipay-comparison/runs/:operationId/report',"
const LOAD_CALL = "alipayResearchWorkflowService.loadStudy(operationId, query.userId || 'default')"
const CLASSIC_OLD = "    const operation = await prisma.operation.findFirst({\n      where: {\n        id: operationId,\n        type: 'portfolio_backtest_run',"
const CLASSIC_NEW = CLASSIC_OLD.replace('findFirst', 'findUnique')

function patchRoute(text) {
  const start = at(text, ALIPAY_DETAIL_START)
  const end = at(text, ALIPAY_REPORT_START)
  assert(start < end)
  const detail = text.slice(start, end)
  at(detail, LOAD_CALL)
  const classicAt = at(text, CLASSIC_OLD)
  assert(classicAt > end)
  const withClassic = splice(text, classicAt, CLASSIC_OLD, CLASSIC_NEW)
  return withClassic.slice(0, start) + detail.replace(LOAD_CALL, LOAD_CALL.slice(0, -1) + ", 'detail')") + withClassic.slice(end)
}

const kindOf = (digest) => Object.keys(images).find((key) => images[key] === digest)

// 陌生输入与二次应用都落在 images 之外，直接拒绝。
export function applySource(text) {
  const kind = kindOf(sha(text))
  assert(kind, 'expected a pinned C history source image')
  return kind === 'route' ? patchRoute(text) : patchService(patchDecode(text))
}

export function patchSource(text) {
  const digest = sha(text)
  const output = applySource(text)
  assert.equal(sha(output), after[digest], 'pinned after-image for ' + digest)
  return output
}

// ---- 守卫严格变换：查询动作改变后仍逐次证明所有者、类型、ID 与动作次数 ----

const G_DECL_OLD = '  let probes = 0, ids = []'
const G_DECL_NEW = '  let probes = 0, ids = [], reads = []'
const G_RESET_OLD = '    probes = 0\n    ids = []'
const G_RESET_NEW = '    probes = 0\n    ids = []\n    reads = []'
const G_IDS_OLD = '    assert.deepEqual(ids,status === 200 ? [expected[index].id] : [])'
const G_IDS_NEW = [
  '    const readIds = ids.concat(reads.map(([id]) => id))',
  '    assert.deepEqual(readIds,status === 200 ? [expected[index].id] : [])',
  "    assert.equal(ids.length + reads.length,status === 200 ? 1 : 0,method+' '+url)",
  "    assert.equal(reads.length,status === 200 ? 1 : 0,method+' '+url)",
  '    for (const [id,type,owner] of reads) {',
  "      assert.ok(index >= 0,'detail reads only on pinned paths')",
  "      assert.equal(owner,'default')",
  '      assert.equal(id,expected[index].id)',
  "      assert.equal(type,expected[index].id === 'classic' ? 'portfolio_backtest_run' : 'alipay_portfolio_comparison_run')",
  '    }',
].join('\n')
const G_CHECKS_OLD = '    checks.push([index,method,status,probes,ids.length])'
const G_CHECKS_NEW = '    checks.push([index,method,status,probes,ids.length + reads.length])'
const G_USE_OLD = '        ids.push(p.args.where.id)\n      }\n      return next(p)'
const G_USE_NEW = [
  '        ids.push(p.args.where.id)',
  '      }',
  "      if (p.model === 'Operation' && p.action === 'findUnique') {",
  "        assert.ok(p.args.select,'history detail read must project explicit columns')",
  "        assert.equal(p.args.where.userId,'default')",
  "        assert.ok(typeof p.args.where.id === 'string' && p.args.where.id.length > 0)",
  "        assert.ok(['portfolio_backtest_run','alipay_portfolio_comparison_run'].includes(p.args.where.type))",
  '        reads.push([p.args.where.id, p.args.where.type, p.args.where.userId])',
  '      }',
  '      return next(p)',
].join('\n')

export function applyGuards(text) {
  assert.equal(sha(text), guardsBefore, 'expected the pinned history-guards source')
  let out = text
  out = splice(out, at(out, G_DECL_OLD), G_DECL_OLD, G_DECL_NEW)
  out = splice(out, at(out, G_RESET_OLD), G_RESET_OLD, G_RESET_NEW)
  out = splice(out, at(out, G_IDS_OLD), G_IDS_OLD, G_IDS_NEW)
  out = splice(out, at(out, G_CHECKS_OLD), G_CHECKS_OLD, G_CHECKS_NEW)
  out = splice(out, at(out, G_USE_OLD), G_USE_OLD, G_USE_NEW)
  return out
}

export function patchGuards(text) {
  const output = applyGuards(text)
  assert.equal(sha(output), guardsAfter, 'pinned strict-guard after-image')
  return output
}

// ---- 套件扩展：原 074 计时段逐字不改，末端追加 374 既有反例与 P17 新反例 ----

const P17_LINES = [
"  test('P17 history detail: updated same id, corrupted digest, owner and type isolation, concurrent ids, missing record', async t => {",
"    const { alipayResearchWorkflowService: current } = await load('C', 'services/review/alipayResearchWorkflowService')",
"    const path = '/alipay-comparison/runs/'",
"    const study = (generatedAt: string) => ({ userId: access.userId, accountId: 'alipay',",
"      schemaVersion: 'portfolio.alipay_comparison.v1', status: 'insufficient', generatedAt,",
"      snapshot: { positions: [] }, strategies: [{ strategyId: 'retired', status: 'insufficient' }],",
"      sourceSnapshot: { schemaVersion: 'portfolio.alipay_comparison.source_snapshot.v1', commonDates: [], series: {}, sourceHash } })",
"    const saved = (generatedAt: string, digest?: string) => {",
"      const raw = JSON.stringify(study(generatedAt))",
"      const gzip = gzipSync(raw)",
"      return JSON.stringify({ schemaVersion: 'portfolio.alipay_comparison.saved_run.v3', summary: { sourceHash },",
"        payload: { encoding: 'gzip+base64', data: gzip.toString('base64'), compressedBytes: gzip.length,",
"          uncompressedBytes: Buffer.byteLength(raw), sha256: digest || detailSha256(raw) },",
"        tradeAdvice: { status: 'archived' }, currentAdviceReadiness: null })",
"    }",
"    const row = (id: string, resultJson: string, userId: string = access.userId, type: string = 'alipay_portfolio_comparison_run') => ({",
"      id, userId, type, status: 'completed', resultJson,",
"      requestedAt: new Date('2026-01-01'), completedAt: new Date('2026-01-01') })",
"    // 准备写入只落在新建的独立合成记录上，不触碰原三条历史记录。",
"    await db.operation.create({ data: row('p17-key', saved('2026-01-01T00:00:00Z')) })",
"    await db.operation.create({ data: row('p17-owner', saved('2026-01-01T00:00:00Z'), 'p17-foreign') })",
"    await db.operation.create({ data: row('p17-type', JSON.stringify({ result: { runId: 'p17-type', strategies: [] } }), access.userId, 'portfolio_backtest_run') })",
"    {",
"      const before = await writes()",
"      const first = await get(newApp, path + 'p17-key')",
"      assert.equal(first.statusCode, 200)",
"      assert.equal(first.json().study.generatedAt, '2026-01-01T00:00:00Z')",
"      const detail = await current.loadStudy('p17-key', access.userId, 'detail')",
"      assert.deepEqual(Object.keys(detail.operation).sort(), ['id', 'resultJson', 'status', 'userId'])",
"      await assertNoWrites(t, before)",
"    }",
"    await db.operation.update({ where: { id: 'p17-key' }, data: { resultJson: saved('2026-01-02T00:00:00Z') } })",
"    {",
"      const before = await writes()",
"      const second = await get(newApp, path + 'p17-key')",
"      assert.equal(second.statusCode, 200)",
"      assert.equal(second.json().study.generatedAt, '2026-01-02T00:00:00Z')",
"      for (const id of ['p17-owner', 'p17-type', 'p17-absent']) {",
"        assert.equal((await get(newApp, path + id)).statusCode, 404)",
"        await assert.rejects(current.loadStudy(id, access.userId, 'detail'), /comparison_run_not_found/)",
"      }",
"      await assert.rejects(current.loadStudy('p17-key', 'p17-foreign', 'detail'), /comparison_run_not_found/)",
"      const classic = await get(newApp, '/runs/p17-type')",
"      assert.equal(classic.statusCode, 200)",
"      assert.equal(classic.json().operationId, 'p17-type')",
"      assert.equal(classic.json().resultAvailable, true)",
"      assert.deepEqual(classic.json().artifactRefs, [])",
"      assert.equal((await get(newApp, '/runs/p17-absent')).statusCode, 404)",
"      await assertNoWrites(t, before)",
"    }",
"    {",
"      const before = await writes()",
"      const [rc, r3, r4, rk] = await Promise.all([",
"        get(newApp, '/runs/classic'), get(newApp, path + 'v3'), get(newApp, path + 'v4'), get(newApp, path + 'p17-key'),",
"      ])",
"      for (const response of [rc, r3, r4, rk]) assert.equal(response.statusCode, 200)",
"      assert.equal(rc.json().operationId, 'classic')",
"      assert.equal(r3.json().operationId, 'v3')",
"      assert.equal(r4.json().operationId, 'v4')",
"      assert.equal(rk.json().operationId, 'p17-key')",
"      assert.equal(hash(rc.json()), legacyDigests.get('/runs/classic')![1])",
"      assert.equal(hash(r3.json()), legacyDigests.get(path + 'v3')![1])",
"      assert.equal(hash(r4.json()), legacyDigests.get(path + 'v4')![1])",
"      assert.equal(rk.json().study.generatedAt, '2026-01-02T00:00:00Z')",
"      assert.equal(rc.json().status, 'completed')",
"      assert.equal(r3.json().status, 'completed')",
"      assert.equal(r4.json().status, 'partial')",
"      assert.equal(rk.json().status, 'completed')",
"      await assertNoWrites(t, before)",
"    }",
"    await db.operation.update({ where: { id: 'p17-key' }, data: { resultJson: saved('2026-01-02T00:00:00Z', '0'.repeat(64)) } })",
"    {",
"      const before = await writes()",
"      const corrupt = await get(newApp, path + 'p17-key')",
"      assert.equal(corrupt.statusCode, 409)",
"      assert.deepEqual(corrupt.json(), { error: 'CORRUPT', retryable: false })",
"      await assert.rejects(current.loadStudy('p17-key', access.userId, 'detail'), /comparison_payload_checksum_mismatch/)",
"      await assertNoWrites(t, before)",
"    }",
"    t.diagnostic(JSON.stringify({ windows: 4, newRecords: 3, updates: 2, corrupt: 1, concurrent: 4 }))",
"  })",
]
const P17_TEST = '\n' + P17_LINES.join('\n') + '\n'

export function withChecks(originalSuite) {
  assert.equal(sha(originalSuite), suiteDigest, 'expected the unchanged 074 suite')
  assert(originalSuite.endsWith('  })\n}\n'))
  const extended = withDetailChecks(originalSuite)
  assert(extended.startsWith(originalSuite.slice(0, -2)), 'original 074 timing section must stay byte-identical')
  assert(extended.endsWith('  })\n}\n'))
  return extended.slice(0, -2) + P17_TEST + '}\n'
}
