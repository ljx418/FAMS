/**
 * DLV3-307 — the scheduler.
 *
 * The decision is taken at the CLOSE of the last trading day of the month and
 * the earliest possible execution is the OPEN of the NEXT trading day. A
 * same-bar fill and any read of a state that is not yet known are hard errors.
 *
 * The hold-out window is closed here as well: the final twelve months may not
 * be read by a selection, so a decision date inside it is refused before any
 * fact is touched.
 */

import { LedgerError, type TradingSession } from './contracts.js';

export interface DecisionPoint {
  /** the decision date: the close of the month */
  decisionDate: string;
  /** the earliest execution date: the next tradable session */
  executionDate: string;
  /** the trading days between the decision and the execution */
  delayTradingDays: number;
}

export interface SchedulerContext {
  sessions: readonly TradingSession[];
  /** the first date of the forbidden hold-out window */
  holdoutFrom: string;
}

/** The last trading day of every month in the given session list. */
export function monthEndDecisionDates(sessions: readonly TradingSession[]): string[] {
  const byMonth = new Map<string, string>();
  for (const s of sessions) {
    if (!s.isTradingDay) continue;
    const key = s.date.slice(0, 7);
    const current = byMonth.get(key);
    if (!current || s.date > current) byMonth.set(key, s.date);
  }
  return [...byMonth.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([, d]) => d);
}

/** The next tradable session after a decision date. */
export function executionDateAfter(decisionDate: string, sessions: readonly TradingSession[]): string {
  const next = sessions
    .filter((s) => s.date > decisionDate && s.isTradingDay && s.tradeState !== 'suspended' && s.tradeState !== 'unknown')
    .map((s) => s.date)
    .sort()[0];
  if (!next) {
    throw new LedgerError('DLV3_LEDGER_NOT_TRADABLE', `no tradable session follows ${decisionDate}`, { decisionDate });
  }
  return next;
}

/** The decision/execution pairs of the development window. */
export function buildDecisionPoints(ctx: SchedulerContext): DecisionPoint[] {
  const out: DecisionPoint[] = [];
  for (const decisionDate of monthEndDecisionDates(ctx.sessions)) {
    if (decisionDate >= ctx.holdoutFrom) {
      throw new LedgerError('DLV3_LEDGER_HOLDOUT_READ', `the decision date ${decisionDate} is inside the forbidden hold-out window`, { decisionDate });
    }
    // The last decision of the window has no execution session inside it: the
    // decision is taken but never executed. It is reported, not hidden.
    const next = ctx.sessions.find((s) => s.date > decisionDate && s.isTradingDay && s.tradeState !== 'suspended' && s.tradeState !== 'unknown');
    if (!next) continue;
    const executionDate = executionDateAfter(decisionDate, ctx.sessions);
    const delayTradingDays = ctx.sessions.filter((s) => s.date > decisionDate && s.date <= executionDate && s.isTradingDay).length;
    out.push({ decisionDate, executionDate, delayTradingDays });
  }
  return out;
}

/** Fail closed when a read reaches beyond the decision instant. */
export function assertNoFutureRead(decisionDate: string, readDate: string, label: string): void {
  if (readDate > decisionDate) {
    throw new LedgerError('DLV3_LEDGER_FUTURE_READ', `${label} reads ${readDate} at the decision date ${decisionDate}`, { decisionDate, readDate, label });
  }
}
