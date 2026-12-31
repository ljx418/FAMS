import assert from 'node:assert/strict'
import { gunzipSync } from 'node:zlib'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { sandbox } from './market.mjs'
import { ALIPAY_BENCHMARK_LEGS } from '../dist/services/market-data/completedSessionFreshness.js'
import { PRICE_INDEX_CANONICAL_VERSION, QFQ_CANONICAL_VERSION } from '../dist/services/relative-rotation/relativeRotationService.js'

const sha = b => createHash('sha256').update(b).digest('hex')
export const operation = 'demo-classic-20260829'
export const failed = 'demo-interrupted-before-run'
export const original = 'portfolio-backtest-2026-08-29T15-10-34-847Z'

// No calculation: this study was already accepted for history-only reading.
export function record() {
  sandbox()
  const path = '/work/C/docs/'
  const pp = JSON.parse(readFileSync(path+'g1-input/pp-history.json')).dto
  const bytes = gunzipSync(readFileSync(path+'demo/classic.gz'), { maxOutputLength: 11471320 })
  assert.equal(bytes.length, pp.provenance.bytes)
  assert.equal(sha(bytes), '9a9efae15fc2d275f0ee83eafa2b1cd6e220fa506b56af412f5aa21ad5f1d81a')
  assert.equal(sha(bytes), pp.provenance.sha256)
  const { input, result } = JSON.parse(bytes)
  assert.equal(result.schemaVersion, pp.sourceReported.resultSchema)
  assert.equal(result.runId, original)
  assert.equal(result.runId, pp.sourceReported.runId)
  assert.equal(result.userId, 'classic_portfolio_research_user')
  assert.equal(result.request.userId, result.userId)
  assert.equal(result.notTradingAdvice, true)
  assert.equal(result.formalTradingUnlockChecklist.formalTradingUnlocked, false)
  assert.equal(pp.isActualAccountPolicy, false)
  assert.equal(result.strategies.length, 5)
  for (const item of result.strategies) {
    assert.equal(item.equityCurve.length, pp.actualPeriod.tradingDays)
    assert.equal(item.status, 'completed')
  }
  return { result, input, digest: sha(bytes) }
}

export async function installArchive(db, userId, say) {
  const { result, digest } = record()
  assert.equal(userId, 'default')
  const asOf = new Date(result.generatedAt)
  // The sample account owns only this fixture. Keep provenance and original run identity;
  // never switch tenants in the API or reuse the research principal as a session.
  const binding = { sourceDigest: digest, sourceRunId: original, sourceUser: result.userId,
    sampleAccount: userId, type: 'read_only_sample_projection' }
  const request = { ...result.request, userId }
  const projection = { ...result, request, userId, sampleOrigin: binding }
  const data = { userId, type: 'portfolio_backtest_run', requestedAt: asOf, completedAt: asOf, updatedAt: asOf,
    inputJson: JSON.stringify(request), artifactRefsJson: JSON.stringify(['sample-source:sha256:' + digest]) }
  await db.operation.create({ data: { ...data, id: operation, status: 'completed',
    resultJson: JSON.stringify({ result: projection }) } })
  await db.operation.create({ data: { ...data, id: failed, requestedAt: new Date(+asOf - 1000),
    artifactRefsJson: '[]', status: 'failed', resultJson: '{}', errorSummary: '隔离样例：任务未启动，无结果' } })
  const archive = await db.asset.create({ data: { id: 'sample-archive', symbol: 'DEMO-CASH', type: 'cash',
    currency: 'CNY', name: '隔离样例·已结清流水', exchange: 'CN' } })
  for (const [i, [type, amount]] of [['deposit',1000],['dividend',28.5],['fee',1.5],['withdraw',1027]].entries()) {
    await db.transaction.create({ data: { id:'sample-'+type, userId, assetId:archive.id, type,
      broker:'archive', quantity:1, price:amount, amount, fee:0, positionEffect:'record_only',
      notes:'隔离旧账，不计入两路持仓', executedAt:new Date(+asOf + i*86400000) } })
  }
  // Only formula and presentation, never authorize a real price or a trade.
  const bars = await db.marketBarCanonical.findMany({ where:{ assetId:'asset', timeframe:'1d' }, orderBy:{tradeDate:'asc'} })
  const days = new Map(bars.map(row=>[row.tradeDate.toISOString().slice(0,10),row.tradeDate]))
  assert(days.size>200)
  for (const [leg, { symbol, market, adjustType }] of ALIPAY_BENCHMARK_LEGS.entries()) {
    const data = [...days.values()].map((tradeDate,i)=>({
      id: 'sample-'+leg+'-'+i, tradeDate, symbol, market, adjustType,
      closePrice: 100+leg*2+i*0.03+Math.sin(i/(7+leg)), timeframe:'1d', primaryProvider:'isolated-sample',
      sourceRefsJson:'[{"kind":"synthetic-benchmark"}]', validationStatus:'valid',
      dataVersion:adjustType==='none'?PRICE_INDEX_CANONICAL_VERSION:QFQ_CANONICAL_VERSION
    }))
    await db.marketBarCanonical.createMany({data})
  }
  say('history', { operation, source: original, strategies:result.strategies.length, digest, days:days.size })
}
