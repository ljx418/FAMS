import test from 'node:test'
import assert from 'node:assert/strict'
import { prisma } from '../../db/prisma.js'
import { assetTrendService } from './assetTrendService.js'
import { marketDataService } from './marketDataService.js'
import { stockMarketTrendService } from '../technical/stockMarketTrendService.js'

test('fund 002611 uses its cumulative NAV, not same-code stock canonical bars', async () => {
  assert.equal(process.env.FAMS_TEST_ISOLATED_DB, '1', 'This test requires an explicit disposable database')
  assert.match(process.env.DATABASE_URL || '', /^file:\/tmp\/fams-history-preheat\./)
  const asset = await prisma.asset.create({ data: { symbol: '002611', name: '博时黄金测试', type: 'fund' } })
  const rows = []
  const day = new Date('2026-10-01T00:00:00.000Z')
  while (rows.length < 40) {
    if (day.getUTCDay() !== 0 && day.getUTCDay() !== 6) rows.push({
      assetId: asset.id, timestamp: new Date(day), closePrice: 2.5 + rows.length * 0.001,
      source: 'eastmoney_cumulative_nav', isValid: true,
    })
    day.setUTCDate(day.getUTCDate() + 1)
  }
  await prisma.priceHistory.createMany({ data: rows })
  await prisma.priceHistory.createMany({ data: Array.from({ length: 80 }, (_, index) => ({
    assetId: asset.id, timestamp: new Date(Date.UTC(2099, 0, index + 1)), closePrice: 20,
    source: 'eastmoney_cumulative_nav', isValid: true,
  })) })
  const stockBar = await prisma.marketBarCanonical.create({ data: {
    symbol: '002611', market: 'CN', timeframe: '1d', tradeDate: rows.at(-1)!.timestamp,
    adjustType: 'qfq', dataVersion: 'canonical.v1', closePrice: 14.2, primaryProvider: 'stock-test',
  } })
  const originalQuote = marketDataService.getQuote
  ;(marketDataService as any).getQuote = async () => ({ symbol: '002611', name: '博时黄金测试', price: 2.1,
    priceChange: 0, priceChangePercent: 0, timestamp: new Date().toISOString(), source: 'unit-nav-test' })
  try {
    const snapshot = await assetTrendService.getSnapshot({ assetId: asset.id, days: 30, persist: true })
    assert.equal(snapshot.assetType, 'fund')
    assert.ok(snapshot.history.every((bar) => bar.close < 3), 'future NAVs must not crowd out completed history')
    assert.equal(snapshot.quote.price, 2.1)
    assert.equal(snapshot.dataQuality.persistedHistory, false)
    const canonicalAfter = await prisma.marketBarCanonical.findUniqueOrThrow({ where: { id: stockBar.id } })
    assert.equal(canonicalAfter.closePrice, 14.2)
  } finally {
    ;(marketDataService as any).getQuote = originalQuote
    await prisma.$disconnect()
  }
})

test('provider failure cannot use or persist pending, invalid or unpublished local stock bars', async () => {
  assert.equal(process.env.FAMS_TEST_ISOLATED_DB, '1', 'This test requires an explicit disposable database')
  assert.match(process.env.DATABASE_URL || '', /^file:\/tmp\/fams-history-preheat\./)
  const asset = await prisma.asset.create({ data: { symbol: '600598', name: '历史验证负控', type: 'stock' } })
  const dates: Date[] = []
  const day = new Date('2026-09-01T00:00:00.000Z')
  while (dates.length < 31) {
    if (day.getUTCDay() !== 0 && day.getUTCDay() !== 6) dates.push(new Date(day))
    day.setUTCDate(day.getUTCDate() + 1)
  }
  await prisma.marketBarCanonical.createMany({ data: [
    ...dates.slice(0, 29).map((tradeDate, index) => ({ assetId: asset.id, symbol: asset.symbol, market: 'CN',
      timeframe: '1d', tradeDate, adjustType: 'qfq', dataVersion: 'canonical.v1',
      closePrice: 10 + index * 0.01, primaryProvider: 'verified-fixture', validationStatus: 'valid' })),
    { assetId: asset.id, symbol: asset.symbol, market: 'CN', timeframe: '1d', tradeDate: dates[29],
      adjustType: 'qfq', dataVersion: 'canonical.v1', closePrice: 999, primaryProvider: 'pending-fixture', validationStatus: 'pending' },
    { assetId: asset.id, symbol: asset.symbol, market: 'CN', timeframe: '1d', tradeDate: dates[30],
      adjustType: 'qfq', dataVersion: 'canonical.v1', closePrice: 888, primaryProvider: 'invalid-fixture', validationStatus: 'invalid' },
    { assetId: asset.id, symbol: asset.symbol, market: 'CN', timeframe: '1d', tradeDate: new Date('2099-01-01T00:00:00Z'),
      adjustType: 'qfq', dataVersion: 'canonical.v1', closePrice: 777, primaryProvider: 'future-fixture', validationStatus: 'valid' },
  ] })
  const originalProvider = stockMarketTrendService.getSnapshot
  const originalQuote = marketDataService.getQuote
  ;(stockMarketTrendService as any).getSnapshot = async () => { throw new Error('provider_unavailable') }
  ;(marketDataService as any).getQuote = async () => null
  try {
    await assert.rejects(assetTrendService.getSnapshot({ assetId: asset.id, days: 30, persist: true }), /provider_unavailable/)
    const pending = await prisma.marketBarCanonical.findFirstOrThrow({ where: { assetId: asset.id, validationStatus: 'pending' } })
    assert.equal(pending.closePrice, 999)
    await prisma.marketBarCanonical.create({ data: { assetId: asset.id, symbol: asset.symbol, market: 'CN',
      timeframe: '1d', tradeDate: new Date('2026-10-20T00:00:00Z'), adjustType: 'qfq', dataVersion: 'canonical.v1',
      closePrice: 10.3, primaryProvider: 'verified-fixture', validationStatus: 'valid' } })
    const fallback = await assetTrendService.getSnapshot({ assetId: asset.id, days: 30, persist: true })
    assert.ok(fallback.history.every((bar) => bar.close < 100 && bar.date < '2099-01-01'))
    assert.equal(fallback.dataQuality.persistedHistory, true)
    const pendingAfter = await prisma.marketBarCanonical.findUniqueOrThrow({ where: { id: pending.id } })
    assert.equal(pendingAfter.validationStatus, 'pending')
    assert.equal(pendingAfter.closePrice, 999)
  } finally {
    ;(stockMarketTrendService as any).getSnapshot = originalProvider
    ;(marketDataService as any).getQuote = originalQuote
    await prisma.$disconnect()
  }
})
