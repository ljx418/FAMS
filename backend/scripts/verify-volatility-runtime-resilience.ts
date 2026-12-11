import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { prisma } from '../src/db/prisma.js'
import { marketDataService } from '../src/services/market-data/marketDataService.js'
import { positionAdviceService } from '../src/services/position/positionAdviceService.js'
import { priceService } from '../src/services/price/priceService.js'
import { buildManualOrderDrafts, refreshPositionEvidenceIsolated, withAbortableTimeout } from '../src/services/review/dailyReviewService.js'
import { stockAnalysisService } from '../src/services/technical/stockAnalysisService.js'
import { getTextWithCurlOnly, withHttpAbortSignal } from '../src/utils/httpJson.js'

async function verifyZeroQuoteGate() {
  const original = priceService.getQuoteFromSource.bind(priceService)
  try {
    ;(priceService as any).getQuoteFromSource = async (_symbol: string, provider: string) => ({
      symbol: '600000',
      name: '测试标的',
      price: provider === 'sina' ? 0 : 10.5,
      priceChange: 0,
      priceChangePercent: 0,
      timestamp: new Date(),
      source: provider,
      isValid: true,
      crossValidation: [],
    })
    const fallback = await marketDataService.getQuote({ symbol: '600000', assetType: 'stock', source: 'auto' })
    assert.equal(fallback.price, 10.5)
    assert.equal(fallback.source, 'eastmoney')
    assert.equal(fallback.fallbackUsed, true)

    ;(priceService as any).getQuoteFromSource = async (_symbol: string, provider: string) => ({
      symbol: '600001', name: '测试零价', price: 0, priceChange: 0, priceChangePercent: -100,
      timestamp: new Date(), source: provider, isValid: true, crossValidation: [],
    })
    await assert.rejects(
      marketDataService.getQuote({ symbol: '600001', assetType: 'stock', source: 'sina' }),
      /PROVIDER_INVALID_PRICE/,
    )
  } finally {
    ;(priceService as any).getQuoteFromSource = original
  }
}

async function verifyAbortKillsCurl() {
  let connectionOpened = false
  const server = createServer(() => undefined)
  server.on('connection', (socket) => {
    connectionOpened = true
    socket.on('error', () => undefined)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  assert(address && typeof address === 'object')
  const startedAt = Date.now()
  try {
    await assert.rejects(
      withAbortableTimeout(
        (signal) => withHttpAbortSignal(signal, () => getTextWithCurlOnly(`http://127.0.0.1:${address.port}/hang`, { timeout: 30_000 })),
        300,
        'resilience_test_timeout',
      ),
      /resilience_test_timeout/,
    )
    await new Promise((resolve) => setTimeout(resolve, 1_000))
    assert(Date.now() - startedAt < 2_000, 'abort should not wait for curl max-time')
    assert.equal(connectionOpened, true, 'curl request should reach the hanging server before timeout')
  } finally {
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
}

async function verifyCacheOnlyIsolation() {
  const cached = await prisma.positionAdviceCache.findFirst({
    where: { userId: 'default', factsJson: { not: '{}' }, adviceJson: { not: '{}' } },
    orderBy: { generatedAt: 'desc' },
  })
  assert(cached, 'a cached position advice fixture is required')
  const original = stockAnalysisService.getFullAnalysis.bind(stockAnalysisService)
  let liveCalls = 0
  try {
    ;(stockAnalysisService as any).getFullAnalysis = async () => {
      liveCalls += 1
      throw new Error('live analysis must not run during cache-only fallback')
    }
    const result = await positionAdviceService.getPositionAdvice(cached.positionId, {
      useCache: true,
      cacheOnly: true,
      externalAnalysisMode: 'cached',
      skipBackgroundRefresh: true,
    })
    assert(result.cache)
    assert.equal(liveCalls, 0)
  } finally {
    ;(stockAnalysisService as any).getFullAnalysis = original
  }
}

async function verifyEvidenceWorkerIsolation() {
  const position = await prisma.position.findFirst({ where: { userId: 'default', status: 'open' } })
  assert(position, 'an open position fixture is required')
  const startedAt = Date.now()
  await assert.rejects(
    refreshPositionEvidenceIsolated(position.id, 500),
    /daily_review_evidence_worker_timeout/,
  )
  assert(Date.now() - startedAt < 2_000, 'isolated evidence worker must be terminated within its wall-clock budget')
}

function verifyDetailedDraftContract() {
  const result = buildManualOrderDrafts([{
    symbol: '600000',
    name: '测试标的',
    trend: {
      quote: { price: 10, asOf: '2026-10-14T09:30:00+08:00', freshnessStatus: 'fresh' },
      chart: Array.from({ length: 30 }, (_, index) => ({ date: `2026-09-${String(index + 1).padStart(2, '0')}`, close: 9 + index / 10 })),
    },
    grid: { reanchorEvaluation: { anchor: { price: 9.8, asOf: '2026-09-01' } }, orders: [
      { side: 'buy', level: 1, price: 9.5, quantity: 100, amount: 950, actionability: 'actionable', blockers: [] },
      { side: 'sell', level: 2, price: 10.5, quantity: 100, amount: 1050, actionability: 'conditional', blockers: ['awaiting_parent_fill'] },
    ] },
  }], { proposedOrders: { retained: [{ symbol: '600000' }], blocked: [{ symbol: '600001' }] } }, [{
    symbol: '600000',
    state: 'auto_activated',
    activeAnchor: { price: 9.8, asOf: '2026-09-01' },
    candidateConfig: { fixedAnchor: { price: 10, asOf: '2026-09-30' } },
    evaluation: { reasonCodes: ['aged_anchor_drift'] },
    levelDiffs: [{ level: 1, oldPrice: 9.5, newPrice: 9.7 }],
  }])
  assert.equal(result.actionableOrders.length, 1)
  assert.equal(result.nonActionableLevels.length, 1)
  assert.equal(result.existingOrders.length, 1)
  assert.equal(result.blockedReconciliationCandidates.length, 1)
  assert.equal(result.assets.length, 1)
  assert.equal(result.assets[0].thirtyDayAnchor.completedBars, 30)
  assert.equal(result.assets[0].thirtyDayAnchor.anchorPrice, 10)
  assert.equal(result.assets[0].recentReanchor.previousAnchorPrice, 9.8)
  assert.equal(result.assets[0].recentReanchor.latestReanchorPrice, 10)
  assert.equal(result.assets[0].buyGrid.length, 1)
  assert.equal(result.assets[0].sellGrid.length, 1)

  const deduplicated = buildManualOrderDrafts([{
    symbol: '600000', name: '测试标的', trend: { quote: { price: 10 }, chart: [] },
    grid: { orders: [{ side: 'buy', price: 9.5, quantity: 100, actionability: 'actionable', blockers: [] }] },
  }], { proposedOrders: { retained: [{ symbol: '600000', side: 'BUY', price: '9.5', quantity: '100', orderKind: 'conditional' }] } }, [])
  assert.equal(deduplicated.actionableOrders.length, 0)
  assert.equal(deduplicated.nonActionableLevels[0].actionability, 'existing_order')
  assert.deepEqual(deduplicated.nonActionableLevels[0].blockers, ['existing_order_already_active'])
}

await verifyZeroQuoteGate()
await verifyAbortKillsCurl()
await verifyCacheOnlyIsolation()
await verifyEvidenceWorkerIsolation()
verifyDetailedDraftContract()
await prisma.$disconnect()

process.stdout.write(JSON.stringify({
  status: 'PASS',
  zeroQuoteRejected: true,
  alternateProviderUsedAfterZeroQuote: true,
  timedOutCurlCancelled: true,
  cacheFallbackNetworkCalls: 0,
  evidenceWorkerWallClockBounded: true,
  detailedDraftContract: true,
}, null, 2) + '\n')
