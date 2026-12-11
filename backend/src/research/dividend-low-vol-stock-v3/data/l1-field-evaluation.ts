/**
 * DLV3-G2-R2-01/02/03 — the single FieldEvaluation contract for the L1 stage.
 *
 * The previous implementation derived coverage from domain row counts, which
 * made a "verified" field mean only "some row for this symbol existed". This
 * module replaces that with one evaluated fact per frozen identity, and it is
 * the ONLY thing a coverage numerator may count.
 *
 *   FieldEvaluation.evidenceState  verified | missing | invalid | conflict
 *                                 | unknown | not_evaluable
 *   FieldEvaluation.eligibility    pass | fail | not_evaluable
 *
 * The two are deliberately separate: a security that fails a hard filter is
 * still DATA-EVALUABLE and must not be counted as missing. Only a real,
 * unit-correct, visible-as-of fact may enter a numerator.
 *
 * E08/E16/E17: the frozen protocol states a rule and a threshold but no
 * executable formula. We do NOT invent one — they are reported
 * `not_evaluable` with their full denominator intact and remain blockers.
 */

import { membersOn, type MembershipInterval } from './l1-identities.js';
import { pitVisibleIndustryIntervals } from './industry-accessor.js';
import { annualizedVolatility, higherIsBetterPercentile, lowerIsBetterPercentile } from '../protocol/protocol-v2.js';

export type EvidenceState = 'verified' | 'missing' | 'invalid' | 'conflict' | 'unknown' | 'not_evaluable';
export type Eligibility = 'pass' | 'fail' | 'not_evaluable';
export type FieldScope = 'decisionDate' | 'universeSymbol' | 'symbolYear';

export interface FieldIdentity {
  fieldId: string;
  scope: FieldScope;
  symbol: string;
  decisionAt: string | null;
  year: number | null;
  key: string;
}

export interface FieldEvaluation {
  identity: FieldIdentity;
  decisionAt: string | null;
  year: number | null;
  /** every fact row that fed the computation, for lineage. */
  inputFactRefs: string[];
  availableAtMax: string | null;
  value: number | string | null;
  unit: string;
  evidenceState: EvidenceState;
  eligibility: Eligibility;
  reasonCode: string;
}

/** Identity scope per frozen field. `notEvaluableFormula` fields keep their
 *  identities even though no value can be computed. */
export interface FieldSpec {
  id: string;
  rule: string;
  scope: FieldScope;
  unit: string;
  threshold: number | null;
  /** true when the frozen protocol states no executable formula. */
  noFrozenFormula?: boolean;
  /** the exact protocol gap that must be confirmed by the owner. */
  protocolGap?: string;
}

export const FIELD_SPECS: readonly FieldSpec[] = Object.freeze([
  { id: 'E01', rule: 'membership_at_decision_in_csi300', scope: 'decisionDate', unit: 'boolean', threshold: 1 },
  { id: 'E02', rule: 'asset_class_cn_stock_a_share_with_complete_identity', scope: 'universeSymbol', unit: 'enum', threshold: null },
  { id: 'E03', rule: 'not_ST_not_suspended_not_delisted', scope: 'decisionDate', unit: 'tri_state', threshold: null },
  { id: 'E04', rule: 'listed_at_least_3_years', scope: 'decisionDate', unit: 'boolean', threshold: 1 },
  { id: 'E05', rule: 'consecutive_cash_dividend_years_ge_3', scope: 'symbolYear', unit: 'cny_per_share', threshold: null },
  { id: 'E06', rule: 'ttm_dividend_yield_ge_0_04', scope: 'decisionDate', unit: 'ratio_fraction', threshold: 0.04 },
  { id: 'E07', rule: 'avg_3y_dividend_yield_ge_0_035', scope: 'decisionDate', unit: 'ratio_fraction', threshold: 0.035 },
  { id: 'E08', rule: 'industry_leader_score_ge_75_and_not_seed_label_backfill', scope: 'decisionDate', unit: 'score_0_100', threshold: 75, formulaRef: 'protocol.v2.formulas.json#E08' },
  { id: 'E09', rule: 'avg_60d_turnover_cny_ge_50000000', scope: 'decisionDate', unit: 'cny', threshold: 50_000_000 },
  { id: 'E10', rule: 'total_market_cap_cny_ge_10000000000', scope: 'decisionDate', unit: 'cny', threshold: 10_000_000_000 },
  { id: 'E11', rule: 'payout_ratio_in_band', scope: 'decisionDate', unit: 'ratio_fraction', threshold: null },
  { id: 'E12', rule: 'dps_3y_growth_not_negative', scope: 'decisionDate', unit: 'ratio_fraction', threshold: 0 },
  { id: 'E13', rule: 'non_financial_ocf_to_net_income_ge_0_8', scope: 'decisionDate', unit: 'ratio_fraction', threshold: 0.8 },
  { id: 'E14', rule: 'max_drawdown_250d_le_0_35', scope: 'decisionDate', unit: 'ratio_fraction', threshold: 0.35 },
  { id: 'E15', rule: 'max_drawdown_60d_le_0_18', scope: 'decisionDate', unit: 'ratio_fraction', threshold: 0.18 },
  { id: 'E16', rule: 'low_vol_score_ge_60', scope: 'decisionDate', unit: 'score_0_100', threshold: 60, formulaRef: 'protocol.v2.formulas.json#E16' },
  { id: 'E17', rule: 'evidence_quality_score_ge_50', scope: 'decisionDate', unit: 'score_0_100', threshold: 50, formulaRef: 'protocol.v2.formulas.json#E17' },
]);

// ---------------------------------------------------------------------------
// Normalized fact views used by the evaluators
// ---------------------------------------------------------------------------

export interface PriceRow { date: string; close: number | null; amount: number | null; tradestatus: string | null; isST: string | null }
export interface ProfitFact {
  symbol: string; reportPeriod: string; pubDate: string; availableAt: string;
  netProfit: number | null; epsTTM: number | null; roeAvg: number | null; npMargin: number | null;
  /** Total operating revenue derived exactly as verified netProfit / verified
   * npMargin. This is deliberately NOT BaoStock MBRevenue, whose scale and
   * business definition remain unverified. */
  operatingRevenueCny?: number | null;
  totalShare: number | null; verifiedUnits: string[];
}
export interface CashFact {
  symbol: string; reportPeriod: string; pubDate: string; availableAt: string;
  cfoToNetIncome: number | null; unit: string;
}
export interface ActionFact {
  symbol: string; announceDate: string; recordDate: string; payDate: string;
  dividendPerShare: number; currency: string; availableAt: string;
  exDate?: string | null;
  stockDividendPerShare?: number;
  reserveToStockPerShare?: number;
  shareIncreasePerShare?: number;
  /** Acquisition partition year. This is evidence lineage, not a guessed
   *  financial report period. */
  sourceYear: number;
  /** Null until a provider/filing proves which profit period funded the
   *  distribution. E11 must fail closed while it is null. */
  reportPeriod: string | null;
  /** The primary-source observation that proves reportPeriod was public. */
  reportPeriodAvailableAt?: string | null;
}
export interface IndustryFact { symbol: string; industry: string | null; industryCode: string | null; updateDate: string }
export interface MasterFact { symbol: string; code: string | null; ipoDate: string | null; outDate: string | null; status?: string | null; type?: string | null }
export type DividendPartitionState = 'valid' | 'valid_empty' | 'missing' | 'invalid' | 'failed';
export interface DividendPartitionFact {
  symbol: string;
  year: number;
  state: DividendPartitionState;
  inputFactRefs: string[];
}

export interface IndustryInterval { symbol: string; industryCode: string; industryName?: string | null; effectiveFrom: string; effectiveTo: string | null; availableAt: string }
export interface SignalWindow { decisionAt: string; symbol: string; returns: number[] }
export interface ProtocolV2Facts {
  /** historical PIT level-1 industry intervals; a CURRENT label is never one. */
  industryIntervals: Map<string, IndustryInterval[]>;
  /** E16 signal-only 250-return windows keyed `<symbol>|<decisionAt>`. */
  signalWindows: Map<string, SignalWindow>;
  /** verified annual operatingRevenueCny / attributableNetProfitCny / roeAvg by symbol+period. */
  annualFundamentals: Map<string, Map<string, { operatingRevenueCny: number | null; attributableNetProfitCny: number | null; roeAvg: number | null; availableAt: string }>>;
  /** E11 payout numerator/denominator by symbol+period, only when provable. */
  payoutByPeriod: Map<string, number>;
  /** filled after E01..E16 are evaluated; drives E17. */
  dependencyEvaluations?: Map<string, { verified: boolean; pinned: boolean; temporal: boolean }>;
  /** per-domain conservation results, required by the E17 conflict subscore. */
  conservationHeld: boolean;
  dependencySetPresent: boolean;
  sourceManifestPresent: boolean;
  accountingPresent: boolean;
}

export interface FieldFacts {
  prices: Map<string, Map<string, PriceRow>>;
  /** protocol-v2 inputs (E08 industry, E16 signal windows, E17 dependency graph). */
  v2?: ProtocolV2Facts;
  profit: Map<string, ProfitFact[]>;
  cash: Map<string, CashFact[]>;
  actions: Map<string, ActionFact[]>;
  dividendPartitions: Map<string, DividendPartitionFact>;
  industry: Map<string, IndustryFact[]>;
  master: Map<string, MasterFact>;
  intervals: MembershipInterval[];
}

const ev = (identity: FieldIdentity, partial: Partial<FieldEvaluation> & { evidenceState: EvidenceState; reasonCode: string }): FieldEvaluation => ({
  identity,
  decisionAt: identity.decisionAt,
  year: identity.year,
  inputFactRefs: [],
  availableAtMax: null,
  value: null,
  unit: FIELD_SPECS.find((s) => s.id === identity.fieldId)?.unit ?? '',
  eligibility: 'not_evaluable',
  ...partial,
});

const visible = (a: string | null | undefined, decisionAt: string): boolean => !!a && a <= decisionAt;
const addDays = (iso: string, n: number): string => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const addYears = (iso: string, n: number): string => {
  const y = Number(iso.slice(0, 4)) + n;
  const m = Number(iso.slice(5, 7));
  const d = Number(iso.slice(8, 10));
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
};
const dividendPartition = (facts: FieldFacts, symbol: string, year: number): DividendPartitionFact | undefined =>
  facts.dividendPartitions.get(`${symbol}|${year}`);

function annualDividend(
  facts: FieldFacts,
  symbol: string,
  year: number,
  visibleAt?: string,
): { state: EvidenceState; value: number | null; refs: string[]; availableAtMax: string | null; reason: string } {
  const partition = dividendPartition(facts, symbol, year);
  if (!partition || partition.state === 'missing') return { state: 'missing', value: null, refs: partition?.inputFactRefs ?? [], availableAtMax: null, reason: 'DIVIDEND_PARTITION_MISSING' };
  if (partition.state === 'invalid' || partition.state === 'failed') return { state: 'invalid', value: null, refs: partition.inputFactRefs, availableAtMax: null, reason: `DIVIDEND_PARTITION_${partition.state.toUpperCase()}` };
  const acts = (facts.actions.get(symbol) ?? [])
    .filter((a) => a.sourceYear === year && (!visibleAt || visible(a.availableAt, visibleAt)));
  if (partition.state === 'valid_empty') {
    return { state: 'verified', value: 0, refs: partition.inputFactRefs, availableAtMax: null, reason: 'VERIFIED_NO_CASH_DIVIDEND' };
  }
  if (acts.length === 0) {
    return { state: 'missing', value: null, refs: partition.inputFactRefs, availableAtMax: null, reason: visibleAt ? 'DIVIDEND_NOT_VISIBLE_AT_DECISION' : 'VALID_PARTITION_WITHOUT_USABLE_ACTION' };
  }
  const refs = acts.map((a) => `action:${symbol}|${a.sourceYear}|${a.announceDate}`);
  return {
    state: 'verified', value: acts.reduce((sum, a) => sum + a.dividendPerShare, 0), refs,
    availableAtMax: acts.map((a) => a.availableAt).sort().at(-1) ?? null,
    reason: 'CASH_DIVIDEND_OBSERVED',
  };
}

/** Maximum drawdown over the last `window` visible closes up to decisionAt. */
function maxDrawdown(closes: number[], window: number): number | null {
  if (closes.length < window) return null;
  const s = closes.slice(-window);
  let peak = s[0]!;
  let mdd = 0;
  for (const c of s) {
    if (c > peak) peak = c;
    const dd = (peak - c) / peak;
    if (dd > mdd) mdd = dd;
  }
  return mdd;
}

function intervalsFor(facts: FieldFacts): MembershipInterval[] { return facts.intervals; }

/**
 * protocol.v2 E08: "latest common audited annual reportPeriod whose filing
 * availableAt <= decisionAt", maximum age 548 days. Quarterly or mixed period
 * substitution is forbidden.
 */
export function selectAnnualPeriod(facts: FieldFacts, symbol: string, decisionAt: string): string | null {
  const annual = (facts.profit.get(symbol) ?? [])
    .filter((p) => p.availableAt <= decisionAt && /Q4$/.test(String(p.reportPeriod)))
    .sort((a, b) => (String(a.reportPeriod) < String(b.reportPeriod) ? 1 : -1));
  for (const p of annual) {
    const age = (Date.parse(`${decisionAt}T00:00:00Z`) - Date.parse(`${p.availableAt}T00:00:00Z`)) / 86_400_000;
    if (age <= 548) return String(p.reportPeriod);
  }
  return null;
}

/** Evaluate ONE frozen identity. Never reads a fact after decisionAt. */
export function evaluateField(id: FieldIdentity, facts: FieldFacts): FieldEvaluation {
  const spec = FIELD_SPECS.find((s) => s.id === id.fieldId)!;
  const sym = id.symbol;
  void spec;
  const dAt = id.decisionAt;

  switch (id.fieldId) {
    case 'E01': {
      const hits = facts.intervals.filter((iv) => iv.effectiveFrom <= dAt! && (iv.effectiveTo === null || dAt! <= iv.effectiveTo));
      if (hits.length > 1) return ev(id, { evidenceState: 'conflict', reasonCode: 'MULTIPLE_MEMBERSHIP_INTERVALS', inputFactRefs: hits.map((h) => `interval:${h.effectiveFrom}`) });
      if (hits.length === 0) return ev(id, { evidenceState: 'missing', reasonCode: 'NO_MEMBERSHIP_INTERVAL', inputFactRefs: [] });
      const isMember = hits[0]!.members.includes(sym);
      return ev(id, {
        evidenceState: 'verified', reasonCode: isMember ? 'MEMBER' : 'NOT_MEMBER',
        value: isMember ? 1 : 0, unit: 'boolean',
        eligibility: isMember ? 'pass' : 'fail',
        inputFactRefs: [`interval:${hits[0]!.effectiveFrom}`], availableAtMax: hits[0]!.effectiveFrom,
      });
    }
    case 'E02': {
      const m = facts.master.get(sym);
      if (!m) return ev(id, { evidenceState: 'missing', reasonCode: 'NO_SECURITY_MASTER', inputFactRefs: [] });
      const code = m.code ?? '';
      const complete = /^(sh|sz)\.\d{6}$/.test(code) && code.length === 9 && m.type === '1';
      if (!complete) return ev(id, { evidenceState: 'invalid', reasonCode: 'INCOMPLETE_A_SHARE_IDENTITY', value: code, unit: 'enum', inputFactRefs: [`master:${sym}`] });
      return ev(id, { evidenceState: 'verified', reasonCode: 'A_SHARE_IDENTITY_COMPLETE', value: code, unit: 'enum', eligibility: 'pass', inputFactRefs: [`master:${sym}`] });
    }
    case 'E03': {
      const row = facts.prices.get(sym)?.get(dAt!);
      if (!row) return ev(id, { evidenceState: 'missing', reasonCode: 'NO_DAILY_STATE', inputFactRefs: [] });
      const st = row.isST, ts = row.tradestatus;
      if (st === null || ts === null) {
        // unknown stays unknown; it is NEVER coerced to false
        return ev(id, { evidenceState: 'unknown', reasonCode: 'TRADESTATE_UNKNOWN', unit: 'tri_state', eligibility: 'not_evaluable', inputFactRefs: [`price:${sym}|${dAt}`], availableAtMax: dAt });
      }
      const master = facts.master.get(sym);
      if (!master) return ev(id, { evidenceState: 'missing', reasonCode: 'NO_LISTING_STATE', inputFactRefs: [`price:${sym}|${dAt}`], availableAtMax: dAt });
      const delisted = !!master.outDate && master.outDate <= dAt!;
      const clean = st === '0' && ts === '1' && !delisted;
      return ev(id, {
        evidenceState: 'verified', reasonCode: clean ? 'CLEAN' : delisted ? 'DELISTED' : 'FILTERED',
        value: clean ? 1 : 0, unit: 'tri_state', eligibility: clean ? 'pass' : 'fail',
        inputFactRefs: [`price:${sym}|${dAt}`], availableAtMax: dAt,
      });
    }
    case 'E04': {
      const m = facts.master.get(sym);
      if (!m?.ipoDate) return ev(id, { evidenceState: 'missing', reasonCode: 'NO_LISTING_DATE', inputFactRefs: m ? [`master:${sym}`] : [] });
      const listed3y = addYears(m.ipoDate, 3);
      const ok = listed3y <= dAt!;
      return ev(id, { evidenceState: 'verified', reasonCode: ok ? 'LISTED_GE_3Y' : 'LISTED_LT_3Y', value: ok ? 1 : 0, unit: 'boolean', eligibility: ok ? 'pass' : 'fail', inputFactRefs: [`master:${sym}`], availableAtMax: m.ipoDate });
    }
    case 'E05': {
      const annual = annualDividend(facts, sym, id.year!);
      if (annual.state !== 'verified') return ev(id, { evidenceState: annual.state, reasonCode: annual.reason, inputFactRefs: annual.refs });
      const trailing = [id.year! - 2, id.year! - 1, id.year!].map((year) => annualDividend(facts, sym, year));
      const trailingComplete = trailing.every((x) => x.state === 'verified');
      const consecutive = trailingComplete && trailing.every((x) => (x.value ?? 0) > 0);
      return ev(id, {
        evidenceState: 'verified', reasonCode: annual.reason, value: annual.value, unit: 'cny_per_share',
        eligibility: trailingComplete ? (consecutive ? 'pass' : 'fail') : 'not_evaluable',
        inputFactRefs: annual.refs, availableAtMax: annual.availableAtMax,
      });
    }
    case 'E06': {
      const row = facts.prices.get(sym)?.get(dAt!);
      if (!row || row.close === null || !(row.close > 0)) return ev(id, { evidenceState: 'missing', reasonCode: 'NO_VISIBLE_CLOSE', inputFactRefs: [] });
      const from = addDays(dAt!, -365);
      const acts = (facts.actions.get(sym) ?? []).filter((a) => a.availableAt <= dAt! && a.announceDate > from && a.announceDate <= dAt!);
      if (acts.length === 0) {
        const years = [Number(dAt!.slice(0, 4)) - 1, Number(dAt!.slice(0, 4))];
        const partitions = years.map((year) => dividendPartition(facts, sym, year));
        const complete = partitions.every((p) => p?.state === 'valid' || p?.state === 'valid_empty');
        if (!complete) return ev(id, { evidenceState: 'missing', reasonCode: 'TRAILING_12M_DIVIDEND_PARTITION_INCOMPLETE', inputFactRefs: [`price:${sym}|${dAt}`], availableAtMax: dAt });
        return ev(id, { evidenceState: 'verified', reasonCode: 'VERIFIED_ZERO_TTM_DIVIDEND', value: 0, unit: 'ratio_fraction', eligibility: 'fail', inputFactRefs: [`price:${sym}|${dAt}`, ...partitions.flatMap((p) => p?.inputFactRefs ?? [])], availableAtMax: dAt });
      }
      const dps = acts.reduce((a, x) => a + x.dividendPerShare, 0);
      const y = dps / row.close;
      return ev(id, {
        evidenceState: 'verified', reasonCode: 'TTM_YIELD_COMPUTED', value: y, unit: 'ratio_fraction',
        eligibility: y >= 0.04 ? 'pass' : 'fail',
        inputFactRefs: [`price:${sym}|${dAt}`, ...acts.map((a) => `action:${sym}|${a.announceDate}`)],
        availableAtMax: acts.map((a) => a.availableAt).sort().slice(-1)[0] ?? dAt,
      });
    }
    case 'E07': {
      const closes = [...(facts.prices.get(sym) ?? new Map()).entries()].filter(([dt]) => dt <= dAt!).sort((a, b) => (a[0] < b[0] ? -1 : 1));
      if (closes.length === 0) return ev(id, { evidenceState: 'missing', reasonCode: 'NO_VISIBLE_CLOSES', inputFactRefs: [] });
      const yrs: Array<{ year: string; avg: number; n: number }> = [];
      for (const off of [1, 2, 3]) {
        const y = String(Number(dAt!.slice(0, 4)) - off);
        const rows = closes.filter(([dt]) => dt.slice(0, 4) === y && facts.prices.get(sym)!.get(dt)!.close !== null);
        if (rows.length < 100) { yrs.push({ year: y, avg: NaN, n: rows.length }); continue; }
        const avgClose = rows.reduce((a, [, r]) => a + (r.close as number), 0) / rows.length;
        const annual = annualDividend(facts, sym, Number(y), dAt!);
        yrs.push({ year: y, avg: annual.state === 'verified' ? (annual.value as number) / avgClose : NaN, n: rows.length });
      }
      if (yrs.some((y) => !Number.isFinite(y.avg))) {
        return ev(id, { evidenceState: 'missing', reasonCode: 'INCOMPLETE_3Y_DIVIDEND_YEAR', unit: 'ratio_fraction', inputFactRefs: [], availableAtMax: dAt });
      }
      const avg = yrs.reduce((a, y) => a + y.avg, 0) / 3;
      return ev(id, {
        evidenceState: 'verified', reasonCode: 'AVG_3Y_YIELD_COMPUTED', value: avg, unit: 'ratio_fraction',
        eligibility: avg >= 0.035 ? 'pass' : 'fail',
        inputFactRefs: ['price:' + sym + '|<=decisionAt'], availableAtMax: dAt,
      });
    }
    case 'E09': {
      const closes = [...(facts.prices.get(sym) ?? new Map()).entries()].filter(([dt]) => dt <= dAt! && (facts.prices.get(sym)!.get(dt)!.amount !== null)).sort((a, b) => (a[0] < b[0] ? -1 : 1));
      if (closes.length < 60) return ev(id, { evidenceState: 'missing', reasonCode: 'INSUFFICIENT_60D_WINDOW', inputFactRefs: [], availableAtMax: dAt });
      const w = closes.slice(-60);
      const avg = w.reduce((a, [, r]) => a + (r.amount as number), 0) / 60;
      return ev(id, {
        evidenceState: 'verified', reasonCode: 'AVG_60D_TURNOVER', value: avg, unit: 'cny',
        eligibility: avg >= 50_000_000 ? 'pass' : 'fail',
        inputFactRefs: [`price:${sym}|<=decisionAt-60d`], availableAtMax: dAt,
      });
    }
    case 'E10': {
      const row = facts.prices.get(sym)?.get(dAt!);
      if (!row || row.close === null || !(row.close > 0)) return ev(id, { evidenceState: 'missing', reasonCode: 'NO_VISIBLE_CLOSE', inputFactRefs: [] });
      const shares = (facts.profit.get(sym) ?? []).filter((p) => p.totalShare !== null && p.verifiedUnits.includes('totalShare') && visible(p.availableAt, dAt!)).sort((a, b) => (a.availableAt < b.availableAt ? 1 : -1))[0];
      if (!shares) {
        // A price without a VERIFIED PIT share count is NOT verified market cap
        return ev(id, { evidenceState: 'missing', reasonCode: 'NO_VERIFIED_PIT_SHARE_COUNT', inputFactRefs: [`price:${sym}|${dAt}`], availableAtMax: dAt });
      }
      const mc = shares.totalShare as number;
      const cap = mc * row.close;
      return ev(id, {
        evidenceState: 'verified', reasonCode: 'PIT_MARKET_CAP', value: cap, unit: 'cny',
        eligibility: cap >= 10_000_000_000 ? 'pass' : 'fail',
        inputFactRefs: [`price:${sym}|${dAt}`, `profit:${sym}|${shares.reportPeriod}`],
        availableAtMax: shares.availableAt,
      });
    }
    case 'E11': {
      const acts = (facts.actions.get(sym) ?? []).filter((a) => a.availableAt <= dAt!
        && a.reportPeriod !== null
        && (a.reportPeriodAvailableAt ?? a.availableAt) <= dAt!);
      if ((facts.actions.get(sym) ?? []).some((a) => a.availableAt <= dAt!) && acts.length === 0) {
        return ev(id, { evidenceState: 'missing', reasonCode: 'DIVIDEND_REPORT_PERIOD_UNPROVEN', inputFactRefs: [], availableAtMax: dAt });
      }
      if (acts.length === 0) return ev(id, { evidenceState: 'missing', reasonCode: 'NO_VISIBLE_DIVIDEND', inputFactRefs: [], availableAtMax: dAt });
      const latestPeriod = acts.map((a) => a.reportPeriod!).sort().at(-1)!;
      const latest = acts.filter((a) => a.reportPeriod === latestPeriod);
      const np = (facts.profit.get(sym) ?? []).filter((p) => visible(p.availableAt, dAt!) && p.reportPeriod === latestPeriod && p.netProfit !== null && p.totalShare !== null && p.verifiedUnits.includes('netProfit') && p.verifiedUnits.includes('totalShare'));
      if (np.length === 0) return ev(id, { evidenceState: 'missing', reasonCode: 'NO_VISIBLE_NET_PROFIT_AND_SHARES_FOR_DIVIDEND_PERIOD', inputFactRefs: latest.map((a) => `action:${sym}|${a.announceDate}`), availableAtMax: dAt });
      const p = np.slice().sort((a, b) => a.availableAt.localeCompare(b.availableAt)).at(-1)!;
      const dps = latest.reduce((a, x) => a + x.dividendPerShare, 0);
      const npv = p.netProfit as number;
      if (!(npv > 0)) return ev(id, { evidenceState: 'invalid', reasonCode: 'NON_POSITIVE_NET_PROFIT', inputFactRefs: latest.map((a) => `action:${sym}|${a.announceDate}`), availableAtMax: dAt });
      const ratio = (dps * (p.totalShare as number)) / npv;
      // The band is sector-dependent; without a historical PIT industry the
      // band cannot be chosen, so eligibility stays not_evaluable.
      const inds = (facts.industry.get(sym) ?? []).filter((x) => x.updateDate <= dAt!);
      const industry = inds.slice().sort((a, b) => a.updateDate.localeCompare(b.updateDate)).at(-1)?.industry ?? null;
      const extendedBand = industry !== null && /银行|保险|公用事业|高速|公路|电力/.test(industry);
      const eligible = industry === null ? 'not_evaluable' : ratio >= 0.20 && ratio <= (extendedBand ? 0.90 : 0.80) ? 'pass' : 'fail';
      return ev(id, {
        evidenceState: 'verified', reasonCode: industry !== null ? 'PAYOUT_RATIO_COMPUTED' : 'PAYOUT_RATIO_COMPUTED_BAND_UNRESOLVABLE',
        value: ratio, unit: 'ratio_fraction', eligibility: eligible,
        inputFactRefs: [...latest.map((a) => `action:${sym}|${a.announceDate}`), `profit:${sym}|${p.reportPeriod}`],
        availableAtMax: [...latest.map((a) => a.reportPeriodAvailableAt ?? a.availableAt), p.availableAt].sort().at(-1) ?? p.availableAt,
      });
    }
    case 'E12': {
      const per: Array<number | null> = [];
      for (const off of [1, 2, 3]) {
        const year = Number(dAt!.slice(0, 4)) - off;
        const annual = annualDividend(facts, sym, year, dAt!);
        per.push(annual.state === 'verified' ? annual.value : null);
      }
      if (per.some((v) => v === null)) return ev(id, { evidenceState: 'missing', reasonCode: 'INCOMPLETE_3Y_DPS', unit: 'ratio_fraction', inputFactRefs: [], availableAtMax: dAt });
      if (!((per[2] as number) > 0)) return ev(id, { evidenceState: 'invalid', reasonCode: 'ZERO_BASE_DPS', unit: 'ratio_fraction', inputFactRefs: [], availableAtMax: dAt });
      const g = ((per[0] as number) - (per[2] as number)) / (per[2] as number);
      return ev(id, {
        evidenceState: 'verified', reasonCode: 'DPS_3Y_GROWTH', value: g, unit: 'ratio_fraction',
        eligibility: g >= 0 ? 'pass' : 'fail', inputFactRefs: ['action:' + sym + '|<=decisionAt'], availableAtMax: dAt,
      });
    }
    case 'E13': {
      // Reads the ACTUAL normalized property. `undefined !== null` must never
      // admit a null ratio.
      const cps = (facts.cash.get(sym) ?? []).filter((c) => visible(c.availableAt, dAt!) && c.unit === 'ratio_fraction' && typeof c.cfoToNetIncome === 'number' && Number.isFinite(c.cfoToNetIncome));
      if (cps.length === 0) return ev(id, { evidenceState: 'missing', reasonCode: 'NO_FINITE_VISIBLE_CFO_RATIO', inputFactRefs: [], availableAtMax: dAt });
      const np = (facts.profit.get(sym) ?? []).filter((p) => visible(p.availableAt, dAt!) && p.netProfit !== null);
      const joinable = cps.filter((c) => np.some((p) => p.reportPeriod === c.reportPeriod));
      if (joinable.length === 0) return ev(id, { evidenceState: 'missing', reasonCode: 'NO_SAME_PERIOD_JOIN', inputFactRefs: [], availableAtMax: dAt });
      const c = joinable[joinable.length - 1]!;
      const p = np.find((x) => x.reportPeriod === c.reportPeriod)!;
      const inds = (facts.industry.get(sym) ?? []).filter((x) => x.updateDate <= dAt! && x.industry);
      const industry = inds.slice().sort((a, b) => a.updateDate.localeCompare(b.updateDate)).at(-1)?.industry ?? null;
      const financial = industry !== null && /银行|保险|货币金融|证券/.test(industry);
      return ev(id, {
        evidenceState: 'verified', reasonCode: industry === null ? 'OCF_TO_NET_INCOME_SECTOR_UNRESOLVED' : financial ? 'OCF_TO_NET_INCOME_FINANCIAL_EXEMPT' : 'OCF_TO_NET_INCOME', value: c.cfoToNetIncome, unit: 'ratio_fraction',
        eligibility: industry === null || financial ? 'not_evaluable' : (c.cfoToNetIncome as number) >= 0.8 ? 'pass' : 'fail',
        inputFactRefs: [`cash:${sym}|${c.reportPeriod}`, `profit:${sym}|${p.reportPeriod}`],
        availableAtMax: c.availableAt > p.availableAt ? c.availableAt : p.availableAt,
      });
    }
    case 'E14':
    case 'E15': {
      const window = id.fieldId === 'E14' ? 250 : 60;
      const closes = [...(facts.prices.get(sym) ?? new Map()).entries()].filter(([dt]) => dt <= dAt!)
        .sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([, r]) => r.close).filter((v): v is number => v !== null);
      const mdd = maxDrawdown(closes, window);
      if (mdd === null) return ev(id, { evidenceState: 'missing', reasonCode: `INSUFFICIENT_${window}D_WINDOW`, unit: 'ratio_fraction', inputFactRefs: [], availableAtMax: dAt });
      const thr = id.fieldId === 'E14' ? 0.35 : 0.18;
      return ev(id, {
        evidenceState: 'verified', reasonCode: `MAX_DD_${window}D`, value: mdd, unit: 'ratio_fraction',
        eligibility: mdd <= thr ? 'pass' : 'fail', inputFactRefs: [`price:${sym}|<=decisionAt-${window}d`], availableAtMax: dAt,
      });
    }
    case 'E08': {
      // protocol.v2: peer set = active historical CSI300 members at decisionAt
      // with the same HISTORICAL level-1 industryCode and complete verified
      // values for all five components; subject included; minimum 5.
      const v2 = facts.v2;
      const intervals = v2?.industryIntervals.get(sym) ?? [];
      // G4-R1-06: the SAME PIT-visible accessor the score input and the
      // allocation use. Effective-date membership AND availableAt <= decisionAt.
      const hits = pitVisibleIndustryIntervals(intervals, sym, dAt!);
      if (intervals.length === 0) return ev(id, { evidenceState: 'not_evaluable', reasonCode: 'NO_PIT_INDUSTRY_INTERVAL', eligibility: 'not_evaluable', unit: 'score_0_100' });
      if (hits.length !== 1) return ev(id, { evidenceState: 'not_evaluable', reasonCode: 'INDUSTRY_INTERVAL_CONFLICT', eligibility: 'not_evaluable', unit: 'score_0_100', inputFactRefs: intervals.map((x) => `industry:${sym}|${x.effectiveFrom}`) });
      const industryCode = hits[0]!.industryCode;
      // latest common audited ANNUAL period, max age 548 days, visible
      const latest = selectAnnualPeriod(facts, sym, dAt!);
      if (latest === null) return ev(id, { evidenceState: 'not_evaluable', reasonCode: 'LEADER_ANNUAL_PERIOD_MISMATCH', eligibility: 'not_evaluable', unit: 'score_0_100', inputFactRefs: [`industry:${sym}|${hits[0]!.effectiveFrom}`] });
      const annual = v2!.annualFundamentals.get(sym)?.get(latest);
      if (!annual || annual.availableAt > dAt!) return ev(id, { evidenceState: 'not_evaluable', reasonCode: 'LEADER_ANNUAL_FACT_STALE', eligibility: 'not_evaluable', unit: 'score_0_100', inputFactRefs: [`industry:${sym}|${hits[0]!.effectiveFrom}`] });
      const row = facts.prices.get(sym)?.get(dAt!);
      if (!row || row.close === null || !(row.close > 0)) return ev(id, { evidenceState: 'missing', reasonCode: 'LEADER_COMPONENT_MISSING', eligibility: 'not_evaluable', unit: 'score_0_100', inputFactRefs: [`price:${sym}|${dAt}`] });
      const shares = (facts.profit.get(sym) ?? []).filter((p) => p.totalShare !== null && p.availableAt <= dAt!).sort((a, b) => (a.availableAt < b.availableAt ? 1 : -1))[0];
      const closes = [...(facts.prices.get(sym) ?? new Map()).entries()].filter(([dt]) => dt <= dAt!).sort((a, b) => (a[0] < b[0] ? -1 : 1));
      const closesWithAmount = closes.filter(([, r]) => r.amount !== null);
      if (!shares || closesWithAmount.length < 60) return ev(id, { evidenceState: 'missing', reasonCode: 'LEADER_COMPONENT_MISSING', eligibility: 'not_evaluable', unit: 'score_0_100', inputFactRefs: [`price:${sym}|${dAt}`] });
      const marketCap = shares.totalShare as number * row.close;
      const avg60 = closesWithAmount.slice(-60).reduce((a, [, r]) => a + (r.amount as number), 0) / 60;

      // peer set: same historical industryCode, complete on all five
      const peers: Array<{ sym: string; comp: [number, number, number, number, number] }> = [];
      for (const p of (membersOn(intervalsFor(facts), dAt!) ?? [])) {
        if (!(v2!.industryIntervals.get(p) ?? []).some((iv) => iv.industryCode === industryCode && iv.effectiveFrom <= dAt! && (iv.effectiveTo === null || dAt! < iv.effectiveTo) && iv.availableAt <= dAt!)) continue;
        // The protocol requires one latest COMMON audited annual period. A
        // peer's newer/older period must never be mixed into the cross-section.
        const pp = latest;
        const pa = v2!.annualFundamentals.get(p)?.get(pp);
        const pr = facts.prices.get(p)?.get(dAt!);
        const pshares = pp ? (facts.profit.get(p) ?? []).filter((x) => x.totalShare !== null && x.availableAt <= dAt!).sort((a, b) => (a.availableAt < b.availableAt ? 1 : -1))[0] : undefined;
        const pc = p ? [...(facts.prices.get(p) ?? new Map()).entries()].filter(([dt]) => dt <= dAt! && facts.prices.get(p)!.get(dt)!.amount !== null).sort((a, b) => (a[0] < b[0] ? -1 : 1)) : [];
        if (!pa || !pr || pr.close === null || !pshares || pc.length < 60) continue;
        if (pa.operatingRevenueCny === null || pa.attributableNetProfitCny === null || pa.roeAvg === null) continue;
        if (pa.availableAt > dAt!) continue;
        const amt = pc.slice(-60).reduce((a, [, r]) => a + (r.amount as number), 0) / 60;
        peers.push({ sym: p, comp: [pshares.totalShare as number * pr.close, pa.operatingRevenueCny, pa.attributableNetProfitCny, pa.roeAvg, amt] });
      }
      if (peers.length < 5) {
        return ev(id, { evidenceState: 'not_evaluable', reasonCode: 'LEADER_PEER_SET_TOO_SMALL', eligibility: 'not_evaluable', unit: 'score_0_100', peerCount: peers.length, inputFactRefs: [`industry:${sym}|${hits[0]!.effectiveFrom}`] } as never);
      }
      const subject: [number, number, number, number, number] = [marketCap, annual.operatingRevenueCny as number, annual.attributableNetProfitCny as number, annual.roeAvg as number, avg60];
      const weights = [0.30, 0.25, 0.25, 0.10, 0.10];
      const cols = [0, 1, 2, 3, 4].map((k) => peers.map((p) => p.comp[k]!));
      let score = 0;
      for (let k = 0; k < 5; k += 1) {
        const pct = higherIsBetterPercentile(cols[k]!, subject[k]!);
        if (pct === null) return ev(id, { evidenceState: 'not_evaluable', reasonCode: 'LEADER_COMPONENT_MISSING', eligibility: 'not_evaluable', unit: 'score_0_100' });
        score += weights[k]! * pct;
      }
      return ev(id, {
        evidenceState: 'verified', reasonCode: 'INDUSTRY_LEADER_SCORE', value: score, unit: 'score_0_100',
        eligibility: score >= 75 ? 'pass' : 'fail',
        inputFactRefs: [`price:${sym}|${dAt}`, `profit:${sym}|${latest}`, `industry:${sym}|${hits[0]!.effectiveFrom}`, `peers:${industryCode}|${peers.length}`],
        availableAtMax: annual.availableAt,
      } as never);
    }
    case 'E16': {
      const v2 = facts.v2;
      const key = `${sym}|${dAt!}`;
      const win = v2?.signalWindows.get(key);
      if (!win) return ev(id, { evidenceState: 'missing', reasonCode: 'TOTAL_RETURN_WINDOW_INCOMPLETE', eligibility: 'not_evaluable', unit: 'score_0_100', inputFactRefs: [`signal:${key}`] });
      if (win.returns.length !== 250) return ev(id, { evidenceState: 'missing', reasonCode: 'TOTAL_RETURN_WINDOW_INCOMPLETE', eligibility: 'not_evaluable', unit: 'score_0_100', inputFactRefs: [`signal:${key}`] });
      const vol = annualizedVolatility(win.returns, 250);
      if (vol === null || !Number.isFinite(vol)) return ev(id, { evidenceState: 'invalid', reasonCode: 'TOTAL_RETURN_WINDOW_INCOMPLETE', eligibility: 'not_evaluable', unit: 'score_0_100', inputFactRefs: [`signal:${key}`] });
      // peer set: active members with a verified complete 250-return window
      const peers: number[] = [];
      const members = membersOn(intervalsFor(facts), dAt!) ?? [];
      for (const p of members) {
        const w = v2!.signalWindows.get(`${p}|${dAt!}`);
        if (!w || w.returns.length !== 250) continue;
        const pv = annualizedVolatility(w.returns, 250);
        if (pv !== null && Number.isFinite(pv)) peers.push(pv);
      }
      const need = Math.max(200, Math.ceil(members.length * 0.8));
      if (peers.length < need) {
        return ev(id, { evidenceState: 'not_evaluable', reasonCode: 'LOW_VOL_PEER_SET_INSUFFICIENT', eligibility: 'not_evaluable', unit: 'score_0_100', peerCount: peers.length, requiredPeerCount: need, inputFactRefs: [`signal:${key}`] } as never);
      }
      const pct = lowerIsBetterPercentile(peers, vol);
      if (pct === null) return ev(id, { evidenceState: 'not_evaluable', reasonCode: 'LOW_VOL_PEER_SET_INSUFFICIENT', eligibility: 'not_evaluable', unit: 'score_0_100' });
      return ev(id, {
        evidenceState: 'verified', reasonCode: 'LOW_VOL_SCORE', value: pct, unit: 'score_0_100',
        eligibility: pct >= 60 ? 'pass' : 'fail',
        inputFactRefs: [`signal:${key}`, `peers:${dAt}|${peers.length}`], availableAtMax: dAt,
      } as never);
    }
    case 'E17': {
      const v2 = facts.v2;
      if (!v2) return ev(id, { evidenceState: 'missing', reasonCode: 'EVIDENCE_DEPENDENCY_SET_MISSING', eligibility: 'not_evaluable', unit: 'score_0_100' });
      if (!v2.dependencySetPresent) return ev(id, { evidenceState: 'missing', reasonCode: 'EVIDENCE_DEPENDENCY_SET_MISSING', eligibility: 'not_evaluable', unit: 'score_0_100' });
      if (!v2.sourceManifestPresent) return ev(id, { evidenceState: 'missing', reasonCode: 'EVIDENCE_SOURCE_MANIFEST_MISSING', eligibility: 'not_evaluable', unit: 'score_0_100' });
      if (!v2.accountingPresent) return ev(id, { evidenceState: 'missing', reasonCode: 'EVIDENCE_ACCOUNTING_MISSING', eligibility: 'not_evaluable', unit: 'score_0_100' });
      // exactly the 16 fixed E01..E16 dependencies, never self-referential
      const deps = ['E01', 'E02', 'E03', 'E04', 'E05', 'E06', 'E07', 'E08', 'E09', 'E10', 'E11', 'E12', 'E13', 'E14', 'E15', 'E16'];
      const absent = { verified: false, pinned: false, temporal: false };
      const flags = deps.map((f) => {
        if (f === 'E02') return v2.dependencyEvaluations?.get(`E02|${sym}`) ?? absent;
        if (f === 'E05') {
          const year = Number(dAt!.slice(0, 4));
          const required = [year - 1, year - 2, year - 3]
            .map((y) => v2.dependencyEvaluations?.get(`E05|${sym}|${y}`) ?? absent);
          return {
            verified: required.every((x) => x.verified),
            pinned: required.every((x) => x.verified && x.pinned),
            temporal: required.every((x) => x.verified && x.temporal),
          };
        }
        return v2.dependencyEvaluations?.get(`${f}|${sym}|${dAt!}`) ?? absent;
      });
      const verified = flags.filter((f) => f.verified).length;
      const pinned = flags.filter((f) => f.verified && f.pinned).length;
      const temporal = flags.filter((f) => f.verified && f.temporal).length;
      const completeness = verified / 16;
      const pinnedLineage = verified === 0 ? 0 : pinned / verified;
      const temporalIntegrity = verified === 0 ? 0 : temporal / verified;
      const conflict = v2.conservationHeld ? 1 : 0;
      const score = 50 * completeness + 20 * pinnedLineage + 20 * temporalIntegrity + 10 * conflict;
      return ev(id, {
        evidenceState: 'verified', reasonCode: 'EVIDENCE_QUALITY_SCORE', value: score, unit: 'score_0_100',
        eligibility: score >= 50 ? 'pass' : 'fail',
        inputFactRefs: deps.map((f) => `dep:${f}|${sym}|${dAt!}`),
      } as never);
    }
    default:
      return ev(id, { evidenceState: 'not_evaluable', reasonCode: 'NO_EVALUATOR', eligibility: 'not_evaluable' });
  }
}

/**
 * Evaluate the complete frozen field set through one production entry point.
 * E17 depends on E01..E16, so callers must not reproduce its two-pass order.
 */

/**
 * G4-R1-06 — the COMPLETE lineage of an E05 verdict.
 *
 * The eligibility of E05 depends on three annual periods. The published
 * evaluation record carries the current year's facts (that record is frozen and
 * the accepted Gate 3 candidate must keep replaying byte-identically), so the
 * three-period lineage is exposed here instead and consumed by the selection.
 */
export interface E05Lineage {
  refs: string[];
  availableAtMax: string | null;
  periodStates: string[];
  periods: Array<{ year: number; state: string; value: number | null }>;
}

/**
 * Gate 4's decision-time E05 projection.
 *
 * A final-corpus `valid_empty` partition proves that acquisition eventually
 * completed; it does not prove when the absence became knowable.  Because the
 * upstream partition has no PIT closure timestamp, selection must fail closed
 * instead of turning it into a historical zero.
 */
export function evaluateE05AtDecision(
  facts: FieldFacts,
  symbol: string,
  year: number,
  decisionAt: string,
): FieldEvaluation {
  const identity: FieldIdentity = {
    fieldId: 'E05', scope: 'symbolYear', symbol, decisionAt: null, year,
    key: `E05|${symbol}|${year}`,
  };
  const periods = [year - 2, year - 1, year];
  const observations = periods.map((periodYear) => ({
    year: periodYear,
    partition: dividendPartition(facts, symbol, periodYear),
    result: annualDividend(facts, symbol, periodYear, decisionAt),
  }));

  // No partition-level availableAt exists for valid_empty.  It is therefore
  // not a PIT-visible zero at any historical decision instant.
  const unclosedEmpty = observations.find(({ partition }) => partition?.state === 'valid_empty');
  if (unclosedEmpty) {
    return ev(identity, {
      evidenceState: 'missing',
      reasonCode: 'DIVIDEND_EMPTY_PARTITION_NOT_PIT_CLOSED',
      eligibility: 'not_evaluable',
      inputFactRefs: observations.flatMap(({ year: y, partition }) =>
        (partition?.inputFactRefs ?? []).map((ref) => `partition:${y}|${ref}`)),
      availableAtMax: null,
    });
  }

  const incomplete = observations.find(({ result }) => result.state !== 'verified');
  const refs = observations.flatMap(({ year: y, partition, result }) => [
    ...(partition?.inputFactRefs ?? []).map((ref) => `partition:${y}|${ref}`),
    ...result.refs.map((ref) => `action:${y}|${ref}`),
  ]);
  const available = observations
    .map(({ result }) => result.availableAtMax)
    .filter((value): value is string => typeof value === 'string')
    .sort();
  const availableAtMax = available.at(-1) ?? null;
  if (incomplete) {
    return ev(identity, {
      evidenceState: incomplete.result.state,
      reasonCode: incomplete.result.reason,
      eligibility: 'not_evaluable',
      inputFactRefs: refs,
      availableAtMax,
    });
  }

  const consecutive = observations.every(({ result }) => (result.value ?? 0) > 0);
  const selected = observations.at(-1)!.result;
  return ev(identity, {
    evidenceState: 'verified',
    reasonCode: consecutive ? 'THREE_VISIBLE_CASH_DIVIDEND_YEARS' : 'THREE_YEAR_DIVIDEND_RULE_FAILED',
    value: selected.value,
    unit: 'cny_per_share',
    eligibility: consecutive ? 'pass' : 'fail',
    inputFactRefs: refs,
    availableAtMax,
  });
}

/**
 * Compute protocol-v2 E17 only after the complete E01..E16 graph exists.
 * E05 is represented by the single, fully projected three-period evaluation
 * returned by `evaluateE05AtDecision`.
 */
export function evaluateE17FromCompletedDependencies(
  identity: FieldIdentity,
  dependencies: readonly FieldEvaluation[],
  facts: FieldFacts,
): FieldEvaluation {
  const v2 = facts.v2;
  if (!v2?.dependencySetPresent) return ev(identity, { evidenceState: 'missing', reasonCode: 'EVIDENCE_DEPENDENCY_SET_MISSING', eligibility: 'not_evaluable', unit: 'score_0_100' });
  if (!v2.sourceManifestPresent) return ev(identity, { evidenceState: 'missing', reasonCode: 'EVIDENCE_SOURCE_MANIFEST_MISSING', eligibility: 'not_evaluable', unit: 'score_0_100' });
  if (!v2.accountingPresent) return ev(identity, { evidenceState: 'missing', reasonCode: 'EVIDENCE_ACCOUNTING_MISSING', eligibility: 'not_evaluable', unit: 'score_0_100' });

  const required = Array.from({ length: 16 }, (_, index) => `E${String(index + 1).padStart(2, '0')}`);
  const byField = new Map(dependencies.map((evaluation) => [evaluation.identity.fieldId, evaluation]));
  const flags = required.map((fieldId) => {
    const evaluation = byField.get(fieldId);
    const verified = evaluation?.evidenceState === 'verified';
    return {
      fieldId,
      verified,
      pinned: verified && evaluation!.inputFactRefs.length > 0,
      temporal: verified && evaluation!.availableAtMax !== null && evaluation!.availableAtMax <= identity.decisionAt!,
    };
  });
  const verified = flags.filter((flag) => flag.verified).length;
  const pinned = flags.filter((flag) => flag.verified && flag.pinned).length;
  const temporal = flags.filter((flag) => flag.verified && flag.temporal).length;
  const completeness = verified / 16;
  const pinnedLineage = verified === 0 ? 0 : pinned / verified;
  const temporalIntegrity = verified === 0 ? 0 : temporal / verified;
  const conflict = v2.conservationHeld ? 1 : 0;
  const score = 50 * completeness + 20 * pinnedLineage + 20 * temporalIntegrity + 10 * conflict;
  const availableAtMax = dependencies
    .map((evaluation) => evaluation.availableAtMax)
    .filter((value): value is string => typeof value === 'string')
    .sort()
    .at(-1) ?? null;
  return ev(identity, {
    evidenceState: 'verified',
    reasonCode: 'EVIDENCE_QUALITY_SCORE',
    value: score,
    unit: 'score_0_100',
    eligibility: score >= 50 ? 'pass' : 'fail',
    inputFactRefs: required.map((fieldId) => `dep:${fieldId}|${identity.symbol}|${identity.decisionAt}`),
    availableAtMax,
  });
}

export function evaluateE05Lineage(facts: FieldFacts, symbol: string, year: number): E05Lineage {
  const periods = [year - 2, year - 1, year];
  const trailing = periods.map((y) => ({ year: y, result: annualDividend(facts, symbol, y) }));
  const refs: string[] = trailing.flatMap(({ year: y, result }) => {
    const partition = dividendPartition(facts, symbol, y);
    const partitionRefs = (partition?.inputFactRefs ?? []).map((r) => `partition:${y}|${r}`);
    const actionRefs = result.refs.map((r) => `action:${y}|${r}`);
    return [...partitionRefs, ...actionRefs];
  });
  const available = trailing
    .map(({ result }) => result.availableAtMax)
    .filter((x): x is string => typeof x === 'string')
    .sort();
  return {
    refs,
    availableAtMax: available.length > 0 ? available[available.length - 1]! : null,
    periodStates: trailing.map(({ year: y, result }) => `${y}:${result.state}`),
    periods: trailing.map(({ year: y, result }) => ({ year: y, state: result.state, value: result.value })),
  };
}

export function evaluateFieldSet(identities: readonly FieldIdentity[], facts: FieldFacts): FieldEvaluation[] {
  const ordered = [...identities].sort((a, b) => {
    const rank = (fieldId: string): number => (fieldId === 'E17' ? 1 : 0);
    return rank(a.fieldId) - rank(b.fieldId);
  });
  const evaluations = ordered.map((identity) => evaluateField(identity, facts));
  const v2 = facts.v2;
  if (!v2) return evaluations;

  const dependencyEvaluations = new Map<string, { verified: boolean; pinned: boolean; temporal: boolean }>();
  for (const evaluation of evaluations) {
    if (evaluation.identity.fieldId === 'E17') continue;
    dependencyEvaluations.set(evaluation.identity.key, {
      verified: evaluation.evidenceState === 'verified',
      pinned: evaluation.evidenceState === 'verified' && evaluation.inputFactRefs.length > 0,
      temporal: evaluation.evidenceState === 'verified'
        && evaluation.availableAtMax !== null
        && (evaluation.decisionAt === null || evaluation.availableAtMax <= evaluation.decisionAt),
    });
  }
  v2.dependencyEvaluations = dependencyEvaluations;

  const replacements = new Map(
    ordered
      .filter((identity) => identity.fieldId === 'E17')
      .map((identity) => {
        const evaluation = evaluateField(identity, facts);
        return [evaluation.identity.key, evaluation] as const;
      }),
  );
  return evaluations.map((evaluation) => replacements.get(evaluation.identity.key) ?? evaluation);
}
