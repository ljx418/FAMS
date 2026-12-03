/**
 * PHASE31-DATA-ADAPTER — the calendar of the fixed target window.
 *
 * The calendar is derived independently of the producer and of the verifier: the report
 * months of the fixed window are enumerated from the window itself, and the last open
 * session of every report month is derived from the open sessions of the calendar. A
 * calendar that misses a report month is a refusal and never a shortened denominator.
 */

import { Phase31ContractError } from './contracts.js';

/**
 * The report months of a window.
 *
 * The months run from the first report month to the last report month and they never
 * depend on the data of the calendar.
 */
export function phase31ReportMonths(from: string, to: string): readonly string[] {
  const [fromYear, fromMonth] = from.split('-') as [string, string];
  const [toYear, toMonth] = to.split('-') as [string, string];
  let year = Number(fromYear);
  let month = Number(fromMonth);
  const endYear = Number(toYear);
  const endMonth = Number(toMonth);
  const months: string[] = [];
  while (year < endYear || (year === endYear && month <= endMonth)) {
    months.push(`${String(year)}-${String(month).padStart(2, '0')}`);
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }
  return months;
}

/**
 * Derive the last open session of every report month.
 *
 * The derivation is strict: a report month without an open session is a refusal, and the
 * open sessions outside the report window never enter the derivation.
 */
export function phase31DeriveReportMonths(
  sessions: readonly string[],
  months: readonly string[],
): readonly string[] {
  const last = new Map<string, string>();
  for (const session of sessions) {
    const month = session.slice(0, 7);
    const known = last.get(month);
    if (known === undefined || session > known) last.set(month, session);
  }
  const derived: string[] = [];
  for (const month of months) {
    const session = last.get(month);
    if (session === undefined) {
      throw new Phase31ContractError(
        'calendar-derivation',
        `the report month ${month} carries no open session`,
      );
    }
    derived.push(session);
  }
  return derived;
}

/**
 * The open sessions of a calendar, verified against the fixed window.
 *
 * The sessions must be legal, inside the window, strictly increasing and free of
 * duplicates.
 */
export function phase31VerifyCalendar(
  sessions: readonly string[],
  window: { readonly start: string; readonly end: string },
): readonly string[] {
  let previous = '';
  const seen = new Set<string>();
  for (const session of sessions) {
    if (!/^\d{4}-\d{2}-\d{2}$/u.test(session)) {
      throw new Phase31ContractError('calendar', `the session ${session} is not a legal date`);
    }
    if (session < window.start || session > window.end) {
      throw new Phase31ContractError(
        'calendar',
        `the session ${session} leaves the target window`,
      );
    }
    if (seen.has(session)) {
      throw new Phase31ContractError('calendar', `the session ${session} occurs twice`);
    }
    if (previous !== '' && session <= previous) {
      throw new Phase31ContractError('calendar', `the session ${session} is not increasing`);
    }
    seen.add(session);
    previous = session;
  }
  if (sessions.length === 0) {
    throw new Phase31ContractError('calendar', 'the calendar carries no open session');
  }
  return sessions;
}
