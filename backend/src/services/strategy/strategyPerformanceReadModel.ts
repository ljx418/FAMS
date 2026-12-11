import { prisma } from '../../db/prisma.js'
import { listAssetStrategies } from './assetStrategyCatalog.js'
import { forwardPerformanceService } from '../investment-workflow/forwardPerformanceService.js'

type PerformanceKind = 'historical_backtest' | 'advice_simulation' | 'forward_shadow' | 'actual'
const kinds: PerformanceKind[] = ['historical_backtest', 'advice_simulation', 'forward_shadow', 'actual']

export const strategyPerformanceReadModel = {
  async read(userId: string) {
    const latestPortfolio = await prisma.operation.findFirst({
      where: { userId, type: 'alipay_portfolio_comparison_run', status: { in: ['completed', 'partial'] } },
      orderBy: { requestedAt: 'desc' }, select: { id: true, status: true, completedAt: true, artifactRefsJson: true },
    })
    const c4 = await forwardPerformanceService.report({ userId, accountKey: '同花顺', basketId: '' }).catch(() => null)
    const entries = listAssetStrategies().flatMap(strategy => kinds.map(kind => {
      const base = {
        strategyId: strategy.strategyId, strategyName: strategy.displayName, accountScope: strategy.accountScope,
        strategyVersion: strategy.candidateId || strategy.researchBaselineId || 'legacy_unknown', kind,
        currency: null, benchmark: null, period: null, metrics: null, runId: null, evidenceRefs: [] as string[],
        coverage: { status: 'insufficient', reason: 'no_verified_result_for_strategy_kind' }, asOf: null,
      }
      if (strategy.strategyId === 'defensive_permanent_portfolio' && kind === 'historical_backtest' && latestPortfolio) return {
        ...base, runId: latestPortfolio.id, asOf: latestPortfolio.completedAt?.toISOString() || null,
        evidenceRefs: JSON.parse(latestPortfolio.artifactRefsJson || '[]'),
        coverage: { status: latestPortfolio.status === 'completed' ? 'sufficient' : 'partial', reason: latestPortfolio.status === 'completed' ? null : 'operation_partial' },
      }
      if (strategy.strategyId === 'a_share_industry_leader_c4_shadow' && kind === 'forward_shadow' && c4) return {
        ...base, asOf: new Date().toISOString(), metrics: c4,
        coverage: { status: (c4 as any).status === 'sufficient' ? 'sufficient' : 'insufficient', reason: (c4 as any).blockedReasons?.join(',') || 'forward_observation_not_sufficient' },
      }
      return base
    }))
    return {
      schemaVersion: 'fams.strategy-performance-read-model.v1', generatedAt: new Date().toISOString(), userId, entries,
      disclosure: '不同来源绩效不合并；缺流水、版本、币种或足够观察期时返回 insufficient，不以回测替代实仓。',
      prohibitedActions: ['ADD', 'REDUCE', 'ORDER_CREATE', 'AUTO_TRADE'],
    }
  },
}
