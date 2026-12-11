export const STAGE13_OVERLAYS = ['T0', 'T1', 'T2', 'T3', 'T4'] as const;
export type Stage13Overlay = (typeof STAGE13_OVERLAYS)[number];

export type TargetAllocation = {
  symbol: string;
  industryCode: string;
  weight: number;
  score: number;
};

export type TargetSnapshot = { date: string; allocations: TargetAllocation[] };

export type Stage13Terminal =
  | 'ALPHA_OVERLAY_ROBUSTNESS_CANDIDATE_AWAITING_HUMAN'
  | 'TAIL_RISK_ROBUSTNESS_NOT_ESTABLISHED_AWAITING_HUMAN'
  | 'STAGE13_BLOCKED_DATA'
  | 'STAGE13_FAILED_CORRECTNESS'
  | 'STAGE13_CANCELLED';

export type AttackCase =
  | { type: 'main'; overlay: Stage13Overlay }
  | { type: 'monthlyStart'; overlay: Stage13Overlay; startDate: string }
  | { type: 'rolling'; overlay: Stage13Overlay; horizonDays: 126 | 252; startDate: string }
  | { type: 'leaveYear'; overlay: Stage13Overlay; excludedCalendarYear: number }
  | { type: 'rebalanceDelay'; overlay: Stage13Overlay; delayDays: 0 | 1 | 3 | 5 }
  | { type: 'friction'; overlay: Stage13Overlay; bps: 5 | 10 | 25 | 50 | 100 }
  | { type: 'dividendHaircut'; overlay: Stage13Overlay; fraction: .25 | .5 | 1 }
  | { type: 'dividendDelay'; overlay: Stage13Overlay; days: 20 }
  | { type: 'nameZero'; overlay: Stage13Overlay; date: string; symbol: string }
  | { type: 'industryShock'; overlay: Stage13Overlay; date: string; industryCode: string; fraction: .3 }
  | { type: 'topFiveShock'; overlay: Stage13Overlay; date: string; fraction: .2 }
  | { type: 'suspensionGap'; overlay: Stage13Overlay; date: string; symbol: string; freezeDays: 20; gap: .2 }
  | { type: 'marketShock'; overlay: Stage13Overlay; date: string; fraction: .1 | .2 | .3 }
  | { type: 'luckyDayRemoval'; overlay: Stage13Overlay; count: 1 | 3 | 5 }
  | { type: 'combined'; overlay: Stage13Overlay; date: string }
  | { type: 'bootstrap'; overlay: Stage13Overlay; blockLength: 20 | 60; seed: 13001 | 13002; pathCount: 10000; pathLength: 252 };

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  return `{${Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)).map(([key, child]) => `${JSON.stringify(key)}:${canonicalJson(child)}`).join(',')}}`;
}

export function assertClosedOverlay(value: string): asserts value is Stage13Overlay {
  if (!(STAGE13_OVERLAYS as readonly string[]).includes(value)) throw new Error('STAGE13_UNKNOWN_OVERLAY');
}

export type AttackValidationContext = {
  calendar: string[];
  activeSymbolsByDate: Record<string, string[]>;
  activeIndustriesByDate: Record<string, string[]>;
};

/** Fail-closed semantic validation shared by denominator construction and falsification. */
export function assertAttackCaseInput(value: AttackCase, context: AttackValidationContext): void {
  assertClosedOverlay(value.overlay);
  const calendar = context.calendar;
  const indexOf = (date: string): number => calendar.indexOf(date);
  const firstOfMonth = (date: string): boolean => indexOf(date) >= 0 && (indexOf(date) === 0 || calendar[indexOf(date) - 1]!.slice(0, 7) !== date.slice(0, 7));
  const activeSymbols = (date: string): string[] => context.activeSymbolsByDate[date] ?? [];
  const activeIndustries = (date: string): string[] => context.activeIndustriesByDate[date] ?? [];
  if (value.type === 'main') return;
  if (value.type === 'monthlyStart') {
    if (!firstOfMonth(value.startDate) || calendar.length - indexOf(value.startDate) < 126) throw new Error('STAGE13_ATTACK_MONTHLY_START_INVALID');
    return;
  }
  if (value.type === 'rolling') {
    if (!firstOfMonth(value.startDate) || ![126, 252].includes(value.horizonDays) || indexOf(value.startDate) + value.horizonDays > calendar.length) throw new Error('STAGE13_ATTACK_ROLLING_INVALID');
    return;
  }
  if (value.type === 'leaveYear') {
    if (!calendar.some((date) => Number(date.slice(0, 4)) === value.excludedCalendarYear)) throw new Error('STAGE13_ATTACK_LEAVE_YEAR_INVALID');
    return;
  }
  if (value.type === 'rebalanceDelay') {
    if (![0, 1, 3, 5].includes(value.delayDays)) throw new Error('STAGE13_ATTACK_REBALANCE_DELAY_INVALID');
    return;
  }
  if (value.type === 'friction') {
    if (![5, 10, 25, 50, 100].includes(value.bps)) throw new Error('STAGE13_ATTACK_FRICTION_INVALID');
    return;
  }
  if (value.type === 'dividendHaircut') {
    if (![.25, .5, 1].includes(value.fraction)) throw new Error('STAGE13_ATTACK_DIVIDEND_HAIRCUT_INVALID');
    return;
  }
  if (value.type === 'dividendDelay') {
    if (value.days !== 20) throw new Error('STAGE13_ATTACK_DIVIDEND_DELAY_INVALID');
    return;
  }
  if (value.type === 'luckyDayRemoval') {
    if (![1, 3, 5].includes(value.count)) throw new Error('STAGE13_ATTACK_LUCKY_DAY_INVALID');
    return;
  }
  if (value.type === 'bootstrap') {
    const expectedSeed = value.blockLength === 20 ? 13001 : value.blockLength === 60 ? 13002 : null;
    if (expectedSeed === null || value.seed !== expectedSeed || value.pathCount !== 10_000 || value.pathLength !== 252) throw new Error('STAGE13_ATTACK_BOOTSTRAP_INVALID');
    return;
  }
  const dateIndex = indexOf(value.date);
  if (dateIndex < 0 || activeSymbols(value.date).length === 0) throw new Error('STAGE13_ATTACK_SNAPSHOT_DATE_INVALID');
  if (value.type === 'nameZero') {
    if (!activeSymbols(value.date).includes(value.symbol)) throw new Error('STAGE13_ATTACK_NAME_INVALID');
  } else if (value.type === 'industryShock') {
    if (value.fraction !== .3 || !activeIndustries(value.date).includes(value.industryCode)) throw new Error('STAGE13_ATTACK_INDUSTRY_INVALID');
  } else if (value.type === 'topFiveShock') {
    if (value.fraction !== .2) throw new Error('STAGE13_ATTACK_TOP_FIVE_INVALID');
  } else if (value.type === 'suspensionGap') {
    if (value.freezeDays !== 20 || value.gap !== .2 || dateIndex + 20 >= calendar.length || !activeSymbols(value.date).includes(value.symbol)) throw new Error('STAGE13_ATTACK_SUSPENSION_INVALID');
  } else if (value.type === 'marketShock') {
    if (![.1, .2, .3].includes(value.fraction)) throw new Error('STAGE13_ATTACK_MARKET_INVALID');
  } else if (value.type !== 'combined') {
    const exhaustive: never = value;
    throw new Error(`STAGE13_ATTACK_UNKNOWN:${String(exhaustive)}`);
  }
}
