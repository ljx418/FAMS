import 'dotenv/config'
import { prisma } from '../src/db/prisma.js'
import { lookthroughLongHorizonService } from '../src/services/portfolio-backtest/lookthroughLongHorizonService.js'

async function main() {
  const result = await lookthroughLongHorizonService.runAndPersist({
    userId: 'default',
    requestedYears: 25,
    requestedStartDate: '2001-01-01',
    driftThresholdPercentagePoints: 3,
    additionalStrategies: [],
    idempotencyKey: 'portfolio-lookthrough-price-aware-comparator:2026-10-25:v2-robustness',
    createdBy: 'agent',
  })
  const loaded = await lookthroughLongHorizonService.load(result.operation.id, 'default')
  if (!loaded.study.workflowComparatorResearch) {
    throw new Error('price_aware_workflow_comparator_missing_from_saved_study')
  }
  if (!loaded.study.workflowComparatorResearch.robustness) {
    throw new Error('price_aware_workflow_robustness_missing_from_saved_study')
  }
  if (loaded.study.workflowComparatorResearch.robustness.noLookaheadAudit.status !== 'PASSED') {
    throw new Error('price_aware_workflow_no_lookahead_audit_failed')
  }
  await lookthroughLongHorizonService.setDefault({
    userId: 'default',
    operationId: result.operation.id,
    pinnedBy: 'agent:portfolio-lookthrough-price-aware-comparator',
  })
  console.log(JSON.stringify({
    status: 'PASS',
    operationId: result.operation.id,
    reused: result.reused,
    defaultUpdated: true,
    staticStrategyCount: loaded.study.strategies.length,
    dynamicComparator: {
      strategyId: loaded.study.workflowComparatorResearch.strategyId,
      status: loaded.study.workflowComparatorResearch.status,
      startDate: loaded.study.workflowComparatorResearch.period.startDate,
      endDate: loaded.study.workflowComparatorResearch.period.endDate,
      actualYears: loaded.study.workflowComparatorResearch.robustness.actualCommonSample.actualYears,
      rollingEntrySamples: loaded.study.workflowComparatorResearch.robustness.rollingEntry.samples.length,
      parameterVariants: loaded.study.workflowComparatorResearch.robustness.parameterNeighborhood.variants.length,
      costScenarios: loaded.study.workflowComparatorResearch.robustness.costScenarios.length,
      noLookaheadAudit: loaded.study.workflowComparatorResearch.robustness.noLookaheadAudit,
      independentReviewStatus: loaded.study.workflowComparatorResearch.robustness.independentReviewStatus,
    },
  }, null, 2))
}

main()
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(async () => {
    await prisma.$disconnect().catch(() => undefined)
  })
