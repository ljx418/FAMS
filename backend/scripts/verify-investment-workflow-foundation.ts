import assert from 'node:assert/strict'
import { unlink } from 'node:fs/promises'
import { prepareIsolatedDatabase, type IsolatedDatabase } from './helpers/isolated-test-db.js'

// These modules are imported DYNAMICALLY, after the database URL has been pointed at a
// throwaway file, so this acceptance run never opens prisma/dev.db for writing.
let prisma: any
let screenshotCaptureService: any
let investmentWorkflowService: any
let isolated: IsolatedDatabase

const userId = `wf1-contract-${Date.now()}`
let capturePath: string | null = null
const verificationStartedAt = Date.now()

function trace(step: string) {
  console.error(`[wf-foundation] ${step} +${Date.now() - verificationStartedAt}ms`)
}

async function main() {
  isolated = await prepareIsolatedDatabase()
  const prismaModule = await import('../src/db/prisma.js')
  prisma = prismaModule.prisma
  screenshotCaptureService = (await import('../src/services/capture/screenshotCaptureService.js')).screenshotCaptureService
  investmentWorkflowService = (await import('../src/services/investment-workflow/investmentWorkflowService.js')).investmentWorkflowService
  trace(`isolated-test-database:${isolated.dbFile}`)
  trace('load-real-account-baseline:start')
  const [currentPositions, fallbackAssets] = await Promise.all([
    prisma.position.findMany({
      where: {
        userId: 'default',
        status: 'open',
        asset: { type: { in: ['stock', 'etf'] } },
      },
      include: { asset: true },
      orderBy: { updatedAt: 'desc' },
      take: 50,
    }),
    prisma.asset.findMany({
      where: { type: { in: ['stock', 'etf'] } },
      orderBy: { updatedAt: 'desc' },
      take: 200,
    }),
  ])
  trace('load-real-account-baseline:done')
  const assets = [
    ...currentPositions.map((position) => position.asset),
    ...fallbackAssets.filter((asset) => !currentPositions.some((position) => position.assetId === asset.id)),
  ]
  const candidateSymbols = [...new Set(assets
    .map((asset) => asset.symbol.replace(/\.(SH|SZ|BJ|SS)$/i, ''))
    .filter((symbol) => /^\d{6}$/.test(symbol)))]
  const barCounts = await prisma.marketBarCanonical.groupBy({
    by: ['symbol'],
    where: {
      symbol: { in: candidateSymbols },
      market: 'CN',
      timeframe: '1d',
      dataVersion: 'canonical.v1',
    },
    _count: { _all: true },
  })
  trace('locate-real-canonical-series:done')
  const barCountBySymbol = new Map(barCounts.map((row) => [row.symbol, row._count._all]))
  const realAsset = assets.find((asset) => (barCountBySymbol.get(asset.symbol.replace(/\.(SH|SZ|BJ|SS)$/i, '')) || 0) >= 30) || null
  const realBarCount = realAsset
    ? barCountBySymbol.get(realAsset.symbol.replace(/\.(SH|SZ|BJ|SS)$/i, '')) || 0
    : 0
  assert.ok(realAsset, 'WF-1 real-data acceptance requires an existing asset with at least 30 canonical daily bars')

  await prisma.user.create({
    data: { id: userId, email: `${userId}@local.fams`, passwordHash: 'contract-test-only', name: 'WF-1 contract test' },
  })
  const position = await prisma.position.create({
    data: {
      userId,
      assetId: realAsset.id,
      openKey: `${userId}:${realAsset.id}`,
      quantity: 100,
      avgCost: realAsset.lastPrice || 1,
      currentPrice: realAsset.lastPrice || 1,
      marketValue: (realAsset.lastPrice || 1) * 100,
      costBasis: (realAsset.lastPrice || 1) * 100,
      tags: JSON.stringify(['账户:同花顺']),
      source: 'wf1_real_data_contract',
    },
  })
  trace('create-isolated-account:done')

  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl5ZQAAAABJRU5ErkJggg==', 'base64')
  const uploaded = await screenshotCaptureService.upload({
    userId,
    accountSource: 'tonghuashun',
    buffer: png,
    mimeType: 'image/png',
    originalFilename: 'wf1-account-source-contract.png',
  })
  trace('capture-account-source:done')
  capturePath = uploaded.capture.storagePath
  assert.equal(uploaded.capture.accountSource, 'tonghuashun')

  await assert.rejects(
    screenshotCaptureService.upload({ userId, accountSource: 'alipay', buffer: png, mimeType: 'image/png' }),
    /different account source/,
  )
  const sourceConflictPreview = await screenshotCaptureService.applyExtraction({
    captureId: uploaded.capture.id,
    userId,
    documentType: 'holding',
    rows: [{
      rowType: 'holding',
      rawText: `${realAsset.symbol} 100`,
      fields: { accountId: 'alipay', symbol: realAsset.symbol, quantity: 100, availableQuantity: 100, frozenQuantity: 0, avgCost: realAsset.lastPrice || 1 },
      fieldConfidence: { symbol: 0.99, quantity: 0.99, avgCost: 0.99 },
      confidence: 0.99,
    }],
  })
  trace('capture-source-conflict:done')
  assert.equal(sourceConflictPreview.rows[0].status, 'blocked')
  assert.ok(sourceConflictPreview.rows[0].diff.issues.includes('account_source_conflict'))
  assert.equal(sourceConflictPreview.rows[0].fields.accountId, 'tonghuashun')

  const transactionCountBefore = await prisma.transaction.count({ where: { userId } })
  const suggested = await investmentWorkflowService.suggestAssignments(userId)
  trace('assignment-suggestion:done')
  assert.equal(suggested.assignments.length, 1)
  assert.equal(suggested.assignments[0].strategyFamily, 'rotation_volatility')
  assert.equal(suggested.assignments[0].status, 'suggested')
  const confirmed = await investmentWorkflowService.confirmAssignment({
    userId,
    positionId: position.id,
    strategyFamily: 'rotation_volatility',
    confirmedBy: 'wf1_contract_test',
  })
  trace('assignment-confirmation:done')
  assert.equal(confirmed.status, 'confirmed')

  const firstSnapshot = await investmentWorkflowService.createResearchSnapshot({
    userId,
    strategyFamily: 'rotation_volatility',
    accountSource: 'tonghuashun',
    positionIds: [position.id],
  })
  trace('first-research-snapshot:done')
  const secondSnapshot = await investmentWorkflowService.createResearchSnapshot({
    userId,
    strategyFamily: 'rotation_volatility',
    accountSource: 'tonghuashun',
    positionIds: [position.id],
  })
  trace('second-research-snapshot:done')
  assert.equal(firstSnapshot.id, secondSnapshot.id, 'identical real inputs must reuse the immutable snapshot')
  assert.match(firstSnapshot.inputHash, /^[a-f0-9]{64}$/)
  assert.equal(firstSnapshot.immutable, true)
  assert.equal(firstSnapshot.input.positions.length, 1)
  assert.ok(firstSnapshot.input.dailyBars[realAsset.symbol.replace(/\.(SH|SZ|BJ|SS)$/i, '')].length >= 30)
  assert.ok(firstSnapshot.providerSummary.length >= 1)
  assert.deepEqual(firstSnapshot.prohibitedActions, ['ADD', 'REDUCE', 'ORDER_CREATE', 'AUTO_TRADE'])
  assert.equal(await prisma.transaction.count({ where: { userId } }), transactionCountBefore)

  console.log(JSON.stringify({
    schemaVersion: 'fams.wf1-foundation-acceptance.v1',
    status: 'passed',
    realData: {
      assetSymbol: realAsset.symbol,
      canonicalDailyBarCount: realBarCount,
      snapshotAsOf: firstSnapshot.asOf,
      providers: firstSnapshot.providerSummary,
      freshnessStatus: firstSnapshot.freshnessStatus,
    },
    gates: {
      accountSourcePersisted: true,
      crossAccountReuseBlocked: true,
      extractionSourceConflictBlocked: true,
      assignmentRequiresConfirmation: true,
      immutableSnapshotIdempotent: true,
      transactionSideEffectCount: 0,
      formalTradingUnlocked: false,
      autoTradeUnlocked: false,
      canCreateOrder: false,
      orderCreateAllowed: false,
    },
  }, null, 2))
  trace('verification:passed')
}

main()
  .finally(async () => {
    trace('cleanup:start')
    if (prisma) {
      await prisma.user.delete({ where: { id: userId } }).catch(() => undefined)
      await prisma.$disconnect().catch(() => undefined)
    }
    if (capturePath) await unlink(capturePath).catch(() => undefined)
    // The production database must be byte-for-byte untouched by this acceptance run.
    if (isolated) {
      isolated.assertProductionDatabaseUnchanged()
      console.error(`[wf-foundation] production database unchanged (${isolated.productionDatabasePath || 'not a sqlite file'})`)
      isolated.cleanup()
    }
    trace('cleanup:done')
  })
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
