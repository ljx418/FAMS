import { createHash } from 'node:crypto';

import { canonicalJson, type StudyArm, STUDY_ARMS, Stage7bError } from './contracts.js';

export interface StudyIdentity {
  family: string;
  identity: string;
  arm: StudyArm;
  applicability: 'applicable' | 'not_applicable' | 'short_window' | 'incomplete' | 'out_of_range';
  startDate?: string;
  endDate?: string;
  parameters?: Readonly<Record<string, number | string>>;
}

export interface IdentitySet {
  family: string;
  expectedCount: number;
  first: string | null;
  last: string | null;
  identitiesSha256: string;
  identities: StudyIdentity[];
}

function sha(value: unknown): string {
  return createHash('sha256').update(canonicalJson(value)).digest('hex');
}

function isoWeek(date: string): string {
  const current = new Date(`${date}T00:00:00Z`);
  const day = current.getUTCDay() || 7;
  current.setUTCDate(current.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(current.getUTCFullYear(), 0, 1));
  const week = Math.ceil((((current.getTime() - yearStart.getTime()) / 86400000) + 1) / 7);
  return `${current.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

function monthEnd(date: string): string { return date.slice(0, 7); }
function quarter(date: string): string { return `${date.slice(0, 4)}-Q${Math.floor((Number(date.slice(5, 7)) - 1) / 3) + 1}`; }

function finalized(family: string, identities: StudyIdentity[]): IdentitySet {
  const sorted = [...identities].sort((a, b) => a.identity.localeCompare(b.identity));
  if (new Set(sorted.map((item) => item.identity)).size !== sorted.length) {
    throw new Stage7bError('STAGE7B_DENOMINATOR_MISMATCH', `${family} contains duplicate identities`);
  }
  return { family, expectedCount: sorted.length, first: sorted[0]?.identity ?? null, last: sorted.at(-1)?.identity ?? null, identitiesSha256: sha(sorted.map((item) => item.identity)), identities: sorted };
}

export function buildTimeDenominators(calendar: readonly string[]): IdentitySet[] {
  if (calendar.length === 0 || calendar.some((date, index) => index > 0 && date <= calendar[index - 1]!)) {
    throw new Stage7bError('STAGE7B_DENOMINATOR_MISMATCH', 'the research calendar must be non-empty and strictly increasing');
  }
  const first = calendar[0]!;
  const last = calendar.at(-1)!;
  const index = new Map(calendar.map((date, i) => [date, i]));
  const weeklyStarts = new Map<string, string>();
  for (const date of calendar) if (!weeklyStarts.has(isoWeek(date))) weeklyStarts.set(isoWeek(date), date);
  const weekly: StudyIdentity[] = [];
  for (const arm of STUDY_ARMS) for (const start of weeklyStarts.values()) {
    const validDays = calendar.length - index.get(start)!;
    weekly.push({ family: 'weekly', arm, startDate: start, endDate: last, applicability: validDays >= 252 ? 'applicable' : 'short_window', identity: `weekly|${start}|${last}|${arm}` });
  }

  const monthEnds = new Map<string, string>();
  for (const date of calendar) monthEnds.set(monthEnd(date), date);
  const rolling: StudyIdentity[] = [];
  for (const arm of STUDY_ARMS) for (const months of [12, 24, 36]) for (const end of monthEnds.values()) {
    const endDate = new Date(`${end}T00:00:00Z`);
    const target = new Date(Date.UTC(endDate.getUTCFullYear(), endDate.getUTCMonth() - months + 1, 1));
    const targetIso = target.toISOString().slice(0, 10);
    const start = calendar.find((date) => date >= targetIso) ?? first;
    const validDays = index.get(end)! - index.get(start)! + 1;
    rolling.push({ family: 'rolling', arm, startDate: start, endDate: end, applicability: validDays >= 252 ? 'applicable' : 'short_window', parameters: { months }, identity: `rolling|${months}|${start}|${end}|${arm}` });
  }

  const periods = new Map<string, string[]>();
  for (const date of calendar) {
    for (const key of [date.slice(0, 4), quarter(date)]) periods.set(key, [...(periods.get(key) ?? []), date]);
  }
  const calendarWindows: StudyIdentity[] = [];
  for (const arm of STUDY_ARMS) for (const [period, dates] of periods) {
    const incomplete = dates[0] === first || dates.at(-1) === last;
    calendarWindows.push({ family: 'calendar', arm, startDate: dates[0], endDate: dates.at(-1), applicability: incomplete ? 'incomplete' : 'applicable', identity: `calendar|${period}|${dates[0]}|${dates.at(-1)}|${arm}` });
  }

  const shifts = [-20, -10, -5, 0, 5, 10, 20];
  const boundary: StudyIdentity[] = [];
  for (const arm of STUDY_ARMS) for (const side of ['start', 'end'] as const) for (const shift of shifts) {
    const baseIndex = side === 'start' ? 0 : calendar.length - 1;
    const shifted = baseIndex + shift;
    const out = shifted < 0 || shifted >= calendar.length;
    const start = side === 'start' && !out ? calendar[shifted]! : first;
    const end = side === 'end' && !out ? calendar[shifted]! : last;
    boundary.push({ family: 'boundary_shift', arm, startDate: start, endDate: end, applicability: out ? 'out_of_range' : 'applicable', parameters: { side, shift }, identity: `boundary|${side}|${shift}|${start}|${end}|${arm}` });
  }
  const delay = STUDY_ARMS.flatMap((arm) => [1, 2, 5].map((days): StudyIdentity => ({ family: 'execution_delay', arm, startDate: first, endDate: last, applicability: 'applicable', parameters: { days }, identity: `delay|${days}|${first}|${last}|${arm}` })));
  return [finalized('weekly', weekly), finalized('rolling', rolling), finalized('calendar', calendarWindows), finalized('boundary_shift', boundary), finalized('execution_delay', delay)];
}

export function buildParameterDenominator(): IdentitySet {
  const identities: StudyIdentity[] = [];
  for (const arm of STUDY_ARMS) for (const ttm of [3.5, 4, 4.5]) for (const average3y of [3, 3.5, 4]) {
    if (arm !== 'R2') {
      const parameters = { ttmDividendYieldPct: ttm, average3yDividendYieldPct: average3y, corePct: 'not_applicable', satelliteSell: 'not_applicable' };
      identities.push({ family: 'parameter', arm, applicability: 'applicable', parameters, identity: `parameter|${arm}|${ttm}|${average3y}|na|na` });
    } else for (const corePct of [60, 70, 80]) for (const satelliteSell of [0.5, 0.55, 0.6]) {
      const parameters = { ttmDividendYieldPct: ttm, average3yDividendYieldPct: average3y, corePct, satelliteSell };
      identities.push({ family: 'parameter', arm, applicability: 'applicable', parameters, identity: `parameter|${arm}|${ttm}|${average3y}|${corePct}|${satelliteSell}` });
    }
  }
  return finalized('parameter', identities);
}

export function buildOneAtATimeStressDenominator(): IdentitySet {
  const identities: StudyIdentity[] = [];
  const dimensions: Record<string, readonly (number | string)[]> = {
    slippageBps: [0, 5, 10, 20], costMultiplier: ['base', '2x'], capitalCny: [100000, 300000, 500000, 1000000], executionDelayDays: [1, 2, 5],
    missingnessPct: [0.5, 1, 2], delayedDataDays: [1, 5, 20],
  };
  for (const arm of STUDY_ARMS) for (const [dimension, values] of Object.entries(dimensions)) for (const value of values) {
    identities.push({ family: 'stress', arm, applicability: 'applicable', parameters: { dimension, value }, identity: `stress|${arm}|${dimension}|${value}` });
  }
  return finalized('stress', identities);
}

