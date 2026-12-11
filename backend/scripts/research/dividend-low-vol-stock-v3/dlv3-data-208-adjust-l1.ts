#!/usr/bin/env node
/**
 * DLV3-DATA-208 — L1 data layer for the protocol-v2 formulas.
 *
 * Produces, from the raw bronze shards:
 *   1. the SIGNAL-ONLY total-return-adjusted close series used by E16,
 *      reconciled against explicit corporate actions and kept strictly out of
 *      the execution / cash-dividend ledger (which stays raw + explicit cash);
 *   2. canonical corporate-action de-duplication: byte-identical copies collapse
 *      to one identity with every sourceRef preserved, while CONFLICTING
 *      copies are isolated and fail the gate closed;
 *   3. historical PIT industry intervals — only if a source can prove them.
 *      A current/seed label is recorded as a REJECTION FIXTURE and never
 *      reaches a numerator;
 *   4. E11 lineage: a dividend may only join a profit report period when the
 *      report period is provable, otherwise the join is missing;
 *   5. the dividend symbol-year partition accounting, where baostock's
 *      `yearType=report` year is the ANNOUNCEMENT year and must never be used
 *      as the profit report period.
 */


import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { canonicalJson, resolveScope, scopeYears  } from '../../../src/research/dividend-low-vol-stock-v3/data/l1-scope.js';
import { parseDistributionAction, rawExplicitAdjustmentFactor } from '../../../src/research/dividend-low-vol-stock-v3/data/corporate-action-semantics.js';

const BACKEND_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const argv = process.argv.slice(2);
function arg(name: string, dflt = ''): string {
  const f = `--${name}`;
  const i = argv.indexOf(f);
  return i >= 0 && argv[i + 1] !== undefined && !argv[i + 1]!.startsWith('--') ? argv[i + 1]! : dflt;
}
const RUN_ID = arg('run-id');
const SCOPE = resolveScope(arg('scope', 'l1'));
const LVL = SCOPE.dataLevel.toLowerCase();
const nm = (n: string): string => n.replace(/-L1\./, `-${LVL}.`);
const RUN_ROOT = arg('root', join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3/l1-runs', RUN_ID ?? ''));
const BRONZE = join(RUN_ROOT, 'bronze');
const OUT = join(RUN_ROOT, `${SCOPE.dataLevel.toLowerCase()}v2`);

const canonical = (v: unknown): string => `${canonicalJson(v)}\n`;
const readJson = <T>(p: string): T => JSON.parse(readFileSync(p, 'utf8')) as T;

interface DividendRow {
  symbol: string; announceDate: string; recordDate: string; payDate: string; exDate: string | null;
  dividendPerShare: number; currency: string; sourceRef: string; availableAt: string;
  stockDividendPerShare: number; reserveToStockPerShare: number; shareIncreasePerShare: number;
  stockMarketDate: string | null; actionText: string | null;
  actionTextVariants?: string[];
  announcedYear: string;
  /** Acquisition partition year (lineage), never a guessed profit period. */
  sourceYear: number;
  /** Null until a provider/filing proves the funding profit period. */
  reportPeriod: string | null;
  reportPeriodAvailableAt: string | null;
}

function loadDividends(symbols: string[]): {
  events: DividendRow[]; deduped: DividendRow[]; conflicts: Array<Record<string, unknown>>;
  partition: { expected: number; reported: number; valid: number; validEmpty: number; missing: number; invalid: number; failed: number };
  announcementYearNotReportPeriod: string[];
} {
  const years = scopeYears(SCOPE).map((y) => String(y));
  const byIdentity = new Map<string, DividendRow[]>();
  const partition = { expected: symbols.length * years.length, reported: 0, valid: 0, validEmpty: 0, missing: 0, invalid: 0, failed: 0 };
  const announcementYearNotReportPeriod: string[] = [];

  for (const sym of symbols) {
    for (const y of years) {
      const p = join(BRONZE, 'dividends', sym, y, 'payload.json');
      partition.expected += 0;
      if (!existsSync(p)) { partition.missing += 1; continue; }
      partition.reported += 1;
      const pl = readJson<{ rows: Array<Record<string, string>>; valid_empty?: boolean }>(p);
      if (pl.valid_empty === true || pl.rows.length === 0) { partition.validEmpty += 1; continue; }
      partition.valid += 1;
      for (const r of pl.rows) {
        const parsed = parseDistributionAction(r);
        if (!parsed.ok || !parsed.action) continue;
        const action = parsed.action;
        // baostock yearType=report returns the ANNOUNCEMENT year, never the
        // profit report period. Record the mapping explicitly.
        announcementYearNotReportPeriod.push(`${sym}|${action.announceDate}|announcementYear=${action.announceDate.slice(0, 4)}`);
        const id = `${sym}|${action.announceDate}|${action.recordDate}|${action.exDate}|${action.cashDividendPerShare}|${action.shareIncreasePerShare}`;
        const row: DividendRow = {
          symbol: sym, announceDate: action.announceDate, recordDate: action.recordDate, payDate: action.payDate,
          exDate: action.exDate,
          dividendPerShare: action.cashDividendPerShare,
          stockDividendPerShare: action.stockDividendPerShare,
          reserveToStockPerShare: action.reserveToStockPerShare,
          shareIncreasePerShare: action.shareIncreasePerShare,
          stockMarketDate: action.stockMarketDate,
          actionText: action.actionText,
          currency: 'CNY',
          sourceRef: `dividends/${sym}/${y}/payload.json`, availableAt: action.announceDate, announcedYear: action.announceDate.slice(0, 4),
          sourceYear: Number(y), reportPeriod: null, reportPeriodAvailableAt: null,
        };
        byIdentity.set(id, [...(byIdentity.get(id) ?? []), row]);
      }
    }
  }

  const conflicts: Array<Record<string, unknown>> = [];
  const pendingReportPeriod: DividendRow[] = [];
  for (const [id, copies] of [...byIdentity.entries()].sort()) {
    // Provider rows frequently repeat the same structured action with a
    // shortened display string (for example with/without the tax note).
    // Free text and source location are provenance, not economic identity.
    const canonicalCopies = new Map<string, DividendRow>();
    for (const c of copies) {
      const { actionText: _actionText, actionTextVariants: _variants, sourceRef: _sourceRef, ...economic } = c;
      canonicalCopies.set(canonical(economic), c);
    }
    if (canonicalCopies.size > 1) {
      // Conflicting copies of the same identity must NOT be picked arbitrarily.
      conflicts.push({ identity: id, variants: [...canonicalCopies.keys()], sourceRefs: copies.map((c) => c.sourceRef) });
      continue;
    }
    const first = [...canonicalCopies.values()][0]!;
    pendingReportPeriod.push({
      ...first,
      actionText: [...new Set(copies.map((c) => c.actionText).filter((v): v is string => v !== null))].sort()[0] ?? null,
      actionTextVariants: [...new Set(copies.map((c) => c.actionText).filter((v): v is string => v !== null))].sort(),
      sourceRef: [...new Set(copies.map((c) => c.sourceRef))].sort().join('|'),
    });
  }
  return { events: [...byIdentity.values()].flat(), deduped: pendingReportPeriod, conflicts, partition, announcementYearNotReportPeriod };
}

function main(): number {
  if (!RUN_ID) { process.stderr.write('--run-id is required\n'); return 2; }
  mkdirSync(OUT, { recursive: true });
  const symbols = readJson<{ symbols: string[] }>(join(BRONZE, 'universe.json')).symbols;
  const authorityRoot = join(RUN_ROOT, 'authority/cninfo');
  const authorityRecords = <T>(domain: string, symbol: string): T[] => {
    const path = join(authorityRoot, domain, symbol, 'payload.json');
    if (!existsSync(path)) return [];
    const shard = readJson<{ state: string; records: T[] }>(path);
    return shard.state === 'valid' ? shard.records : [];
  };

  // --------------------------------------------------------- corporate actions
  const div = loadDividends(symbols);
  const actions = div.deduped;
  // annual/quarterly report periods already visible from the profit evidence
  actions.sort((a, b) => ((a.symbol === b.symbol) ? (a.announceDate < b.announceDate ? -1 : 1) : (a.symbol < b.symbol ? -1 : 1)));
  const parseReportLabel = (label: string | null): string | null => {
    if (!label) return null;
    const match = /^(\d{4})(年报|中报|半年报|一季报|三季报)$/.exec(label);
    if (!match) return null;
    const quarter = match[2] === '年报' ? 4 : match[2] === '一季报' ? 1 : match[2] === '三季报' ? 3 : 2;
    return `${match[1]}Q${quarter}`;
  };
  interface AuthorityDividend {
    implementationAnnouncementDate: string | null; cashPer10Shares: number | null;
    recordDate: string | null; exDate: string | null; payDate: string | null; reportLabel: string | null;
  }
  // The BaoStock action has no funded report period. Join it only to a CNINFO
  // implementation record with the same per-share cash and an exact event
  // date; the report label then supplies the primary-source period lineage.
  for (const a of actions) {
    a.reportPeriod = null;
    a.reportPeriodAvailableAt = null;
    const candidates = authorityRecords<AuthorityDividend>('dividend-lineage', a.symbol)
      .map((record) => ({ record, reportPeriod: parseReportLabel(record.reportLabel) }))
      .filter(({ record, reportPeriod }) => reportPeriod !== null
        && typeof record.cashPer10Shares === 'number'
        && Math.abs(record.cashPer10Shares / 10 - a.dividendPerShare) <= 1e-8
        && ((record.recordDate !== null && record.recordDate === a.recordDate)
          || (record.exDate !== null && record.exDate === a.exDate)
          || (record.payDate !== null && record.payDate === a.payDate)));
    const unique = new Map(candidates.map((candidate) => [
      `${candidate.reportPeriod}|${candidate.record.implementationAnnouncementDate}`,
      candidate,
    ]));
    if (unique.size === 1) {
      const matched = [...unique.values()][0]!;
      a.reportPeriod = matched.reportPeriod;
      a.reportPeriodAvailableAt = matched.record.implementationAnnouncementDate;
    }
  }
  writeFileSync(join(OUT, 'corporate-actions-v2.json'), canonical({
    schemaVersion: 'dividend_low_vol_stock_v3.corporate-actions.v2',
    runId: RUN_ID, count: actions.length,
    duplicateIdentitiesCollapsed: div.events.length - actions.length - div.conflicts.length,
    conflicts: div.conflicts,
    dedupRule: 'byte-identical copies collapse to one canonical identity and KEEP every sourceRef; conflicting copies are isolated and fail the gate',
    actions,
  }), 'utf8');

  // --------------------------------------------------- signal-only adjusted close
  // Prices are read from the RAW bronze so this layer does not depend on the
  // Silver artefacts it will later be compared against.
  const priceRows: Array<{ symbol: string; rows: Array<{ date: string; close: number | null; amount: number | null; tradestatus: string | null; isST: string | null }> }> = [];
  for (const sym of symbols) {
    const p = join(BRONZE, 'prices', sym, 'payload.json');
    if (!existsSync(p)) { priceRows.push({ symbol: sym, rows: [] }); continue; }
    try {
      const pl = readJson<{ rows: Array<Record<string, string>> }>(p);
      const toNum = (v: string | undefined): number | null => (v === undefined || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null);
      priceRows.push({
        symbol: sym,
        rows: pl.rows.map((r) => ({
          date: String(r.date ?? ''), close: toNum(r.close), amount: toNum(r.amount),
          tradestatus: r.tradestatus === undefined || r.tradestatus === '' ? null : String(r.tradestatus),
          isST: r.isST === undefined || r.isST === '' ? null : String(r.isST),
        })),
      });
    } catch { priceRows.push({ symbol: sym, rows: [] }); }
  }
  const bySym = new Map<string, Map<string, { close: number | null; tradestatus: string | null }>>();
  for (const e of priceRows) bySym.set(e.symbol, new Map(e.rows.map((r) => [r.date, { close: r.close, tradestatus: r.tradestatus }])));
  const qfqBySym = new Map<string, Map<string, number>>();
  const qfqSourceEntries: Array<{ symbol: string; path: string; size: number; sha256: string }> = [];
  const qfqResponseAdjustflagCounts: Record<string, number> = {};
  for (const symbol of symbols) {
    const path = join(BRONZE, 'qfq-prices', symbol, 'payload.json');
    if (!existsSync(path)) continue;
    try {
      const bytes = readFileSync(path);
      const payload = JSON.parse(bytes.toString('utf8')) as { rows: Array<Record<string, string>> };
      const rows = new Map<string, number>();
      for (const row of payload.rows ?? []) {
        const date = String(row.date ?? '');
        const close = Number(row.close);
        const responseFlag = String(row.adjustflag ?? '');
        qfqResponseAdjustflagCounts[responseFlag] = (qfqResponseAdjustflagCounts[responseFlag] ?? 0) + 1;
        if (date && Number.isFinite(close) && close > 0 && (responseFlag === '2' || responseFlag === '3')) rows.set(date, close);
      }
      qfqBySym.set(symbol, rows);
      qfqSourceEntries.push({
        symbol,
        path: `qfq-prices/${symbol}/payload.json`,
        size: bytes.length,
        sha256: createHash('sha256').update(bytes).digest('hex'),
      });
    } catch { /* the missing/invalid qfq shard fails each affected window closed below */ }
  }
  qfqSourceEntries.sort((a, b) => a.symbol.localeCompare(b.symbol));
  const qfqSourceManifestHash = createHash('sha256').update(canonical(qfqSourceEntries)).digest('hex');
  const bench = readJson<{ rows: Array<{ date: string }> }>(join(BRONZE, 'benchmark/sh.000300/payload.json'));
  const benchmarkDates = bench.rows.map((r) => r.date).filter(Boolean).sort();

  const actionsBySym = new Map<string, DividendRow[]>();
  for (const a of actions) actionsBySym.set(a.symbol, [...(actionsBySym.get(a.symbol) ?? []), a]);

  /**
   * Total-return-adjusted close for the E16 window.
   * A cash dividend with an effective (ex) date inside the window scales every
   * close BEFORE that date by (1 - dps / close of the last tradable day before
   * the ex date). These values are SIGNAL-ONLY.
   */
  const buildAdjusted = (symbol: string, windowDates: string[]): { series: Array<{ date: string; adjClose: number; suspended: boolean }> | null; unresolvedAction: string | null } => {
    const rows = bySym.get(symbol);
    if (!rows) return { series: null, unresolvedAction: null };
    let unresolved: string | null = null;
    const factors = new Array<number>(windowDates.length).fill(1);
    for (const a of actionsBySym.get(symbol) ?? []) {
      if (!a.exDate) { if (windowDates.includes(a.payDate) || a.announceDate >= windowDates[0]!) unresolved = `action ${a.announceDate} has no ex-date`; continue; }
      const idx = windowDates.indexOf(a.exDate);
      if (idx < 0) continue;
      // the reference close is the last tradable day strictly before the ex date
      let refIdx = idx - 1;
      while (refIdx >= 0 && rows.get(windowDates[refIdx]!)?.close === null) refIdx -= 1;
      const refClose: number | null | undefined = refIdx >= 0 ? rows.get(windowDates[refIdx]!)?.close : null;
      if (refClose === undefined || refClose === null || !(refClose > 0)) { unresolved = `action ${a.announceDate} cannot be reconciled`; continue; }
      const f = rawExplicitAdjustmentFactor(refClose, {
        cashDividendPerShare: a.dividendPerShare,
        shareIncreasePerShare: a.shareIncreasePerShare,
      });
      if (f === null) { unresolved = `action ${a.announceDate} produces an invalid raw+explicit factor`; continue; }
      for (let i = 0; i < idx; i += 1) factors[i] = factors[i]! * f;
    }
    if (unresolved) return { series: null, unresolvedAction: unresolved };
    const series: Array<{ date: string; adjClose: number; suspended: boolean }> = [];
    let carry: number | null = null;
    for (let i = 0; i < windowDates.length; i += 1) {
      const d = windowDates[i]!;
      const r = rows.get(d);
      const suspended = r?.tradestatus === '0';
      if (r?.close === null || r?.close === undefined) {
        // A verified suspension carries the prior adjusted close; a MISSING
        // observation is not a suspension and leaves a hole.
        if (suspended && carry !== null) { series.push({ date: d, adjClose: carry, suspended: true }); continue; }
        return { series: null, unresolvedAction: `no observation and not a verified suspension at ${d}` };
      }
      const adj = r.close * factors[i]!;
      carry = adj;
      series.push({ date: d, adjClose: adj, suspended: false });
    }
    return { series, unresolvedAction: null };
  };

  // windows per decision date: the 251 benchmark dates ending at decisionAt
  // The membership intervals are produced by the normalizer for THIS level.
  const membershipPath = [
    join(RUN_ROOT, `silver/membership-intervals-${SCOPE.dataLevel.toLowerCase()}.json`),
    join(RUN_ROOT, 'silver/membership-intervals-L1.json'),
  ].find((p) => existsSync(p));
  if (!membershipPath) {
    process.stderr.write('the membership intervals must be normalized before the protocol-v2 data layer runs\n');
    return 2;
  }
  const decisionDates = readJson<{ intervals: Array<{ effectiveFrom: string; effectiveTo: string | null; members: string[] }>; snapshotDates: string[] }>(membershipPath);
  const membersByDate = new Map<string, string[]>();
  const decisionList = (() => {
    const byMonth = new Map<string, string[]>();
    for (const d of benchmarkDates) {
      if (d < SCOPE.decisionWindow.from || d > SCOPE.decisionWindow.to) continue;
      byMonth.set(d.slice(0, 7), [...(byMonth.get(d.slice(0, 7)) ?? []), d]);
    }
    return [...byMonth.keys()].sort().map((k) => byMonth.get(k)!.slice(-1)[0]!);
  })();
  for (const d of decisionList) {
    const hits = decisionDates.intervals.filter((iv) => iv.effectiveFrom <= d && (iv.effectiveTo === null || d <= iv.effectiveTo));
    membersByDate.set(d, hits.length === 1 ? [...hits[0]!.members].sort() : []);
  }

  const RECONCILIATION_RETURN_TOLERANCE = 0.001;
  const e16Windows: Array<{ decisionAt: string; symbol: string; returns: number[]; windowDates: string[]; reconciliationMaxAbsReturnDiff: number }> = [];
  const e16Failures = new Map<string, string>();
  const reconciliationDiffs: number[] = [];
  for (const d of decisionList) {
    const idx = benchmarkDates.indexOf(d);
    if (idx < 250) { for (const s of membersByDate.get(d) ?? []) e16Failures.set(`${s}|${d}`, 'INSUFFICIENT_251_DATE_WINDOW'); continue; }
    const windowDates = benchmarkDates.slice(idx - 250, idx + 1);   // exactly 251 dates
    for (const s of membersByDate.get(d) ?? []) {
      const { series, unresolvedAction } = buildAdjusted(s, windowDates);
      if (!series || series.length !== 251) { e16Failures.set(`${s}|${d}`, unresolvedAction ?? 'RAW_EXPLICIT_SERIES_INCOMPLETE'); continue; }
      const returns: number[] = [];
      const qfqReturns: number[] = [];
      const qfq = qfqBySym.get(s);
      let ok = true;
      for (let i = 1; i < series.length; i += 1) {
        const prev = series[i - 1]!.adjClose;
        const cur = series[i]!.adjClose;
        if (!(prev > 0) || !(cur > 0)) { ok = false; break; }
        returns.push(Math.log(cur / prev));
        const qPrev = qfq?.get(windowDates[i - 1]!);
        const qCur = qfq?.get(windowDates[i]!);
        if (qPrev === undefined || qCur === undefined || !(qPrev > 0) || !(qCur > 0)) { ok = false; break; }
        qfqReturns.push(Math.log(qCur / qPrev));
      }
      if (!ok || returns.length !== 250 || qfqReturns.length !== 250) { e16Failures.set(`${s}|${d}`, 'QFQ_RECONCILIATION_SERIES_INCOMPLETE'); continue; }
      const maxDiff = Math.max(...returns.map((value, i) => Math.abs(value - qfqReturns[i]!)));
      if (maxDiff > RECONCILIATION_RETURN_TOLERANCE) {
        e16Failures.set(`${s}|${d}`, `QFQ_RECONCILIATION_MISMATCH:${maxDiff}`);
        continue;
      }
      reconciliationDiffs.push(maxDiff);
      e16Windows.push({ decisionAt: d, symbol: s, returns, windowDates: windowDates.slice(0, 0), reconciliationMaxAbsReturnDiff: maxDiff });
    }
  }
  writeFileSync(join(OUT, 'e16-signal-series.json'), canonical({
    schemaVersion: 'dividend_low_vol_stock_v3.e16-signal-series.v2',
    runId: RUN_ID,
    isolation: 'signal-only; executions stay raw prices and cash dividends stay explicit ledger events',
    windowRule: '251 consecutive CSI300 benchmark trading dates ending at decisionAt, yielding exactly 250 returns',
    windowCount: e16Windows.length, incomplete: e16Failures.size,
    reconciliation: {
      source: 'baostock qfq adjustflag=2, signal-only',
      maxAbsoluteLogReturnDifferenceAllowed: RECONCILIATION_RETURN_TOLERANCE,
      reconciledWindows: e16Windows.length,
      failedWindows: e16Failures.size,
    },
    windows: e16Windows.map((w) => ({ decisionAt: w.decisionAt, symbol: w.symbol, returns: w.returns, reconciliationMaxAbsReturnDiff: w.reconciliationMaxAbsReturnDiff })),
    unresolved: [...e16Failures.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([identity, reason]) => {
      const [symbol, decisionAt] = identity.split('|');
      return { symbol, decisionAt, reason };
    }),
  }), 'utf8');
  const actionComponentCounts = actions.reduce((acc, action) => {
    if (action.dividendPerShare > 0) acc.cash += 1;
    if (action.stockDividendPerShare > 0) acc.stockDividend += 1;
    if (action.reserveToStockPerShare > 0) acc.reserveToStock += 1;
    return acc;
  }, { cash: 0, stockDividend: 0, reserveToStock: 0 });
  writeFileSync(join(OUT, 'adjustment-reconciliation.json'), canonical({
    schemaVersion: 'dividend_low_vol_stock_v3.adjustment-reconciliation.v1',
    runId: RUN_ID,
    executionPriceBasis: 'raw_unadjusted',
    signalPriceBasis: 'raw_plus_explicit_effective_actions',
    samePathAdjustedPricePlusExplicitCash: false,
    factorFormula: '(1 - cashDividendPerShare/referenceClose) / (1 + stockDividendPerShare + reserveToStockPerShare)',
    supportedActionComponents: ['cash_dividend', 'stock_dividend', 'capital_reserve_to_stock'],
    actionComponentCounts,
    qfqPartitions: { expected: symbols.length, loaded: qfqBySym.size, missing: symbols.length - qfqBySym.size },
    qfqResponseAdjustflagCounts,
    qfqSourceManifest: {
      algorithm: 'sha256(canonical([{symbol,path,size,sha256}]))',
      entryCount: qfqSourceEntries.length,
      sha256: qfqSourceManifestHash,
      entries: qfqSourceEntries,
    },
    qfqReturnTolerance: RECONCILIATION_RETURN_TOLERANCE,
    qfqMaxObservedReturnDifference: reconciliationDiffs.length > 0 ? Math.max(...reconciliationDiffs) : null,
    completeWindows: e16Windows.length,
    unresolvedWindows: e16Failures.size,
    unresolvedReasonCounts: Object.fromEntries([...e16Failures.values()].reduce((counts, reason) => {
      const key = reason.split(':')[0]!;
      counts.set(key, (counts.get(key) ?? 0) + 1);
      return counts;
    }, new Map<string, number>())),
    unresolvedWindowPolicy: 'not_evaluable_and_retained_in_denominator',
    duplicateActionPolicy: 'exact duplicates collapse with all sourceRefs; conflicting variants are quarantined',
    actionConflicts: div.conflicts.length,
    qfqLoadedIntoExecutionFacts: false,
    independentQfqReconciliationPerformed: qfqBySym.size === symbols.length,
    rawExecutionAndSignalLedgersIsolated: true,
  }), 'utf8');

  // --------------------------------------------- historical PIT industry (honest)
  const industryDir = join(BRONZE, 'industry');
  const currentLabels: Array<Record<string, unknown>> = [];
  const historicalIndustryIntervals: Array<Record<string, unknown>> = [];
  const industryConflicts: Array<Record<string, unknown>> = [];
  if (existsSync(industryDir)) {
    for (const sym of readdirSync(industryDir).sort()) {
      const p = join(industryDir, sym, 'payload.json');
      if (!existsSync(p)) continue;
      const pl = readJson<{ rows: Array<{ updateDate: string; industry: string }> }>(p);
      for (const r of pl.rows) {
        // Every acquired label carries the provider's CURRENT updateDate. It is
        // a REJECTION FIXTURE and must never enter an E08 numerator.
        currentLabels.push({ symbol: sym, industry: r.industry, updateDate: r.updateDate, classificationIsHistorical: false });
      }
    }
  }
  interface AuthorityIndustry {
    changeDate: string | null; classificationStandard: string | null;
    classificationStandardCode: string | null; industryCode: string | null; level1Name: string | null;
  }
  for (const symbol of symbols) {
    const rows = authorityRecords<AuthorityIndustry>('industry-history', symbol)
      .filter((row) => row.changeDate !== null
        && row.industryCode !== null
        && /^申银万国行业分类标准/.test(row.classificationStandard ?? ''))
      .sort((a, b) => a.changeDate!.localeCompare(b.changeDate!));
    const byDate = new Map<string, AuthorityIndustry[]>();
    for (const row of rows) byDate.set(row.changeDate!, [...(byDate.get(row.changeDate!) ?? []), row]);
    const canonicalRows: AuthorityIndustry[] = [];
    for (const [changeDate, copies] of [...byDate.entries()].sort()) {
      // The classification identity is the provider's code. A same-code name
      // rename (e.g. 化工 -> 基础化工) is metadata evolution, not a conflicting
      // industry assignment. Prefer the lexically last non-empty name only to
      // make the display label deterministic.
      const identities = new Map<string, AuthorityIndustry>();
      for (const row of copies.slice().sort((a, b) => String(a.level1Name).localeCompare(String(b.level1Name)))) {
        identities.set(String(row.industryCode), row);
      }
      if (identities.size > 1) {
        industryConflicts.push({ symbol, changeDate, variants: [...identities.entries()].map(([code, row]) => `${code}|${row.level1Name}`).sort() });
        continue;
      }
      canonicalRows.push([...identities.values()][0]!);
    }
    for (let index = 0; index < canonicalRows.length; index += 1) {
      const row = canonicalRows[index]!;
      const match = /^S(\d{2})/.exec(row.industryCode!);
      if (!match) continue;
      historicalIndustryIntervals.push({
        symbol,
        industryCode: `S${match[1]}`,
        industryName: row.level1Name,
        effectiveFrom: row.changeDate,
        effectiveTo: canonicalRows[index + 1]?.changeDate ?? null,
        availableAt: row.changeDate,
        classificationStandard: row.classificationStandard,
        classificationStandardCode: row.classificationStandardCode,
        sourceRef: `authority/cninfo/industry-history/${symbol}/payload.json`,
      });
    }
  }
  const historicalIntervals = historicalIndustryIntervals.length;
  writeFileSync(join(OUT, 'industry-intervals-v2.json'), canonical({
    schemaVersion: 'dividend_low_vol_stock_v3.industry-intervals.v2',
    runId: RUN_ID,
    historicalIntervalCount: historicalIntervals,
    status: historicalIntervals === 0 ? 'NO_HISTORICAL_PIT_INDUSTRY_SOURCE' : industryConflicts.length > 0 ? 'available_with_quarantined_conflicts' : 'available',
    policy: 'current or seed labels are rejection fixtures only and may never enter a numerator; no synthetic industry is generated',
    intervals: historicalIndustryIntervals,
    conflicts: industryConflicts,
    currentLabelsAsRejectionFixtures: currentLabels,
  }), 'utf8');

  // ------------------------------------------------------------- E11 lineage
  const profit = readJson<Array<Record<string, unknown>>>(join(RUN_ROOT, 'silver/facts/' + nm('profit-fundamentals-L1.json')));
  const reportPeriods = new Map<string, Set<string>>();
  for (const p of profit) {
    const s = String(p.symbol);
    reportPeriods.set(s, new Set([...(reportPeriods.get(s) ?? []), String(p.reportPeriod)]));
  }
  const e11: Array<Record<string, unknown>> = [];
  let joinable = 0;
  let unprovable = 0;
  for (const a of actions) {
    const announced = a.announcedYear;
    const known = reportPeriods.get(a.symbol) ?? new Set<string>();
    // The announcement year is NOT a report period. A join is only made when
    // the period is provable from the filing lineage, which baostock's
    // yearType=report cannot prove.
    const candidate = [...known].filter((p) => p.startsWith(announced)).sort();
    void candidate;
    if (a.reportPeriod !== null && a.reportPeriodAvailableAt !== null) {
      joinable += 1;
      e11.push({ ...a, lineage: 'CNINFO implemented-dividend reportLabel matched by exact event date and cash per share' });
    } else {
      unprovable += 1;
      e11.push({ ...a, reportPeriod: null, reportPeriodAvailableAt: null, lineage: 'no unique CNINFO report-label match; same-year inference forbidden' });
    }
  }
  writeFileSync(join(OUT, 'e11-lineage.json'), canonical({
    schemaVersion: 'dividend_low_vol_stock_v3.e11-lineage.v2',
    runId: RUN_ID, total: e11.length, joinable, unprovable,
    rule: 'BaoStock announcement-year partitions are joined only to an exact CNINFO implementation event carrying reportLabel; otherwise the report period stays missing',
    rows: e11,
  }), 'utf8');

  process.stdout.write('DLV3-DATA-208 L1 protocol-v2 data layer\n');
  process.stdout.write('======================================\n');
  process.stdout.write(`  runId=${RUN_ID}\n`);
  process.stdout.write(`  corporate actions: ${actions.length} (collapsed ${div.events.length - actions.length - div.conflicts.length} exact duplicates, ${div.conflicts.length} conflicting identities)\n`);
  process.stdout.write(`  dividend partitions: expected=${div.partition.expected} reported=${div.partition.reported} valid=${div.partition.valid} validEmpty=${div.partition.validEmpty} missing=${div.partition.missing}\n`);
  process.stdout.write(`  E16 signal windows: ${e16Windows.length} complete, ${e16Failures.size} incomplete\n`);
  process.stdout.write(`  historical PIT industry intervals: ${historicalIntervals} (current labels recorded as ${currentLabels.length} rejection fixtures)\n`);
  process.stdout.write(`  E11 lineage: ${joinable} joinable, ${unprovable} unprovable (must stay missing)\n`);
  return 0;
}

process.exit(main());
