#!/usr/bin/env node
/**
 * DLV3-DATA-201 — freeze the L1 universe and partition plan.
 *
 * This runs BEFORE any network acquisition. It freezes the L1 research
 * window, the warm-up window, the forbidden hold-out, the universe RULE, the
 * expected-identity SCHEMA and how every coverage denominator is constructed.
 *
 * The decisive property: denominators are produced by the frozen PLAN RULE
 * applied to frozen inputs. They are never back-derived from whatever files
 * happened to download successfully. A domain that comes back empty or
 * partial therefore INCREASES `missing`, it never shrinks the base.
 *
 * L1 is mechanism pre-validation over the first three years of the formal
 * five-year window. It carries no trading meaning and is not the formal
 * backtest.
 */

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveScope } from '../../../src/research/dividend-low-vol-stock-v3/data/l1-scope.js';

const BACKEND_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const REPO_ROOT = join(BACKEND_ROOT, '..');
const SNAP = join(BACKEND_ROOT, 'data/research/dividend-low-vol-stock-v3/snapshots');
const PROTOCOL_HASH = 'dae923d2d33119a8f8919c08a38a81c352d8d4746acca3cadeb8d35ab8552821';

const argv = process.argv.slice(2);
function arg(name: string, dflt = ''): string {
  const f = `--${name}`;
  const i = argv.indexOf(f);
  return i >= 0 && argv[i + 1] !== undefined && !argv[i + 1]!.startsWith('--') ? argv[i + 1]! : dflt;
}
const RUN_ID = arg('run-id', '');
const SCOPE = resolveScope(arg('scope', 'l1'));
const SCRATCH = arg('scratch', join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3', 'l1-runs', RUN_ID || 'unassigned'));
if (!RUN_ID) {
  process.stderr.write('--run-id is required (e.g. P2-L1-20260101T000000Z)\n');
  process.exit(2);
}

// ---------------------------------------------------------------- frozen L1 scope
export const L1 = {
  runId: RUN_ID,
  dataLevel: SCOPE.dataLevel,
  gateId: SCOPE.gateId,
  protocolHash: PROTOCOL_HASH,
  /** The research window: L1 covers three years, L2 the full five. */
  decisionWindow: SCOPE.decisionWindow,
  /**
   * Signal and state warm-up. It must be able to compute 250d / 60d drawdown
   * and 3y dividend history at the FIRST decision date, so warm-up is a
   * separate, explicit range.
   */
  warmupWindow: SCOPE.warmupWindow,
  /** The final hold-out. Never loaded, never used for selection or gap-filling. */
  forbiddenHoldout: { from: SCOPE.holdoutFrom, to: '2026-09-30' },
  /** Everything strictly after the scope ceiling is out of scope. */
  temporalScopeCeiling: SCOPE.scopeCeiling,
  membershipAnchorDate: SCOPE.membershipAnchor,
  benchmarkCode: 'sh000300',
} as const;

/** Every domain L1 must cover, with its frozen expected-shape rule. */
export const L1_DOMAINS = [
  { id: 'historical_index_membership', provider: 'baostock', endpoint: 'query_hs300_stocks', unitOfIdentity: 'effectiveDate', cadence: 'month_end' },
  { id: 'raw_daily_prices_and_trade_status', provider: 'baostock', endpoint: 'query_history_k_data_plus', unitOfIdentity: 'tradeDate', adjustflag: '3', cadence: 'daily' },
  { id: 'profit_and_cashflow_fundamentals', provider: 'baostock', endpoint: 'query_profit_data + query_cash_flow_data', unitOfIdentity: 'statDate', cadence: 'quarterly' },
  { id: 'corporate_actions_and_dividends', provider: 'baostock', endpoint: 'query_dividend_data', unitOfIdentity: 'announcementDate', cadence: 'event' },
  { id: 'historical_industry_intervals', provider: 'baostock', endpoint: 'query_stock_industry', unitOfIdentity: 'updateDate', cadence: 'on_change' },
  { id: 'security_master_and_listing_history', provider: 'baostock', endpoint: 'query_stock_basic + trade dates', unitOfIdentity: 'code', cadence: 'per_security' },
  { id: 'point_in_time_market_cap_and_valuation', provider: 'derived', endpoint: 'PIT totalShare x raw close', unitOfIdentity: 'tradeDate', cadence: 'daily', derivation: 'marketCap_cny = totalShare_x_cny_per_share * close_cny_raw' },
  { id: 'total_return_benchmark', provider: 'baostock', endpoint: 'query_history_k_data_plus(index)', unitOfIdentity: 'tradeDate', code: L1.benchmarkCode, cadence: 'daily' },
  { id: 'adjustment_factor_reconciliation', provider: 'derived', endpoint: 'qfq vs raw reconciled against explicit corporate actions', unitOfIdentity: 'tradeDate', cadence: 'daily' },
] as const;

/**
 * E01..E17 mapped to the concrete field each needs. E04..E17 are FIXED here;
 * an executor may not quietly drop a field because it is hard to obtain.
 */
export const L1_FIELD_REQUIREMENTS = [
  { id: 'E01', rule: 'membership_at_decision_in_csi300', businessMeaning: 'member of CSI 300 effective at decisionAt', sourceField: 'membership.interval[effectiveFrom<=decisionAt<effectiveTo]', unit: 'boolean', availableAtRule: 'interval.effectiveFrom <= decisionAt', expectedIdentity: '(symbol, decisionDate)', denominator: 'frozenDecisionEvents', missingPolicy: 'exclude_from_universe_selection_but_keep_in_denominator', crossCheck: 'negative test: current-constituent backfill must fail' },
  { id: 'E02', rule: 'asset_class_cn_stock_a_share_with_complete_identity', businessMeaning: 'A-share with a complete 6-digit identity', sourceField: 'security_master.code, board', unit: 'enum', availableAtRule: 'listedAt <= decisionAt', expectedIdentity: '(symbol)', denominator: 'frozenUniverse', missingPolicy: 'exclude_with_reason', crossCheck: 'board rule vs numeric prefix' },
  { id: 'E03', rule: 'not_ST_not_suspended_not_delisted', businessMeaning: 'not ST, not suspended, not delisted at decisionAt', sourceField: 'daily_state.isStState, tradestatus, listedState/delistedState', unit: 'tri_state', availableAtRule: 'tradeDate <= decisionAt', expectedIdentity: '(symbol, decisionDate)', denominator: 'frozenDecisionEvents', missingPolicy: 'unknown_must_not_become_false', crossCheck: 'unknown never enters numerator' },
  { id: 'E04', rule: 'listed_at_least_3_years', businessMeaning: 'listed >= 3 years at decisionAt', sourceField: 'security_master.listedAt', unit: 'date', availableAtRule: 'listedAt + 3y <= decisionAt', expectedIdentity: '(symbol, decisionDate)', denominator: 'frozenDecisionEvents', missingPolicy: 'exclude_with_reason', crossCheck: 'derived from listing date, not snapshot count' },
  { id: 'E05', rule: 'consecutive_cash_dividend_years >= 3', businessMeaning: '3 consecutive years of cash dividends', sourceField: 'dividends.dividCashPsBeforeTax > 0', unit: 'cny_per_share', availableAtRule: 'dividPlanAnnounceDate <= decisionAt', expectedIdentity: '(symbol, year)', denominator: 'frozenUniverseYears', missingPolicy: 'missing_year_counts_as_break_and_is_recorded', crossCheck: 'announcement visibility vs decisionAt' },
  { id: 'E06', rule: 'ttm_dividend_yield >= 0.04', businessMeaning: 'trailing 12m cash dividend yield', sourceField: 'derived: sum(dividCashPsBeforeTax in trailing 12m) / close', unit: 'ratio_fraction', availableAtRule: 'each dividend visible at decisionAt', expectedIdentity: '(symbol, decisionDate)', denominator: 'frozenDecisionEvents', missingPolicy: 'missing_dividend_yields_blocked', crossCheck: 'dimension check: cny_per_share / cny == ratio' },
  { id: 'E07', rule: 'avg_3y_dividend_yield >= 0.035', businessMeaning: '3-year average dividend yield', sourceField: 'derived from dividends + close', unit: 'ratio_fraction', availableAtRule: 'per-dividend visibility', expectedIdentity: '(symbol, decisionDate)', denominator: 'frozenDecisionEvents', missingPolicy: 'blocked_if_any_year_missing', crossCheck: 'same as E06' },
  { id: 'E08', rule: 'industry_leader_score >= 75 and not_seed_label_backfill', businessMeaning: 'historical industry leadership score', sourceField: 'industry_intervals + derived score', unit: 'score', availableAtRule: 'interval.effectiveFrom <= decisionAt', expectedIdentity: '(symbol, decisionDate)', denominator: 'frozenDecisionEvents', missingPolicy: 'no_current_label_backfill', crossCheck: 'negative test: current industry label must not backfill' },
  { id: 'E09', rule: 'avg_60d_turnover_cny >= 50000000', businessMeaning: '60-day average turnover in CNY', sourceField: 'derived: amount', unit: 'cny', availableAtRule: 'tradeDate <= decisionAt', expectedIdentity: '(symbol, decisionDate)', denominator: 'frozenDecisionEvents', missingPolicy: 'blocked_if_insufficient_window', crossCheck: 'amount column, not volume' },
  { id: 'E10', rule: 'total_market_cap_cny >= 10000000000', businessMeaning: 'PIT total market cap', sourceField: 'derived: totalShare * raw close', unit: 'cny', availableAtRule: 'both operands visible at decisionAt', expectedIdentity: '(symbol, decisionDate)', denominator: 'frozenDecisionEvents', missingPolicy: 'blocked_if_share_count_missing', crossCheck: 'Dimensional identity evidence required' },
  { id: 'E11', rule: 'payout_ratio in [0.20,0.80] general / [0.20,0.90] bank,insurance,utility,highway,power', businessMeaning: 'cash dividends over attributable net income', sourceField: 'derived from dividends + netProfit', unit: 'ratio_fraction', availableAtRule: 'dividend announcement <= decisionAt', expectedIdentity: '(symbol, decisionDate)', denominator: 'frozenDecisionEvents', missingPolicy: 'blocked_if_net_income_missing', crossCheck: 'same-sector band selection' },
  { id: 'E12', rule: 'dps_3y_growth_not_negative', businessMeaning: '3-year DPS growth >= 0', sourceField: 'derived from dividends', unit: 'cny_per_share', availableAtRule: 'per-dividend visibility', expectedIdentity: '(symbol, decisionDate)', denominator: 'frozenDecisionEvents', missingPolicy: 'blocked_if_history_short', crossCheck: 'visible dividends only' },
  { id: 'E13', rule: 'non_financial_ocf_to_net_income >= 0.8', businessMeaning: 'operating cash flow to net income', sourceField: 'cash_flow.netOperateCashFlow / profit.netProfit', unit: 'ratio_fraction', availableAtRule: 'pubDate <= decisionAt', expectedIdentity: '(symbol, decisionDate)', denominator: 'frozenDecisionEvents', missingPolicy: 'financial_sector_excluded_explicitly', crossCheck: 'same reporting period' },
  { id: 'E14', rule: 'max_drawdown_250d <= 0.35', businessMeaning: '250-day max drawdown', sourceField: 'derived from raw close', unit: 'ratio_fraction', availableAtRule: 'tradeDate <= decisionAt', expectedIdentity: '(symbol, decisionDate)', denominator: 'frozenDecisionEvents', missingPolicy: 'blocked_if_window_short', crossCheck: 'raw price only' },
  { id: 'E15', rule: 'max_drawdown_60d <= 0.18', businessMeaning: '60-day max drawdown', sourceField: 'derived from raw close', unit: 'ratio_fraction', availableAtRule: 'tradeDate <= decisionAt', expectedIdentity: '(symbol, decisionDate)', denominator: 'frozenDecisionEvents', missingPolicy: 'blocked_if_window_short', crossCheck: 'raw price only' },
  { id: 'E16', rule: 'low_vol_score >= 60', businessMeaning: 'low volatility score', sourceField: 'derived from raw returns', unit: 'score', availableAtRule: 'tradeDate <= decisionAt', expectedIdentity: '(symbol, decisionDate)', denominator: 'frozenDecisionEvents', missingPolicy: 'blocked_if_window_short', crossCheck: 'deterministic formula' },
  { id: 'E17', rule: 'evidence_quality_score >= 50', businessMeaning: 'evidence quality of this symbol', sourceField: 'derived from acquisition + normalization status', unit: 'score', availableAtRule: 'derived_at_decisionAt', expectedIdentity: '(symbol, decisionDate)', denominator: 'frozenDecisionEvents', missingPolicy: 'low_quality_blocks_selection', crossCheck: 'computed from actual field availability' },
] as const;

function sha256Of(v: unknown): string {
  return createHash('sha256').update(JSON.stringify(v)).digest('hex');
}

function sha256File(p: string): string {
  return createHash('sha256').update(readFileSync(p)).digest('hex');
}

function main(): number {
  const runDir = join(SCRATCH, 'plan');
  mkdirSync(runDir, { recursive: true });

  // ---- membership evidence already held locally (P1, frozen, append-only) ----
  const memRoot = join(SNAP, 'membership/cs300/baostock_query_hs300_stocks');
  const snapshotDates = existsSync(memRoot)
    ? readdirSync(memRoot).filter((d) => statSync(join(memRoot, d)).isDirectory()).sort()
    : [];
  // Anchor: the last snapshot at or before the window start proves who was a
  // member ON the first decision date. Members that first appear inside the
  // window are not enough.
  const anchor = L1.membershipAnchorDate;
  const anchorPresent = snapshotDates.includes(anchor);
  const inWindow = snapshotDates.filter((d) => d >= L1.decisionWindow.from && d <= L1.decisionWindow.to);
  const bridging = snapshotDates.filter((d) => d >= anchor && d <= L1.decisionWindow.to);

  // ---- frozen universe RULE (never a count of downloaded files) ----
  const universeRule = {
    id: 'L1_UNIVERSE_RULE',
    statement:
      'The L1 universe is the UNION of every CSI 300 member observed in any membership snapshot whose effective interval intersects [2021-10-01, 2024-09-30], including the pre-window anchor snapshot at 2021-09-30 that establishes membership on the first decision date.',
    anchorDate: anchor,
    anchorRequired: true,
    currentConstituentBackfill: 'FORBIDDEN',
    sourceOfTruth: 'historical_effective_membership_at_decision_date',
    intervalSemantics: 'effectiveFrom = snapshot effectiveUpdateDate; effectiveTo = next snapshot effectiveUpdateDate - 1 day; last snapshot is open-ended',
    frozenBy: 'dlv3-data-201-freeze-l1-plan.ts',
  };

  // ---- month-end membership expectations, derived from the RULE ----
  const monthEnds: string[] = [];
  {
    // Walk (year, month) pairs explicitly. Advancing a day-31 Date by a month
    // overflows and then snaps BACK to the previous month, which loops forever.
    const startY = 2021; const startM = 9;  // 2021-09 anchor
    const endY = 2024; const endM = 9;     // 2024-09 ceiling
    let y = startY; let m = startM;
    for (;;) {
      const lastDay = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
      monthEnds.push(`${y}-${String(m + 1).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`);
      if (y > endY || (y === endY && m >= endM)) break;
      m += 1;
      if (m > 11) { m = 0; y += 1; }
    }
  }

  const calendar = {
    id: 'L1_DECISION_CALENDAR',
    decisionWindow: L1.decisionWindow,
    decisionDatesRule:
      'the last trading day of each month in the decision window, as proved by the benchmark/index series, never by calendar arithmetic alone',
    forbiddenHoldout: L1.forbiddenHoldout,
    temporalScopeCeiling: L1.temporalScopeCeiling,
    acceptanceRule:
      'a record with tradeDate / decisionDate / availableAt / effectiveFrom strictly after the temporal scope ceiling MUST be rejected by the temporal-scope guard and may not enter selection or metric inputs',
    warmupWindow: L1.warmupWindow,
  };

  const expectedIdentities = {
    id: 'L1_EXPECTED_IDENTITIES',
    construction:
      'generated by the frozen plan rules below; NEVER by enumerating downloaded files',
    domains: [
      { domain: 'historical_index_membership', identity: '(effectiveDate)', expected: monthEnds.length, rule: 'one month-end snapshot per month from the anchor through the scope ceiling' },
      { domain: 'raw_daily_prices_and_trade_status', identity: '(symbol, tradeDate)', rule: 'for each universe symbol, every trading day in [warmup.from, decisionWindow.to]' },
      { domain: 'profit_and_cashflow_fundamentals', identity: '(symbol, statDate)', rule: 'for each universe symbol, every quarterly report period in the range' },
      { domain: 'corporate_actions_and_dividends', identity: '(symbol, announcementDate, actionIdentity)', rule: 'for each universe symbol, every announced dividend event in the range' },
      { domain: 'historical_industry_intervals', identity: '(symbol, updateDate)', rule: 'for each universe symbol, the industry classification effective at or before the ceiling' },
      { domain: 'security_master_and_listing_history', identity: '(symbol)', rule: 'one master record per universe symbol, listing history not truncated to the L1 window' },
      { domain: 'total_return_benchmark', identity: '(tradeDate)', rule: `every trading day of ${L1.benchmarkCode} in [warmup.from, decisionWindow.to]` },
    ],
    denominators: {
      frozenUniverse: 'count of symbols materialised by L1_UNIVERSE_RULE',
      frozenDecisionEvents: 'count of (symbol, decisionDate) pairs where decisionDate is a proved trading day in the decision window',
      frozenExpectedTradingDates: 'count of (symbol, expectedTradingDate) over the union of index and symbol trading days, computed independently of per-symbol success',
      rule: 'a failed or missing object INCREASES `missing`; it NEVER removes a key from any frozen denominator',
    },
  };

  const partitionPlan = {
    id: 'L1_PARTITION_PLAN',
    runId: RUN_ID,
    dataLevel: L1.dataLevel,
    gateId: L1.gateId,
    protocolHash: PROTOCOL_HASH,
    domains: L1_DOMAINS,
    sharding: {
      key: '(domain, symbol, period)',
      rule: 'one writer per shard; a shard with a verified hash is skipped on resume',
      appendOnly: 'raw payloads are append-only; a changed shard is a new identity, never an overwrite',
    },
    frozenBeforeAcquisition: true,
    networkAcquisitionStarted: false,
    planHash: sha256Of({ L1, L1_DOMAINS, L1_FIELD_REQUIREMENTS, universeRule, calendar, expectedIdentities }),
  };

  const universe = {
    id: 'L1_UNIVERSE',
    runId: RUN_ID,
    rule: universeRule,
    anchorSnapshotDate: anchor,
    anchorSnapshotPresent: anchorPresent,
    anchorRequiredForFirstDecisionDate: true,
    preExistingMembershipEvidence: {
      source: relative(REPO_ROOT, memRoot),
      snapshotDates,
      snapshotsInsideWindow: inWindow,
      snapshotsBridgingWindowFromAnchor: bridging,
      note: 'P1 membership evidence is frozen and append-only; L1 refines it with month-end snapshots but never replaces it with current constituents',
    },
    expectedMonthEndSnapshots: monthEnds,
    expectedMonthEndCount: monthEnds.length,
    materialisedSymbolCount: null,
    materialisedNote: 'materialised by dlv3-data-201/203 from the frozen rule, not from download success',
  };

  const fieldRequirements = {
    id: 'L1_STRATEGY_FIELD_REQUIREMENTS',
    runId: RUN_ID,
    protocolHash: PROTOCOL_HASH,
    hardFilterCount: L1_FIELD_REQUIREMENTS.length,
    requirements: L1_FIELD_REQUIREMENTS,
    immutability:
      'E01..E17 are fixed by the frozen protocol; an executor may not form a smaller convenient core set',
    contentHash: sha256Of(L1_FIELD_REQUIREMENTS),
  };

  const artifacts: Array<[string, unknown]> = [
    ['partition-plan-L1.json', partitionPlan],
    ['universe-L1.json', universe],
    ['decision-calendar-L1.json', calendar],
    ['expected-identities-L1.json', expectedIdentities],
    ['strategy-field-requirements-L1.json', fieldRequirements],
    ['membership-intervals-L1.json', {
      id: 'L1_MEMBERSHIP_INTERVALS',
      runId: RUN_ID,
      materialisation: 'PENDING_ACQUISITION',
      intervalsAreDerivedFromFrozenSnapshots: true,
      rule: universeRule.intervalSemantics,
      currentConstituentBackfill: 'FORBIDDEN',
      note: 'P1 snapshot membership is the evidence base; month-end snapshots are acquired to refine intervals. Populated by dlv3-data-203.',
    }],
    ['plan-source-references.json', {
      id: 'L1_PLAN_SOURCE_REFERENCES',
      protocolHash: PROTOCOL_HASH,
      membershipEvidenceRoot: relative(REPO_ROOT, memRoot),
      existingSnapshotDates: snapshotDates,
      dataContract: 'docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3/02_DATA_PIT_AND_SOURCE_CONTRACT.md',
      acceptanceMatrix: 'docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3/04_ACCEPTANCE_FALSIFICATION_AND_PROMOTION.md',
      hardFilterSource: 'backend/src/research/dividend-low-vol-stock-v3/protocol/protocol.v1.ts EXPECTED_HARD_FILTER_RULES',
    }],
  ];

  const written: Array<{ path: string; sha256: string }> = [];
  for (const [name, value] of artifacts) {
    const p = join(runDir, name);
    writeFileSync(p, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
    written.push({ path: relative(REPO_ROOT, p).split(/[\\/]/).join('/'), sha256: sha256File(p) });
  }
  writeFileSync(join(runDir, 'plan-manifest.json'), `${JSON.stringify({
    id: 'L1_PLAN_MANIFEST', runId: RUN_ID, protocolHash: PROTOCOL_HASH,
    frozenAtScopeCeiling: L1.temporalScopeCeiling,
    planHash: partitionPlan.planHash,
    artifacts: written,
  }, null, 2)}\n`, 'utf8');

  process.stdout.write('DLV3-DATA-201 L1 universe and partition plan frozen\n');
  process.stdout.write('==============================================\n');
  process.stdout.write(`  runId=${RUN_ID} dataLevel=L1 gateId=G2\n`);
  process.stdout.write(`  decision window ${L1.decisionWindow.from}..${L1.decisionWindow.to}\n`);
  process.stdout.write(`  warmup window   ${L1.warmupWindow.from}..${L1.warmupWindow.to}\n`);
  process.stdout.write(`  forbidden holdout ${L1.forbiddenHoldout.from}..${L1.forbiddenHoldout.to}\n`);
  process.stdout.write(`  membership anchor ${anchor} present=${anchorPresent} (required for the first decision date)\n`);
  process.stdout.write(`  expected month-end membership snapshots: ${monthEnds.length}\n`);
  process.stdout.write(`  hard filters mapped: ${L1_FIELD_REQUIREMENTS.length} (E01..E17)\n`);
  process.stdout.write(`  domains: ${L1_DOMAINS.length}\n`);
  process.stdout.write(`  planHash=${partitionPlan.planHash}\n`);
  process.stdout.write(`  wrote ${written.length} plan artifacts to ${relative(REPO_ROOT, runDir)}\n`);
  if (!anchorPresent) {
    process.stdout.write('  NOTE: the pre-window anchor snapshot 2021-09-30 is NOT in local evidence and must be acquired.\n');
  }
  return 0;
}

process.exit(main());
