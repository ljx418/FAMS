import test from 'node:test'
import assert from 'node:assert/strict'
import { expectedPublishedFundDate, expectedPublishedStockDate, needsHistoricalPreheat, parseCumulativeFundHistory,
  parseFundProviderIdentity, verifyExistingFundClose, validateFundHistoryPage, HoldingsHistoryPreheatService } from './holdingsHistoryPreheatService.js'

test('72h is measured from completed observation, not fetch time', () => {
  const close = new Date('2026-11-27T15:00:00+08:00')
  assert.equal(needsHistoricalPreheat('2026-11-27', new Date(close.getTime() + 72 * 60 * 60_000)), false)
  assert.equal(needsHistoricalPreheat('2026-11-27', new Date(close.getTime() + 72 * 60 * 60_000 + 1)), true)
  assert.equal(needsHistoricalPreheat(null, close), true)
})

test('weekend and unpublished current day do not claim a new completed NAV', () => {
  assert.equal(expectedPublishedFundDate(new Date('2026-12-05T04:00:00.000Z')), '2026-12-04')
  assert.equal(expectedPublishedFundDate(new Date('2026-12-01T04:00:00.000Z')), '2026-11-30')
  assert.equal(expectedPublishedFundDate(new Date('2026-12-01T16:00:00.000Z')), '2026-12-01')
  assert.equal(expectedPublishedStockDate(new Date('2026-12-01T08:00:00.000Z')), '2026-12-01')
})

test('cumulative NAV parser accepts only matching positive same-basis fund rows', () => {
  assert.equal(parseFundProviderIdentity('var fS_code = "002611";'), '002611')
  assert.throws(() => parseFundProviderIdentity('var fS_name = "gold";'), /identity_missing/)
  const rows = parseCumulativeFundHistory({ Data: { FundCode: '002611', LSJZList: [
    { FSRQ: '2026-11-27', LJJZ: '2.5890' }, { FSRQ: '2026-11-26', LJJZ: '2.5800' },
    { FSRQ: '2026-11-27', LJJZ: '2.5890' },
  ] } }, '002611', '002611')
  assert.deepEqual(rows, [{ date: '2026-11-26', close: 2.58 }, { date: '2026-11-27', close: 2.589 }])
  assert.throws(() => parseCumulativeFundHistory({ Data: { LSJZList: [] } }, '002611', '002612'), /identity/)
  assert.throws(() => parseCumulativeFundHistory({ Data: { FundCode: '002612', LSJZList: [] } }, '002611', '002611'), /identity/)
  assert.throws(() => parseCumulativeFundHistory({ Data: { LSJZList: [
    { FSRQ: '2026-11-27', LJJZ: '2.58' }, { FSRQ: '2026-11-27', LJJZ: '2.59' },
  ] } }, '002611', '002611'), /duplicate/)
  assert.throws(() => parseCumulativeFundHistory({ Data: { LSJZList: [{ FSRQ: '2026-02-31', LJJZ: '2.58' }] } }, '002611', '002611'))
  assert.throws(() => parseCumulativeFundHistory({ Data: { LSJZList: [{ FSRQ: '2026-11-27', LJJZ: '0' }] } }, '002611', '002611'), /invalid_nav/)
})

test('same-date replays are idempotent only at identical trusted close', () => {
  assert.equal(verifyExistingFundClose(null, 2.589), false)
  assert.equal(verifyExistingFundClose({ closePrice: 2.589, isValid: true }, 2.589), true)
  assert.throws(() => verifyExistingFundClose({ closePrice: 2.58, isValid: true }, 2.589), /price_conflict/)
  assert.throws(() => verifyExistingFundClose({ closePrice: 2.589, isValid: false }, 2.589), /price_conflict/)
})

test('fund pagination fails closed on missing count, incomplete page and over-limit history', () => {
  assert.equal(validateFundHistoryPage({ TotalCount: 2, Data: { LSJZList: [{}, {}] } }, 1, null).totalCount, 2)
  assert.throws(() => validateFundHistoryPage({ Data: { TotalCount: 2, LSJZList: [{}, {}] } }, 1, null), /total_count_invalid/)
  assert.throws(() => validateFundHistoryPage({ TotalCount: null, Data: { LSJZList: [] } }, 1, null), /total_count_invalid/)
  assert.throws(() => validateFundHistoryPage({ TotalCount: 51, Data: { LSJZList: [] } }, 1, null), /page_incomplete/)
  assert.throws(() => validateFundHistoryPage({ TotalCount: 601, Data: { LSJZList: [] } }, 1, null), /page_limit_exceeded/)
  assert.throws(() => validateFundHistoryPage({ TotalCount: 2, PageIndex: 2, Data: { LSJZList: [{}, {}] } }, 1, null), /page_index_mismatch/)
  assert.throws(() => validateFundHistoryPage({ TotalCount: 3, Data: { LSJZList: [{}, {}, {}] } }, 1, 2), /total_count_changed/)
})

test('operator closure dates skip a known non-weekend closure', () => {
  const closures = new Set(['2026-12-01'])
  assert.equal(expectedPublishedFundDate(new Date('2026-12-01T16:00:00.000Z'), closures), '2026-11-30')
  assert.equal(expectedPublishedStockDate(new Date('2026-12-01T08:00:00.000Z'), closures), '2026-11-30')
})

test('002611 cumulative history stays asset-scoped; another user and stock canonical are untouched', async () => {
  const now = new Date('2026-12-01T16:00:00.000Z')
  const positions = [
    { id: 'pos-a', assetId: 'fund-a', userId: 'user-a', status: 'open', updatedAt: new Date('2026-11-20T00:00:00Z'),
      tags: '[]', labels: '["账户:支付宝"]', asset: { symbol: '002611', name: '博时黄金', type: 'fund' } },
    { id: 'pos-b', assetId: 'fund-b', userId: 'user-b', status: 'open', updatedAt: new Date('2026-11-20T00:00:00Z'),
      tags: '[]', labels: '["账户:支付宝"]', asset: { symbol: '002611', name: '另一用户黄金', type: 'fund' } },
  ]
  const stored = new Map<string, { assetId: string; timestamp: Date; closePrice: number; source: string; isValid: boolean }[]>()
  stored.set('fund-a', [{ assetId: 'fund-a', timestamp: new Date('2026-11-27T00:00:00Z'), closePrice: 2.5,
    source: 'eastmoney_cumulative_nav', isValid: true }])
  let canonicalCalls = 0
  const fakeDb: any = {
    position: { findMany: async ({ where }: any) => positions.filter((p) => p.userId === where.userId && p.status === where.status
      && (!where.assetId || p.assetId === where.assetId || where.assetId.in?.includes(p.assetId))) },
    priceHistory: {
      findFirst: async ({ where }: any) => (stored.get(where.assetId) || []).filter((r) => r.source === where.source
        && (!where.timestamp?.gte || r.timestamp >= where.timestamp.gte)
        && (!where.timestamp?.lt || r.timestamp < where.timestamp.lt)).at(-1) || null,
      create: async ({ data }: any) => { stored.set(data.assetId, [...(stored.get(data.assetId) || []), data]); return data },
    },
    marketBarCanonical: { findFirst: async () => { canonicalCalls++; return null } },
    operation: { findUnique: async () => null },
  }
  fakeDb.$transaction = async (callback: (tx: any) => Promise<unknown>) => callback(fakeDb)
  const provider = {
    identity: async () => 'var fS_code = "002611";',
    page: async (_symbol: string, pageIndex: number) => ({ TotalCount: 2, PageIndex: pageIndex, Data: { FundCode: '002611',
      LSJZList: [{ FSRQ: '2026-11-27', LJJZ: '2.5' }, { FSRQ: '2026-11-30', LJJZ: '2.6' }] } }),
  }
  const service = new HoldingsHistoryPreheatService(fakeDb, provider, async () => new Set())
  const result = await service.run({ userId: 'user-a', scope: 'alipay', now })
  assert.equal(result.items[0]?.status, 'refreshed')
  assert.equal(result.items[0]?.insertedRows, 1)
  assert.deepEqual(stored.get('fund-a')?.map((r) => r.closePrice), [2.5, 2.6])
  assert.equal(stored.has('fund-b'), false)
  assert.equal(canonicalCalls, 0)

  stored.set('fund-a', stored.get('fund-a')!.slice(0, 1))
  fakeDb.$transaction = async (callback: (tx: any) => Promise<unknown>) => {
    positions[0].status = 'closed'
    return callback(fakeDb)
  }
  const changedScope = await new HoldingsHistoryPreheatService(fakeDb, provider, async () => new Set())
    .run({ userId: 'user-a', scope: 'alipay', manual: true, now })
  assert.equal(changedScope.items[0]?.status, 'failed')
  assert.equal(changedScope.items[0]?.errorCode, 'holding_scope_changed_inside_transaction')
  assert.equal(stored.get('fund-a')?.length, 1)

  positions[0].status = 'open'
  fakeDb.$transaction = async (callback: (tx: any) => Promise<unknown>) => callback(fakeDb)
  const lostLease = await new HoldingsHistoryPreheatService(fakeDb, provider, async () => new Set())
    .run({ userId: 'user-a', scope: 'alipay', manual: true, now,
      beforeWrite: async () => { throw new Error('holdings_history_guard_lease_lost') } })
  assert.equal(lostLease.items[0]?.status, 'failed')
  assert.equal(lostLease.items[0]?.errorCode, 'holdings_history_guard_lease_lost')
  assert.equal(stored.get('fund-a')?.length, 1)
})

test('stock history requests the old breakpoint rather than only the recent trend window', async () => {
  const assetId = 'stock-a'
  const bars: Array<{ tradeDate: Date; closePrice: number; assetId: string }> = [
    { tradeDate: new Date('2026-06-01T00:00:00Z'), closePrice: 10, assetId },
  ]
  const holding = { id: 'pos-stock', assetId, userId: 'stock-user', status: 'open', updatedAt: new Date('2026-06-01T00:00:00Z'),
    tags: '[]', labels: '[]', asset: { symbol: '600519', name: '测试股票', type: 'stock' } }
  const fakeDb: any = {
    position: { findMany: async () => [holding] },
    marketBarCanonical: {
      findFirst: async () => [...bars].sort((a, b) => b.tradeDate.getTime() - a.tradeDate.getTime())[0] || null,
      findUnique: async ({ where }: any) => bars.find((bar) => bar.tradeDate.getTime() === where.symbol_market_tradeDate_adjustType_dataVersion.tradeDate.getTime()) || null,
      create: async ({ data }: any) => { bars.push(data); return data },
    },
    operation: { findUnique: async () => null },
  }
  fakeDb.$transaction = async (callback: (tx: any) => Promise<unknown>) => callback(fakeDb)
  let requestedDays = 0
  const stockProvider = async (_symbol: string, days: number) => {
    requestedDays = days
    const history = []
    const date = new Date('2026-06-01T00:00:00Z')
    while (date <= new Date('2026-11-30T00:00:00Z')) {
      if (date.getUTCDay() !== 0 && date.getUTCDay() !== 6) history.push({
        date: date.toISOString().slice(0, 10), open: 10, high: 10, low: 10, close: 10,
        volume: 1, source: 'test_qfq', adjustType: 'qfq' as const,
      })
      date.setUTCDate(date.getUTCDate() + 1)
    }
    return history
  }
  const service = new HoldingsHistoryPreheatService(fakeDb, { identity: async () => '', page: async () => ({}) },
    async () => new Set(), stockProvider)
  const result = await service.run({ userId: 'stock-user', scope: 'all', now: new Date('2026-12-01T08:00:00Z') })
  assert.ok(requestedDays > 120)
  assert.equal(result.items[0]?.status, 'refreshed')
  assert.equal(result.items[0]?.afterLastDate, '2026-11-30')
  assert.ok((result.items[0]?.insertedRows || 0) > 100)
})

test('stock breakpoint ignores pending, invalid and future canonical bars, and does not bless an untrusted replay', async () => {
  const expected = '2026-12-01'
  for (const validationStatus of ['pending', 'invalid']) {
    const bars: any[] = [
      { assetId: 'stock-a', symbol: '600519', tradeDate: new Date('2026-11-20T00:00:00Z'),
        closePrice: 10, timeframe: '1d', validationStatus: 'valid' },
      { assetId: 'stock-a', symbol: '600519', tradeDate: new Date('2026-11-30T00:00:00Z'),
        closePrice: 11, timeframe: '1d', validationStatus },
      { assetId: 'stock-a', symbol: '600519', tradeDate: new Date('2026-12-03T00:00:00Z'),
        closePrice: 12, timeframe: '1d', validationStatus: 'valid' },
    ]
    const holding = { id: 'stock-pos', assetId: 'stock-a', userId: 'user-a', status: 'open',
      updatedAt: new Date('2026-11-20T00:00:00Z'), tags: '[]', labels: '[]',
      asset: { symbol: '600519', name: '测试股票', type: 'stock' } }
    let created = 0
    const db: any = {
      position: { findMany: async () => [holding] },
      marketBarCanonical: {
        findFirst: async ({ where }: any) => bars.filter((bar) => bar.symbol === where.symbol
          && bar.validationStatus === where.validationStatus && bar.closePrice > where.closePrice.gt
          && bar.tradeDate <= where.tradeDate.lte)
          .sort((a, b) => b.tradeDate.getTime() - a.tradeDate.getTime())[0] || null,
        findUnique: async ({ where }: any) => bars.find((bar) => bar.tradeDate.getTime()
          === where.symbol_market_tradeDate_adjustType_dataVersion.tradeDate.getTime()) || null,
        create: async () => { created += 1 },
      },
      operation: { findUnique: async () => null },
    }
    db.$transaction = async (callback: (tx: any) => Promise<unknown>) => callback(db)
    const service = new HoldingsHistoryPreheatService(db, { identity: async () => '', page: async () => ({}) },
      async () => new Set(), async () => [
        { date: '2026-11-20', open: 10, high: 10, low: 10, close: 10, volume: 1, source: 'test', adjustType: 'qfq' },
        { date: '2026-11-30', open: 11, high: 11, low: 11, close: 11, volume: 1, source: 'test', adjustType: 'qfq' },
      ])
    const result = await service.run({ userId: 'user-a', scope: 'all', now: new Date(`${expected}T08:00:00Z`) })
    assert.equal(result.items[0]?.beforeLastDate, '2026-11-20')
    assert.equal(result.items[0]?.status, 'failed')
    assert.equal(result.items[0]?.errorCode, 'canonical_validation_untrusted')
    assert.equal(created, 0)
  }
})

test('fund breakpoint excludes a future valid NAV before asking the provider to fill the completed day', async () => {
  const holding = { id: 'fund-pos', assetId: 'fund-a', userId: 'user-a', status: 'open',
    updatedAt: new Date('2026-11-20T00:00:00Z'), tags: '[]', labels: '[]',
    asset: { symbol: '002611', name: '博时黄金', type: 'fund' } }
  const stored: any[] = [
    { assetId: 'fund-a', timestamp: new Date('2026-11-20T00:00:00Z'), closePrice: 2.5,
      source: 'eastmoney_cumulative_nav', isValid: true },
    { assetId: 'fund-a', timestamp: new Date('2026-12-03T00:00:00Z'), closePrice: 9,
      source: 'eastmoney_cumulative_nav', isValid: true },
  ]
  const db: any = {
    position: { findMany: async () => [holding] },
    priceHistory: {
      findFirst: async ({ where }: any) => stored.filter((row) => row.assetId === where.assetId
        && row.source === where.source && (!where.isValid || row.isValid === where.isValid)
        && (!where.timestamp?.gte || row.timestamp >= where.timestamp.gte)
        && (!where.timestamp?.lt || row.timestamp < where.timestamp.lt))
        .sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime())[0] || null,
      create: async ({ data }: any) => { stored.push(data); return data },
    },
    operation: { findUnique: async () => null },
  }
  db.$transaction = async (callback: (tx: any) => Promise<unknown>) => callback(db)
  const provider = {
    identity: async () => 'var fS_code = "002611";',
    page: async () => ({ TotalCount: 2, Data: { FundCode: '002611', LSJZList: [
      { FSRQ: '2026-11-20', LJJZ: '2.5' }, { FSRQ: '2026-11-30', LJJZ: '2.6' },
    ] } }),
  }
  const result = await new HoldingsHistoryPreheatService(db, provider, async () => new Set())
    .run({ userId: 'user-a', scope: 'all', now: new Date('2026-12-01T16:00:00Z') })
  assert.equal(result.items[0]?.beforeLastDate, '2026-11-20')
  assert.equal(result.items[0]?.afterLastDate, '2026-11-30')
  assert.equal(result.items[0]?.insertedRows, 1)
  assert.equal(stored.length, 3, 'future NAV remains untouched and does not suppress the completed day')
})

test('no-new close rechecks open account and identity inside the transaction and cannot suppress a new position', async () => {
  const holding = { id: 'stock-pos', assetId: 'stock-a', userId: 'user-a', status: 'open',
    updatedAt: new Date('2026-11-20T00:00:00Z'), tags: '[]', labels: '["账户:支付宝"]',
    asset: { symbol: '600519', name: '测试股票', type: 'stock' } }
  let upserts = 0
  let providerCalls = 0
  const db: any = {
    position: { findMany: async () => [{ ...holding, asset: { ...holding.asset } }] },
    marketBarCanonical: { findFirst: async () => ({ tradeDate: new Date('2026-11-20T00:00:00Z') }) },
    operation: { findUnique: async () => null, upsert: async () => { upserts += 1 } },
  }
  db.$transaction = async (callback: (tx: any) => Promise<unknown>) => callback(db)
  const provider = async () => {
    providerCalls += 1
    return [{ date: '2026-11-20', open: 10, high: 10, low: 10, close: 10,
      volume: 1, source: 'test', adjustType: 'qfq' as const }]
  }
  const service = new HoldingsHistoryPreheatService(db, { identity: async () => '', page: async () => ({}) },
    async () => new Set(), provider)
  const now = new Date('2026-12-01T08:00:00Z')
  const closed = await service.run({ userId: 'user-a', scope: 'alipay', now,
    beforeWrite: async () => { holding.labels = '["账户:券商"]' } })
  assert.equal(closed.items[0]?.errorCode, 'holding_scope_changed_inside_transaction')
  assert.equal(upserts, 0)
  holding.labels = '["账户:支付宝"]'
  const first = await service.run({ userId: 'user-a', scope: 'alipay', now })
  assert.equal(first.items[0]?.status, 'provider_no_new_close')
  assert.equal(upserts, 1)
  holding.id = 'replacement-pos'
  const replacement = await service.run({ userId: 'user-a', scope: 'alipay', now })
  assert.equal(replacement.items[0]?.status, 'provider_no_new_close')
  assert.equal(providerCalls, 3, 'a replacement position must not inherit the old no-new-close')
  assert.equal(upserts, 2)
})

test('asset symbol or type change during provider fetch prevents stale-identity writes', async () => {
  for (const changedField of ['symbol', 'type'] as const) {
    const holding = { id: 'stock-pos', assetId: 'stock-a', userId: 'user-a', status: 'open',
      updatedAt: new Date('2026-11-20T00:00:00Z'), tags: '[]', labels: '[]',
      asset: { symbol: '600519', name: '测试股票', type: 'stock' } }
    let writes = 0
    const db: any = {
      position: { findMany: async () => [{ ...holding, asset: { ...holding.asset } }] },
      marketBarCanonical: {
        findFirst: async () => ({ tradeDate: new Date('2026-11-20T00:00:00Z') }),
        findUnique: async () => null,
        create: async () => { writes += 1 },
      },
      operation: { findUnique: async () => null },
    }
    db.$transaction = async (callback: (tx: any) => Promise<unknown>) => callback(db)
    const service = new HoldingsHistoryPreheatService(db, { identity: async () => '', page: async () => ({}) },
      async () => new Set(), async () => {
        holding.asset[changedField] = changedField === 'symbol' ? '600000' : 'etf'
        return [
          { date: '2026-11-20', open: 10, high: 10, low: 10, close: 10, volume: 1, source: 'test', adjustType: 'qfq' },
          { date: '2026-11-30', open: 11, high: 11, low: 11, close: 11, volume: 1, source: 'test', adjustType: 'qfq' },
        ]
      })
    const result = await service.run({ userId: 'user-a', scope: 'all', now: new Date('2026-12-01T08:00:00Z') })
    assert.equal(result.items[0]?.errorCode, 'holding_scope_changed_before_write')
    assert.equal(writes, 0)
  }
})
