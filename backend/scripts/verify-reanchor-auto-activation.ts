import assert from 'node:assert/strict'
import { prisma } from '../src/db/prisma.js'
import { downtrendReanchorService } from '../src/services/strategy/downtrendReanchorService.js'
import type { DowntrendDefensiveConfig } from '../src/services/strategy/gridStrategyService.js'

const userId = `reanchor-auto-${Date.now()}`
const config: DowntrendDefensiveConfig = {
  schemaVersion: 'fams.grid-strategy.v2',
  templateId: 'auto_aged_test',
  name: '自动老化重锚回归',
  mode: 'downtrend_defensive',
  status: 'active',
  fixedAnchor: { price: 100, asOf: '2026-09-15T15:00:00+08:00', reanchorOnlyAfter: ['completed_fill_cycle'] },
  allocation: { core: 800, satellite: 200, reboundExit: 0, hardCap: 1000 },
  riskPolicy: { cashFloorPercent: 5, feeReserve: 0, unfilledSellProceedsCountAsCash: false, pauseRule: null },
  levels: [{ orderRef: 'buy-1', side: 'buy', price: 96, quantity: 100, orderRole: 'capacity_build', activationStatus: 'active', rationale: '测试档位' }],
}

try {
  await prisma.user.create({ data: { id: userId, email: `${userId}@local.test`, name: 'Reanchor auto test', passwordHash: 'test-only' } })
  const review = await prisma.dailyReviewRun.create({ data: { userId, sessionType: 'manual', triggerSource: 'agent', status: 'running' } })
  const chart = ['16', '17', '18', '21', '22', '23'].map((day, index) => ({
    date: `2026-09-${day}`,
    close: 99 - index,
    ma5: 100 - index,
  }))
  const evaluation = downtrendReanchorService.evaluate({
    symbol: 'AUTO01', assetType: 'stock', market: 'CN', config,
    latestCompletedDate: '2026-09-23', latestCompletedClose: 94, livePrice: 94, atr14: 2,
    chart, completedFillCycle: false,
  })
  assert(evaluation.reasonCodes.includes('aged_anchor_drift'))
  const built = downtrendReanchorService.buildCandidate({ config, evaluation, assetType: 'stock', market: 'CN' })
  const persisted = await downtrendReanchorService.createCandidate({
    userId, reviewId: review.id, symbol: 'AUTO01', name: '自动老化测试', market: 'CN', assetType: 'stock',
    source: 'legacy_strategy_state', sourceStrategyVersionId: null, sourceConfig: config,
    candidateConfig: built.config, evaluation, levelDiffs: built.levelDiffs, formula: built.formula,
    suggestionOnly: false,
  })
  const activated = await downtrendReanchorService.activateCandidate({
    userId, reviewId: review.id, versionId: persisted.candidateStrategyVersionId,
    activation: 'aged_policy', activatedBy: 'workflow_policy:test',
  })
  assert.equal(activated.state, 'auto_activated')
  assert.equal(activated.candidateConfig.fixedAnchor.price, 94)
  const active = await prisma.strategyVersion.findUnique({ where: { id: persisted.candidateStrategyVersionId } })
  assert.equal(active?.isActive, true)
  const validation = JSON.parse(active?.validationJson || '{}')
  assert.equal(validation.reanchor.activation.mode, 'aged_policy')
  assert.equal(validation.reanchor.activation.createsBrokerOrder, false)
  process.stdout.write(JSON.stringify({ status: 'PASS', state: activated.state, oldAnchor: 100, newAnchor: 94, brokerOrdersCreated: 0 }, null, 2) + '\n')
} finally {
  await prisma.user.delete({ where: { id: userId } }).catch(() => undefined)
  await prisma.$disconnect()
}
