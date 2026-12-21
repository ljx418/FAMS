// The non-executing transition analysis and its history reader share real product code.
// Only the isolated database receives synthetic inputs. No advice grants or order routes.
import assert from 'node:assert/strict'
import test from 'node:test'
import { createHash, randomUUID } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import Fastify from 'fastify'
import { Prisma } from '@prisma/client'
import { prisma } from './r6positionDb.js'
import { portfolioAllocationPlanService as plans } from '../src/services/allocation/portfolioAllocationPlanService.js'
import {
  ALIPAY_CONSERVATIVE_TRANSITION_POLICY as policy,
  ALIPAY_TARGET_INSTRUMENT_PLAN as instruments,
  ALIPAY_TARGET_TRANSITION_SCHEDULE as schedule,
} from '../src/services/allocation/alipayAllocationStrategy.js'
import { positionRoutes } from '../src/routes/position.js'
import { readWorkflow } from '../src/workflow/registry.js'

const userId = 'default'
const sha = (value: string | Buffer) => createHash('sha256').update(value).digest('hex')
const shanghaiDay = (at: Date) => new Date(at.getTime() + 28800000).toISOString().slice(0, 10)

// 缺表按 Prisma.dmmf 补建，与 r6positionDb 的建表口径一致；不建 PortfolioExecutionBatch，
// 使执行事实对账走真实的 no_execution_facts 分支。
async function ensureTable(model: string) {
  const present = await prisma.$queryRawUnsafe<Array<{ name: string }>>(
    'SELECT name FROM sqlite_master WHERE type=' + "'table'" + ' AND name=?', model)
  if (present.length) return
  const meta = Prisma.dmmf.datamodel.models.find(row => row.name === model)
  assert.ok(meta, 'MODEL_NOT_IN_DMMF:' + model)
  const types: Record<string, string> = { DateTime: 'DATETIME', Boolean: 'BOOLEAN', Int: 'INTEGER', Float: 'REAL' }
  const columns = meta.fields.filter(row => row.kind === 'scalar').map(row => {
    const d = row.default
    const fallback = typeof d === 'object' && d && 'name' in d ? (d.name === 'now' ? 'CURRENT_TIMESTAMP' : null)
      : typeof d === 'string' ? "'" + d.replaceAll("'", "''") + "'"
      : typeof d === 'number' || typeof d === 'boolean' ? Number(d) : null
    return '"' + row.name + '" ' + (types[row.type] ?? 'TEXT') + (row.isId ? ' PRIMARY KEY' : '')
      + (fallback === null ? '' : ' DEFAULT ' + fallback)
  })
  await prisma.$executeRawUnsafe('CREATE TABLE "' + (meta.dbName ?? meta.name) + '" (' + columns.join(',') + ')')
}

test('支付宝既有过渡分析：真实注入生成非交易复盘，历史读器只读回冻结结论，重入复用且错误输入不新增', async t => {
  await ensureTable('ExternalFundLedgerEntry')
  await prisma.$executeRawUnsafe('CREATE UNIQUE INDEX "Operation_type_idempotencyKey_key" ON "Operation" ("type", "idempotencyKey")')
  const app = Fastify()
  t.after(async () => { await app.close(); await prisma.$disconnect() })
  await app.register(positionRoutes, { prefix: '/api/v1/positions' })
  const post = (payload: unknown) => app.inject({
    method: 'POST', remoteAddress: '127.0.0.1',
    url: '/api/v1/positions/allocation-plan/default/review', payload,
  })

  // 上海实际日期：截图必须在当日且不晚于当前，暴露在截图与当前之间，流水在策略起点与截图之间。
  const now = new Date()
  const today = shanghaiDay(now)
  const dayStart = Date.parse(today + 'T00:00:00+08:00')
  const capturedAt = new Date(Math.max(dayStart + 1000, now.getTime() - 1800000))
  const exposureAsOf = new Date(Math.min(now.getTime(), Math.max(capturedAt.getTime() + 1000, now.getTime() - 900000)))
  const from = new Date(policy.controls.lastKnownRiskBucketIncreaseDate.gold + 'T00:00:00+08:00')
  const executedAt = new Date(Math.min(capturedAt.getTime(), Math.max(from.getTime() + 60000, capturedAt.getTime() - 86400000)))
  assert.ok(capturedAt <= now && shanghaiDay(capturedAt) === today, 'CAPTURE_DAY_MISMATCH')
  assert.ok(exposureAsOf >= capturedAt && exposureAsOf <= now, 'EXPOSURE_WINDOW_INVALID')
  assert.ok(executedAt >= from && executedAt <= capturedAt, 'LEDGER_WINDOW_INVALID:' + from.toISOString())

  // 确认的持仓截图与流水截图；流水只放一笔已结算卖出，净到账日由请求收据给出。
  const portfolioId = randomUUID()
  const ledgerId = randomUUID()
  const portfolioSha = sha('synthetic-portfolio-capture')
  const ledgerSha = sha('synthetic-ledger-capture')
  const assetId = randomUUID()
  const holdingRowId = randomUUID()
  const tradeRowId = randomUUID()
  const tradeKey = ledgerSha + ':0:trade'
  const symbol = '002611'
  assert.equal(instruments.find(i => i.symbol === symbol)?.bucket, 'gold')
  await prisma.asset.create({ data: { id: assetId, symbol, name: '合成基金', type: 'fund', currency: 'CNY', exchange: 'CN' } })
  await prisma.screenshotCapture.create({ data: {
    id: portfolioId, userId, accountSource: 'alipay', documentType: 'fund_portfolio', mimeType: 'image/png',
    storagePath: '/work/C/synthetic-portfolio.png', sha256: portfolioSha, sizeBytes: 1024,
    capturedAt, status: 'confirmed', confirmedAt: capturedAt, confirmedBy: 'synthetic-test-only',
  } })
  await prisma.screenshotCaptureRow.create({ data: {
    id: holdingRowId, captureId: portfolioId, assetId, rowType: 'holding', rowIndex: 0, status: 'confirmed',
    fieldsJson: JSON.stringify({ symbol }), importKey: 'holding:0', confirmedAt: capturedAt,
  } })
  await prisma.screenshotCapture.create({ data: {
    id: ledgerId, userId, accountSource: 'alipay', documentType: 'fund_transaction', mimeType: 'image/png',
    storagePath: '/work/C/synthetic-ledger.png', sha256: ledgerSha, sizeBytes: 1024,
    capturedAt, status: 'confirmed', confirmedAt: capturedAt, confirmedBy: 'synthetic-test-only',
  } })
  const tradeFields = {
    symbol, accountId: 'alipay', transactionBasis: 'fund_notional', entryType: 'sell', status: 'confirmed',
    amount: 495, shares: 250, executedAt: executedAt.toISOString(),
  }
  await prisma.screenshotCaptureRow.create({ data: {
    id: tradeRowId, captureId: ledgerId, assetId, rowType: 'trade', rowIndex: 0, status: 'confirmed',
    fieldsJson: JSON.stringify(tradeFields), importKey: tradeKey, confirmedAt: capturedAt,
  } })
  await prisma.externalFundLedgerEntry.create({ data: {
    id: randomUUID(), userId, accountId: 'alipay', assetId, sourceCaptureRowId: tradeRowId,
    sourceImportKey: tradeKey, entryType: 'sell', amount: 495, shares: 250, status: 'confirmed', executedAt,
  } })

  // 目标策略版本：真实 transitionPolicy / transitionSchedule 与 10/30/30/30。
  const targetConfig = {
    schemaVersion: 'fams.portfolio-strategy-config.v1',
    role: 'target_policy',
    accountScope: 'alipay_investment_account',
    outsideCashIncluded: false,
    weights: { cash: 10, gold: 30, bond: 30, equity: 30 },
    accountTotal: 10000,
    asOf: exposureAsOf.toISOString(),
    sourceRef: 'synthetic-target-policy',
    sourceHash: sha('synthetic-target-policy'),
    rebalance: {
      reviewFrequency: 'weekly_last_common_trading_day',
      driftThresholdPercentagePoints: 3,
      comparison: 'strictly_greater_than',
      executionTiming: 'next_common_trading_day_close',
    },
    instrumentSlices: instruments,
    transitionSchedule: schedule,
    transitionPolicy: policy,
    sourceOperationId: 'synthetic-target-operation',
  }
  await prisma.managedStrategyConfigVersion.create({ data: {
    id: randomUUID(), userId, strategyKey: 'defensive_permanent_portfolio', version: 1, status: 'active',
    schemaVersion: targetConfig.schemaVersion, configJson: JSON.stringify(targetConfig),
    configHash: sha(JSON.stringify(targetConfig)), reason: 'synthetic-test-only',
    createdBy: 'synthetic-test-only', activatedBy: 'synthetic-test-only', activatedAt: now,
  } })

  // 就绪暴露：桶金额合计等于账户总额，区间自洽，且带 ratioPct 供建议构建读取。
  const accountTotal = 10000
  const bucketAmounts = { cash: 3000, gold: 1000, bond: 4000, equity: 2000 }
  const effectiveExposure = Object.fromEntries(Object.entries(bucketAmounts).map(([key, amount]) => [key, {
    amount, lowerAmount: amount, upperAmount: amount, ratioPct: amount * 100 / accountTotal,
  }]))
  const exposureId = randomUUID()
  const exposureMaterial = {
    positionSnapshotRef: 'screenshot-capture:' + portfolioId,
    accountTotal,
    policyHash: sha('synthetic-exposure-policy'),
    effectiveExposureJson: JSON.stringify(effectiveExposure),
    positionContributionsJson: '[]',
    fundExposureInputsJson: '{}',
    dataQualityJson: '{"status":"ready"}',
  }
  await prisma.portfolioExposureSnapshot.create({ data: {
    id: exposureId, userId, operationId: null, positionSnapshotRef: exposureMaterial.positionSnapshotRef,
    accountTotal, positionMarketValueTotal: 7000, unreconciledAccountValue: 0,
    calculationMode: 'economic_exposure_lookthrough', policyVersion: 'synthetic-v1',
    policyHash: exposureMaterial.policyHash, asOf: exposureAsOf,
    directAllocationJson: '{}', effectiveExposureJson: exposureMaterial.effectiveExposureJson,
    positionContributionsJson: exposureMaterial.positionContributionsJson,
    fundExposureInputsJson: exposureMaterial.fundExposureInputsJson,
    dataQualityJson: exposureMaterial.dataQualityJson, blockerCodesJson: '[]', warningCodesJson: '[]',
    inputHash: 'sha256:' + sha(JSON.stringify(exposureMaterial)),
    schemaVersion: 'fams.portfolio-exposure-snapshot.v1',
  } })

  // 长期回测历史结果：无资格、不足、analysisRows=[]，仅按现有合同组装，不合成研究通过。
  const study = {
    strategies: [
      { strategy: { role: 'current', weights: { cash: 30, gold: 10, bond: 40, equity: 20 } }, metrics: {} },
      { strategy: { role: 'target', weights: { cash: 10, gold: 30, bond: 30, equity: 30 } }, metrics: {} },
    ],
    currentExposureSnapshot: { id: exposureId },
    frozenRules: { driftThresholdPercentagePoints: 3 },
    dataAudit: { status: 'insufficient', items: [], sourceHash: sha('synthetic-study-source') },
    proxyContract: [],
    conclusion: { limitations: [] },
    period: { startDate: '2020-01-01', endDate: today },
  }
  const bundle = { schemaVersion: 'portfolio.lookthrough_long_horizon.bundle.v2', study, analysisRows: [] }
  const plain = Buffer.from(JSON.stringify(bundle), 'utf8')
  const compressed = gzipSync(plain, { level: 9 })
  const backtestOperationId = randomUUID()
  await prisma.operation.create({ data: {
    id: backtestOperationId, userId, type: 'portfolio_lookthrough_long_horizon_run', status: 'completed',
    startedAt: now, completedAt: now, progressPct: 100, createdBy: 'synthetic-test-only',
    inputJson: '{}',
    resultJson: JSON.stringify({ summary: { synthetic: true }, payload: {
      encoding: 'gzip+base64', checksumAlgorithm: 'sha256_bytes_v1', sha256: sha(plain),
      uncompressedBytes: plain.byteLength, compressedBytes: compressed.byteLength,
      data: compressed.toString('base64'),
    } }),
  } })

  // 前次有效计划仅作历史：活动行、真实读器可读，且不带 currentAdviceBinding。
  const { id: planId, planHash, reused: oldPlanReused } = await plans.saveActive({
    userId, expectedActivePlanHash: null, sourceOperationId: backtestOperationId,
    createdBy: 'synthetic-test-only',
    plan: {
      schemaVersion: 'fams.portfolio-allocation-plan.v3',
      planningModelVersion: 'all_bucket_cashflow.v2',
      asOfDate: today, userId, sourceOperationId: backtestOperationId,
    },
  })
  assert.equal(oldPlanReused, false)
  const activePlan = await plans.getActiveRowUsing(prisma, userId)
  assert.ok(activePlan, 'PLAN_ROW_UNREADABLE')
  assert.equal(activePlan.id, planId)
  assert.equal(activePlan.planHash, planHash)
  assert.equal(activePlan.version, 1)
  assert.ok(activePlan.plan, 'PLAN_JSON_UNREADABLE')
  assert.equal(activePlan.plan.currentAdviceBinding ?? null, null, '历史计划不得带当期建议绑定')

  const effects = async () => ({
    runs: await prisma.dailyReviewRun.findMany({
      orderBy: { id: 'asc' },
      select: { id: true, operationId: true, sessionType: true, status: true, adviceId: true },
    }),
    operations: await prisma.operation.findMany({
      orderBy: { id: 'asc' }, select: { id: true, type: true, status: true },
    }),
    plan: await plans.getActiveRowUsing(prisma, userId),
    exposure: await prisma.portfolioExposureSnapshot.findMany({
      orderBy: { id: 'asc' }, select: { id: true, inputHash: true, asOf: true },
    }),
    ledger: await prisma.externalFundLedgerEntry.findMany({
      orderBy: { id: 'asc' }, select: { id: true, amount: true, shares: true, status: true, executedAt: true },
    }),
    captures: await prisma.screenshotCapture.findMany({ orderBy: { id: 'asc' } }),
    versions: await prisma.managedStrategyConfigVersion.findMany({ orderBy: { id: 'asc' } }),
    holdings: await prisma.screenshotCaptureRow.findMany({ orderBy: { id: 'asc' } }),
    positions: await prisma.position.count(),
    advice: await prisma.advice.count(),
    actions: await prisma.adviceAction.count(),
    executions: await prisma.adviceExecution.count(),
  })
  const before = await effects()
  assert.equal(before.runs.length, 0)
  assert.equal(before.positions + before.advice + before.actions + before.executions, 0)

  const body = {
    portfolioId, ledgerId, ledgerSha256: ledgerSha, portfolioSha256: portfolioSha,
    receipts: [{ index: 0, day: shanghaiDay(executedAt) }],
    unchanged: true, analysisOnly: true,
  }
  const response = await post(body)
  assert.equal(response.statusCode, 200, response.body)
  const created = response.json() as { operationId: string; reviewId: string; reused: boolean }
  assert.match(created.reviewId, /^[0-9a-f-]{36}$/)
  assert.ok(created.operationId)
  assert.equal(created.reused, false)

  // 报告只由产品写入，这里只读回校验。
  const run = await prisma.dailyReviewRun.findUniqueOrThrow({ where: { id: created.reviewId } })
  assert.equal(run.operationId, created.operationId)
  assert.equal(run.sessionType, 'alipay_transition_analysis')
  assert.equal(run.status, 'completed')
  assert.equal(run.adviceId, null)
  const report = JSON.parse(run.reportJson) as Record<string, any>
  assert.equal(report.schemaVersion, 'fams.alipay-transition-analysis.v1')
  assert.equal(report.reviewId, created.reviewId)
  assert.equal(report.status, 'completed')
  assert.equal(report.executionEligible, false)
  assert.equal(report.orderCreateAllowed, false)
  assert.equal(report.priorPlanRole, 'history_only')
  const { evidence } = report
  assert.equal(evidence.planId, planId)
  assert.equal(evidence.planHash, planHash)
  assert.equal(evidence.exposureSnapshotId, exposureId)
  assert.equal(evidence.riskHistory.latestNetDay, shanghaiDay(executedAt))
  assert.equal(evidence.stageId, 'S1_CONSERVATIVE_REBUILD')
  assert.deepEqual(evidence.stageReview.target, { cash: 10, gold: 20, bond: 42.5, equity: 27.5 })
  assert.deepEqual(evidence.stageReview.terminal, targetConfig.weights)
  assert.equal(evidence.stageReview.thresholdPoints, 3)
  assert.equal(evidence.stageReview.frozenReview, null)
  assert.deepEqual(report.manualOrderDrafts?.actionableOrders, [])
  assert.deepEqual(report.assets, [])
  const gate = report.allocation?.plan?.priceAwareExecutionPolicy?.portfolioDrawdownGate
  assert.ok(gate, 'REPORT_GATE_MISSING')
  assert.equal(gate.state, 'frozen')
  assert.equal(gate.multiplier, 0)
  const quality = JSON.parse(run.dataQualityJson) as Record<string, any>
  assert.equal(quality.riskGate.state, 'frozen')
  assert.equal(quality.riskGate.multiplier, 0)
  assert.equal(quality.executionEligible, false)

  // 真实历史读器：只读回冻结结论，不授予执行。
  const history = await readWorkflow(userId, 'position', '1', { reviewId: created.reviewId }, new Set(['alipay']))
  assert.equal(history.schemaVersion, 'fams.workflow.result.v1')
  assert.equal(history.workflowId, 'position')
  assert.equal(history.version, '1')
  const view = history.result as Record<string, any>
  assert.equal(view.channel, 'alipay')
  assert.equal(view.reviewId, created.reviewId)
  assert.equal(view.operationId, created.operationId)
  assert.equal(view.status, 'completed')
  assert.equal(view.historyOnly, true)
  assert.equal(view.executionAllowed, false)
  assert.deepEqual(view.drafts, [])
  assert.ok(view.blockers.includes('RISK_FROZEN'))
  assert.ok(view.blockers.includes('REVIEW_NOT_RELEASED'))
  assert.equal(view.analysis.precision, false)
  assert.ok(view.analysis.gate, 'HISTORY_GATE_MISSING')
  assert.equal(view.analysis.gate.state, 'frozen')
  assert.equal(view.analysis.gate.multiplier, 0)

  // 只允许新增这一条预定复盘与其操作；历史计划、资金、持仓与流水不变。
  const after = await effects()
  assert.equal(after.runs.length, before.runs.length + 1)
  assert.equal(after.operations.length, before.operations.length + 1)
  assert.ok(after.runs.some(row => row.id === created.reviewId))
  assert.deepEqual(after.plan, before.plan)
  assert.deepEqual(after.exposure, before.exposure)
  assert.deepEqual(after.ledger, before.ledger)
  assert.deepEqual(after.captures, before.captures)
  assert.deepEqual(after.versions, before.versions)
  assert.deepEqual(after.holdings, before.holdings)
  assert.deepEqual(after.operations.filter(row => row.id !== created.operationId), before.operations)
  assert.equal(after.positions + after.advice + after.actions + after.executions, 0)

  // 同一输入重入：复用同一 operationId/reviewId，不新增任何行。
  const replay = await post(body)
  assert.equal(replay.statusCode, 200, replay.body)
  const reused = replay.json() as { operationId: string; reviewId: string; reused: boolean }
  assert.equal(reused.reused, true)
  assert.equal(reused.operationId, created.operationId)
  assert.equal(reused.reviewId, created.reviewId)
  assert.deepEqual(await effects(), after)

  // 错误摘要、错误到账证明、跨账户：全部拒绝且不新增。
  const wrongDigest = await post({ ...body, portfolioSha256: sha('other-portfolio-capture') })
  assert.notEqual(wrongDigest.statusCode, 200)
  assert.match(wrongDigest.body, /ALIPAY_ANALYSIS_CAPTURE_CHANGED/)
  const wrongReceipt = await post({ ...body, receipts: [{ index: 0, day: '2000-01-01' }] })
  assert.notEqual(wrongReceipt.statusCode, 200)
  assert.match(wrongReceipt.body, /ALIPAY_NET_RECEIPT_REQUIRED/)
  const crossAccount = await post({ ...body, userId: 'other-account' })
  assert.equal(crossAccount.statusCode, 403)
  assert.match(crossAccount.body, /POSITION_LOCAL_PRINCIPAL_REQUIRED/)
  assert.deepEqual(await effects(), after)

  t.diagnostic(JSON.stringify({
    reviewId: created.reviewId, operationId: created.operationId,
    blockers: view.blockers, gate: { state: gate.state, multiplier: gate.multiplier },
    stage: evidence.stageId, historyOnly: view.historyOnly, fills: before.ledger.length,
    replay: replay.statusCode, reused: reused.reused,
    refusals: [wrongDigest, wrongReceipt, crossAccount].map(r => r.statusCode),
  }))
  t.diagnostic('既有过渡分析仅产出非交易复盘；无计划写入、无交易资格、无订单、无回执')
})
