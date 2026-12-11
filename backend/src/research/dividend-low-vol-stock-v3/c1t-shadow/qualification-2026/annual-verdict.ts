import { computeSeriesBreakers } from '../operational/qualification.js';

const INITIAL_FEN = 10_000_000;
const BLOCK = 20;
const DRAWS = 10_000;

type Session = {
  date: string;
  navFen: number;
  marketValueFen: number;
  b0Close: number;
  b1Close: number;
  /** One gross integer-fen entry per independently verified simulated fill. */
  filledGrossFen: readonly number[];
};
type Decision = { date: string; targetCount: number };
type Check = 'passed' | 'not_proved';

export function descriptiveExcessInterval(logExcess: readonly number[]) {
  if (!logExcess.length || logExcess.some(value => !Number.isFinite(value))) throw new Error('C1T_EXCESS_INPUT_INVALID');
  let s = 20261121;
  const n = logExcess.length;
  const rejection = Math.floor(2 ** 32 / n) * n;
  const draws = [];
  for (let j = 0; j < DRAWS; j++) {
    let sum = 0;
    for (let i = 0; i < n;) {
      do { s = (Math.imul(1664525, s) + 1013904223) >>> 0; } while (s >= rejection);
      const start = s % n;
      for (let k = 0; k < BLOCK && i < n; k++, i++) sum += logExcess[(start + k) % n]!;
    }
    draws.push(sum / n);
  }
  draws.sort((a, b) => a - b);
  return { lower: draws[499]!, upper: draws[9499]! };
}

function isDate(date: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/u.test(date) && Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date;
}
const isCalendar = (dates: readonly string[]) => dates.length > 0 &&
  dates.every((date, i) => isDate(date) && (i === 0 || dates[i - 1]! < date));
const pos = (n: number) => Number.isFinite(n) && n > 0;
const fen = (n: number) => Number.isSafeInteger(n) && n >= 0;

export function assessC1TAnnualQualification(input: {
  calendar: readonly string[];
  decisionCalendar: readonly string[];
  sessions: readonly Session[];
  decisions: readonly Decision[];
  benchmarkAnchor: { date: string; b0Close: number; b1Close: number };
  coverage: Check;
  independentLedger: Check;
  identityAndPolicy: Check;
}) {
  const insufficient = (reason: string) => ({ verdict: '证据不足' as const, reason });
  const { calendar, decisionCalendar, sessions, decisions, benchmarkAnchor } = input;
  if (!isCalendar(calendar) || !isCalendar(decisionCalendar) || sessions.length > calendar.length ||
      !isDate(benchmarkAnchor.date) || benchmarkAnchor.date >= calendar[0]! ||
      decisionCalendar[0] !== benchmarkAnchor.date || decisionCalendar.at(-1)! >= calendar.at(-1)! ||
      !pos(benchmarkAnchor.b0Close) || !pos(benchmarkAnchor.b1Close)) return insufficient('CALENDAR_OR_ANCHOR_INVALID');
  if (input.identityAndPolicy !== 'passed' || input.independentLedger !== 'passed' || input.coverage !== 'passed') {
    return insufficient('COVERAGE_LEDGER_OR_IDENTITY_NOT_PROVED');
  }
  if (sessions.some((row, i) => row.date !== calendar[i] || !fen(row.navFen) || row.navFen === 0 ||
      !fen(row.marketValueFen) || row.marketValueFen > row.navFen || !pos(row.b0Close) || !pos(row.b1Close) ||
      row.filledGrossFen.some(gross => !fen(gross) || gross === 0))) return insufficient('SESSION_IDENTITY_OR_VALUES_INVALID');

  // The existing helper uses first present NAV, not invested capital, and
  // checks cumulative return only at the end of its input. Examine every prefix.
  const nav = sessions.map(row => ({ tradingDate: row.date, navFen: row.navFen, present: true }));
  for (let n = 1; n <= nav.length; n++) {
    const breakers = computeSeriesBreakers(nav.slice(0, n));
    if (breakers.length) return { verdict: '不合格' as const, reason: 'VERIFIED_ECONOMIC_HARD_BREAKER',
      firstBreakerDate: nav[n - 1]!.tradingDate, breakers };
  }
  if (sessions.length !== calendar.length || decisions.length !== decisionCalendar.length ||
      decisions.some((row, i) => row.date !== decisionCalendar[i] || !fen(row.targetCount))) {
    return insufficient('FROZEN_DENOMINATOR_INCOMPLETE');
  }
  let previousB1 = benchmarkAnchor.b1Close;
  let previousExposure = 0;
  let previousWealth = 1;
  let matched = 1;
  let peak = 1;
  let matchPeak = 1;
  let drawdown = 0;
  let matchDrawdown = 0;
  let stressCostFen = 0;
  let fillCount = 0;
  const logExcess = [];
  const series = [];
  for (const row of sessions) {
    const priorExposure = previousExposure;
    const b1Return = row.b1Close / previousB1 - 1;
    const matchedReturn = priorExposure * b1Return;
    matched *= 1 + matchedReturn;
    const wealth = row.navFen / INITIAL_FEN;
    if (!pos(matched) || !Number.isFinite(b1Return)) return insufficient('COMPARATOR_INVALID');
    logExcess.push(Math.log(wealth / previousWealth) - Math.log1p(matchedReturn));
    previousWealth = wealth;
    previousExposure = row.marketValueFen / row.navFen;
    previousB1 = row.b1Close;
    peak = Math.max(peak, wealth);
    matchPeak = Math.max(matchPeak, matched);
    drawdown = Math.max(drawdown, 1 - wealth / peak);
    matchDrawdown = Math.max(matchDrawdown, 1 - matched / matchPeak);
    stressCostFen += row.filledGrossFen.reduce((sum, gross) => sum + Math.round(gross * 25 / 10_000), 0);
    fillCount += row.filledGrossFen.length;
    series.push({ date: row.date, portfolioWealth: wealth, matchedWealth: matched,
      equityWeight: previousExposure, matchedAppliedExposure: priorExposure,
      stressedNavFen: row.navFen - stressCostFen });
  }
  const targetMonths = new Set(decisions.filter(row => row.targetCount > 0).map(row => row.date.slice(0, 7))).size;
  const netExcess = previousWealth / matched - 1;
  const metrics = {
    strategyReturn: previousWealth - 1, matchedReturn: matched - 1, cashReturn: 0,
    b0Return: sessions.at(-1)!.b0Close / benchmarkAnchor.b0Close - 1,
    b1Return: sessions.at(-1)!.b1Close / benchmarkAnchor.b1Close - 1,
    netExcess, drawdown, matchDrawdown, stressCostFen, targetMonths, fillCount,
    descriptiveDailyLogExcess: descriptiveExcessInterval(logExcess),
  };
  const unmet = [
    ...(targetMonths < 2 ? ['NONZERO_TARGET_MONTHS'] : []),
    ...(fillCount === 0 ? ['VERIFIED_FILLED_ORDERS'] : []),
    ...(netExcess <= 0 ? ['NONPOSITIVE_NET_EXCESS'] : []),
    ...(drawdown > matchDrawdown ? ['DRAWDOWN_WORSE_THAN_MATCH'] : []),
  ];
  return { verdict: unmet.length ? '不合格' as const : '资格通过' as const, metrics, unmet, series };
}
