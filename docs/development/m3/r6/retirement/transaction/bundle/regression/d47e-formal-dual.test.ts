// 第 47 批 D 最后工程包（ui47e）· §1.6 正式双路同账本验收（HTTP 与业务值严格分离）。
// 正式路径（normalServer 注册的 dailyReviewRoutes，prefix=/api/v1/daily-reviews）：
//   支付宝：POST /alipay-one-click/preflight → POST /alipay-one-click/run
//   同花顺：POST /reconcile → POST /run（brokerWorkflow:true）→ 带 singleConfirmation 的 /run
// 与 ui47c 版本的差别（本轮加严）：
//   * 每一段同时记录 HTTP 状态与业务值；断言分别针对两者，不混用；
//   * 同花顺三段 completed 必须按 ID 读回并严格断言 reviewId / operationId / 状态 / 副作用数；
//   * 保留首次原始确认体（含首次 confirmedAt 与 checkHash），跨重启在另一棵树与回到 C 后
//     原样重放，必须复用原答且新增副作用为 0；不得使用新的 confirmedAt 充当同参；
//   * 单改约束必须 409 且零写；不得跨渠道复用原答；
//   * 支付宝保留正式 409 负例：核对真实阻断项、业务零写、历史可用。
// 夹具：仅在首个服务接管写入者之前，按合成账本实际合同补一张 15 分钟内确认的持仓截图。
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { Prisma } from '@prisma/client'
import { db } from './r6switchServer.js'
import { effects } from './r6switchEvidence.js'
import { journey } from './r6journeySwitch.js'

const ROLLBACK = process.env.FAMS_TEST_ROLLBACK === '1'
const OTHER = ROLLBACK ? 'R' : 'N'

function mountOrigin(target: string) {
  const rows = readFileSync('/proc/self/mountinfo', 'utf8').split('\n').map(l => l.split(' '))
  const row = rows.find(r => r[4] === target)
  assert(row, '未找到挂载：' + target)
  assert(row[5].split(',').includes('ro'), target + ' 必须只读')
  return row[3]
}

// —— 副作用计数：与 effects() 同一批表，但给出行数，便于断言「新增 0」 ——
const TABLES = ['User','AnalysisWorkflowProfile','Operation','OperationTask','DailyReviewRun','Advice',
  'AdviceAction','AdviceExecution','GridPlan','GridOrderDraft','GridOrderDraftEvent','Alert','AlertEvent']
function counts() {
  const s = new DatabaseSync(db, { readOnly: true })
  try {
    s.exec('BEGIN')
    const out: Record<string, number> = {}
    for (const table of TABLES) out[table] = Number(s.prepare('SELECT COUNT(*) AS n FROM "' + table + '"').get().n)
    return out
  } finally { s.close() }
}
function delta(before: Record<string, number>, after: Record<string, number>) {
  const out: Record<string, number> = {}
  let total = 0
  for (const table of TABLES) {
    const d = after[table] - before[table]
    if (d !== 0) { out[table] = d; total += d }
  }
  return { perTable: out, total }
}

type Outcome = { path: string; status: number; code: string | null; classification: 'admitted' | 'refused' | 'error' | 'not-mounted' | 'not-found'; body: string; json: any }
type Live = { base: string; tree: string }
const outcomes: Outcome[] = []

async function http(live: Live, method: 'GET' | 'POST', path: string, body?: unknown, routeMounted = true): Promise<Outcome> {
  const res = await fetch(live.base + path, {
    method, redirect: 'error', signal: AbortSignal.timeout(20000),
    headers: { connection: 'close', ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await res.text()
  let json: any = null
  try { json = JSON.parse(text) } catch { json = null }
  const code = json && typeof json === 'object'
    ? (json.code ?? json.error?.code ?? json.reason ?? (typeof json.status === 'string' ? 'status:' + json.status : null))
    : null
  let classification: Outcome['classification']
  if (method === 'POST' && routeMounted && (res.status === 404 || res.status === 405)) classification = 'not-mounted'
  else if (res.status >= 200 && res.status < 300) classification = 'admitted'
  else if (res.status >= 500) classification = 'error'
  else if (method === 'GET' && res.status === 404) classification = 'not-found'
  else classification = 'refused'
  const out: Outcome = { path, status: res.status, code: code === null ? null : String(code), classification, body: text.slice(0, 600), json }
  outcomes.push(out)
  return out
}

const P = '/api/v1/daily-reviews/'
const ZERO = { zeroNewTradesConfirmed: true, zeroOrdinaryOrdersConfirmed: true, zeroConditionalOrdersConfirmed: true }
const HOLD = 'd47e-formal-hold'
const pickId = (o: any) => o?.json?.review?.id ?? o?.json?.reviewId ?? o?.json?.id ?? null
const hash = (s: string) => createHash('sha256').update(s).digest('hex')

async function seedBrokerHoldingsCapture() {
  const { prisma } = await import('../src/db/prisma.js')
  const now = new Date()
  const seed = async (name: string, data: Record<string, any>) => {
    const model = Prisma.dmmf.datamodel.models.find(m => m.name === name)!
    const fields = model.fields.filter(f => f.kind === 'scalar' && (f.isRequired || f.name in data))
    const columns = fields.map(f => '"' + f.name + '"').join(',')
    const values = fields.map(f => data[f.name] ?? (f.type === 'DateTime' ? now : f.type === 'String' || f.type === 'Json' ? '{}' : 0))
    await prisma.$executeRawUnsafe('INSERT INTO "' + name + '" (' + columns + ') VALUES (' + fields.map(() => '?').join(',') + ')', ...values)
  }
  try {
    await seed('ScreenshotCapture', { id: HOLD, userId: 'default', accountSource: 'tonghuashun', status: 'confirmed',
      confirmedAt: now, capturedAt: now, updatedAt: now, sha256: hash(HOLD), documentType: 'broker' })
    const rows: [string, object][] = [
      ['holding', { symbol: '510000', quantity: 500, sellableQuantity: 500, marketValue: 10000 }],
      ['holding', { symbol: '510001', quantity: 100, sellableQuantity: 0, marketValue: 1000 }],
      ['account_summary', { cashBalance: 120000, availableCash: 118195, totalAssets: 500000, stockMarketValue: 11000 }],
    ]
    for (const [rowIndex, [rowType, fields]] of rows.entries()) {
      await seed('ScreenshotCaptureRow', { id: HOLD + '-' + rowIndex, captureId: HOLD, rowIndex, rowType,
        status: 'confirmed', fieldsJson: JSON.stringify(fields), updatedAt: now })
    }
  } finally { await prisma.$disconnect() }
}

// —— 严格读回：HTTP 与业务值分别断言 ——
async function strictReadback(live: Live, id: string) {
  const rr = await http(live, 'GET', P + encodeURIComponent(id) + '?userId=default', undefined, false)
  const business = {
    reviewId: rr.json?.id ?? rr.json?.review?.id ?? null,
    operationId: rr.json?.operationId ?? rr.json?.operation?.id ?? null,
    operationStatus: rr.json?.operation?.status ?? null,
    status: rr.json?.status ?? rr.json?.review?.status ?? null,
    userId: rr.json?.userId ?? null,
  }
  return { http: { status: rr.status, classification: rr.classification }, business }
}

test('§1.6 正式双路同账本：C→' + OTHER + '→C，严格读回、首次原始确认体复用原答与单改约束 409', async t => {
  assert.equal(db, '/work/C/test.db')
  const r = await journey(t, 'd47e-formal-dual', ROLLBACK, seedBrokerHoldingsCapture)
  const origins = { C: mountOrigin('/work/C/backend/dist'), other: mountOrigin('/work/N/backend/dist') }
  assert(origins.C.endsWith('/build.ready'), 'C 侧实际载入层不是候选：' + origins.C)
  if (ROLLBACK) assert(origins.other.endsWith('/rollback/N/backend/dist'), '另一侧实际载入层不是回退：' + origins.other)
  const record: any = { ledger: db, origins, otherTree: OTHER }

  // 首次原始确认体：只在第一次成功确认时生成，之后原样复用（不新建 confirmedAt）
  let firstConfirmation: Record<string, unknown> | null = null
  let firstKey: string | null = null
  let firstId: string | null = null

  async function leg(live: Live, tag: string, full: boolean) {
    const out: any = { tree: live.tree }
    const before = counts()
    const alipayBody = { userId: 'default', idempotencyKey: 'd47e-formal-alipay-' + tag, portfolioChangedSinceLastCapture: false, sessionType: 'manual' }
    if (full) out.alipayPreflight = await http(live, 'POST', P + 'alipay-one-click/preflight', alipayBody)
    const alipayBefore = counts()
    const alipayEffectsBefore = effects()
    out.alipayRun = await http(live, 'POST', P + 'alipay-one-click/run', { ...alipayBody, triggerSource: 'user' })
    out.alipaySideEffects = delta(alipayBefore, counts())
    out.alipayEffects = { before: alipayEffectsBefore, after: effects(), unchanged: alipayEffectsBefore === effects() }
    if (full) {
      // 正式 preflight 的完整业务上下文（HTTP 之外的业务值），用于如实记录真实阻断项与外部条件。
      out.alipayContext = {
        preflightStatus: out.alipayPreflight.json?.status ?? null,
        canRun: out.alipayPreflight.json?.canRun ?? null,
        llm: out.alipayPreflight.json?.llm ?? null,
        currentAdvice: out.alipayPreflight.json?.currentAdvice ?? null,
        currentPortfolio: out.alipayPreflight.json?.currentPortfolio ?? null,
        sourceSnapshot: out.alipayPreflight.json?.sourceSnapshot ?? null,
        warnings: out.alipayPreflight.json?.warnings ?? null,
        runStarted: out.alipayRun.json?.started ?? null,
        runPreflightBlockers: out.alipayRun.json?.preflight?.blockers ?? null,
      }
    }

    const runBody = { userId: 'default', brokerWorkflow: true, sessionType: 'manual', idempotencyKey: 'd47e-formal-ths-' + tag,
      holdingsCaptureId: HOLD, ...ZERO }
    if (full) out.thsReconcile = await http(live, 'POST', P + 'reconcile', { userId: 'default', sessionType: 'manual', holdingsCaptureId: HOLD, ...ZERO })
    out.thsRunFirst = await http(live, 'POST', P + 'run', runBody)
    const checkHash = out.thsRunFirst.json?.preflight?.confirmationRequest?.checkHash
      ?? out.thsRunFirst.json?.nextActions?.[0]?.checkHash ?? null
    out.checkHash = typeof checkHash === 'string' && checkHash ? checkHash : null
    if (out.checkHash) {
      const confirmation = { confirmed: true, acknowledgedDraftOnly: true, confirmedBy: 'default',
        confirmedAt: new Date().toISOString(), checkHash: out.checkHash }
      const confirmedBefore = counts()
      out.thsRunConfirmed = await http(live, 'POST', P + 'run', { ...runBody, confirmation })
      out.thsConfirmedSideEffects = delta(confirmedBefore, counts())
      if (firstConfirmation === null && out.thsRunConfirmed.classification === 'admitted') {
        firstConfirmation = confirmation
        firstKey = runBody.idempotencyKey
      }
    }
    out.thsId = pickId(out.thsRunConfirmed) ?? pickId(out.thsRunFirst)
    out.thsSideEffects = delta(before, counts())
    out.thsEffectsDigestChanged = effects() !== hash(JSON.stringify(before))

    if (out.thsId) {
      const attempts: any[] = []
      let settled: string | null = null
      for (let i = 0; i < 30; i++) {
        const rr = await http(live, 'GET', P + encodeURIComponent(out.thsId) + '?userId=default', undefined, false)
        const st = rr.json?.status ?? null
        attempts.push({ i, status: st })
        if (st && !['queued', 'running'].includes(st)) { settled = st; break }
        await new Promise(resolve => setTimeout(resolve, 2000))
      }
      out.settle = { attempts: attempts.slice(-4), settled }
      out.readback = await strictReadback(live, out.thsId)
    }
    for (const k of ['alipayPreflight', 'alipayRun', 'thsReconcile', 'thsRunFirst', 'thsRunConfirmed']) {
      if (out[k]) {
        out[k] = {
          http: { status: out[k].status, classification: out[k].classification },
          business: {
            code: out[k].code,
            id: pickId(out[k]),
            operationId: out[k].json?.operationId ?? out[k].json?.operation?.id ?? null,
            blockers: out[k].json?.blockers ?? out[k].json?.preflight?.blockers ?? null,
            readiness: out[k].json?.readiness ?? out[k].json?.preflight?.readiness ?? null,
            reused: out[k].json?.reused ?? null,
          },
        }
      }
    }
    return out
  }

  // —— 第一段：C ——
  const c1 = await r.boot('C')
  record.legC = await leg(c1, 'c', true)
  firstId = record.legC.thsId
  t.diagnostic('D47E_FORMAL_LEGC ' + JSON.stringify(record.legC))
  await r.stop()

  // —— 第二段：另一棵树（R 回退层或原始 N）——
  const n1 = await r.boot('N')
  record.readbackOnOther = []
  if (firstId) record.readbackOnOther.push(await strictReadback(n1, firstId))
  // 首次原始确认体在另一棵树上原样重放：必须复用原答且新增副作用为 0（跨树同输入业务差分）
  record.originalReplayOnOther = null
  if (firstConfirmation && firstKey && firstId) {
    const before = counts()
    const replay = await http(n1, 'POST', P + 'run', { userId: 'default', brokerWorkflow: true, sessionType: 'manual',
      idempotencyKey: firstKey, holdingsCaptureId: HOLD, ...ZERO, confirmation: firstConfirmation })
    record.originalReplayOnOther = {
      tree: OTHER,
      http: { status: replay.status, classification: replay.classification },
      business: { id: pickId(replay), operationId: replay.json?.operationId ?? replay.json?.operation?.id ?? null,
        reused: replay.json?.reused ?? null, code: replay.code, message: replay.json?.message ?? null },
      sideEffects: delta(before, counts()),
      expectedId: firstId,
      usedOriginalConfirmedAt: (firstConfirmation as any).confirmedAt,
    }
  }
  record.legOther = await leg(n1, 'o', false)
  await r.stop()

  // —— 第三段：回到 C ——
  const c2 = await r.boot('C')
  record.legBack = await leg(c2, 'b', false)
  const allIds = [...new Set([record.legC.thsId, record.legOther.thsId, record.legBack.thsId].filter((x: unknown) => typeof x === 'string'))] as string[]
  record.readbackBackOnC = []
  for (const id of allIds) record.readbackBackOnC.push(await strictReadback(c2, id))

  // —— 首次原始确认体原样重放：必须复用原答且新增副作用为 0 ——
  record.originalReplay = null
  if (firstConfirmation && firstKey && firstId) {
    const before = counts()
    const replay = await http(c2, 'POST', P + 'run', { userId: 'default', brokerWorkflow: true, sessionType: 'manual',
      idempotencyKey: firstKey, holdingsCaptureId: HOLD, ...ZERO, confirmation: firstConfirmation })
    record.originalReplay = {
      http: { status: replay.status, classification: replay.classification },
      business: { id: pickId(replay), operationId: replay.json?.operationId ?? replay.json?.operation?.id ?? null,
        reused: replay.json?.reused ?? null, code: replay.code },
      sideEffects: delta(before, counts()),
      expectedId: firstId,
      usedOriginalConfirmedAt: (firstConfirmation as any).confirmedAt,
    }
  }

  // —— 单改约束：同一幂等键只改一个约束，必须 409 且零写 ——
  // 正式路径（brokerWorkflow:true → volatilityWorkflowService.run）的请求摘要由
  // dailyReviewService.startReview 的 inputJson 决定；而单次确认 checkHash 的 bundle 覆盖
  // userId / sessionType / 四个截图角色 / 三个零确认标志，所以这些字段的任何单改都会先被
  // 确认闸门拦下（check_hash_mismatch，HTTP 200 confirmation_required），根本到不了幂等比对。
  // 真正能到达幂等比对、且只改一个字段的请求只有确认体里的 confirmedBy / confirmedAt；
  // 本轮取 confirmedBy（确认人身份约束），不使用新的 confirmedAt。
  record.singleConstraint = null
  if (firstConfirmation && firstKey) {
    const before = counts()
    const changedConfirmation = { ...(firstConfirmation as Record<string, unknown>), confirmedBy: 'd47e-second-operator' }
    const changed = await http(c2, 'POST', P + 'run', { userId: 'default', brokerWorkflow: true, sessionType: 'manual',
      idempotencyKey: firstKey, holdingsCaptureId: HOLD, ...ZERO, confirmation: changedConfirmation })
    record.singleConstraint = {
      changed: 'confirmation.confirmedBy: default → d47e-second-operator（其余字段与首次原始确认体逐字相同）',
      http: { status: changed.status, classification: changed.classification },
      business: { code: changed.code, message: changed.json?.message ?? null, id: pickId(changed), reused: changed.json?.reused ?? null },
      sideEffects: delta(before, counts()),
    }
  }

  // —— 单改约束（时刻）：同一幂等键只改确认时刻，必须 409 且零写 ——
  record.singleConstraintMoment = null
  if (firstConfirmation && firstKey) {
    const before = counts()
    const effectsBefore = effects()
    const changedConfirmation = { ...(firstConfirmation as Record<string, unknown>),
      confirmedAt: new Date(Date.parse(String((firstConfirmation as any).confirmedAt)) + 60000).toISOString() }
    const changed = await http(c2, 'POST', P + 'run', { userId: 'default', brokerWorkflow: true, sessionType: 'manual',
      idempotencyKey: firstKey, holdingsCaptureId: HOLD, ...ZERO, confirmation: changedConfirmation })
    record.singleConstraintMoment = {
      changed: 'confirmation.confirmedAt: 首次原始时刻 → +60s（其余字段与首次原始确认体逐字相同）',
      http: { status: changed.status, classification: changed.classification },
      business: { code: changed.code, message: changed.json?.message ?? null, id: pickId(changed), reused: changed.json?.reused ?? null },
      sideEffects: delta(before, counts()),
      effectsUnchanged: effectsBefore === effects(),
    }
  }

  // —— 对照探针：证明「闸门先于幂等比对」与「正式路径不读 requireLlmSuccess」——
  record.gateProbe = null
  record.droppedFieldProbe = null
  if (firstConfirmation && firstKey) {
    const gateBefore = counts()
    const gated = await http(c2, 'POST', P + 'run', { userId: 'default', brokerWorkflow: true, sessionType: 'manual',
      idempotencyKey: firstKey, holdingsCaptureId: HOLD, ...ZERO, zeroNewTradesConfirmed: false, confirmation: firstConfirmation })
    record.gateProbe = {
      changed: 'zeroNewTradesConfirmed: true → false（其余字段与首次原始确认体逐字相同）',
      http: { status: gated.status, classification: gated.classification },
      business: { kind: gated.json?.kind ?? null, confirmationError: gated.json?.confirmationError ?? null,
        id: pickId(gated), reused: gated.json?.reused ?? null },
      sideEffects: delta(gateBefore, counts()),
    }
    const droppedBefore = counts()
    const dropped = await http(c2, 'POST', P + 'run', { userId: 'default', brokerWorkflow: true, sessionType: 'manual',
      idempotencyKey: firstKey, holdingsCaptureId: HOLD, ...ZERO, requireLlmSuccess: true, confirmation: firstConfirmation })
    record.droppedFieldProbe = {
      changed: 'requireLlmSuccess: 缺省 → true（routes/dailyReview.ts 的 brokerWorkflow 分支不读取该字段）',
      http: { status: dropped.status, classification: dropped.classification },
      business: { id: pickId(dropped), reused: dropped.json?.reused ?? null },
      sideEffects: delta(droppedBefore, counts()),
    }
  }

  // —— 不得跨渠道复用原答：同花顺幂等键走支付宝路由 ——
  record.crossChannel = null
  if (firstKey) {
    const before = counts()
    const cross = await http(c2, 'POST', P + 'alipay-one-click/run', { userId: 'default', idempotencyKey: firstKey,
      portfolioChangedSinceLastCapture: false, sessionType: 'manual', triggerSource: 'user' })
    record.crossChannel = {
      http: { status: cross.status, classification: cross.classification },
      business: { id: pickId(cross), code: cross.code },
      returnedThsId: pickId(cross) === firstId,
      sideEffects: delta(before, counts()),
    }
  }

  // —— 支付宝：历史可用（正式拒绝不得破坏既有读回） ——
  record.historyAfterRefusal = []
  for (const id of allIds) record.historyAfterRefusal.push(await strictReadback(c2, id))
  await r.stop()

  record.summary = {
    notMounted: outcomes.filter(o => o.classification === 'not-mounted').map(o => o.path + ' ' + o.status),
    thsIds: { onC: record.legC.thsId, onOther: record.legOther.thsId, onBack: record.legBack.thsId, all: allIds },
    alipayFormal: record.legC.alipayRun,
    thsFormal: record.legC.thsRunConfirmed ?? record.legC.thsRunFirst,
  }
  t.diagnostic('D47E_FORMAL ' + JSON.stringify(record))

  // —— 断言 ——
  assert.deepEqual(record.summary.notMounted, [], '正式路由未挂载：' + JSON.stringify(record.summary.notMounted))

  // 1) 同花顺三段都必须产生真实业务 ID 并 completed；严格读回 reviewId / operationId / 状态
  for (const [name, leg] of [['legC', record.legC], ['legOther', record.legOther], ['legBack', record.legBack]]) {
    assert(leg.thsId, name + ' 同花顺正式路径未产生业务 ID：' + JSON.stringify(leg.thsRunConfirmed ?? leg.thsRunFirst))
    assert.equal(leg.readback.http.status, 200, name + ' 按 ID 读回 HTTP 失败')
    assert.equal(leg.readback.business.reviewId, leg.thsId, name + ' 读回 reviewId 与请求 ID 不一致')
    assert(leg.readback.business.operationId, name + ' 读回缺少 operationId')
    assert.equal(leg.readback.business.status, 'completed', name + ' 读回状态不是 completed：' + JSON.stringify(leg.readback.business))
    assert.equal(leg.readback.business.operationStatus, 'completed', name + ' 读回 operation 状态不是 completed')
    assert.equal(leg.readback.business.userId, 'default', name + ' 读回 userId 不符')
    assert(leg.thsSideEffects.total > 0, name + ' 新业务 ID 必须伴随真实副作用')
    assert(leg.thsSideEffects.perTable.DailyReviewRun === 1, name + ' 每次新业务 ID 必须恰好新增一条 DailyReviewRun：' + JSON.stringify(leg.thsSideEffects))
  }
  // 2) 另一棵树与回 C 后按 ID 读回都必须 HTTP 200 且业务值不变
  for (const item of record.readbackOnOther) {
    assert.equal(item.http.status, 200, '另一棵树按 ID 读回失败')
    assert.equal(item.business.status, 'completed')
  }
  for (const item of record.readbackBackOnC) {
    assert.equal(item.http.status, 200, '回 C 后按 ID 读回失败')
    assert.equal(item.business.status, 'completed')
  }
  // 3) 首次原始确认体重放：复用原答、新增 0（回到 C 与另一棵树各一次）
  assert(record.originalReplay, '未取得首次原始确认体，无法验证原样重放')
  assert.equal(record.originalReplay.business.id, record.originalReplay.expectedId, '原样重放未复用原答：' + JSON.stringify(record.originalReplay))
  assert.equal(record.originalReplay.sideEffects.total, 0, '原样重放产生了新增副作用：' + JSON.stringify(record.originalReplay.sideEffects))
  assert(record.originalReplayOnOther, '未在另一棵树上重放首次原始确认体')
  assert.equal(record.originalReplayOnOther.business.id, record.originalReplayOnOther.expectedId,
    '另一棵树未复用原答（跨树同输入业务差分）：' + JSON.stringify(record.originalReplayOnOther))
  assert.equal(record.originalReplayOnOther.business.reused, true, '另一棵树重放未标记 reused：' + JSON.stringify(record.originalReplayOnOther))
  assert.equal(record.originalReplayOnOther.sideEffects.total, 0, '另一棵树重放产生了新增副作用：' + JSON.stringify(record.originalReplayOnOther.sideEffects))
  // 4) 单改约束必须 409 且零写
  assert(record.singleConstraint, '未执行单改约束验证')
  assert.equal(record.singleConstraint.http.status, 409, '单改约束未返回 409：' + JSON.stringify(record.singleConstraint))
  assert.equal(record.singleConstraint.sideEffects.total, 0, '单改约束产生了新增副作用')
  assert.equal(record.singleConstraint.business.id, null, '单改约束不得返回业务 ID')
  assert.equal(record.singleConstraint.business.code, 'CONFLICT', '单改约束业务码不是 CONFLICT：' + JSON.stringify(record.singleConstraint.business))
  assert(record.singleConstraintMoment, '未执行确认时刻单改验证')
  assert.equal(record.singleConstraintMoment.http.status, 409, '确认时刻单改未返回 409：' + JSON.stringify(record.singleConstraintMoment))
  assert.equal(record.singleConstraintMoment.sideEffects.total, 0, '确认时刻单改产生了新增副作用')
  assert.equal(record.singleConstraintMoment.business.id, null, '确认时刻单改不得返回业务 ID')
  assert.equal(record.singleConstraintMoment.effectsUnchanged, true, '确认时刻单改改变了业务状态摘要')
  // 4b) 对照探针：闸门先于幂等比对；正式路径不读 requireLlmSuccess，故该字段不参与摘要
  assert(record.gateProbe && record.droppedFieldProbe, '未执行对照探针')
  assert.equal(record.gateProbe.business.confirmationError, 'check_hash_mismatch',
    '零确认标志单改未被确认闸门拦下：' + JSON.stringify(record.gateProbe))
  assert.equal(record.gateProbe.business.id, null, '闸门探针不得产生业务 ID')
  assert.equal(record.gateProbe.sideEffects.total, 0, '闸门探针产生了新增副作用')
  assert.equal(record.droppedFieldProbe.business.id, record.originalReplay.expectedId,
    'requireLlmSuccess 不参与正式路径摘要，却改变了原答复用：' + JSON.stringify(record.droppedFieldProbe))
  assert.equal(record.droppedFieldProbe.business.reused, true, 'requireLlmSuccess 探针未复用原答')
  assert.equal(record.droppedFieldProbe.sideEffects.total, 0, 'requireLlmSuccess 探针产生了新增副作用')
  // 5) 不得跨渠道复用原答
  assert(record.crossChannel, '未执行跨渠道验证')
  assert.equal(record.crossChannel.returnedThsId, false, '跨渠道返回了同花顺原答')
  assert.equal(record.crossChannel.sideEffects.total, 0, '跨渠道产生了新增副作用')
  // 6) 支付宝：保留正式拒绝，真实阻断项、业务零写、历史可用
  const alipay = record.legC.alipayRun
  if (!pickId({ json: alipay.business })) {
    assert.notEqual(alipay.http.classification, 'admitted', '支付宝既无业务 ID 又被记为 admitted')
    assert.equal(alipay.http.status, 409, '支付宝正式拒绝应为 409：' + JSON.stringify(alipay))
    assert(Array.isArray(alipay.business.blockers) && alipay.business.blockers.length > 0,
      '支付宝正式拒绝必须带真实阻断项：' + JSON.stringify(alipay.business))
    assert.equal(record.legC.alipaySideEffects.total, 0, '支付宝正式拒绝不得产生业务写入：' + JSON.stringify(record.legC.alipaySideEffects))
    assert.equal(record.legC.alipayEffects.unchanged, true, '支付宝正式拒绝前后的业务状态摘要发生变化')
    // 真实阻断项的业务上下文：严格 LLM 在本隔离账本内不可用，当期建议消费者未接线。
    const ctx = record.legC.alipayContext
    assert(ctx, '未取得支付宝正式 preflight 上下文')
    assert.equal(ctx.preflightStatus, 'blocked', '支付宝 preflight 状态不是 blocked：' + JSON.stringify(ctx))
    assert.equal(ctx.canRun, false, '支付宝 preflight canRun 必须为 false')
    assert.equal(ctx.runStarted, false, '支付宝正式拒绝时 started 必须为 false')
    assert.equal(ctx.llm?.enabled, false, '本隔离账本内严格 LLM 必须不可用（不得伪造供应商）：' + JSON.stringify(ctx.llm))
    assert.equal(ctx.llm?.failureCode, 'llm_not_configured_or_disabled', 'LLM 就绪失败码不符：' + JSON.stringify(ctx.llm))
    assert.equal(ctx.currentAdvice?.status, 'blocked_external', '当期建议状态不符：' + JSON.stringify(ctx.currentAdvice))
  }
  // 6b) 同一输入在 C / 另一棵树 / 回 C 三段上的支付宝业务差分：拒绝口径、阻断项与零写必须一致
  for (const [name, leg] of [['legC', record.legC], ['legOther', record.legOther], ['legBack', record.legBack]] as const) {
    const run = (leg as any).alipayRun
    if (!pickId({ json: run.business })) {
      assert.equal(run.http.status, 409, name + ' 支付宝正式拒绝应为 409：' + JSON.stringify(run))
      assert.deepEqual(run.business.blockers, record.legC.alipayRun.business.blockers,
        name + ' 支付宝真实阻断项与 C 段不一致：' + JSON.stringify(run.business))
      assert.equal((leg as any).alipaySideEffects.total, 0, name + ' 支付宝正式拒绝产生了业务写入')
    }
  }
  for (const item of record.historyAfterRefusal) {
    assert.equal(item.http.status, 200, '支付宝拒绝后历史不可用')
    assert.equal(item.business.status, 'completed', '支付宝拒绝后历史状态被破坏')
  }
})
