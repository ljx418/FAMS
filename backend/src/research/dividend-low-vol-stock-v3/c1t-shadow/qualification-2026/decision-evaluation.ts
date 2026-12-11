import { createHash } from 'node:crypto';
import { classify, evaluateIdentity, factsVisibleAt } from '../../selection/eligibility.js';
import { membersOn } from '../../data/l1-identities.js';
import type { FieldFacts } from '../../data/l1-field-evaluation.js';

const sorted = (symbols: readonly string[]): string[] => [...symbols].sort();
export function membershipDigest(symbols: readonly string[]): string {
  return createHash('sha256').update(JSON.stringify(sorted(symbols))).digest('hex');
}

/** Run just the frozen field evaluator, after an independently admitted PIT fact projection.
 * Deliberately produces neither weights nor an all-cash plan when facts are insufficient.
 */
export function diagnoseDecision(
  decisionAt: string, expectedCount: number, membershipSha256: string, facts: FieldFacts,
) {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(decisionAt) ||
    !Number.isFinite(Date.parse(decisionAt)) || new Date(decisionAt).toISOString().slice(0, 10) !== decisionAt) {
    throw new Error('C1T_DECISION_INVALID_DATE');
  }
  const active = membersOn(facts.intervals, decisionAt);
  if (!active || !Number.isSafeInteger(expectedCount) || expectedCount <= 0 || active.length !== expectedCount ||
      new Set(active).size !== expectedCount || active.some(sym => !/^\d{6}$/u.test(sym)) ||
      membershipDigest(active) !== membershipSha256) throw new Error('C1T_DECISION_MEMBERSHIP_UNBOUND');

  const members = new Set(active);
  const assertBelongs = (symbol: string): void => {
    if (!members.has(symbol)) throw new Error('C1T_DECISION_EXTRA_SECURITY');
  };
  const assertVisible = (value: string): void => {
    if (!/^\d{4}-\d{2}-\d{2}$/u.test(value) || !Number.isFinite(Date.parse(value)) ||
      new Date(value).toISOString().slice(0, 10) !== value || value > decisionAt) throw new Error('C1T_DECISION_FUTURE_FACT');
  };
  const assertRow = (symbol: string, rowSymbol: string): void => {
    if (rowSymbol !== symbol) throw new Error('C1T_DECISION_INPUT_SYMBOL');
  };

  for (const [symbol, rows] of facts.prices) {
    assertBelongs(symbol);
    for (const [key, row] of rows) {
      if (key !== row.date) throw new Error('C1T_DECISION_INPUT_DATE');
      assertVisible(key);
    }
  }
  for (const m of [facts.profit, facts.cash, facts.actions]) {
    for (const [symbol, rows] of m) {
      assertBelongs(symbol);
      for (const row of rows) {
        assertRow(symbol, row.symbol);
        assertVisible(row.availableAt);
        if ('reportPeriodAvailableAt' in row && row.reportPeriodAvailableAt) assertVisible(row.reportPeriodAvailableAt);
      }
    }
  }
  for (const [symbol, row] of facts.master) {
    assertBelongs(symbol);
    assertRow(symbol, row.symbol);
    if (row.ipoDate) assertVisible(row.ipoDate);
    if (row.outDate) assertVisible(row.outDate);
  }
  for (const [symbol, rows] of facts.industry) {
    assertBelongs(symbol);
    for (const row of rows) { assertRow(symbol, row.symbol); assertVisible(row.updateDate); }
  }
  for (const [key, row] of facts.dividendPartitions) {
    assertBelongs(row.symbol);
    if (key !== `${row.symbol}|${row.year}` || !Number.isInteger(row.year) || row.year > Number(decisionAt.slice(0, 4))) {
      throw new Error('C1T_DECISION_DIVIDEND_PARTITION_IDENTITY');
    }
  }
  for (const [symbol, rows] of facts.v2?.industryIntervals ?? []) {
    assertBelongs(symbol);
    for (const row of rows) {
      assertRow(symbol, row.symbol); assertVisible(row.availableAt); assertVisible(row.effectiveFrom);
    }
  }
  for (const [key, row] of facts.v2?.signalWindows ?? []) {
    assertBelongs(row.symbol);
    if (row.decisionAt !== decisionAt || key !== `${row.symbol}|${decisionAt}`) {
      throw new Error('C1T_DECISION_SIGNAL_IDENTITY');
    }
  }
  for (const [symbol, reports] of facts.v2?.annualFundamentals ?? []) {
    assertBelongs(symbol);
    for (const row of reports.values()) assertVisible(row.availableAt);
  }

  const visible = factsVisibleAt(facts, decisionAt);
  const missingCounts: Record<string, number> = {};
  const rows = sorted(active).map(symbol => {
    const evaluations = evaluateIdentity(decisionAt, symbol, visible, new Map());
    const verdict = classify(decisionAt, symbol, evaluations);
    if (verdict.terminalState === 'data_insufficient') {
      for (const entry of verdict.reasons) {
        if (entry.evidenceState === 'verified' && entry.eligibility !== 'not_evaluable') continue;
        const key = `${entry.fieldId}|${entry.reasonCode}`;
        missingCounts[key] = (missingCounts[key] ?? 0) + 1;
      }
    }
    return { symbol, evaluations, ...verdict };
  });
  const insufficientCount = rows.filter(x => x.terminalState === 'data_insufficient').length;
  return {
    decisionAt, membershipSha256, rows, missingCounts, insufficientCount,
    decisionUsableForScoring: insufficientCount === 0,
  };
}
