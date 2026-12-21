import assert from 'node:assert/strict'

// Reuse the pinned 158 registration and V2 confirmations, not its advice or review assertions.
// The test runs once in the same tmpfs-only harness as 258. No planning grants are installed.
export function exposureBridge(normal, analysis) {
  function cut(text, marker) {
    const parts = text.split(marker)
    assert.equal(parts.length, 2, marker)
    return parts
  }
  const [setup, body] = cut(normal, "test('Alipay account:")
  const [facts] = cut(body, '  // parseInstancePolicy guards')
  const [schema] = cut(analysis, '\ntest(')
  const header = setup.replace(/^import \{ (evaluatePlanning|readCurrentAdviceForReview) \} from .*\n/gm, '')
    .replace('listInstances, instanceView, managedAssignmentSchema', 'listInstances')
    .replace('hash, policySchema', 'hash')
    .replace('accountIds:new Set([accountId])', 'accountIds:new Set<string>([accountId])')
  const register = cut(facts, 'async t=>{')[1].replace(
    'assert.ok(service && runtime)', 'assert.ok(service && runtime && runtime.sources)')
  return header + `
import { Prisma } from '@prisma/client'
import type { LegacyAdviceBinding } from '../src/platform/account-context/transitionContracts.js'
import { allocationPolicyService as allocation } from '../src/services/allocation/allocationPolicyService.js'
import { managedStrategyConfigService as strategies } from '../src/services/strategy/managedStrategyConfigService.js'
import { fundExposureSnapshotService as funds } from '../src/services/allocation/fundExposureSnapshotService.js'

async function ensureTable${cut(schema, 'async function ensureTable')[1]}
test('Alipay facts match the legacy capture, sourced exposure and active target without granting advice', async t=>{${register}
  await ensureTable('FundExposureSnapshot')
  await prisma.$executeRawUnsafe('CREATE UNIQUE INDEX exposureKey ON PortfolioExposureSnapshot(userId,inputHash)')
  const now = clock()
  const readExposure = (ctx = factCtx, binding: LegacyAdviceBinding = account) =>
    prisma.$transaction(tx => allocation.prepareCurrentAdviceExposureUsing(tx, binding, ctx, now, now))
  const unbound = { message: 'ADVICE_ACCOUNT_BINDING_UNPROVEN' }
  const noSource = { message: 'CURRENT_ADVICE_EXPOSURE_SOURCE_REQUIRED' }
  await assert.rejects(readExposure(), unbound)
  await assert.rejects(strategies.getCurrentAdviceTargetUsing(prisma, userId),
    { message: 'CURRENT_ADVICE_TARGET_REFERENCE_REQUIRED' })

  await prisma.user.create({ data: { id: userId, name: 'fixture', email: 'fixture@example.invalid', passwordHash: 'not-a-credential' } })
  for (const [id, assetId, type, symbol, quantity, marketValue, bucket] of [
    ['cash', 'cash', 'cash', 'ALIPAY-YUEBAO', 3000, 3000, '现金'],
    ['holding', 'mixed', 'fund', '009725', 400, 7000, '债券'],
  ] as const) {
    await prisma.asset.create({ data: { id: assetId, symbol, name: assetId, type, currency: 'CNY', exchange: 'CN' } })
    await prisma.position.create({ data: { id, assetId, userId, quantity, avgCost: marketValue / quantity,
      marketValue, labels: JSON.stringify(['账户:支付宝']), tags: JSON.stringify(['支付宝·' + bucket]) } })
  }
  await prisma.screenshotCapture.create({ data: {
    id: 'fixture', userId, accountSource: 'alipay', documentType: 'fund_portfolio', mimeType: 'image/png',
    storagePath: '/work/C/synthetic-only.png', sha256: account.sourceSha256, sizeBytes: 1,
    capturedAt: now, status: 'confirmed', confirmedAt: now, confirmedBy: 'synthetic-test-only',
  } })
  for (const [rowIndex, assetId, rowType, fields] of [
    [0, null, 'account_summary', { accountId, availableCash: 3000, totalAssets: 10000 }],
    [1, 'mixed', 'holding', { accountId, symbol: '009725', marketValue: 7000 }],
  ] as const) {
    await prisma.screenshotCaptureRow.create({ data: { captureId: 'fixture', assetId, rowType, rowIndex,
      fieldsJson: JSON.stringify(fields), importKey: rowType, status: 'confirmed', confirmedAt: now } })
  }
  await assert.rejects(readExposure(), noSource)

  // A mixed allocation must come from a dated source, never a handcrafted direct_position vector.
  const mix = { normalizedStockPct: 200 / 7, normalizedBondPct: 400 / 7, normalizedGoldPct: 100 / 7 }
  await prisma.fundExposureSnapshot.create({ data: {
    id: 'synthetic-fund', assetId: 'mixed', reportDate: now, publishedAt: now, capturedAt: now,
    exposureType: 'reported_allocation', sourceProvider: 'synthetic', sourceRef: 'synthetic:mix', sourceHash: hash(mix),
    ...mix, recognizedRiskPct: 100, normalizationMethod: 'synthetic', confidence: 'synthetic', uncertaintyPctPoint: 0,
    schemaVersion: 'fams.fund-exposure-snapshot.v1', policyVersion: 'fams.portfolio-exposure-policy.v1',
  } })
  const positions = await prisma.position.findMany({ where: { userId, status: 'open' }, include: { asset: true } })
  const inputs = await funds.preparePositionInputs(positions, now, 'read')
  assert.equal(inputs.length, 2)
  assert.equal(inputs.find(row => row.positionId === 'holding')?.snapshot?.id, 'synthetic-fund')
  assert.equal(inputs.find(row => row.positionId === 'cash')?.directBucket, 'cash')
  assert.ok(inputs.every(row => !row.blocker))
  const seed = await allocation.materializeCurrentPlan(userId, now)
  assert.equal(seed.sourceReconciliation?.status, 'exact')
  assert.ok(seed.portfolioExposureSnapshotId)
  assert.equal(seed.dataQuality.status, 'ready')
  const source = await readExposure()
  const head = { id: seed.portfolioExposureSnapshotId, inputHash: seed.exposureInputHash }
  assert.equal(source.headMatchesMaterial, true)
  assert.deepEqual(source.head, head)
  assert.equal(source.captureId, 'fixture')
  assert.equal(source.exposure.accountTotalEvidenceRef, account.sourceRef)
  assert.equal(source.exposure.unreconciledAccountValue, 0)
  assert.equal(source.exposure.accountTotal, Number(pp.accountTotal))
  assert.deepEqual(source.exposure.fundExposureInputs.map(row => row.snapshotId), ['synthetic-fund'])
  for (const key of ['cash', 'bond', 'equity', 'gold'] as const)
    assert.equal(source.exposure.effectiveExposure[key].amount, Number(pp.capacity.accountAmounts[key]), key)
  const config = { schemaVersion: 'fams.portfolio-strategy-config.v1', role: 'target_policy',
    accountScope: 'alipay_investment_account', outsideCashIncluded: false, accountTotal: 10000,
    weights: pp.terminalWeights, asOf, sourceRef: 'synthetic-target', sourceHash: hash(pp.terminalWeights),
    rebalance: { reviewFrequency: 'weekly_last_common_trading_day', driftThresholdPercentagePoints: 3,
      comparison: 'strictly_greater_than', executionTiming: 'next_common_trading_day_close' },
    transitionSchedule: [], instrumentSlices: [], sourceOperationId: 'synthetic-target-only' }
  await prisma.managedStrategyConfigVersion.create({ data: { userId, strategyKey: 'defensive_permanent_portfolio',
    version: 1, status: 'active', schemaVersion: config.schemaVersion, configJson: JSON.stringify(config),
    configHash: hash(config), createdBy: userId } })
  const target = await strategies.getCurrentAdviceTargetUsing(prisma, userId)
  assert.deepEqual(target.config.weights, pp.terminalWeights)
  assert.notDeepEqual(target.config.weights, pp.stage.weights)
  assert.equal(target.configHash, hash(config))

  const before = await effects()
  assert.equal(before.exposure.length, 1)
  assert.equal(before.positions, 2)
  assert.equal(before.plan, null)
  assert.deepEqual([before.advice, before.actions, before.executions, before.reviews.length], [0,0,0,0])
  await assert.rejects(readExposure(factCtx, { ...account, sourceSha256: hash('wrong') }), unbound)
  const wrong = { ...factCtx.snapshot, cash: { ...factCtx.snapshot.cash, availableAmount: '3000.01' } }
  await assert.rejects(readExposure({ ...factCtx, snapshot: wrong }), unbound)
  const pinned = await prisma.$transaction(tx => allocation.persistCurrentAdviceExposureUsing(tx, userId, source, now))
  assert.equal(pinned.id, head.id)
  assert.equal(pinned.inputHash, head.inputHash)
  assert.deepEqual(await readExposure(), source)
  assert.deepEqual(await effects(), before)
  assert.equal(planning.qualifications.size, 0)
  assert.equal(planning.verifiedPlanning?.size, 0)
  t.diagnostic('legacy exposure: confirmed capture, one mixed source, matching four buckets; same head, zero grants')
})
`
}
