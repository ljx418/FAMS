import { createHash } from 'node:crypto';

export const STAGE7A1_CONTRACT_VERSION = 'dlv3.stage7a1-input-enhancement.v1' as const;
export const STAGE7A1_CUTOFF = '2024-09-30' as const;

export class Stage7a1Error extends Error {
  constructor(public readonly code: string, message: string, public readonly detail: Record<string, unknown> = {}) {
    super(`${code}: ${message}`);
    this.name = 'Stage7a1Error';
  }
}

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  return `{${Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b))
    .map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(',')}}`;
}

export function contentHash(value: unknown): string {
  return createHash('sha256').update(canonicalJson(value)).digest('hex');
}

export interface Stage7aCashflowRow {
  symbol: string;
  reportPeriod: string;
  availableAt: string;
  values: Record<string, { rawValue: string; value: number | null; canonicalUnit: string; transformId: string; usable: boolean }>;
}

export interface CashflowSemanticAddonRow {
  identity: string;
  symbol: string;
  reportPeriod: string;
  availableAt: string;
  field: 'CFOToNP';
  rawValue: string;
  value: number | null;
  canonicalUnit: 'ratio_fraction';
  transformId: 'identity';
  usable: boolean;
  reason: 'VERIFIED_PROVIDER_RATIO_FRACTION' | 'MISSING_PROVIDER_VALUE' | 'INVALID_NON_FINITE_PROVIDER_VALUE';
}

export function enhanceCashflowRow(row: Stage7aCashflowRow): CashflowSemanticAddonRow {
  if (row.availableAt > STAGE7A1_CUTOFF) {
    throw new Stage7a1Error('STAGE7A1_FUTURE_AVAILABLE_AT', 'cashflow publication exceeds the frozen cutoff', { row });
  }
  const rawValue = row.values['CFOToNP']?.rawValue ?? '';
  const trimmed = rawValue.trim();
  const parsed = trimmed === '' ? null : Number(trimmed);
  const usable = parsed !== null && Number.isFinite(parsed);
  return {
    identity: `${row.symbol}|${row.reportPeriod}|${row.availableAt}|CFOToNP`,
    symbol: row.symbol,
    reportPeriod: row.reportPeriod,
    availableAt: row.availableAt,
    field: 'CFOToNP',
    rawValue,
    value: usable ? parsed : null,
    canonicalUnit: 'ratio_fraction',
    transformId: 'identity',
    usable,
    reason: trimmed === '' ? 'MISSING_PROVIDER_VALUE' : usable ? 'VERIFIED_PROVIDER_RATIO_FRACTION' : 'INVALID_NON_FINITE_PROVIDER_VALUE',
  };
}

export interface EastmoneyDividendRow {
  SECURITY_CODE?: unknown;
  SECUCODE?: unknown;
  REPORT_DATE?: unknown;
  PLAN_NOTICE_DATE?: unknown;
  PUBLISH_DATE?: unknown;
  NOTICE_DATE?: unknown;
  EQUITY_RECORD_DATE?: unknown;
  EX_DIVIDEND_DATE?: unknown;
  PRETAX_BONUS_RMB?: unknown;
  BONUS_RATIO?: unknown;
  IT_RATIO?: unknown;
  BONUS_IT_RATIO?: unknown;
  ASSIGN_PROGRESS?: unknown;
  IMPL_PLAN_PROFILE?: unknown;
  TOTAL_SHARES?: unknown;
}

export interface NormalizedDividendLineage {
  sourceIdentity: string;
  symbol: string;
  reportPeriod: string;
  availableAt: string | null;
  noticeDate: string;
  recordDate: string | null;
  exDate: string | null;
  cashDividendPerShare: number | null;
  stockDividendPerShare: number | null;
  reserveToStockPerShare: number | null;
  progress: string | null;
  profile: string | null;
}

const isoDate = (value: unknown): string | null => {
  if (typeof value !== 'string' || value.length < 10) return null;
  const out = value.slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/u.test(out) ? out : null;
};
const finite = (value: unknown): number | null => typeof value === 'number' && Number.isFinite(value) ? value :
  typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value)) ? Number(value) : null;
const perShareFromPerTen = (value: unknown): number | null => { const n = finite(value); return n === null ? null : n / 10; };

export function normalizeDividendLineage(row: EastmoneyDividendRow): NormalizedDividendLineage {
  const symbol = typeof row.SECURITY_CODE === 'string' ? row.SECURITY_CODE : '';
  const reportPeriod = isoDate(row.REPORT_DATE);
  const noticeDate = isoDate(row.NOTICE_DATE);
  const availableAt = isoDate(row.PLAN_NOTICE_DATE) ?? isoDate(row.PUBLISH_DATE);
  if (!/^\d{6}$/u.test(symbol) || !reportPeriod || !noticeDate) {
    throw new Stage7a1Error('STAGE7A1_DIVIDEND_SCHEMA_INVALID', 'source row lacks symbol, report period or notice date', { row });
  }
  if (reportPeriod > STAGE7A1_CUTOFF || noticeDate > STAGE7A1_CUTOFF || (availableAt && availableAt > STAGE7A1_CUTOFF)) {
    throw new Stage7a1Error('STAGE7A1_DIVIDEND_FUTURE_ROW', 'source row exceeds the frozen cutoff', { symbol, reportPeriod, noticeDate, availableAt });
  }
  const normalized: NormalizedDividendLineage = {
    sourceIdentity: '', symbol, reportPeriod, availableAt, noticeDate,
    recordDate: isoDate(row.EQUITY_RECORD_DATE), exDate: isoDate(row.EX_DIVIDEND_DATE),
    cashDividendPerShare: perShareFromPerTen(row.PRETAX_BONUS_RMB),
    stockDividendPerShare: perShareFromPerTen(row.BONUS_RATIO),
    reserveToStockPerShare: perShareFromPerTen(row.IT_RATIO),
    progress: typeof row.ASSIGN_PROGRESS === 'string' ? row.ASSIGN_PROGRESS : null,
    profile: typeof row.IMPL_PLAN_PROFILE === 'string' ? row.IMPL_PLAN_PROFILE : null,
  };
  normalized.sourceIdentity = contentHash(normalized);
  return normalized;
}

export interface ParentCorporateAction {
  eventKey: string;
  symbol: string;
  announcementDate: string;
  recordDate: string | null;
  exDate: string | null;
  cashDividendPerShare: number;
  stockDividendPerShare: number;
  reserveToStockPerShare: number;
  conflict: boolean;
}

export interface DividendLineageLink {
  eventKey: string;
  symbol: string;
  status: 'linked' | 'unmatched' | 'ambiguous' | 'parent_conflict';
  reportPeriod: string | null;
  reportPeriodAvailableAt: string | null;
  sourceIdentities: string[];
  candidateCount: number;
}

export interface ReplayIdentity {
  decisionAt: string;
  symbol: string;
}

export function assertCashflowSemanticAddon(
  source: Stage7aCashflowRow,
  addon: CashflowSemanticAddonRow,
): void {
  const expected = enhanceCashflowRow(source);
  if (canonicalJson(expected) !== canonicalJson(addon)) {
    throw new Stage7a1Error('STAGE7A1_CASHFLOW_SEMANTICS_MISMATCH', 'cashflow add-on does not reproduce the frozen provider semantics', {
      identity: expected.identity,
    });
  }
}

export function assertDividendLineageLink(
  action: ParentCorporateAction,
  sourceRows: readonly NormalizedDividendLineage[],
  link: DividendLineageLink,
): void {
  const expected = linkDividendReportPeriod(action, sourceRows);
  if (canonicalJson(expected) !== canonicalJson(link)) {
    throw new Stage7a1Error('STAGE7A1_DIVIDEND_LINEAGE_MISMATCH', 'dividend lineage link is not reproducible from source-proven report periods', {
      eventKey: action.eventKey,
    });
  }
}

export function assertReplayIdentitySet(
  decisionDates: readonly string[],
  membersByDecision: ReadonlyMap<string, readonly string[]>,
  rows: readonly ReplayIdentity[],
): void {
  const expected = decisionDates.flatMap((decisionAt) => {
    if (decisionAt > STAGE7A1_CUTOFF || decisionAt >= '2025-10-01') {
      throw new Stage7a1Error('STAGE7A1_HOLDOUT_READ_FORBIDDEN', 'selection replay identity exceeds the frozen development window', { decisionAt });
    }
    const members = membersByDecision.get(decisionAt) ?? [];
    return members.map((symbol) => `${decisionAt}|${symbol}`);
  }).sort();
  const actual = rows.map((row) => `${row.decisionAt}|${row.symbol}`).sort();
  if (new Set(actual).size !== actual.length || canonicalJson(actual) !== canonicalJson(expected)) {
    throw new Stage7a1Error('STAGE7A1_REPLAY_IDENTITY_MISMATCH', 'selection replay denominator is not the exact frozen identity set', {
      expected: expected.length,
      actual: actual.length,
      distinctActual: new Set(actual).size,
    });
  }
}

const close = (a: number | null, b: number, tolerance = 1e-8): boolean => a === null || Math.abs(a - b) <= tolerance;

export function linkDividendReportPeriod(action: ParentCorporateAction, sourceRows: readonly NormalizedDividendLineage[]): DividendLineageLink {
  if (action.conflict) return { eventKey: action.eventKey, symbol: action.symbol, status: 'parent_conflict', reportPeriod: null, reportPeriodAvailableAt: null, sourceIdentities: [], candidateCount: 0 };
  const sameSymbol = sourceRows.filter((row) => row.symbol === action.symbol);
  const exact = sameSymbol.filter((row) =>
    (!!action.exDate && row.exDate === action.exDate) &&
    (!action.recordDate || !row.recordDate || row.recordDate === action.recordDate) &&
    close(row.cashDividendPerShare, action.cashDividendPerShare) &&
    close(row.stockDividendPerShare, action.stockDividendPerShare) &&
    close(row.reserveToStockPerShare, action.reserveToStockPerShare));
  const candidates = exact.length > 0 ? exact : sameSymbol.filter((row) =>
    row.availableAt === action.announcementDate &&
    close(row.cashDividendPerShare, action.cashDividendPerShare) &&
    close(row.stockDividendPerShare, action.stockDividendPerShare) &&
    close(row.reserveToStockPerShare, action.reserveToStockPerShare));
  const uniquePeriods = [...new Set(candidates.map((row) => row.reportPeriod))].sort();
  if (candidates.length === 0 || uniquePeriods.length === 0) {
    return { eventKey: action.eventKey, symbol: action.symbol, status: 'unmatched', reportPeriod: null, reportPeriodAvailableAt: null, sourceIdentities: [], candidateCount: 0 };
  }
  if (uniquePeriods.length !== 1) {
    return { eventKey: action.eventKey, symbol: action.symbol, status: 'ambiguous', reportPeriod: null, reportPeriodAvailableAt: null, sourceIdentities: candidates.map((row) => row.sourceIdentity).sort(), candidateCount: candidates.length };
  }
  const matching = candidates.filter((row) => row.reportPeriod === uniquePeriods[0]);
  return {
    eventKey: action.eventKey, symbol: action.symbol, status: 'linked', reportPeriod: uniquePeriods[0]!,
    reportPeriodAvailableAt: matching.map((row) => row.availableAt).filter((x): x is string => x !== null).sort()[0] ?? null,
    sourceIdentities: matching.map((row) => row.sourceIdentity).sort(), candidateCount: matching.length,
  };
}
