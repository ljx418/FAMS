import { createHash } from 'node:crypto';

export const LONG25_CFO_TRANSFORM = 'long25.same_period_operating_cashflow_over_parent_net_profit.v1' as const;

export class Long25SemanticError extends Error {
  constructor(public readonly code: string, message: string) {
    super(`${code}: ${message}`);
    this.name = 'Long25SemanticError';
  }
}

export type Long25FundamentalPartition = {
  identity: string;
  sourceSha256: string;
  value: {
    reportDate?: string | null;
    cashflow?: Record<string, unknown> | null;
    summary?: Record<string, unknown> | null;
  } | null;
};

export type DerivedCfoToNp = {
  identity: string;
  symbol: string;
  reportPeriod: string;
  availableAt: string;
  cashflowAvailableAt: string;
  profitAvailableAt: string;
  value: number;
  unit: 'ratio_fraction';
  transformId: typeof LONG25_CFO_TRANSFORM;
  sourceIdentity: string;
  sourceSha256: string;
  raw: { netCashOperate: number; parentNetProfit: number };
};

const date = (value: unknown): string | null => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}/u.test(value)) return null;
  return value.slice(0, 10);
};
const finite = (value: unknown): number | null => typeof value === 'number' && Number.isFinite(value) ? value : null;

export function deriveAnnualCfoToNp(partition: Long25FundamentalPartition): DerivedCfoToNp | null {
  const match = /^pit_fundamentals\|(\d{6})\|(\d{4})Q4$/u.exec(partition.identity);
  if (!match || !partition.value) return null;
  const cashflow = partition.value.cashflow;
  const summary = partition.value.summary;
  if (!cashflow || !summary) return null;
  const cashReport = date(cashflow['REPORT_DATE']);
  const profitReport = date(summary['REPORTDATE']);
  const partitionReport = date(partition.value.reportDate);
  if (!cashReport || cashReport !== profitReport || cashReport !== partitionReport || !cashReport.endsWith('-12-31')) return null;
  const cashAvailable = date(cashflow['NOTICE_DATE']);
  const profitAvailable = date(summary['NOTICE_DATE']);
  if (!cashAvailable || !profitAvailable) return null;
  const netCashOperate = finite(cashflow['NETCASH_OPERATE']);
  const parentNetProfit = finite(summary['PARENT_NETPROFIT']);
  if (netCashOperate === null || parentNetProfit === null || parentNetProfit === 0) return null;
  const value = netCashOperate / parentNetProfit;
  if (!Number.isFinite(value)) return null;
  const availableAt = cashAvailable > profitAvailable ? cashAvailable : profitAvailable;
  return {
    identity: `${match[1]}|${cashReport}|${availableAt}|CFOToNP|${LONG25_CFO_TRANSFORM}`,
    symbol: match[1]!, reportPeriod: `${match[2]}Q4`, availableAt,
    cashflowAvailableAt: cashAvailable, profitAvailableAt: profitAvailable,
    value, unit: 'ratio_fraction', transformId: LONG25_CFO_TRANSFORM,
    sourceIdentity: partition.identity, sourceSha256: partition.sourceSha256,
    raw: { netCashOperate, parentNetProfit },
  };
}

export function visibleCfoToNp(rows: readonly DerivedCfoToNp[], decisionAt: string): DerivedCfoToNp[] {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(decisionAt)) throw new Long25SemanticError('LONG25_DECISION_DATE_INVALID', 'decisionAt must be ISO date');
  return rows.filter((row) => row.availableAt <= decisionAt).sort((a, b) => a.reportPeriod.localeCompare(b.reportPeriod) || a.identity.localeCompare(b.identity));
}

export function semanticIdentity(rows: readonly DerivedCfoToNp[]): string {
  const canonical = [...rows].sort((a, b) => a.identity.localeCompare(b.identity)).map((row) => JSON.stringify(row)).join('\n');
  return createHash('sha256').update(canonical).digest('hex');
}
