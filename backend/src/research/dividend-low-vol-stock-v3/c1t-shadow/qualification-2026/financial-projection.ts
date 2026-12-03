import { createHash } from 'node:crypto';
import type { ActionFact, CashFact, DividendPartitionFact, ProfitFact } from '../../data/l1-field-evaluation.js';
import { membershipDigest } from './decision-evaluation.js';

type Domain = 'profit' | 'cash' | 'actions' | 'partitions';
type Source = { bytes: Uint8Array; sha256: string; byteLength: number };
const domains = ['profit', 'cash', 'actions', 'partitions'] as const;
const h = /^[a-f0-9]{64}$/u;
const period = /^\d{4}Q[1-4]$/u;
const isDay = (d: unknown): d is string => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/u.test(d) &&
  Number.isFinite(Date.parse(d)) && new Date(d).toISOString().slice(0, 10) === d;
function group<T extends { symbol: string }>(rows: T[]): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const row of rows) {
    if (!out.has(row.symbol)) out.set(row.symbol, []);
    out.get(row.symbol)!.push(row);
  }
  return out;
}

/** In-memory projection of already-authorized Gate 3 normalized sources.
 * It does not establish availability of an empty partition or derive CFO semantics.
 */
export function projectDecisionFinancials(input: {
  decisionAt: string; members: readonly string[]; memberSha256: string;
  sources: Readonly<Record<Domain, Source>>;
}) {
  const { decisionAt } = input;
  const members = new Set(input.members);
  if (!isDay(decisionAt) || !members.size || members.size !== input.members.length ||
      input.members.some(s => !/^\d{6}$/u.test(s)) || membershipDigest(input.members) !== input.memberSha256) {
    throw new Error('C1T_FINANCE_DENOMINATOR');
  }
  const byDomain = new Map<Domain, unknown>();
  for (const key of domains) {
    const pin = input.sources[key];
    if (!h.test(pin.sha256) || pin.byteLength !== pin.bytes.length || pin.byteLength <= 0 || pin.byteLength > 16 * 1024 * 1024 ||
        createHash('sha256').update(pin.bytes).digest('hex') !== pin.sha256) throw new Error(`C1T_FINANCE_SOURCE_IDENTITY:${key}`);
    byDomain.set(key, JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(pin.bytes)));
  }
  const chosen = <T extends { symbol: string }>(source: unknown): T[] => {
    if (!Array.isArray(source)) throw new Error('C1T_FINANCE_SOURCE_SCHEMA');
    return (source as T[]).filter(row => row && members.has(row.symbol));
  };
  const published = <T extends ProfitFact | CashFact>(rows: T[]): T[] => {
    const revisions = new Set<string>();
    return rows.filter(row => {
      if (!isDay(row.availableAt) || !isDay(row.pubDate) || !period.test(row.reportPeriod) ||
          row.availableAt < row.pubDate) throw new Error(`C1T_FINANCE_PIT_CLOCK:${row.symbol}`);
      if (row.availableAt > decisionAt) return false;
      const key = `${row.symbol}|${row.reportPeriod}|${row.availableAt}`;
      if (revisions.has(key)) throw new Error(`C1T_FINANCE_REVISION_CONFLICT:${row.symbol}`);
      revisions.add(key);
      return true;
    });
  };
  const profit = published(chosen<ProfitFact>(byDomain.get('profit')));
  const cash = published(chosen<CashFact>(byDomain.get('cash')));
  const numeric = (n: unknown) => n === null || (typeof n === 'number' && Number.isFinite(n));
  for (const p of profit) {
    if (![p.netProfit, p.epsTTM, p.roeAvg, p.npMargin, p.totalShare].every(numeric) ||
        (p.operatingRevenueCny !== undefined && !numeric(p.operatingRevenueCny)) ||
        !Array.isArray(p.verifiedUnits) || p.verifiedUnits.some(unit => typeof unit !== 'string')) {
      throw new Error(`C1T_FINANCE_PROFIT_SCHEMA:${p.symbol}`);
    }
  }
  for (const c of cash) if (!numeric(c.cfoToNetIncome) || typeof c.unit !== 'string') {
    throw new Error(`C1T_FINANCE_CASH_SCHEMA:${c.symbol}`);
  }
  const actionsDoc = byDomain.get('actions') as {
    schemaVersion?: string; count?: number; actions?: unknown[]; conflicts?: unknown[];
  } | null;
  if (actionsDoc?.schemaVersion !== 'dividend_low_vol_stock_v3.corporate-actions.v2' ||
      !Array.isArray(actionsDoc.actions) || actionsDoc.count !== actionsDoc.actions.length ||
      !Array.isArray(actionsDoc.conflicts)) throw new Error('C1T_FINANCE_ACTION_SCHEMA');
  let withheldReportPeriodLinks = 0;
  const actions = chosen<ActionFact>(actionsDoc.actions).flatMap(row => {
    if (!isDay(row.availableAt) || !isDay(row.announceDate) || row.availableAt < row.announceDate) {
      throw new Error(`C1T_FINANCE_ACTION_CLOCK:${row.symbol}`);
    }
    if (row.availableAt > decisionAt) return [];
    // This dividend can be visible independently of the disclosure proving
    // which report period funded it. Keep the action but not the later link.
    if (row.reportPeriod !== null && (!isDay(row.reportPeriodAvailableAt) || row.reportPeriodAvailableAt > decisionAt)) {
      withheldReportPeriodLinks += 1;
      return [{ ...row, reportPeriod: null, reportPeriodAvailableAt: null }];
    }
    return [row];
  });
  const partitions = new Map<string, DividendPartitionFact>();
  for (const row of chosen<DividendPartitionFact>(byDomain.get('partitions'))) {
    if (!Number.isSafeInteger(row.year) || row.year > Number(decisionAt.slice(0, 4))) continue;
    const key = `${row.symbol}|${row.year}`;
    if (partitions.has(key)) throw new Error(`C1T_FINANCE_PARTITION_CONFLICT:${row.symbol}`);
    // Final-corpus empty does not prove the absence of a dividend at the
    // historical decision. E06/E07/E12 can consume an empty as zero.
    partitions.set(key, row.state === 'valid_empty' ? { ...row, state: 'missing' } : row);
  }
  const visibleActionConflicts: Array<{ symbol: string; announceDate: string }> = [];
  for (const conflict of actionsDoc.conflicts) {
    const identity = (conflict as { identity?: unknown } | null)?.identity;
    if (typeof identity !== 'string') throw new Error('C1T_FINANCE_ACTION_CONFLICT_IDENTITY');
    const [symbol, announceDate] = identity.split('|');
    if (!symbol || !isDay(announceDate)) throw new Error('C1T_FINANCE_ACTION_CONFLICT_IDENTITY');
    if (members.has(symbol) && announceDate <= decisionAt) visibleActionConflicts.push({ symbol, announceDate });
  }
  return { profit: group(profit), cash: group(cash), actions: group(actions), dividendPartitions: partitions,
    withheldReportPeriodLinks, visibleActionConflicts };
}
