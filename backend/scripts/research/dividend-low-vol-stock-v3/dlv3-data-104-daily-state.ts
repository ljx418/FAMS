#!/usr/bin/env node
/**
 * DLV3-DATA-104 — Normalized per-day SecurityDailyState.
 *
 * Contract:
 *   - raw is the ONLY authoritative trade-status source. qfq is a price
 *     derivative and never a second status observation, so it is never
 *     scanned here. The aggregate is proven equal to the raw unique
 *     (symbol, tradeDate) count and explicitly NOT equal to
 *     raw + qfq.
 *   - Theoretical limit prices are rounded to the CNY 0.01 tick before
 *     comparison.
 *   - touched / closed / at-open are separate states. tradableAtOpen is
 *     NOT derived from intraday high/low.
 *   - Unknown stays "unknown"; it never becomes "false".
 *
 * Idempotence of the qfq quarantine is DLV3-DATA-106; this task only
 * consumes raw.
 */

import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  PARTITION_STATES,
  DAILY_BAR_REQUIRED_FIELDS,
  deriveDailyLimitStates,
  optionalNumber,
  sha256,
  canonicalJson,
  isRealIsoDate,
  CNY_TICK,
  PROTOCOL_HASH,
  type PartitionState,
  type TriState,
} from '../../../src/research/dividend-low-vol-stock-v3/data/contracts.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const BACKEND_ROOT = resolve(HERE, '..', '..', '..');
const REPO_ROOT = resolve(BACKEND_ROOT, '..');
const RAW_ROOT = join(
  BACKEND_ROOT,
  'data/research/dividend-low-vol-stock-v3/snapshots/prices/cs300/baostock_query_history_k_data_plus_raw',
);
const QFQ_ROOT = join(
  BACKEND_ROOT,
  'data/research/dividend-low-vol-stock-v3/snapshots/prices/cs300/baostock_query_history_k_data_plus_qfq',
);
const OUT_ROOT = join(
  BACKEND_ROOT,
  'data/research/dividend-low-vol-stock-v3/normalized/security_daily_state',
);

interface DailyStateFact {
  id: string;
  symbol: string;
  tradeDate: string;
  listedState: TriState;
  delistedState: TriState;
  isStState: TriState;
  suspendedState: TriState;
  touchedLimitUpState: TriState;
  touchedLimitDownState: TriState;
  closedLimitUpState: TriState;
  closedLimitDownState: TriState;
  atOpenLimitUpState: TriState;
  atOpenLimitDownState: TriState;
  tradableAtOpenState: TriState;
  boardRule: string;
  theoreticalLimitUp: number | null;
  theoreticalLimitDown: number | null;
  open: number | null;
  high: number | null;
  low: number | null;
  close: number | null;
  preclose: number | null;
  observedAt: string;
  provider: string;
  sourceRefs: string[];
  payloadHash: string;
  chunkKey: string;
}

function listDirs(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .map((n) => join(dir, n))
    .filter((p) => statSync(p).isDirectory())
    .sort();
}

function baseName(p: string): string {
  const parts = p.split(/[\\/]/);
  return parts[parts.length - 1]!;
}

/** Count distinct (symbol, date) rows in a mode tree without keeping them. */
function countUniqueSymbolDates(
  root: string,
  scope: Set<string> | null = null,
): { unique: number; rawRows: number; symbols: number } {
  if (!existsSync(root)) return { unique: 0, rawRows: 0, symbols: 0 };
  const seen = new Set<string>();
  let rawRows = 0;
  const symbols = listDirs(root).filter((d) => {
    const sym = baseName(d);
    return scope === null || scope.has(sym);
  });
  for (const symbolDir of symbols) {
    for (const yearDir of listDirs(symbolDir)) {
      const payloadPath = join(yearDir, 'payload.json');
      if (!existsSync(payloadPath)) continue;
      const payload = JSON.parse(readFileSync(payloadPath, 'utf8')) as { rows?: string[][] };
      for (const row of payload.rows ?? []) {
        rawRows += 1;
        seen.add(`${baseName(symbolDir)}|${row[0]}`);
      }
    }
  }
  return { unique: seen.size, rawRows, symbols: symbols.length };
}

/** Symbols of the deterministic stratified L0 sample, when available. */
function loadSampleSymbols(): Set<string> | null {
  const p = join(
    BACKEND_ROOT,
    'data/research/dividend-low-vol-stock-v3/sample/l0-sample.json',
  );
  if (!existsSync(p)) return null;
  const s = JSON.parse(readFileSync(p, 'utf8')) as { symbols?: Array<{ symbol: string }> };
  return new Set((s.symbols ?? []).map((x) => x.symbol));
}

function main(): number {
  console.log('DLV3-DATA-104 normalized daily security state (raw authoritative)');
  console.log(`  source=${relative(REPO_ROOT, RAW_ROOT)}`);
  console.log(`  output=${relative(REPO_ROOT, OUT_ROOT)}`);
  console.log(`  tick=${CNY_TICK} CNY; touched/closed/at-open tracked separately`);

  mkdirSync(OUT_ROOT, { recursive: true });

  const byState: Record<string, number> = {};
  for (const s of PARTITION_STATES) byState[s] = 0;
  const allFacts: DailyStateFact[] = [];
  let totalRows = 0;
  let invalidDates = 0;
  let schemaInvalid = 0;

  const counters = {
    suspendedTrue: 0, suspendedFalse: 0, suspendedUnknown: 0,
    stTrue: 0, stFalse: 0, stUnknown: 0,
    touchedLimitUpTrue: 0, touchedLimitDownTrue: 0,
    closedLimitUpTrue: 0, closedLimitDownTrue: 0,
    atOpenLimitUpTrue: 0, atOpenLimitDownTrue: 0,
    tradableAtOpenTrue: 0, tradableAtOpenFalse: 0, tradableAtOpenUnknown: 0,
    unknownLimitStateDays: 0,
    boardRules: new Map<string, number>(),
  };

  const seenKeys = new Set<string>();
  let duplicateSymbolDateRejections = 0;
  const duplicateSamples: string[] = [];

  const sampleSymbols = loadSampleSymbols();
  if (sampleSymbols) console.log(`  scoped to L0 sample symbols=${sampleSymbols.size}`);
  for (const symbolDir of listDirs(RAW_ROOT).filter((d) => {
    const sym = baseName(d);
    return sampleSymbols === null || sampleSymbols.has(sym);
  })) {
    const symbol = baseName(symbolDir);
    for (const yearDir of listDirs(symbolDir)) {
      const year = baseName(yearDir);
      const chunkKey = `security_daily_state/${symbol}/${year}`;
      const payloadPath = join(yearDir, 'payload.json');
      const metadataPath = join(yearDir, 'metadata.json');

      if (!existsSync(payloadPath)) {
        byState['missing'] += 1;
        continue;
      }
      const payloadText = readFileSync(payloadPath, 'utf8');
      const payloadSha = sha256(payloadText);
      let observedAt = new Date().toISOString();
      if (existsSync(metadataPath)) {
        try {
          const meta = JSON.parse(readFileSync(metadataPath, 'utf8')) as { fetchedAt?: string };
          if (typeof meta.fetchedAt === 'string') observedAt = meta.fetchedAt;
        } catch { /* default */ }
      }

      let payload: Record<string, unknown>;
      try {
        payload = JSON.parse(payloadText) as Record<string, unknown>;
      } catch {
        byState['invalid_content'] += 1;
        continue;
      }
      const fields = Array.isArray(payload['fields']) ? (payload['fields'] as string[]) : [];
      const present = new Set(fields);
      const missing = DAILY_BAR_REQUIRED_FIELDS.filter((f) => !present.has(f));
      if (fields.length === 0 || missing.length > 0) {
        schemaInvalid += 1;
        byState['invalid_schema'] += 1;
        continue;
      }
      const rows = Array.isArray(payload['rows']) ? (payload['rows'] as string[][]) : [];
      if (rows.length === 0) {
        byState['valid_empty'] += 1;
        continue;
      }

      const idx = (n: string): number => fields.indexOf(n);
      const iDate = idx('date');
      const iOpen = idx('open');
      const iHigh = idx('high');
      const iLow = idx('low');
      const iClose = idx('close');
      const iPre = idx('preclose');
      const iTradestatus = idx('tradestatus');
      const iIsSt = idx('isST');

      const facts: DailyStateFact[] = [];
      let chunkBadDates = 0;
      let chunkDupes = 0;

      for (const row of rows) {
        const tradeDate = (row[iDate] ?? '').trim();
        if (!isRealIsoDate(tradeDate)) {
          chunkBadDates += 1;
          continue;
        }
        // (symbol, tradeDate) is the authoritative uniqueness key.
        const key = `${symbol}|${tradeDate}`;
        if (seenKeys.has(key)) {
          chunkDupes += 1;
          duplicateSymbolDateRejections += 1;
          if (duplicateSamples.length < 10) duplicateSamples.push(key);
          continue;
        }
        seenKeys.add(key);
        totalRows += 1;

        const open = optionalNumber(row[iOpen]);
        const high = optionalNumber(row[iHigh]);
        const low = optionalNumber(row[iLow]);
        const close = optionalNumber(row[iClose]);
        const preclose = optionalNumber(row[iPre]);
        const tradestatusRaw = (row[iTradestatus] ?? '').trim();
        const isStRaw = (row[iIsSt] ?? '').trim();
        const tradestatus = tradestatusRaw === '' ? null : Number(tradestatusRaw);
        const isST = isStRaw === '' ? null : Number(isStRaw);

        const limits = deriveDailyLimitStates({
          symbol, tradeDate, open, high, low, close, preclose, tradestatus, isST,
        });

        const suspendedState: TriState =
          tradestatus === 1 ? 'true' : tradestatus === 0 ? 'false' : 'unknown';
        const isStState: TriState =
          isST === 1 ? 'true' : isST === 0 ? 'false' : 'unknown';

        counters.boardRules.set(
          limits.boardRule,
          (counters.boardRules.get(limits.boardRule) ?? 0) + 1,
        );
        if (suspendedState === 'true') counters.suspendedTrue += 1;
        else if (suspendedState === 'false') counters.suspendedFalse += 1;
        else counters.suspendedUnknown += 1;
        if (isStState === 'true') counters.stTrue += 1;
        else if (isStState === 'false') counters.stFalse += 1;
        else counters.stUnknown += 1;
        if (limits.touchedLimitUpState === 'true') counters.touchedLimitUpTrue += 1;
        if (limits.touchedLimitDownState === 'true') counters.touchedLimitDownTrue += 1;
        if (limits.closedLimitUpState === 'true') counters.closedLimitUpTrue += 1;
        if (limits.closedLimitDownState === 'true') counters.closedLimitDownTrue += 1;
        if (limits.atOpenLimitUpState === 'true') counters.atOpenLimitUpTrue += 1;
        if (limits.atOpenLimitDownState === 'true') counters.atOpenLimitDownTrue += 1;
        if (limits.tradableAtOpenState === 'true') counters.tradableAtOpenTrue += 1;
        else if (limits.tradableAtOpenState === 'false') counters.tradableAtOpenFalse += 1;
        else counters.tradableAtOpenUnknown += 1;
        if (
          limits.touchedLimitUpState === 'unknown' ||
          limits.touchedLimitDownState === 'unknown'
        ) counters.unknownLimitStateDays += 1;

        facts.push({
          id: sha256(`${symbol}|${tradeDate}|raw|${payloadSha}`),
          symbol,
          tradeDate,
          // Listing / delisting are not observable from a daily bar alone;
          // they stay unknown instead of being invented as false.
          listedState: 'unknown',
          delistedState: 'unknown',
          isStState,
          suspendedState,
          touchedLimitUpState: limits.touchedLimitUpState,
          touchedLimitDownState: limits.touchedLimitDownState,
          closedLimitUpState: limits.closedLimitUpState,
          closedLimitDownState: limits.closedLimitDownState,
          atOpenLimitUpState: limits.atOpenLimitUpState,
          atOpenLimitDownState: limits.atOpenLimitDownState,
          tradableAtOpenState: limits.tradableAtOpenState,
          boardRule: limits.boardRule,
          theoreticalLimitUp: limits.theoreticalLimitUp,
          theoreticalLimitDown: limits.theoreticalLimitDown,
          open, high, low, close, preclose,
          observedAt,
          provider: typeof payload['provider'] === 'string' ? payload['provider'] : 'baostock',
          sourceRefs: [relative(REPO_ROOT, payloadPath)],
          payloadHash: payloadSha,
          chunkKey,
        });
      }

      invalidDates += chunkBadDates;
      const outDir = join(OUT_ROOT, symbol, year);
      mkdirSync(outDir, { recursive: true });
      writeFileSync(join(outDir, 'facts.json'), `${canonicalJson(facts)}\n`, 'utf8');
      allFacts.push(...facts);

      const state: PartitionState =
        chunkBadDates > 0 || chunkDupes > 0 ? 'invalid_content' : 'valid';
      byState[state] += 1;
    }
  }

  // ---- independent raw vs qfq unique counts (falsifiable) ----
  // Both counts use the SAME symbol scope as the normalized fact set, so
  // the comparison isolates the raw-vs-both-modes question only.
  const rawCount = countUniqueSymbolDates(RAW_ROOT, sampleSymbols);
  const qfqCount = countUniqueSymbolDates(QFQ_ROOT, sampleSymbols);
  const aggregateUnique = new Set(allFacts.map((f) => `${f.symbol}|${f.tradeDate}`)).size;
  const sumIfDoubleCounted = rawCount.unique + qfqCount.unique;

  const stats = {
    schemaVersion: 'dividend-low-vol-stock-v3.security-daily-state.stats.v1',
    protocolHash: PROTOCOL_HASH,
    generatedAt: new Date().toISOString(),
    partitionStateVocabulary: PARTITION_STATES,
    byState,
    rawIsAuthoritative: true,
    qfqUsedAsStatusSource: false,
    independentRawUniqueCount: rawCount.unique,
    qfqUniqueCountForComparisonOnly: qfqCount.unique,
    sumIfBothModesWereCounted: sumIfDoubleCounted,
    normalizedFactCount: allFacts.length,
    aggregateUniqueSymbolDates: aggregateUnique,
    aggregateEqualsRawOnly: aggregateUnique === rawCount.unique,
    aggregateNotEqualToRawPlusQfq: aggregateUnique !== sumIfDoubleCounted,
    duplicateSymbolDateRejections,
    duplicateSamples,
    invalidDateRowsRejected: invalidDates,
    schemaInvalidChunks: schemaInvalid,
    tickCny: CNY_TICK,
    counters: {
      suspendedTrue: counters.suspendedTrue,
      suspendedFalse: counters.suspendedFalse,
      suspendedUnknown: counters.suspendedUnknown,
      stTrue: counters.stTrue,
      stFalse: counters.stFalse,
      stUnknown: counters.stUnknown,
      touchedLimitUpTrue: counters.touchedLimitUpTrue,
      touchedLimitDownTrue: counters.touchedLimitDownTrue,
      closedLimitUpTrue: counters.closedLimitUpTrue,
      closedLimitDownTrue: counters.closedLimitDownTrue,
      atOpenLimitUpTrue: counters.atOpenLimitUpTrue,
      atOpenLimitDownTrue: counters.atOpenLimitDownTrue,
      tradableAtOpenTrue: counters.tradableAtOpenTrue,
      tradableAtOpenFalse: counters.tradableAtOpenFalse,
      tradableAtOpenUnknown: counters.tradableAtOpenUnknown,
      unknownLimitStateDays: counters.unknownLimitStateDays,
      boardRules: Object.fromEntries(Array.from(counters.boardRules.entries()).sort()),
    },
  };
  writeFileSync(join(OUT_ROOT, 'normalization-stats.json'), `${JSON.stringify(stats, null, 2)}\n`, 'utf8');

  // Streamed hash: sort only the small projection keys, never build one
  // giant canonical JSON string for the whole fact set. Peak memory stays
  // proportional to the projection, not the full record volume.
  const factsHash = (() => {
    const projection = allFacts.map((f) =>
      [
        f.symbol, f.tradeDate, f.suspendedState, f.isStState,
        f.touchedLimitUpState, f.closedLimitUpState, f.atOpenLimitUpState,
        f.tradableAtOpenState, String(f.theoreticalLimitUp), f.payloadHash,
      ].join('\u001f'),
    );
    projection.sort();
    const h = createHash('sha256');
    for (const line of projection) {
      h.update(line);
      h.update('\n');
    }
    return h.digest('hex');
  })();
  writeFileSync(join(OUT_ROOT, 'facts-dataset.sha256'), `${factsHash}\n`, 'utf8');

  console.log('');
  console.log(`  byState=${JSON.stringify(byState)}`);
  console.log(`  normalizedFacts=${allFacts.length}`);
  console.log(`  independentRawUnique=${rawCount.unique}`);
  console.log(`  qfqUnique(comparison only)=${qfqCount.unique}`);
  console.log(`  sumIfDoubleCounted=${sumIfDoubleCounted}`);
  console.log(`  aggregateEqualsRawOnly=${stats.aggregateEqualsRawOnly}`);
  console.log(`  aggregateNotEqualToRawPlusQfq=${stats.aggregateNotEqualToRawPlusQfq}`);
  console.log(`  duplicateSymbolDateRejections=${duplicateSymbolDateRejections} invalidDateRows=${invalidDates}`);
  console.log(`  boardRules=${JSON.stringify(Object.fromEntries(counters.boardRules))}`);
  console.log(`  tradableAtOpen: true=${counters.tradableAtOpenTrue} false=${counters.tradableAtOpenFalse} unknown=${counters.tradableAtOpenUnknown}`);
  console.log(`  touched: up=${counters.touchedLimitUpTrue} down=${counters.touchedLimitDownTrue}`);
  console.log(`  closed:  up=${counters.closedLimitUpTrue} down=${counters.closedLimitDownTrue}`);
  console.log(`  atOpen:  up=${counters.atOpenLimitUpTrue} down=${counters.atOpenLimitDownTrue}`);
  console.log(`  factsDatasetSha256=${factsHash}`);

  const ok =
    allFacts.length > 0 &&
    stats.aggregateEqualsRawOnly &&
    stats.aggregateNotEqualToRawPlusQfq;
  console.log(ok ? 'PASS: DLV3-DATA-104 daily states normalized' : 'FAIL: raw-only aggregation invariant broken');
  return ok ? 0 : 1;
}

process.exit(main());
