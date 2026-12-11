import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { buildPortfolioDecisionKernel } from '../src/services/allocation/portfolioDecisionKernel.js'

const root = resolve(process.cwd(), '..')
const paths = {
  plan: resolve(root, 'backend/src/services/allocation/portfolioAllocationPlanService.ts'),
  snapshot: resolve(root, 'backend/src/services/allocation/portfolioDecisionSnapshotService.ts'),
  position: resolve(root, 'backend/src/services/position/positionService.ts'),
  analysis: resolve(root, 'backend/src/services/analysis/analysisService.ts'),
  mcp: resolve(root, 'backend/src/services/mcp/portfolioWorkflowFacade.ts'),
  api: resolve(root, 'backend/src/routes/portfolioBacktest.ts'),
  ui: resolve(root, 'frontend/src/pages/StrategyWorkspace.tsx'),
}

const sources = Object.fromEntries(await Promise.all(Object.entries(paths).map(async ([key, path]) => [
  key,
  await readFile(path, 'utf8'),
]))) as Record<keyof typeof paths, string>

type Check = { id: string; pass: boolean; detail: string }
const checks: Check[] = []
const check = (id: string, pass: boolean, detail: string) => checks.push({ id, pass, detail })

// The single pure kernel is deterministic and enforces the strict (> 3pp) trigger.
const kernelInput = {
  asOfDate: '2026-10-25',
  accountTotal: 400_000,
  currentWeights: { cash: 10, gold: 12, bond: 48, equity: 30 },
  terminalTargetWeights: { cash: 10, gold: 30, bond: 30, equity: 30 },
  stages: [{
    stageId: 'S0', name: '稳定现金层', startDate: '2026-10-01', endDate: '2026-12-31',
    weights: { cash: 10, gold: 15, bond: 45, equity: 30 },
  }],
  driftThresholdPercentagePoints: 3,
} as const
const kernel = buildPortfolioDecisionKernel(kernelInput)
const replay = buildPortfolioDecisionKernel(kernelInput)
assert.equal(kernel.decisionKernelHash, replay.decisionKernelHash)
assert.equal(kernel.bucketDecisions.find((item) => item.bucket === 'gold')?.recommendedAdjustmentAmount, null)
assert.equal(kernel.bucketDecisions.find((item) => item.bucket === 'bond')?.recommendedAdjustmentAmount, null)
check('UD-01', true, '统一纯决策内核可重复，恰好 3pp 不产生建议金额。')

check(
  'UD-02',
  /decisionKernel:\s*plan\?\.decisionKernel/.test(sources.plan)
    && /decisionKernelHash/.test(sources.plan)
    && /decisionSnapshotBinding/.test(sources.plan),
  '活动计划哈希必须包含 decisionKernel，并公开不可变决策快照绑定。',
)

check(
  'UD-03',
  /decisionKernelBindingValid/.test(sources.plan)
    && /decision\.evidenceContract\?\.decisionKernelHash/.test(sources.plan)
    && /candidate\.plan\?\.decisionKernel\?\.decisionKernelHash/.test(sources.plan),
  '活动计划读取必须逐次证明快照 decisionKernelHash 与计划 decisionKernelHash 相同；仅 planHash 相同不足以证明决策内容绑定。',
)

check(
  'UD-04',
  /decisionBindingValid/.test(sources.position)
    && /dynamicValidity\?\.status\s*===\s*['"]ready_for_manual_review['"]/.test(sources.position)
    && /decisionKernelHash/.test(sources.position),
  'Positions 仅可在 planHash、decisionKernelHash、snapshotId/integrity 和动态有效性全部通过时覆盖阶段目标。',
)

const analysisAllocationStart = sources.analysis.indexOf('private buildAlipayAllocationSuggestions')
const analysisAllocationEnd = sources.analysis.indexOf('\n  private ', analysisAllocationStart + 40)
const analysisAllocation = sources.analysis.slice(
  analysisAllocationStart,
  analysisAllocationEnd > analysisAllocationStart ? analysisAllocationEnd : sources.analysis.length,
)
check('UD-05A', analysisAllocationStart >= 0, '必须存在支付宝组合建议构建器。')
check(
  'UD-05B',
  /decisionBindingValid/.test(analysisAllocation)
    && /blocked_by_missing_or_stale_decision_authority/.test(analysisAllocation)
    && /suggestedAmount:\s*undefined/.test(analysisAllocation),
  'Analysis 缺少或失效的统一决策权威时必须只返回阻断证据，禁止退回旧分桶并给 suggestedAmount。',
)
check(
  'UD-05C',
  !/strategy:\s*ALIPAY_ALLOCATION_STRATEGY\.id[\s\S]{0,1600}suggestedAmount:\s*amount/.test(analysisAllocation),
  '旧支付宝分桶不得重新成为带金额的有效建议。',
)

check(
  'UD-06',
  /positionService/.test(sources.mcp)
    && /getApprovedAllocationPlan\(userId\)/.test(sources.mcp)
    && /decisionBindingValid/.test(sources.mcp),
  'MCP 必须消费与 Positions 相同的统一决策投影，并显式公开决策绑定是否有效，不能并列暴露旧计划作为建议权威。',
)

check(
  'UD-07',
  /decisionKernelBindingValid/.test(sources.api)
    && /decisionSnapshotId/.test(sources.api)
    && /decisionKernelHash/.test(sources.api),
  '3.1 active-plan API 必须返回可复核的 planHash、decisionKernelHash、decisionSnapshotId 及绑定结论。',
)

check(
  'UD-08',
  /decisionSnapshot\?\.id/.test(sources.ui)
    && /decisionKernelHash/.test(sources.ui)
    && /executionEligible/.test(sources.ui),
  '3.1 页面必须可见快照 ID、内核哈希和执行资格，不能只显示截断的 decisionHash。',
)

check(
  'UD-09',
  /transaction_grade_candidate/.test(sources.plan)
    && /approval\?\.decision\s*===\s*['"]approve_for_manual_review['"]/.test(sources.plan)
    && /orderCreateAllowed:\s*false/.test(sources.mcp),
  '非 transaction_grade_candidate 不得 executionEligible；即使人工复核也不得解锁外部订单。',
)

check(
  'UD-10',
  /activePlanHash/.test(sources.snapshot)
    && /decisionKernelHash/.test(sources.snapshot)
    && /integrity/.test(sources.snapshot)
    && /referenceColumnsMatch/.test(sources.snapshot),
  '不可变决策快照必须绑定活动计划、统一内核并在读取时复算完整性。',
)

const failures = checks.filter((item) => !item.pass)
const result = {
  schemaVersion: 'portfolio.unified-decision-authority.acceptance.v1',
  status: failures.length === 0 ? 'PASS' : 'FAIL',
  scope: 'source_contract_and_pure_kernel_no_dev_database_write',
  checks,
  failureCount: failures.length,
}
console.log(JSON.stringify(result, null, 2))
assert.equal(failures.length, 0, `统一决策权威链仍有 ${failures.length} 项未闭环：${failures.map((item) => item.id).join(', ')}`)
