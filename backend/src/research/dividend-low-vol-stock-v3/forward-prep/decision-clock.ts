import { U2ForwardError } from './contracts.js';

export type CalendarRow = { date: string; isTradingDay: boolean };
export type DecisionClock = { status: 'ready'; decisionAt: string } | { status: 'blocked'; code: 'U2_FORWARD_DECISION_MONTH_INCOMPLETE'; nextEligibleMonth: string };

export function resolveForwardDecisionClock(rows: readonly CalendarRow[], cutoff: string): DecisionClock {
  const dates = rows.map((row) => row.date);
  if (new Set(dates).size !== dates.length || dates.some((date, index) => index > 0 && date <= dates[index - 1]!)) throw new U2ForwardError('U2_FORWARD_CALENDAR_INVALID', 'calendar must be unique and increasing');
  if (rows.some((row) => row.date.slice(0, 7) !== cutoff.slice(0, 7))) throw new U2ForwardError('U2_FORWARD_CALENDAR_SCOPE', 'calendar month does not equal cutoff month');
  const trading = rows.filter((row) => row.isTradingDay).map((row) => row.date);
  if (trading.length === 0) throw new U2ForwardError('U2_FORWARD_CALENDAR_EMPTY', 'no trading sessions');
  const monthFinalSession = trading.at(-1)!;
  if (monthFinalSession > cutoff) return { status: 'blocked', code: 'U2_FORWARD_DECISION_MONTH_INCOMPLETE', nextEligibleMonth: cutoff.slice(0, 7) };
  return { status: 'ready', decisionAt: monthFinalSession };
}

