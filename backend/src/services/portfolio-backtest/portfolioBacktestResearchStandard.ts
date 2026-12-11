/**
 * Canonical research contract for the four-bucket portfolio study.
 *
 * This object is persisted with every new long-horizon run.  It deliberately
 * separates research evidence from execution authority: satisfying the
 * backtest gates does not unlock an order path.
 */
export const PORTFOLIO_BACKTEST_RESEARCH_STANDARD = {
  standardId: 'fams.portfolio-backtest-research-standard',
  version: '1.2.0',
  status: 'review',
  intendedUse: [
    'compare strategic four-bucket allocations on one frozen data snapshot',
    'measure return, drawdown, entry-time sensitivity and turnover',
    'support a human-reviewed allocation-policy decision',
  ],
  prohibitedUse: [
    'claim product-level historical performance from asset-class proxies',
    'derive an executable order from a backtest result alone',
    'reuse a cropped cumulative curve as a new entry-date simulation',
    'use information published after a simulated decision date',
  ],
  evidenceRules: [
    'all compared strategies share the same source hash and common trading calendar',
    'current allocation uses the latest ready economic-exposure lookthrough snapshot',
    'historical product holdings are not inferred from the latest holdings disclosure',
    'missing observations fail closed; gold and FX may only use a strictly prior observation within seven calendar days',
    'entry-date studies reinitialize weights and rerun the strategy from the next common trading day',
    'base and stressed costs are reported separately',
  ],
  validationGates: [
    'requested-history coverage is at least 90 percent',
    'weights are finite, non-negative and sum to 100 percent',
    'source payload is checksummed and the persisted payload is verified on read',
    'weekly decision and next-common-trading-day execution have no same-day lookahead',
    'rolling entry cohorts include return and maximum drawdown, with sample counts disclosed',
    'asset attribution reports both share of total portfolio profit and contribution relative to initial capital, with denominators named explicitly',
    'strategic recommendations include deterministic disaster scenarios and an explicit risk-control state',
    'research output cannot create or submit an external order',
  ],
  decisionUseTiers: {
    research: 'backtest gates passed; suitable for comparison only',
    manualGuidance: 'requires a fresh lookthrough snapshot, release evidence, pending-trade reconciliation and settlement-day recalculation',
    transactionGrade: 'requires formal data qualification, independent validation, human sign-off and an explicitly unlocked execution gate',
  },
} as const

