import type { TargetSnapshot } from '../tail-risk/contracts.js';
import type { BreakerEvaluation, BreakerEvidence, BreakerState } from './contracts.js';

export type CashflowRow = { identity: string; symbol: string; reportPeriod: string; availableAt: string; value: number; canonicalUnit: string; transformId: string; usable: boolean };
export type ProfitRow = { identity: string; symbol: string; reportPeriod: string; availableAt: string; netProfit: number };
export type DividendRow = { sourceIdentity: string; symbol: string; reportPeriod: string; availableAt: string; exDate: string; cashDividendPerShare: number | null; stockDividendPerShare: number | null; reserveToStockPerShare: number | null };
export type SelectionRow = { decisionAt: string; symbol: string; evaluations: Array<{ identity: { fieldId: string }; year: number | null; inputFactRefs: string[]; availableAtMax: string | null; value: unknown; unit: string; reasonCode: string }> };

const DAY = 86_400_000;
const maxDate = (values: Array<string | null | undefined>): string | null => values.filter((value): value is string => Boolean(value)).sort().at(-1) ?? null;

export function evaluateDividendBreakers(input: {
  targets: TargetSnapshot[];
  decisionDates: string[];
  cashflows: CashflowRow[];
  profits: ProfitRow[];
  dividends: DividendRow[];
  classifications: SelectionRow[];
  /**
   * Stage 14 uses the default strict aggregate evidence gate.  Long-history
   * descriptive replay may disable only that aggregate gate: individual
   * missing breaker evidence still fails closed and removes the allocation.
   */
  enforceAggregateCoverage?: boolean;
}): BreakerEvaluation {
  if (input.targets.length !== input.decisionDates.length) throw new Error('STAGE14_DECISION_TARGET_CARDINALITY_MISMATCH');
  const cashflows = new Map<string, CashflowRow[]>();
  for (const row of input.cashflows.filter((row) => row.usable && row.canonicalUnit === 'ratio_fraction' && row.reportPeriod.endsWith('-12-31'))) cashflows.set(row.symbol, [...(cashflows.get(row.symbol) ?? []), row]);
  for (const rows of cashflows.values()) rows.sort((a, b) => a.reportPeriod.localeCompare(b.reportPeriod) || a.availableAt.localeCompare(b.availableAt));
  const profits = new Map(input.profits.map((row) => [`${row.symbol}|${row.reportPeriod}`, row]));
  const dividends = new Map<string, DividendRow[]>();
  for (const row of input.dividends.filter((row) => Number(row.cashDividendPerShare) > 0)) dividends.set(row.symbol, [...(dividends.get(row.symbol) ?? []), row]);
  const classifications = new Map(input.classifications.map((row) => [`${row.decisionAt}|${row.symbol}`, row]));
  const evidence: BreakerEvidence[] = []; let denominator1 = 0; let denominator23 = 0; let covered1 = 0; let covered2 = 0; let covered3 = 0; let triggeredCount = 0; let missingFailClosedCount = 0;
  const outputTargets: TargetSnapshot[] = [];
  for (let index = 0; index < input.targets.length; index += 1) {
    const target = input.targets[index]!; const decisionDate = input.decisionDates[index]!; const allocations = [];
    for (const allocation of target.allocations) {
      denominator1 += 1; const symbol = allocation.symbol; const classification = classifications.get(`${decisionDate}|${symbol}`);
      const e13 = classification?.evaluations.find((row) => row.identity.fieldId === 'E13'); const financial = e13?.reasonCode === 'OCF_TO_NET_INCOME_FINANCIAL_EXEMPT';
      const visibleDividends = (dividends.get(symbol) ?? []).filter((row) => row.availableAt <= decisionDate && row.exDate <= decisionDate);
      const cutoff = Date.parse(`${decisionDate}T00:00:00Z`); const current = visibleDividends.filter((row) => { const time = Date.parse(`${row.exDate}T00:00:00Z`); return time > cutoff - 365 * DAY && time <= cutoff; }); const prior = visibleDividends.filter((row) => { const time = Date.parse(`${row.exDate}T00:00:00Z`); return time > cutoff - 730 * DAY && time <= cutoff - 365 * DAY; });
      const adjustedDps = (rows: DividendRow[], after: DividendRow[]): number => rows.reduce((sum, row) => { const laterMultiplier = after.filter((later) => later.exDate > row.exDate).reduce((product, later) => product * (1 + Number(later.stockDividendPerShare ?? 0) + Number(later.reserveToStockPerShare ?? 0)), 1); return sum + Number(row.cashDividendPerShare) / laterMultiplier; }, 0);
      let b1State: BreakerState = 'missing'; let b1Reason = 'DIVIDEND_WINDOWS_MISSING'; let currentDps: number | null = null; let priorDps: number | null = null;
      if (current.length && prior.length) { covered1 += 1; currentDps = adjustedDps(current, visibleDividends); priorDps = adjustedDps(prior, visibleDividends); const triggered = currentDps <= priorDps * .8; b1State = triggered ? 'evaluable_triggered' : 'evaluable_clear'; b1Reason = triggered ? 'TRAILING_DPS_CUT_GE_20_PERCENT' : 'TRAILING_DPS_SUSTAINED'; }
      evidence.push({ decisionDate, targetDate: target.date, symbol, breakerId: 1, state: b1State, values: { currentDps, priorDps }, lineage: [...current, ...prior].map((row) => row.sourceIdentity).sort(), availableAtMax: maxDate([...current, ...prior].map((row) => row.availableAt)), reason: b1Reason });
      let b2State: BreakerState; let b3State: BreakerState; const visibleCashflow = (cashflows.get(symbol) ?? []).filter((row) => row.availableAt <= decisionDate).sort((a, b) => b.reportPeriod.localeCompare(a.reportPeriod) || b.availableAt.localeCompare(a.availableAt)); const e11 = classification?.evaluations.find((row) => row.identity.fieldId === 'E11');
      if (financial) { b2State = 'not_applicable_financial'; b3State = 'not_applicable_financial'; }
      else {
        denominator23 += 1; const latestTwo = visibleCashflow.slice(0, 2); const matchedProfits = latestTwo.flatMap((row) => { const profit = profits.get(`${symbol}|${row.reportPeriod}`); return profit && profit.availableAt <= decisionDate ? [profit] : []; }); const semanticsMatch = latestTwo.length === 2 && latestTwo.every((row) => row.canonicalUnit === 'ratio_fraction' && row.transformId === latestTwo[0]!.transformId);
        if (latestTwo.length === 2 && matchedProfits.length === 2 && semanticsMatch) { covered2 += 1; b2State = latestTwo.every((row, i) => row.value < .8 && matchedProfits[i]!.netProfit > 0) ? 'evaluable_triggered' : 'evaluable_clear'; } else b2State = 'missing';
        const e11ProfitYear = e11?.inputFactRefs.map((ref) => /^profit:[^|]+\|(\d{4})Q4$/.exec(ref)?.[1]).find((value): value is string => Boolean(value)); const samePeriod = e11ProfitYear ? visibleCashflow.find((row) => row.reportPeriod.startsWith(e11ProfitYear)) : undefined;
        const samePeriodProfit = samePeriod ? profits.get(`${symbol}|${samePeriod.reportPeriod}`) : undefined;
        if (samePeriod && samePeriodProfit && samePeriodProfit.availableAt <= decisionDate && typeof e11?.value === 'number' && e11.unit === 'ratio_fraction') { covered3 += 1; b3State = e11.value > 1 && samePeriod.value > 0 && samePeriodProfit.netProfit > 0 && e11.value > samePeriod.value ? 'evaluable_triggered' : 'evaluable_clear'; } else b3State = 'missing';
      }
      const latestTwoCashflow = visibleCashflow.slice(0, 2); const latestTwoProfits = latestTwoCashflow.map((row) => profits.get(`${symbol}|${row.reportPeriod}`)); const visibleProfit = (row: ProfitRow | undefined) => row && row.availableAt <= decisionDate ? row : null; const latestProfit = visibleProfit(latestTwoProfits[0]); const priorProfit = visibleProfit(latestTwoProfits[1]);
      evidence.push({ decisionDate, targetDate: target.date, symbol, breakerId: 2, state: b2State, values: { latest: latestTwoCashflow[0]?.value ?? null, prior: latestTwoCashflow[1]?.value ?? null, latestNetProfit: latestProfit?.netProfit ?? null, priorNetProfit: priorProfit?.netProfit ?? null, latestPeriod: latestTwoCashflow[0]?.reportPeriod ?? null, priorPeriod: latestTwoCashflow[1]?.reportPeriod ?? null, latestSemantic: latestTwoCashflow[0]?.transformId ?? null, priorSemantic: latestTwoCashflow[1]?.transformId ?? null }, lineage: [...latestTwoCashflow.map((row) => row.identity), ...[latestProfit, priorProfit].flatMap((row) => row ? [row.identity] : [])].sort(), availableAtMax: maxDate([...latestTwoCashflow.map((row) => row.availableAt), latestProfit?.availableAt, priorProfit?.availableAt]), reason: b2State === 'evaluable_triggered' ? 'TWO_ANNUAL_CFO_TO_NP_BELOW_0_8' : b2State.toUpperCase() });
      const e11ProfitYear = e11?.inputFactRefs.map((ref) => /^profit:[^|]+\|(\d{4})Q4$/.exec(ref)?.[1]).find((value): value is string => Boolean(value)); const samePeriodCashflow = e11ProfitYear ? visibleCashflow.find((row) => row.reportPeriod.startsWith(e11ProfitYear)) : undefined;
      const samePeriodProfit = visibleProfit(samePeriodCashflow ? profits.get(`${symbol}|${samePeriodCashflow.reportPeriod}`) : undefined);
      evidence.push({ decisionDate, targetDate: target.date, symbol, breakerId: 3, state: b3State, values: { payoutRatio: typeof e11?.value === 'number' ? e11.value : null, cfoToNP: samePeriodCashflow?.value ?? null, netProfit: samePeriodProfit?.netProfit ?? null, reportPeriod: samePeriodCashflow?.reportPeriod ?? null, semantic: samePeriodCashflow?.transformId ?? null }, lineage: [...(e11 ? [`E11|${symbol}|${e11ProfitYear ?? 'unknown'}`] : []), ...(samePeriodCashflow ? [samePeriodCashflow.identity] : []), ...(samePeriodProfit ? [samePeriodProfit.identity] : [])].sort(), availableAtMax: maxDate([e11?.availableAtMax, samePeriodCashflow?.availableAt, samePeriodProfit?.availableAt]), reason: b3State === 'evaluable_triggered' ? 'PAYOUT_EXCEEDS_PROFIT_AND_CFO' : b3State.toUpperCase() });
      evidence.push({ decisionDate, targetDate: target.date, symbol, breakerId: 4, state: 'not_available_in_historical_corpus', values: {}, lineage: [], availableAtMax: null, reason: 'PRIMARY_DISCLOSURE_CORPUS_NOT_PINNED' });
      const states = [b1State, b2State, b3State]; const triggered = states.includes('evaluable_triggered'); const missing = states.includes('missing'); if (triggered) triggeredCount += 1; if (!triggered && missing) missingFailClosedCount += 1; if (!triggered && !missing) allocations.push(allocation);
    }
    outputTargets.push({ date: target.date, allocations });
  }
  const coverage = { breaker1: denominator1 ? covered1 / denominator1 : 0, breaker2: denominator23 ? covered2 / denominator23 : 0, breaker3: denominator23 ? covered3 / denominator23 : 0, denominator1, denominator23 };
  if (input.enforceAggregateCoverage !== false && (coverage.breaker1 < .9 || coverage.breaker2 < .8 || coverage.breaker3 < .8)) throw new Error(`STAGE14_BREAKER_COVERAGE_BELOW_THRESHOLD:${JSON.stringify(coverage)}`);
  return { evidence, targets: outputTargets, coverage, triggeredCount, missingFailClosedCount };
}

