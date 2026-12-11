/**
 * Frontend static verification for the FSI-1 rework.
 *
 * Two kinds of checks:
 *
 *   - pure behaviour checks on the display rules, imported directly and executed;
 *   - source checks on the panel: the three layers save what their layer requires, the
 *     options come from real data, the strategy selector is not pinned to C4, the percent
 *     formatters are not shared, and nothing on the page can place an order.
 *
 *   node ../backend/node_modules/tsx/dist/cli.mjs scripts/verify-fsi1-c4-shadow-static.ts
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  c4ScopeEligible, comparisonRows, duplicateWarningText, formatNumber, formatPercentPointDelta,
  formatPercentPoints, formatRatioAsPercent, historicalMetricRows, inheritanceText, layerRequirementText,
  lifecycleBadge, missingLayerFields, pendingMessage, robustnessRows,
} from '../src/components/investment-workflow/c4ShadowDisplay'

const HERE = dirname(fileURLToPath(import.meta.url))
const SRC = resolve(HERE, '../src')

const checks: string[] = []
const check = (label: string, condition: boolean) => {
  assert.ok(condition, label)
  checks.push(label)
  console.log(`[fsi1-frontend] ${label} ok`)
}

const read = (...parts: string[]) => readFileSync(join(SRC, ...parts), 'utf8')

function main() {
  // --- percent points and ratios must never share a formatter --------------------
  check('a percent-point metric renders as 18.27%', formatPercentPoints(18.2689074535) === '18.27%')
  check('a percent-point metric is never multiplied by 100', !formatPercentPoints(18.2689074535).includes('1826'))
  check('a ratio target weight renders 0.10 as 10.00%', formatRatioAsPercent(0.1) === '10.00%')
  check('a ratio target weight renders 0.1575 as 15.75%', formatRatioAsPercent(0.1575) === '15.75%')
  check('a zero ratio renders as 0.00%', formatRatioAsPercent(0) === '0.00%')
  check('the two formatters disagree on purpose', formatPercentPoints(0.1) === '0.10%' && formatRatioAsPercent(0.1) === '10.00%')
  check('a percent-point delta renders with pp, not %', formatPercentPointDelta(-41.9508806) === '-41.95pp')
  check('a missing number renders as unavailable in every formatter',
    formatPercentPoints(null) === 'unavailable' && formatRatioAsPercent(undefined) === 'unavailable'
    && formatNumber(Number.NaN) === 'unavailable' && formatPercentPointDelta(null) === 'unavailable')

  // --- historical metric rows are percent points ------------------------------------
  const metricRows = historicalMetricRows({ totalReturnPercent: 62.0494331, annualizedReturnPercent: 18.2689074535, maxDrawdownPercent: 14.1497575184 })
  check('historical metrics render as percent points',
    metricRows.find((row) => row.key === 'annualizedReturnPercent')?.value === '18.27%'
    && metricRows.find((row) => row.key === 'totalReturnPercent')?.value === '62.05%')
  check('robustness deltas render as pp',
    robustnessRows({ leaveOneStock: { worstDeltaVsDefaultPercent: -41.9508806 } }).some((row) => row.value === '-41.95pp'))

  // --- comparison rows use the ratio formatter --------------------------------------
  const rows = comparisonRows({
    candidateTargetWeight: 0.1,
    baselineTargetWeight: 0.08,
    rawReferencePrice: 1263,
    actualShadowFill: null,
    intendedExecutionDate: '2026-10-20',
    groupId: 'financial_leaders',
    selectedByCandidate: true,
    selectedByBaseline: true,
  }, false)
  check('a C4 target weight of 0.10 shows as 10.00%', rows.find((row) => row.key === 'candidate')?.value === '10.00%')
  check('a baseline target weight of 0.08 shows as 8.00%', rows.find((row) => row.key === 'baseline')?.value === '8.00%')
  check('the C4 minus baseline delta shows as 2.00%', rows.find((row) => row.key === 'delta')?.value === '2.00%')
  check('the reference price is a plain number, not a percentage', rows.find((row) => row.key === 'rawPrice')?.value === '1263.00')
  check('the shadow fill is never invented', rows.find((row) => row.key === 'fill')?.value === 'unavailable')
  check('the actual PnL is never inferred from the shadow ledger', rows.find((row) => row.key === 'actual')?.value?.includes('影子账本不推断实际盈亏') === true)

  // --- layer requirements -----------------------------------------------------------
  check('the account layer requires no symbol', missingLayerFields('account', { accountKey: '同花顺', basketId: '', symbol: '' }).length === 0)
  check('the account layer requires an account', missingLayerFields('account', { accountKey: '', basketId: '', symbol: '' }).length === 1)
  check('the basket layer requires a basket but no symbol', missingLayerFields('basket', { accountKey: '同花顺', basketId: '核心仓', symbol: '' }).length === 0
    && missingLayerFields('basket', { accountKey: '同花顺', basketId: '', symbol: '' }).length === 1)
  check('the instrument layer requires a symbol', missingLayerFields('instrument', { accountKey: '同花顺', basketId: '', symbol: '' }).length === 1)
  check('the layer requirement text states what each layer needs',
    layerRequirementText('account').includes('不需要代码') && layerRequirementText('basket').includes('篮子')
    && layerRequirementText('instrument').includes('代码'))

  // --- inheritance and lifecycle labels ---------------------------------------------
  check('a legacy resolution source is labelled as the compatibility adapter', inheritanceText('legacy_position').includes('旧持仓策略'))
  check('the forward shadow lifecycle gets the shadow badge', lifecycleBadge('forward_shadow').label === 'shadow')
  check('a planned lifecycle is labelled planned', lifecycleBadge('planned').label === 'planned')
  check('the pending message names the freeze date and refuses backfill',
    pendingMessage('2026-10-16', true).includes('2026-10-16') && pendingMessage('2026-10-16', true).includes('不能使用历史数据补写'))
  check('no pending message when the shadow is running', pendingMessage('2026-10-16', false) === '')
  check('duplicate exposure is reported without any auto resolution',
    duplicateWarningText([{ scope: 'instrument', accountKey: '同花顺', basketId: '核心仓' }]).includes('不删除、不迁移、不合并'))
  check('only a C4 effective strategy may enter the C4 shadow',
    c4ScopeEligible('a_share_industry_leader_c4_shadow') === true && c4ScopeEligible('dividend_low_vol') === false && c4ScopeEligible(null) === false)

  // --- panel source checks ------------------------------------------------------------
  const panel = read('components/investment-workflow/C4ShadowStrategyPanel.tsx')
  const service = read('services/assetStrategyService.ts')
  const display = read('components/investment-workflow/c4ShadowDisplay.ts')
  const positions = read('pages/Positions.tsx')

  check('the panel is mounted on the existing Positions page', positions.includes('C4ShadowStrategyPanel'))
  check('the panel does not create a standalone static page', !positions.includes('<html') && !panel.includes('ReactDOM'))

  check('the panel saves the account layer without requiring a symbol',
    /scope === 'instrument' \? symbolInput : undefined/.test(panel)
    && /\n\s+scope,\n/.test(panel))
  check('the panel saves the basket layer with a basket and without a symbol',
    /scope === 'basket' \? \(basketInput \|\| basketId\) : undefined/.test(panel))
  check('the panel validates the layer requirements before saving',
    panel.includes('missingLayerFields(scope') && panel.includes('layerRequirementText(scope)'))
  check('the account options come from the real account endpoint',
    panel.includes('assetStrategyService.getAccounts(userId)') && panel.includes('accounts.map('))
  check('no account or basket name is hardcoded as a fixed option',
    !panel.includes('ths_a') && !panel.includes('ths_b') && !panel.includes("value: 'growth'") && !panel.includes("value: 'value'"))
  check('a basket the user types stays selectable', panel.includes('basketInput') && panel.includes('merged.push(basketInput)'))
  check('the strategy selector is driven by the catalog, not pinned to C4',
    panel.includes('strategies.map(') && !/disabled=\{(true|)\}/.test(panel.replace(/\s/g, '')) )
  check('the panel reads the legacy assignments through the adapter',
    panel.includes('getLegacyAssignments(userId)') && panel.includes('conflict'))
  check('an explicit conflict is surfaced instead of being hidden', panel.includes('explicit_conflict'))
  check('the C4 run is refused for a scope whose effective strategy is not C4',
    panel.includes('c4ScopeEligible('))
  check('the panel shows the decision date, the intended execution date and the model state date',
    panel.includes('decisionDate') && panel.includes('intendedExecutionDate')
    && panel.includes('modelPortfolioState?.c4?.stateAsOf'))
  check('the panel renders target weights with the ratio formatter only',
    panel.includes('formatRatioAsPercent(') && !panel.includes('formatPercentPoints('))
  check('historical metrics use the percent-point formatter', panel.includes('historicalMetricRows('))

  // No control on this page may place an order.
  const buttonLabels = [...panel.matchAll(/<Button[^>]*>([\s\S]*?)<\/Button>/g)].map((match) => match[1])
  const forbidden = ['下单', '买入', '卖出', '创建订单', '委托', '成交', '立即交易']
  for (const label of buttonLabels) {
    for (const word of forbidden) {
      check(`no button label contains ${word}`, !label.includes(word))
    }
  }
  check('the page declares it cannot create an order', panel.includes('不创建订单') && panel.includes('不成交'))
  check('no misleading live-trading claim appears in the panel',
    !panel.includes('已验证可实盘') && !panel.includes('正式启用') && !panel.includes('可实盘'))
  check('the service client has no order or trade endpoint',
    !service.includes('/orders') && !service.includes('/trades') && !service.includes('placeOrder') && !service.includes('createOrder'))
  check('the service client posts only to the assignment and shadow-run endpoints',
    [...service.matchAll(/method: 'POST', body: JSON\.stringify\(input\)/g)].length >= 1
    && service.includes('/asset-strategy-assignments') && service.includes('/c4-forward-shadow/runs'))
  check('the percent-point formatter is not exported as a general percent formatter',
    display.includes('formatPercentPoints') && display.includes('formatRatioAsPercent')
    && !/export function formatPercent\(/.test(display))

  // --- E: the trading date comes from the backend, never from a local guess ----------
  check('the panel never constructs a trading date itself',
    !panel.includes('nextSessionAfter') && !/getUTCDay\(\)/.test(panel) && !panel.includes('new Date().toISOString().slice(0, 10)'))
  check('the panel offers the dates the backend reported',
    panel.includes('readiness?.availableTradingDates') && panel.includes('readiness?.suggestedTradingDate')
    && panel.includes('readiness?.latestClosedCompleteTradingDate'))
  check('the run is disabled when the backend has no usable session',
    panel.includes('disabled={!migrationReady || !accountKey || !tradingDate}'))
  check('the panel states that the shadow cannot produce a forward return',
    panel.includes('没有虚拟成交') && panel.includes('不能据此计算前瞻收益'))

  // --- F: an unmigrated database degrades instead of crashing ----------------------
  check('the panel renders a migration-required alert', panel.includes('数据库迁移尚未执行'))
  check('saving and running are disabled while the migration is missing',
    panel.includes('disabled={!migrationReady}') && panel.includes("if (!migrationReady)"))
  check('a MIGRATION_REQUIRED response is handled instead of thrown',
    panel.includes('isMigrationRequired(error)') && service.includes('MIGRATION_REQUIRED_CODE'))
  check('the degraded path still loads the catalog and readiness',
    panel.includes('getC4ResearchReadiness()') && panel.includes('migrationReady'))
  check('the date and migration state come from the readiness contract',
    service.includes('suggestedTradingDate: string | null') && service.includes('migrationReady: boolean')
    && service.includes('availableTradingDates: string[]'))

  console.log(JSON.stringify({
    schemaVersion: 'fams.fsi1-frontend-static-checks.v1',
    status: 'passed',
    checks: checks.length,
    formatting: { percentPoints: '18.27%', ratioTargetWeight: '10.00%', percentPointDelta: '-41.95pp' },
    orderCapableControls: 0,
  }, null, 2))
}

try {
  main()
} catch (error) {
  console.error(error)
  process.exitCode = 1
}
