import { createHash } from 'node:crypto';
import type { ActionFact, FieldFacts, ProfitFact } from '../../data/l1-field-evaluation.js';
import type { DividendRow, ProfitRow } from '../../adaptive/breakers.js';
import { projectDecisionMarketFacts, type SealedDecisionBytes } from './decision-market-projection.js';
import { projectDecisionFinancials } from './financial-projection.js';
import { projectE16DecisionWindows } from './e16-projection.js';
import { projectCsiBenchmark } from './csi-projection.js';
import { firstBenchmarkCalendar } from './first-benchmark-proof.js';
import { proveTechnicalWarmup } from './technical-warmup.js';
import { diagnoseDecision } from './decision-evaluation.js';
import { MissingBreakerEvidence, replayFrozenC1TDecision } from './frozen-selector.js';

export const DECISION_SOURCE_NAMES = [
  'membership-intervals-l2.json', 'price-facts-l2.json', 'profit-fundamentals-l2.json',
  'cashflow-fundamentals-l2.json', 'industry-intervals-l2.json', 'security-master-l2.json',
  'dividend-partitions-l2.json', 'l2v2/industry-intervals-v2.json', 'l2v2/corporate-actions-v2.json',
  'l2v2/e11-lineage.json', 'l2v2/e16-signal-series.json', 'benchmark-calendar-source-l2.json', 'benchmark/raw/H20269.json',
] as const;
type SourceName = typeof DECISION_SOURCE_NAMES[number];
const sha = (x: Uint8Array | string) => createHash('sha256').update(x).digest('hex');
const D = '2025-12-31';
type Issue = { symbol: string; field: string; reason: string; date: string };

/** Verify the same visible evidence without guessing a report period from a partition year. */
function verifyE11Lineage(source: SealedDecisionBytes, runId: string, actions: Map<string, ActionFact[]>) {
  if (source.bytes.byteLength !== source.byteLength || source.byteLength > 8 * 1024 * 1024 ||
      sha(source.bytes) !== source.sha256) throw new Error('C1T_FIRST_DECISION_E11_IDENTITY');
  const body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(source.bytes));
  if (body?.schemaVersion !== 'dividend_low_vol_stock_v3.e11-lineage.v2' || body.runId !== runId ||
      !Array.isArray(body.rows) || body.total !== body.rows.length) throw new Error('C1T_FIRST_DECISION_E11_SCHEMA');
  const key = (a: ActionFact) => JSON.stringify([a.symbol, a.announceDate, a.recordDate, a.exDate, a.payDate,
    a.dividendPerShare, a.reportPeriod, a.reportPeriodAvailableAt]);
  const existing = new Set<string>();
  for (const row of body.rows as ActionFact[]) {
    if (!actions.has(row.symbol) || row.announceDate > D || !row.reportPeriod ||
        !row.reportPeriodAvailableAt || row.reportPeriodAvailableAt > D) continue;
    const k = key(row);
    if (existing.has(k)) throw new Error('C1T_FIRST_DECISION_E11_DUPLICATE');
    existing.add(k);
  }
  const issues: Issue[] = [];
  for (const rows of actions.values()) for (const row of rows) {
    if (row.reportPeriod && !existing.has(key(row))) issues.push({
      symbol: row.symbol, date: D, field: 'E11', reason: 'PIT_REPORT_PERIOD_LINEAGE_NOT_MATCHED',
    });
  }
  return issues;
}

export function composeFirstDecision(input: {
  sources: Readonly<Record<SourceName, SealedDecisionBytes>>;
  runId: string;
  memberSha256: string;
  scoreDatesSha256: string;
  expectedU3Anchor: string;
}) {
  const { sources: s } = input;
  if (Object.keys(s).length !== DECISION_SOURCE_NAMES.length || DECISION_SOURCE_NAMES.some(name => !Object.hasOwn(s, name))) {
    throw new Error('C1T_FIRST_DECISION_SOURCE_SET');
  }
  const market = projectDecisionMarketFacts({
    decisionAt: D, expectedMembers: 300, membershipSha256: input.memberSha256, scoringCalendarSha256: input.scoreDatesSha256,
    membership: s['membership-intervals-l2.json'], prices: s['price-facts-l2.json'], master: s['security-master-l2.json'],
    industry: s['industry-intervals-l2.json'], industryV2: s['l2v2/industry-intervals-v2.json'], scoreCalendar: s['benchmark-calendar-source-l2.json'],
  });
  const finance = projectDecisionFinancials({
    decisionAt: D, members: market.members, memberSha256: input.memberSha256,
    sources: { profit: s['profit-fundamentals-l2.json'], cash: s['cashflow-fundamentals-l2.json'],
      actions: s['l2v2/corporate-actions-v2.json'], partitions: s['dividend-partitions-l2.json'] },
  });
  const e16 = s['l2v2/e16-signal-series.json'];
  const signal = projectE16DecisionWindows(e16.bytes, { sourceSha256: e16.sha256, sourceBytes: e16.byteLength,
    runId: input.runId, decisionAt: D, expectedSymbols: market.members, membershipSha256: input.memberSha256,
    scoreDates: market.scoreWindowDates, scoreDatesSha256: input.scoreDatesSha256 });
  const { b1Prior } = firstBenchmarkCalendar(), b1 = s['benchmark/raw/H20269.json'];
  const history = projectCsiBenchmark(b1.bytes, { role: 'B1', indexCode: 'H20269',
    sourceSha256: b1.sha256, sourceBytes: b1.byteLength, from: '2021-10-01', through: '2026-09-30',
    requestedDates: b1Prior, requestedDatesSha256: sha(JSON.stringify(b1Prior)),
  }).map(({ date, close }) => ({ date, close }));
  const technicalAnchor = proveTechnicalWarmup(D, b1Prior, history);
  if (technicalAnchor.anchorDate !== input.expectedU3Anchor) throw new Error('C1T_FIRST_DECISION_WARMUP_ANCHOR_DRIFT');

  const issues = verifyE11Lineage(s['l2v2/e11-lineage.json'], input.runId, finance.actions);
  for (const conflict of finance.visibleActionConflicts) issues.push({
    symbol: conflict.symbol, field: 'CORPORATE_ACTION', date: conflict.announceDate, reason: 'SEALED_ACTION_CONFLICT',
  });
  // Date-only filing metadata cannot prove a same-day announcement preceded 15:00.
  for (const [symbol, rows] of [...finance.profit, ...finance.cash, ...finance.actions]) {
    if (rows.some(row => row.availableAt === D ||
      ('reportPeriodAvailableAt' in row && row.reportPeriodAvailableAt === D))) {
      issues.push({ symbol, field: 'DISCLOSURE', reason: 'SAME_DAY_INTRADAY_AVAILABILITY_UNPROVED', date: D });
    }
  }
  for (const symbol of market.members) {
    if (market.industry.get(symbol)?.some(x => x.updateDate === D) ||
        market.industryIntervals.get(symbol)?.some(x => x.availableAt === D)) {
      issues.push({ symbol, field: 'INDUSTRY', reason: 'SAME_DAY_INTRADAY_AVAILABILITY_UNPROVED', date: D });
    }
  }
  const annualFundamentals: NonNullable<FieldFacts['v2']>['annualFundamentals'] = new Map();
  const priorAnnual = new Map<string, ProfitFact>();
  const profits: ProfitRow[] = [], dividends: DividendRow[] = [];
  for (const [symbol, rows] of finance.profit) {
    for (const p of rows) {
      if (!p.reportPeriod.endsWith('Q4')) continue;
      const key = `${symbol}|${p.reportPeriod}`;
      if ((priorAnnual.get(key)?.availableAt ?? '') < p.availableAt) priorAnnual.set(key, p);
    }
  }
  for (const p of priorAnnual.values()) {
    const annual = annualFundamentals.get(p.symbol) ?? new Map();
    annual.set(p.reportPeriod, { operatingRevenueCny: p.operatingRevenueCny ?? null,
      attributableNetProfitCny: p.netProfit, roeAvg: p.roeAvg, availableAt: p.availableAt });
    annualFundamentals.set(p.symbol, annual);
    if (p.netProfit !== null) profits.push({ identity: `${s['profit-fundamentals-l2.json'].sha256}|${p.symbol}|${p.reportPeriod}|${p.availableAt}`,
      symbol: p.symbol, reportPeriod: `${p.reportPeriod.slice(0, 4)}-12-31`, availableAt: p.availableAt, netProfit: p.netProfit });
  }
  for (const rows of finance.actions.values()) for (const a of rows) {
    if (typeof a.exDate !== 'string' || a.exDate > D) continue;
    dividends.push({ sourceIdentity: `${s['l2v2/corporate-actions-v2.json'].sha256}|${a.symbol}|${a.announceDate}|${a.exDate}`,
      symbol: a.symbol, reportPeriod: a.reportPeriod ? `${a.reportPeriod.slice(0, 4)}-12-31` : '', availableAt: a.availableAt,
      exDate: a.exDate, cashDividendPerShare: a.dividendPerShare, stockDividendPerShare: a.stockDividendPerShare ?? null,
      reserveToStockPerShare: a.reserveToStockPerShare ?? null });
  }
  const facts: FieldFacts = {
    prices: market.prices, profit: finance.profit, cash: finance.cash, actions: finance.actions,
    dividendPartitions: finance.dividendPartitions, industry: market.industry, master: market.master,
    intervals: market.intervals, v2: {
      industryIntervals: market.industryIntervals, annualFundamentals, payoutByPeriod: new Map(),
      signalWindows: new Map(signal.windows.map(w => [`${w.symbol}|${D}`, { ...w, returns: [...w.returns] }])),
      // All referenced input domains were matched. Explicit contradictions
      // are reported, not treated as a clean conservation result.
      conservationHeld: issues.length === 0, sourceManifestPresent: true, accountingPresent: true, dependencySetPresent: true,
    },
  };
  const diagnosis = diagnoseDecision(D, 300, input.memberSha256, facts);
  for (const row of diagnosis.rows) for (const field of row.evaluations) {
    if (field.evidenceState !== 'verified' || (field.eligibility === 'not_evaluable' &&
      field.reasonCode !== 'OCF_TO_NET_INCOME_FINANCIAL_EXEMPT' && row.terminalState === 'data_insufficient')) {
      issues.push({ symbol: row.symbol, field: field.identity.fieldId, date: D, reason: field.reasonCode });
    }
  }
  if (issues.length || !diagnosis.decisionUsableForScoring) return {
    status: 'BLOCKED_DECISION_INPUT' as const, decisionAt: D, memberCount: market.members.length, issues,
    executionInputsAllowed: false as const,
  };
  try {
    const result = replayFrozenC1TDecision({
      decisionAt: D, expectedCount: 300, membershipSha256: input.memberSha256, facts,
      scoreWindowDates: market.scoreWindowDates, signalSourceSha256: e16.sha256, b1Dates: b1Prior, history, positions: [],
      // 155 does not provide the separately proven annual CFO transform used
      // by the dividend breaker. E13 can use its frozen normalized series,
      // but a selected non-exempt name must not bypass this breaker.
      breakerInputs: { cashflows: [], profits, dividends },
    });
    return { status: 'DECISION_REBUILT' as const, plan: result.plan, eligibleCount: result.ranked.length,
      executionInputsAllowed: result.plan.targets.length > 0 };
  } catch (error) {
    if (error instanceof MissingBreakerEvidence) {
      return { status: 'BLOCKED_BREAKER_INPUT' as const, decisionAt: D, memberCount: market.members.length,
        issues: error.gaps.map(row => ({ symbol: row.symbol, field: `DIVIDEND_BREAKER_${row.breakerId}`,
          date: row.decisionDate, reason: row.reason })),
        executionInputsAllowed: false as const };
    }
    throw error;
  }
}
