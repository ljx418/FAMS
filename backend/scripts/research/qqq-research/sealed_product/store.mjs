import { readFileSync, lstatSync, realpathSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { createHash } from 'node:crypto'
import { gunzipSync } from 'node:zlib'

export const RESULT_HASH = '57c6088cca373e8acf4f170c5015c59d4f3185ef3d0c8c15814e2605133fc50e'
export const PUBLICATION_HASH = '7461431e14889cff92fd3d5d458c5a76df844dd3874e9064a97d4b5fa604d3a3'
export const hash = bytes => createHash('sha256').update(bytes).digest('hex')
export const unpack = raw => JSON.parse(gunzipSync(raw, { maxOutputLength: 32 * 1024 * 1024 }))
export class Fault extends Error { constructor(status, code) { super(code); this.status = status } }
export function regular(root, relative) {
  if (!/^[A-Za-z0-9_.\/-]+$/.test(relative) || relative.split('/').some(x => !x || x === '.' || x === '..') || relative.startsWith('/')) throw new Fault(400, 'INVALID_PATH')
  const base = resolve(root)
  let path = base
  if (lstatSync(base).isSymbolicLink() || realpathSync(base) !== base) throw new Fault(503, 'UNSAFE_ROOT')
  for (const part of relative.split('/')) {
    path = join(path, part)
    if (lstatSync(path).isSymbolicLink()) throw new Fault(503, 'SYMLINK_REJECTED')
  }
  const stat = lstatSync(path)
  if (!stat.isFile() || stat.size > 64 * 1024 * 1024) throw new Fault(503, 'FILE_LIMIT')
  return readFileSync(path)
}
export class Store {
  constructor(root) {
    this.root = resolve(root)
    const raw = regular(this.root, 'manifest.json')
    if (hash(raw) !== RESULT_HASH) throw new Fault(503, 'MANIFEST_IDENTITY_MISMATCH')
    this.assertIdentity()
    this.manifest = JSON.parse(raw)
    this.file = this.file.bind(this)
  }
  assertIdentity() {
    if (hash(regular(this.root, 'manifest.json')) !== RESULT_HASH) throw new Fault(503,'MANIFEST_IDENTITY_MISMATCH')
    if (hash(regular(this.root, 'publication-source-manifest.json')) !== PUBLICATION_HASH) throw new Fault(503,'PUBLICATION_IDENTITY_MISMATCH')
  }
  file(name) {
    // Re-pin the manifest; immutable accepted identity cannot be replaced by a self-signed package.
    this.assertIdentity()
    const expected = this.manifest.files[name]
    if (!expected) throw new Fault(404, 'NOT_A_FORMAL_RESULT')
    const raw = regular(this.root, name)
    if (raw.length !== expected.bytes || hash(raw) !== expected.sha256) throw new Fault(503, 'RESULT_IDENTITY_MISMATCH')
    return raw
  }
  json(name) { return JSON.parse(this.file(name)) }
  rows(name) { return this.file(name).toString('utf8').trim().split('\n').filter(Boolean).map(x => JSON.parse(x)) }
  account(id) {
    if (!/^[a-f0-9]{64}$/.test(id)) throw new Fault(400, 'INVALID_ACCOUNT_ID')
    const record = unpack(this.file(`accounts/${id}.json.gz`))
    return { economicKey: record.economicKey, plan: record.plan, account: record.account, proof: record.proof,
      inputIdentity: { RReceiptSHA256: record.data.RReceiptSHA256, paymentModel: record.data.paymentModel, provenance: record.data.provenance },
      fileIdentity: this.manifest.files[`accounts/${id}.json.gz`] }
  }
}

const FILTERS = {
  chain: ['A', 'B'], paymentModel: ['P0', 'P1', 'P2', 'P3'], months: ['12', '24', '36'],
  status: ['COMPLETE', 'NO_TRADE', 'BLOCKED', 'CENSORED', 'COMMON_COMPLETE', 'BLOCKED_PAIRED_INPUT'],
  config: ['Q0','Q1','Q2','Q3','S0','S1','S2','CASH','STATIC_0256892_BH','STATIC_0256892_M','STATIC_050_M','STATIC_090_M','SPY_BH'],
}
export function filtered(rows, search, kind) {
  const allowed = new Set(['chain','paymentModel','months','status','config','candidate','benchmark','start','offset','limit'])
  for (const [key, value] of search) {
    if (!allowed.has(key) || search.getAll(key).length !== 1) throw new Fault(400, 'INVALID_QUERY')
    const domain = FILTERS[key] || (['candidate','benchmark'].includes(key) ? FILTERS.config : null)
    if (domain && !domain.includes(value)) throw new Fault(400, 'INVALID_FILTER')
    if (key === 'start') {
      const parsed=new Date(value+'T00:00:00Z')
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0,10)!==value) throw new Fault(400,'INVALID_DATE')
    }
  }
  for (const field of ['offset', 'limit']) {
    if (search.has(field) && !/^(0|[1-9][0-9]{0,6})$/.test(search.get(field))) throw new Fault(400, 'INVALID_PAGE')
  }
  const offset = Number(search.get('offset') || 0), limit = Number(search.get('limit') || 50)
  if (limit < 1 || limit > 200) throw new Fault(400, 'PAGE_LIMIT')
  const selected = rows.filter(row => [...search].every(([k,v]) => ['offset','limit'].includes(k) || String(row[k]) === v))
  return { kind, total: selected.length, offset, limit, items: selected.slice(offset, offset + limit) }
}

export const RULES = {
 Q0:'QQQ全仓买入持有；预定期限收盘退出。',
 Q1:'月末close>SMA200目标100%，否则0%；包含当日，次一session开盘执行。',
 Q2:'月末close>1.01×SMA200进入，<0.99×SMA200退出，中间保持；初始现金。',
 Q3:'Q1趋势过滤，正趋势目标min(1,15%/vol20)；20日样本波动年化，每月末再平衡。',
 S0:'回撤30%至70%每5个百分点买初始资本10%；低点反弹每20%卖剩余15%；收复H终止。缺1999合法H前史，未执行。',
 S1:'沿S0状态规则；15/20/25%回撤各买5%，30/35/40%各买10%，45%买5%。缺1999合法H前史，未执行。',
 S2:'回撤10/20%买初始资本16.1304/9.5588%；成本上涨20%卖60%，35%清仓，首次止盈取消余档。缺1999合法H前史，未执行。',
 CASH:'零息现金对照；不作实时现金收益估计。',
 STATIC_0256892_BH:'初始25.6892%买入后持有，不再平衡。',
 STATIC_0256892_M:'25.6892%股票目标，每月末再平衡。',
 STATIC_050_M:'50%股票目标，每月末再平衡；趋势臂统一资格静态对照。',
 STATIC_090_M:'90%股票目标，每月末再平衡。',
 SPY_BH:'SPY全仓买入持有；预定期限收盘退出。',
}

export function api(store, pathname, query) {
  store.assertIdentity()
  if (!['/tasks','/comparisons','/canonical','/payment-controls'].includes(pathname) && query.size) throw new Fault(400,'INVALID_QUERY')
  if (pathname === '/identity') return { resultManifestSHA256: RESULT_HASH, publicationManifestSHA256: PUBLICATION_HASH, mode: 'SEALED_ONLY_HISTORICAL_CONDITIONAL', formalFAccepted: false, QQQ1Accepted: false, QQQ2Accepted: false }
  if (pathname === '/summary') return store.json('summary.json')
  if (pathname === '/profiles') return { definitions: store.json('profiles.json'), rules: RULES, ruleContract: '09_SCHEME_C_RESEARCH_CONTRACT.md', researchContractSHA256: store.manifest.contractSHA256 }
  if (pathname === '/tasks') return filtered(store.rows('task-index.jsonl'), query, 'tasks')
  if (pathname === '/comparisons') return filtered(store.rows('comparison-index.jsonl'), query, 'comparisons')
  if (pathname === '/canonical') return filtered(store.rows('canonical-index.jsonl'), query, 'canonical')
  if (pathname === '/payment-controls') return filtered(store.rows('payment-controls.jsonl'), query, 'payment-controls')
  if (pathname.startsWith('/account/')) return store.account(pathname.slice('/account/'.length))
  if (pathname.startsWith('/comparison/')) {
    const id=pathname.slice('/comparison/'.length)
    if(!/^[a-f0-9]{64}$/.test(id))throw new Fault(400,'INVALID_COMPARISON_ID')
    return unpack(store.file(`comparisons/${id}.json.gz`))
  }
  if (pathname === '/evidence') return { identity: api(store, '/identity', query), researchContractSHA256: store.manifest.contractSHA256, inputIdentities: store.manifest.inputIdentities, files: store.manifest.files, qualification: 'INCONCLUSIVE_FULL_FAMILY_NOT_FORMAL_F_QQQ1_QQQ2', productionDeployed: false }
  throw new Fault(404, 'UNKNOWN_ROUTE')
}
