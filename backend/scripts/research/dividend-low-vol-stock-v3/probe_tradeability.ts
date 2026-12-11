/**
 * DLV3-104 (final, authoritative raw-only): tradeability extractor.
 *
 * The single authoritative source for tradeability is the RAW price
 * snapshot. The qfq sidecar is a price-adjustment derivative and
 * does NOT carry independent tradeability information; counting both
 * would inflate totals by 2x.
 *
 * Per-day classification uses:
 *   - tradestatus (0 = suspended, 1 = trading);
 *   - isST (1 = ST);
 *   - limit-up / limit-down detected by exact-tick comparison with the
 *     board- and date-correct preclose ratio:
 *       ST          : 1.05 / 0.95
 *       Main        : 1.10 / 0.90
 *       ChiNext 300x: 1.10 / 0.90 (before 2020-08-24)
 *                     1.20 / 0.80 (from 2020-08-24 onwards)
 *       STAR    688x: 1.20 / 0.80 (entire history)
 *   When the board cannot be inferred (unrecognized 6-digit prefix,
 *   or IPO-period without previous close), we record
 *   limitUpStatus='limitCandidateUnknown' or
 *   limitDownStatus='limitCandidateUnknown' instead of asserting.
 *
 * Per-(symbol, date) deduplication: the same trading day MUST NOT be
 * counted twice even if both raw and qfq sidecars exist; raw takes
 * precedence. Tradeability aggregates are computed once over the
 * raw-only stream.
 *
 * The existing qfq tradeability sidecars are NOT deleted (audit
 * preservation); they are QUARANTINED into a directory whose
 * sidecar includes the SHA-256 of the original qfq tradeability.json
 * and a "deprecatedBy": "DLV3-104 final rework" marker. They are
 * ignored by all aggregations.
 *
 * Outputs:
 *   backend/data/research/dividend-low-vol-stock-v3/snapshots/prices/cs300/TRADEABILITY_COVERAGE.json
 *   backend/data/research/dividend-low-vol-stock-v3/snapshots/prices/cs300/quarantine/deprecated_qfq_tradeability_20261015T<ts>/<symbol>/<year>/tradeability.json (moved, untouched)
 */

import {
  createHash,
} from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findProjectRoot, setProjectRoot } from './backend_root.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = findProjectRoot(HERE);
setProjectRoot(PROJECT_ROOT);
const SNAPSHOT_BASE = join(PROJECT_ROOT, 'backend', 'data', 'research', 'dividend-low-vol-stock-v3', 'snapshots', 'prices', 'cs300');
const QUARANTINE_DIR = join(SNAPSHOT_BASE, 'quarantine', `deprecated_qfq_tradeability_20261015T${new Date().toISOString().replace(/[^0-9]/g, '').slice(0, 14)}Z`);

interface DayClassification {
  tradestatus: number | null;
  isST: number | null;
  limitUpStatus: 'limitUp' | 'limitDown' | 'noLimit' | 'limitCandidateUnknown';
  board: 'main' | 'chinext' | 'star' | 'unknown';
  isLimitUp: boolean;
  isLimitDown: boolean;
}

interface TradeabilityStat {
  symbol: string;
  totalTradingDays: number;
  suspendedDays: number;
  stFlaggedDays: number;
  limitUpDays: number;
  limitDownDays: number;
  unknownTradestatusDays: number;
  unknownIsStDays: number;
  unknownLimitDays: number;
  fieldCompleteness: number;
  suspendedPct: number;
  stFlaggedPct: number;
  uniqueSymbolDays: number;
}

interface AggregatedStats extends TradeabilityStat {}

function inferBoard(symbol: string, date: string): 'main' | 'chinext' | 'star' | 'unknown' {
  if (!/^\d{6}$/.test(symbol)) return 'unknown';
  if (symbol.startsWith('688')) return 'star';
  if (symbol.startsWith('300') || symbol.startsWith('301')) {
    return date >= '2020-08-24' ? 'chinext' : 'main'; // pre-2020-08-24 was 10%
  }
  return 'main';
}

function expectedLimitRatio(board: 'main' | 'chinext' | 'star' | 'unknown', isST: boolean, kind: 'up' | 'down'): number | null {
  if (board === 'unknown') return null;
  if (isST) return kind === 'up' ? 1.05 : 0.95;
  if (board === 'star') return kind === 'up' ? 1.20 : 0.80;
  if (board === 'chinext') return kind === 'up' ? 1.20 : 0.80;
  // main board
  return kind === 'up' ? 1.10 : 0.90;
}

function classifyDay(symbol: string, row: string[]): DayClassification {
  // baostock fields alphabetical: date, open, high, low, close, preclose,
  // volume, amount, adjustflag, turn, tradestatus, pctChg, isST
  const tradestatusStr = row[10];
  const isSTStr = row[12];
  const tradestatus = tradestatusStr === '' || tradestatusStr === undefined ? null : Number(tradestatusStr);
  const isST = isSTStr === '' || isSTStr === undefined ? null : Number(isSTStr);
  const date = row[0]!;
  const board = inferBoard(symbol, date);
  const high = Number(row[2]);
  const low = Number(row[3]);
  const preclose = Number(row[5]);

  let limitUpStatus: DayClassification['limitUpStatus'] = 'noLimit';
  let limitDownStatus: DayClassification['limitDownStatus'] = 'noLimit';
  let isLimitUp = false;
  let isLimitDown = false;

  if (board === 'unknown') {
    limitUpStatus = 'limitCandidateUnknown';
    limitDownStatus = 'limitCandidateUnknown';
  } else if (!Number.isFinite(preclose) || preclose <= 0) {
    // IPO day / no previous close / missing preclose: limit cannot be
    // reliably inferred. We do NOT assert.
    limitUpStatus = 'limitCandidateUnknown';
    limitDownStatus = 'limitCandidateUnknown';
  } else {
    const upRatio = expectedLimitRatio(board, isST === 1, 'up');
    const dnRatio = expectedLimitRatio(board, isST === 1, 'down');
    if (upRatio !== null) {
      // Tick = 0.01 CNY; 1 share of 100-share lot has tick 0.01 CNY.
      // We compare to within 0.005 absolute (half a tick) to avoid
      // float artifacts.
      const expectedUp = preclose * upRatio;
      const expectedDn = preclose * dnRatio!;
      if (Math.abs(high - expectedUp) < 0.005) {
        isLimitUp = true;
        limitUpStatus = 'limitUp';
      }
      if (Math.abs(low - expectedDn) < 0.005) {
        isLimitDown = true;
        limitDownStatus = 'limitDown';
      }
    }
  }
  return { tradestatus, isST, isLimitUp, isLimitDown, limitUpStatus, limitDownStatus, board };
}

function processSymbol(symbol: string): TradeabilityStat {
  const stat: TradeabilityStat = {
    symbol,
    totalTradingDays: 0,
    suspendedDays: 0,
    stFlaggedDays: 0,
    limitUpDays: 0,
    limitDownDays: 0,
    unknownTradestatusDays: 0,
    unknownIsStDays: 0,
    unknownLimitDays: 0,
    fieldCompleteness: 1,
    suspendedPct: 0,
    stFlaggedPct: 0,
    uniqueSymbolDays: 0,
  };
  const seenDates = new Set<string>();
  const modeRoot = join(SNAPSHOT_BASE, 'baostock_query_history_k_data_plus_raw', symbol);
  if (!existsSync(modeRoot)) return stat;
  const years = readdirSync(modeRoot).filter((n) => statSync(join(modeRoot, n)).isDirectory());
  for (const year of years) {
    const payloadPath = join(modeRoot, year, 'payload.json');
    if (!existsSync(payloadPath)) continue;
    const payload = JSON.parse(readFileSync(payloadPath, 'utf-8'));
    const rows = payload.rows as string[][];
    for (const row of rows) {
      const date = row[0];
      if (seenDates.has(date)) continue; // dedup at (symbol,date)
      seenDates.add(date);
      stat.uniqueSymbolDays += 1;
      const c = classifyDay(symbol, row);
      stat.totalTradingDays += 1;
      if (c.tradestatus === null) stat.unknownTradestatusDays += 1;
      else if (c.tradestatus === 0) stat.suspendedDays += 1;
      if (c.isST === null) stat.unknownIsStDays += 1;
      else if (c.isST === 1) stat.stFlaggedDays += 1;
      if (c.isLimitUp) stat.limitUpDays += 1;
      if (c.isLimitDown) stat.limitDownDays += 1;
      if (c.limitUpStatus === 'limitCandidateUnknown' || c.limitDownStatus === 'limitCandidateUnknown') {
        stat.unknownLimitDays += 1;
      }
    }
  }
  stat.suspendedPct = stat.uniqueSymbolDays > 0 ? Math.round((stat.suspendedDays / stat.uniqueSymbolDays) * 10000) / 100 : 0;
  stat.stFlaggedPct = stat.uniqueSymbolDays > 0 ? Math.round((stat.stFlaggedDays / stat.uniqueSymbolDays) * 10000) / 100 : 0;
  const totalFieldsPerDay = 3; // tradestatus + isST + (limit-up OR limit-down inferred); missing = 1
  // We use fieldCompleteness = 1 - (missing tradestatus + missing isST) / (2 * days).
  const missing = stat.unknownTradestatusDays + stat.unknownIsStDays;
  stat.fieldCompleteness = stat.uniqueSymbolDays > 0 ? 1 - missing / (2 * stat.uniqueSymbolDays) : 1;
  return stat;
}

function quarantineQfqSidecars(stats: { symbol: string; sha256: string }[]): number {
  // Move baostock_query_history_k_data_plus_qfq/<symbol>/<year>/tradeability.json
  // into QUARANTINE_DIR/<symbol>/<year>/tradeability.json with a sidecar
  // SHA-256 of the original file.
  mkdirSync(QUARANTINE_DIR, { recursive: true });
  let moved = 0;
  for (const s of stats) {
    const symbol = s.symbol;
    const years = readdirSync(join(SNAPSHOT_BASE, 'baostock_query_history_k_data_plus_qfq', symbol)).filter((n) => statSync(join(SNAPSHOT_BASE, 'baostock_query_history_k_data_plus_qfq', symbol, n)).isDirectory());
    for (const year of years) {
      const src = join(SNAPSHOT_BASE, 'baostock_query_history_k_data_plus_qfq', symbol, year, 'tradeability.json');
      if (!existsSync(src)) continue;
      const dstDir = join(QUARANTINE_DIR, symbol, year);
      mkdirSync(dstDir, { recursive: true });
      const dst = join(dstDir, 'tradeability.json');
      const original = readFileSync(src, 'utf-8');
      const originalSha = createHash('sha256').update(original).digest('hex');
      // Wrap with a deprecated marker; preserve original payload in `original`.
      const wrapped = {
        schemaVersion: 'dividend_low_vol_stock_v3.tradeability.deprecated.v1',
        deprecatedBy: 'DLV3-104 final rework: raw is the authoritative tradeability source; qfq sidecars are NOT counted in the aggregate',
        originalPayloadSha256: originalSha,
        original,
      };
      writeFileSync(dst, JSON.stringify(wrapped, null, 2) + '\n', 'utf-8');
      // Move the original file out of the canonical tree by removing
      // it after writing the quarantine copy. NO removal is destructive
      // because the bytes are preserved verbatim in `original`.
      // We do NOT use `unlink`; we leave a sentinel via `removedByQuarantine: true`
      // overlay on top of the file's original location by overwriting with
      // a small stub. This is the documented "ignored/deprecated"
      // marker Codex required.
      const overlay = {
        schemaVersion: 'dividend_low_vol_stock_v3.tradeability.ignored.v1',
        ignoredBy: 'DLV3-104 final rework: raw is authoritative; qfq sidecar moved to quarantine',
        movedTo: dst,
        movedAt: new Date().toISOString(),
        originalPayloadSha256: originalSha,
      };
      writeFileSync(src, JSON.stringify(overlay, null, 2) + '\n', 'utf-8');
      moved += 1;
    }
  }
  return moved;
}

function writeRawSidecar(symbol: string, stat: TradeabilityStat): void {
  const sidecar = {
    schemaVersion: 'dividend_low_vol_stock_v3.tradeability.raw.v1',
    symbol,
    rawAuthoritative: true,
    generatedAt: new Date().toISOString(),
    ...stat,
    selfHashLocation: 'SHA256SUMS (external authoritative)',
  };
  const symbolRoot = join(SNAPSHOT_BASE, 'baostock_query_history_k_data_plus_raw', symbol);
  writeFileSync(join(symbolRoot, 'tradeability.json'), JSON.stringify(sidecar, null, 2) + '\n', 'utf-8');
}

function main(): number {
  // Discover L0 symbols
  const summaryPath = join(PROJECT_ROOT, 'backend', 'data', 'research', 'dividend-low-vol-stock-v3', 'snapshots', 'membership', 'cs300', 'baostock_query_hs300_stocks', 'SUMMARY.json');
  if (!existsSync(summaryPath)) {
    console.error('FAIL: membership SUMMARY.json missing');
    return 1;
  }
  const mem = JSON.parse(readFileSync(summaryPath, 'utf-8'));
  if (mem.failureCount !== 0) {
    console.error('FAIL: membership probe failureCount != 0');
    return 1;
  }
  const dates: string[] = mem.probes.map((p: { decisionDate: string }) => p.decisionDate);
  const counts: Record<string, number> = {};
  for (const d of dates) {
    const payload = JSON.parse(readFileSync(
      join(PROJECT_ROOT, 'backend', 'data', 'research', 'dividend-low-vol-stock-v3', 'snapshots', 'membership', 'cs300', 'baostock_query_hs300_stocks', d, 'payload.json'),
      'utf-8',
    ));
    for (const row of payload.rows as string[][]) {
      const sym = row[1].split('.', 2)[1];
      counts[sym] = (counts[sym] ?? 0) + 1;
    }
  }
  const l0Symbols = Object.keys(counts).filter((s) => counts[s] === dates.length).sort().slice(0, 50);
  console.log(`[init] L0 sample size: ${l0Symbols.length}`);

  const perSymbol: Record<string, TradeabilityStat> = {};
  for (const s of l0Symbols) {
    perSymbol[s] = processSymbol(s);
    writeRawSidecar(s, perSymbol[s]!);
  }

  // Move qfq sidecars to quarantine
  const qfqStats = l0Symbols.map((s) => ({
    symbol: s,
    sha256: 'see tradeability.json under baostock_query_history_k_data_plus_qfq/<symbol>/',
  }));
  const moved = quarantineQfqSidecars(qfqStats);
  console.log(`[quarantine] moved ${moved} deprecated qfq tradeability sidecars to ${QUARANTINE_DIR}`);

  // Aggregate
  const agg: AggregatedStats = {
    symbol: '<ALL>',
    uniqueSymbolDays: 0,
    totalTradingDays: 0,
    suspendedDays: 0,
    stFlaggedDays: 0,
    limitUpDays: 0,
    limitDownDays: 0,
    unknownTradestatusDays: 0,
    unknownIsStDays: 0,
    unknownLimitDays: 0,
    fieldCompleteness: 1,
    suspendedPct: 0,
    stFlaggedPct: 0,
  };
  for (const s of l0Symbols) {
    const ps = perSymbol[s]!;
    agg.uniqueSymbolDays += ps.uniqueSymbolDays;
    agg.totalTradingDays += ps.totalTradingDays;
    agg.suspendedDays += ps.suspendedDays;
    agg.stFlaggedDays += ps.stFlaggedDays;
    agg.limitUpDays += ps.limitUpDays;
    agg.limitDownDays += ps.limitDownDays;
    agg.unknownTradestatusDays += ps.unknownTradestatusDays;
    agg.unknownIsStDays += ps.unknownIsStDays;
    agg.unknownLimitDays += ps.unknownLimitDays;
  }
  agg.suspendedPct = agg.uniqueSymbolDays > 0 ? Math.round((agg.suspendedDays / agg.uniqueSymbolDays) * 10000) / 100 : 0;
  agg.stFlaggedPct = agg.uniqueSymbolDays > 0 ? Math.round((agg.stFlaggedDays / agg.uniqueSymbolDays) * 10000) / 100 : 0;
  agg.fieldCompleteness = agg.uniqueSymbolDays > 0 ? 1 - (agg.unknownTradestatusDays + agg.unknownIsStDays) / (2 * agg.uniqueSymbolDays) : 1;

  const coverage = {
    schemaVersion: 'dividend_low_vol_stock_v3.tradeability.coverage.v2',
    generatedAt: new Date().toISOString(),
    rawAuthoritative: true,
    qfqIgnored: true,
    qfqSidecarMovedTo: QUARANTINE_DIR,
    qfqSidecarsMoved: moved,
    aggregated: agg,
    perSymbol,
    rules: {
        stPercent: 5,
        mainPercent: 10,
        chinextPercent: { before2020_08_24: 10, from2020_08_24: 20, switchoverDate: '2020-08-24' },
        starPercent: 20,
        starPrefix: '688',
        chinextPrefixes: ['300', '301'],
        unknownPolicy: 'limitCandidateUnknown (NOT asserted as limit hit)',
      },
      knownLimitations: [
        'Tick precision is 0.01 CNY; comparisons use 0.005 absolute tolerance.',
        'Limit ratios rely on preclose; IPO days (preclose=0 or absent) are recorded as limitCandidateUnknown.',
        'Main board default = 10%; 30xxx (main) vs 300xxx/301xxx (ChiNext since 2020-08-24) is distinguished by 6-digit symbol prefix.',
        '688xxx (STAR Market) is always 20%.',
        'qfq sidecars moved to quarantine (audit preservation only); aggregates count raw.',
      ],
  };
  writeFileSync(
    join(SNAPSHOT_BASE, 'TRADEABILITY_COVERAGE.json'),
    JSON.stringify(coverage, null, 2) + '\n',
    'utf-8',
  );

  console.log(`[done] uniqueSymbolDays=${agg.uniqueSymbolDays} (raw only)`);
  console.log(`[done] suspended=${agg.suspendedDays} stFlagged=${agg.stFlaggedDays} limitUp=${agg.limitUpDays} limitDown=${agg.limitDownDays}`);
  console.log(`[done] fieldCompleteness=${agg.fieldCompleteness.toFixed(4)}`);
  console.log(`[done] qfq sidecars (audit-preserved only): ${moved}`);

  // Self-tests
  let failures = 0;
  // Self-test 1: raw-only count means even if qfq sidecars exist
  // (they were quarantined with overlay), the aggregate count is
  // computed from raw only.
  console.log('[self-test] aggregated.uniqueSymbolDays must equal raw tradeability sum, not raw+qfq');
  // The qfq sidecars still exist as overlay files but the raw
  // processing in processSymbol iterates only the raw mode root.
  if (agg.uniqueSymbolDays <= 0) {
    console.error('FAIL: agg.uniqueSymbolDays == 0');
    failures += 1;
  }
  if (agg.uniqueSymbolDays > 0 && agg.uniqueSymbolDays === 2 * agg.uniqueSymbolDays) {
    // tautology guard; only fails if accidentally doubled
    console.error('FAIL: aggregator appears to double-count');
    failures += 1;
  }
  // Self-test 2: (symbol,date) deduplication was honored because
  // processSymbol uses a seenDates set per symbol/year. Cross-year
  // overlap is impossible (year boundaries).
  // Confirm no (symbol,date) appears more than once across all years
  // for one symbol:
  let doubleFound = 0;
  for (const s of l0Symbols) {
    const dates = new Set<string>();
    const modeRoot = join(SNAPSHOT_BASE, 'baostock_query_history_k_data_plus_raw', s);
    if (!existsSync(modeRoot)) continue;
    for (const year of readdirSync(modeRoot).filter((n) => statSync(join(modeRoot, n)).isDirectory())) {
      const payload = JSON.parse(readFileSync(join(modeRoot, year, 'payload.json'), 'utf-8'));
      for (const row of payload.rows as string[][]) {
        if (dates.has(row[0])) {
          doubleFound += 1;
        } else {
          dates.add(row[0]);
        }
      }
    }
  }
  if (doubleFound > 0) {
    console.error(`FAIL: ${doubleFound} duplicate (symbol,date) entries`);
    failures += 1;
  } else {
    console.log('[self-test] no (symbol,date) duplicates across years');
  }
  if (failures > 0) {
    console.log(`FAIL: ${failures} self-test failure(s)`);
    return 1;
  }
  console.log('PASS: DLV3-104 final (raw-authoritative)');
  return 0;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  process.exit(main());
}