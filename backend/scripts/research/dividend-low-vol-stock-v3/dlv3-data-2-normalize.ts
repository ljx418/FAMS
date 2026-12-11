#!/usr/bin/env node
/**
 * G1-R01 + G1-R02 — run-scoped normalizer for all three corpus domains.
 *
 * Writes facts under:
 *   <normalizedRoot>/runs/<runId>/<domain>/<symbol>/<year>/facts.json
 * and a run-owned corpus manifest at
 *   <normalizedRoot>/runs/<runId>/corpus-manifest.json
 *
 * Nothing is written to the shared `normalized/<domain>` tree, and
 * nothing is ever discovered by recursively walking that tree.
 *
 * Usage:
 *   node .../dlv3-data-2-normalize.ts --run-id P1-rework2-YYYYMMDDTHHMMSSZ
 */

import { existsSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

import {
  CORP_ACTION_AGM_FIELD,
  CORP_ACTION_ANNOUNCEMENT_FIELD,
  CORP_ACTION_CASH_BEFORE_TAX_FIELD,
  CORP_ACTION_EX_FIELD,
  CORP_ACTION_PAY_FIELD,
  CORP_ACTION_RECORD_FIELD,
  CORP_ACTION_RESERVE_TO_STOCK_FIELD,
  CORP_ACTION_STOCK_FIELD,
  CORP_ACTION_STOCK_MARKET_FIELD,
  PARTITION_STATES,
  corporateActionEventKey,
  corporateActionIdentity,
  isRealIsoDate,
  optionalDate,
  optionalNumber,
  PROTOCOL_HASH,
  type PartitionState,
} from '../../../src/research/dividend-low-vol-stock-v3/data/contracts.js';
import {
  assertTradeStateCoherent,
} from '../../../src/research/dividend-low-vol-stock-v3/data/baostock-semantics.js';
import {
  buildDailyStateFact,
  dailyStateId,
  DailyStateError,
} from '../../../src/research/dividend-low-vol-stock-v3/data/daily-state.js';
import {
  loadSemanticLock,
} from '../../../src/research/dividend-low-vol-stock-v3/data/field-semantics.js';
import {
  assertRunIdShape,
  CORPUS_DOMAINS,
  DEFAULT_NORMALIZED_ROOT,
  DEFAULT_SNAPSHOT_ROOT,
  sha256Of,
  writeCorpusManifest,
  writeRunFacts,
  type CorpusDomain,
  type CorpusPartition,
} from '../../../src/research/dividend-low-vol-stock-v3/data/run-corpus.js';
import {
  BACKEND_ROOT as BACKEND_ROOT_NORM,
} from '../../../src/research/dividend-low-vol-stock-v3/data/run-corpus.js';

const argv = process.argv.slice(2);
/** Accepts the flag with or without the leading dashes. */
function arg(name: string, dflt: string): string {
  const flag = name.startsWith('--') ? name : `--${name}`;
  const i = argv.indexOf(flag);
  if (i >= 0 && argv[i + 1] !== undefined && !argv[i + 1]!.startsWith('--')) {
    return argv[i + 1]!;
  }
  return dflt;
}

const RUN_ID = arg('run-id', '');
const NORMALIZED_ROOT = arg('normalized-root', DEFAULT_NORMALIZED_ROOT);
const SNAPSHOT_ROOT = arg('snapshot-root', DEFAULT_SNAPSHOT_ROOT);
const SEMANTIC_LOCK_PATH = arg('semantic-lock', '');
// Populated by main() from the run-owned semantic lock. These are module
// level because the per-chunk normalizers are top-level functions; nothing
// may fall back to the mutable global registry.
let lockRegistry: Record<string, { canonicalUnit: string; verified: boolean; evidenceRefs: unknown[]; evidenceBundleHash: string | null; usableForCoverageNumerator: boolean; usableForStrategyFilter: boolean }> = {};
let lockRegistryVersion = 'unknown';
let lockSemanticHash = 'unloaded';
const SAMPLE_PATH = arg('sample', join(BACKEND_ROOT_NORM, 'data/research/dividend-low-vol-stock-v3/sample/l0-sample.json'));

interface ChunkState {
  state: PartitionState;
  detail: string | null;
  sourceRows: number;
  facts: number;
  payloadSha256: string;
  rejectedDuplicates: number;
}


function readSampleSymbols(): string[] {
  const p = SAMPLE_PATH.startsWith('/') ? SAMPLE_PATH : join(process.cwd(), SAMPLE_PATH);
  if (!existsSync(p)) throw new Error(`l0-sample.json missing at ${p}`);
  const s = JSON.parse(readFileSync(p, 'utf8')) as { symbols: Array<{ symbol: string }> };
  return s.symbols.map((x) => x.symbol).sort();
}

/**
 * Per-domain year coverage.
 *
 * Prices cover only the L0 price window. Fundamentals and corporate
 * actions additionally carry three PRIOR report years, because a
 * decision date inside the price window must be able to see the last
 * report/dividend plan that was actually published by then; without
 * them the early decision dates have no visible PIT fact and the
 * contract denominator is right to report them missing.
 */
const PRICE_YEARS = ['2018', '2019', '2020', '2021'];
const PIT_YEARS = ['2015', '2016', '2017', '2018', '2019', '2020', '2021'];
const YEARS_FOR: Record<CorpusDomain, string[]> = {
  security_daily_state: PRICE_YEARS,
  fundamentals: PIT_YEARS,
  corporate_actions: PIT_YEARS,
};

// ---------------------------------------------------------------------------

function normalizeDailyState(symbol: string, year: string): ChunkState {
  const dir = join(SNAPSHOT_ROOT, 'prices/cs300/baostock_query_history_k_data_plus_raw', symbol, year);
  const payloadPath = join(dir, 'payload.json');
  const state: ChunkState = {
    state: 'missing', detail: 'payload absent', sourceRows: 0, facts: 0, payloadSha256: '', rejectedDuplicates: 0,
  };
  if (!existsSync(payloadPath)) return state;
  const text = readFileSync(payloadPath, 'utf8');
  state.payloadSha256 = sha256Of(text);
  let payload: { fields?: string[]; rows?: string[][]; provider?: string };
  try {
    payload = JSON.parse(text) as typeof payload;
  } catch {
    state.state = 'invalid_content';
    state.detail = 'payload not JSON';
    return state;
  }
  const fields = payload.fields ?? [];
  const rows = payload.rows ?? [];
  const REQUIRED = ['date', 'open', 'high', 'low', 'close', 'preclose', 'volume', 'amount', 'adjustflag', 'turn', 'tradestatus', 'pctChg', 'isST'];
  const missing = REQUIRED.filter((f) => !fields.includes(f));
  if (fields.length === 0 || missing.length > 0) {
    state.state = 'invalid_schema';
    state.detail = `missing fields: ${missing.join(',') || '<none>'}`;
    return state;
  }
  if (rows.length === 0) {
    state.state = 'valid_empty';
    state.detail = 'provider succeeded with zero rows';
    // A run-owned partition must exist on disk even when empty, so the
    // manifest can prove the partition was requested and answered.
    writeRunFacts(NORMALIZED_ROOT, RUN_ID, 'security_daily_state', symbol, year, []);
    return state;
  }
  const idx = (n: string): number => fields.indexOf(n);
  const observedAt = readObservedAt(dir);
  const seen = new Set<string>();
  const facts: Array<Record<string, unknown>> = [];
  let badDates = 0;
  let dupes = 0;
  let incoherent = 0;
  for (const row of rows) {
    const date = (row[idx('date')] ?? '').trim();
    if (!isRealIsoDate(date)) { badDates += 1; continue; }
    if (seen.has(date)) { dupes += 1; continue; }
    seen.add(date);
    try {
      const fact = buildDailyStateFact({
        symbol,
        tradeDate: date,
        bar: {
          date,
          open: optionalNumber(row[idx('open')]),
          high: optionalNumber(row[idx('high')]),
          low: optionalNumber(row[idx('low')]),
          close: optionalNumber(row[idx('close')]),
          preclose: optionalNumber(row[idx('preclose')]),
          tradestatusRaw: row[idx('tradestatus')],
          isStRaw: row[idx('isST')],
        },
        // A daily bar is knowable at the close of its own trade date.
        observedAt: date,
        providerFetchedAt: observedAt,
        provider: payload.provider ?? 'baostock',
        sourceRefs: [relativeRepo(payloadPath)],
        payloadHash: state.payloadSha256,
        chunkKey: `security_daily_state/${symbol}/${year}`,
      });
      fact.id = dailyStateId(symbol, date, state.payloadSha256);
      assertTradeStateCoherent(fact);
      facts.push(fact as unknown as Record<string, unknown>);
    } catch (e) {
      if (e instanceof DailyStateError) {
        if (e.code === 'DAILY_STATE_INCOHERENT') incoherent += 1; else badDates += 1;
        continue;
      }
      throw e;
    }
  }
  state.sourceRows = rows.length;
  state.facts = facts.length;
  state.rejectedDuplicates = dupes;
  if (facts.length === 0) {
    state.state = 'invalid_content';
    state.detail = `no usable rows (badDates=${badDates}, incoherent=${incoherent}, dupes=${dupes})`;
  } else if (badDates > 0 || dupes > 0 || incoherent > 0) {
    state.state = 'invalid_content';
    state.detail = `badDates=${badDates} dupes=${dupes} incoherent=${incoherent}`;
  } else {
    state.state = 'valid';
  }
  writeRunFacts(NORMALIZED_ROOT, RUN_ID, 'security_daily_state', symbol, year, facts);
  return state;
}

function normalizeFundamentals(symbol: string, year: string): ChunkState {
  const dir = join(SNAPSHOT_ROOT, 'fundamentals/cs300/baostock_query_profit_data', symbol, year);
  const payloadPath = join(dir, 'payload.json');
  const state: ChunkState = {
    state: 'missing', detail: 'payload absent', sourceRows: 0, facts: 0, payloadSha256: '', rejectedDuplicates: 0,
  };
  if (!existsSync(payloadPath)) return state;
  const text = readFileSync(payloadPath, 'utf8');
  state.payloadSha256 = sha256Of(text);
  let payload: { fields?: string[]; rows?: string[][]; provider?: string };
  try {
    payload = JSON.parse(text) as typeof payload;
  } catch {
    state.state = 'invalid_content';
    state.detail = 'payload not JSON';
    return state;
  }
  const fields = payload.fields ?? [];
  const rows = payload.rows ?? [];
  // availableAt MUST come from pubDate, never from statDate.
  if (!fields.includes('pubDate') || !fields.includes('statDate') || !fields.includes('code')) {
    state.state = 'invalid_schema';
    state.detail = 'missing pubDate / statDate / code';
    return state;
  }
  if (rows.length === 0) {
    state.state = 'valid_empty';
    state.detail = 'provider succeeded with zero rows';
    writeRunFacts(NORMALIZED_ROOT, RUN_ID, 'fundamentals', symbol, year, []);
    return state;
  }
  const idx = (n: string): number => fields.indexOf(n);
  const observedAt = readObservedAt(dir);
  // Field names only; units come from the versioned registry.
  // Units come from the RUN-OWNED semantic lock, never from the mutable
  // module-level registry (G1-R4-03).
  const VALUE_FIELDS: string[] = Object.keys(lockRegistry);
  const facts: Array<Record<string, unknown>> = [];
  let rowsMissingAvail = 0;
  let rowsMissingPeriod = 0;
  for (const row of rows) {
    const bare = (row[idx('code')] ?? '').split('.')[1] ?? '';
    const pubDate = optionalDate(row[idx('pubDate')]);
    const statDate = optionalDate(row[idx('statDate')]);
    // G1-R2-07: a missing publication date must NEVER become an early
    // historical visibility date, and a missing report period must NEVER
    // become a placeholder period. The row is rejected outright.
    if (pubDate === null) { rowsMissingAvail += 1; continue; }
    if (statDate === null) { rowsMissingPeriod += 1; continue; }
    for (const name of VALUE_FIELDS) {
      if (!fields.includes(name)) continue;
      const sem = lockRegistry[name] ?? null;
      if (sem === null) continue;
      const value = optionalNumber(row[idx(name)]);
      facts.push({
        id: sha256Of(`fundamentals|${bare}|${name}|${statDate}|r0|${state.payloadSha256}`),
        symbol: bare,
        fieldName: name,
        valueText: value === null ? null : String(value),
        // Units come from the versioned registry, never from this script.
        unit: sem.canonicalUnit,
        unitVerified: sem.verified,
        // v2 replaced the single unitEvidenceRef string with hash-pinned
        // evidenceRefs; carry the count and the pinned bundle hash instead of
        // writing undefined into every fact.
        unitEvidenceRefCount: sem.evidenceRefs.length,
        evidenceBundleHash: sem.evidenceBundleHash,
        usableForCoverageNumerator: sem.usableForCoverageNumerator,
        usableForStrategyFilter: sem.usableForStrategyFilter,
        reportPeriod: statDate,
        announcementDate: pubDate,
        availableAt: pubDate,
        availableAtSourceField: 'pubDate',
        reportPeriodSourceField: 'statDate',
        fieldSemanticsRegistry: lockRegistryVersion,
        fieldSemanticsContentHash: lockSemanticHash,
        revisionId: 'r0',
        observedAt,
        provider: payload.provider ?? 'baostock',
        sourceRefs: [relativeRepo(payloadPath)],
        payloadHash: state.payloadSha256,
        chunkKey: `fundamentals/${symbol}/${year}`,
      });
    }
  }
  state.sourceRows = rows.length;
  state.facts = facts.length;
  if (rowsMissingAvail > 0 || rowsMissingPeriod > 0) {
    // Invalid rows exist: publish NO facts so consumers can never see a
    // placeholder-visibility or placeholder-period row.
    state.state = 'invalid_content';
    state.detail = `rowsMissingAvail=${rowsMissingAvail} rowsMissingPeriod=${rowsMissingPeriod}`;
    state.facts = 0;
    writeRunFacts(NORMALIZED_ROOT, RUN_ID, 'fundamentals', symbol, year, []);
    return state;
  }
  if (facts.length === 0) {
    state.state = 'invalid_content';
    state.detail = 'no facts produced';
    writeRunFacts(NORMALIZED_ROOT, RUN_ID, 'fundamentals', symbol, year, []);
    return state;
  }
  state.state = 'valid';
  writeRunFacts(NORMALIZED_ROOT, RUN_ID, 'fundamentals', symbol, year, facts);
  return state;
}

function normalizeCorporateActions(symbol: string, year: string): ChunkState {
  const dir = join(SNAPSHOT_ROOT, 'corporate_actions/cs300/baostock_query_dividend_data', symbol, year);
  const payloadPath = join(dir, 'payload.json');
  const state: ChunkState = {
    state: 'missing', detail: 'payload absent', sourceRows: 0, facts: 0, payloadSha256: '', rejectedDuplicates: 0,
  };
  if (!existsSync(payloadPath)) return state;
  const text = readFileSync(payloadPath, 'utf8');
  state.payloadSha256 = sha256Of(text);
  let payload: { fields?: string[]; rows?: string[][]; provider?: string };
  try {
    payload = JSON.parse(text) as typeof payload;
  } catch {
    state.state = 'invalid_content';
    state.detail = 'payload not JSON';
    return state;
  }
  const fields = payload.fields ?? [];
  const rows = payload.rows ?? [];
  if (!fields.includes('code') || !fields.includes(CORP_ACTION_ANNOUNCEMENT_FIELD)) {
    state.state = 'invalid_schema';
    state.detail = 'missing code / dividPlanAnnounceDate';
    return state;
  }
  if (rows.length === 0) {
    state.state = 'valid_empty';
    state.detail = 'provider succeeded with zero rows; no zero-dividend fact invented';
    writeRunFacts(NORMALIZED_ROOT, RUN_ID, 'corporate_actions', symbol, year, []);
    return state;
  }
  const idx = (n: string): number => fields.indexOf(n);
  const observedAt = readObservedAt(dir);
  // Group provider rows into economic events by their DATE identity.
  // A provider may split one event across rows and populate the
  // structured amount on only one of them; amounts are ATTRIBUTES of an
  // event, never part of its identity.
  interface GroupedEvent { rows: string[][]; firstRowIndex: number }
  const byEvent = new Map<string, GroupedEvent>();
  const rowOrder: Array<{ key: string; index: number }> = [];
  for (let r = 0; r < rows.length; r++) {
    const row = rows[r]!;
    const bare = (row[idx('code')] ?? '').split('.')[1] ?? '';
    const key = corporateActionEventKey({
      symbol: bare,
      announcementDate: optionalDate(row[idx(CORP_ACTION_ANNOUNCEMENT_FIELD)]),
      agmDate: optionalDate(row[idx(CORP_ACTION_AGM_FIELD)]),
      planDate: optionalDate(row[idx('dividPlanDate')]),
      recordDate: optionalDate(row[idx(CORP_ACTION_RECORD_FIELD)]),
      exDate: optionalDate(row[idx(CORP_ACTION_EX_FIELD)]),
      payoutDate: optionalDate(row[idx(CORP_ACTION_PAY_FIELD)]),
      stockMarketDate: optionalDate(row[idx(CORP_ACTION_STOCK_MARKET_FIELD)]),
    });
    const existing = byEvent.get(key);
    if (existing) existing.rows.push(row);
    else {
      byEvent.set(key, { rows: [row], firstRowIndex: r });
      rowOrder.push({ key, index: r });
    }
  }

  const facts: Array<Record<string, unknown>> = [];
  const seenIdentities = new Set<string>();
  let dupes = 0;

  for (const entry of rowOrder.sort((a, b) => a.index - b.index)) {
    const grouped = byEvent.get(entry.key)!;
    const first = grouped.rows[0]!;

    // Merge structured amounts across the provider's rows for this event.
    let gross: number | null = null;
    let bonusFromProfit: number | null = null;
    let bonusFromReserve: number | null = null;
    for (const r of grouped.rows) {
      const c = optionalNumber(r[idx(CORP_ACTION_CASH_BEFORE_TAX_FIELD)]);
      const b1 = optionalNumber(r[idx(CORP_ACTION_STOCK_FIELD)]);
      const b2 = optionalNumber(r[idx(CORP_ACTION_RESERVE_TO_STOCK_FIELD)]);
      if (c !== null) gross = gross === null ? c : Math.max(gross, c);
      if (b1 !== null) bonusFromProfit = bonusFromProfit === null ? b1 : Math.max(bonusFromProfit, b1);
      if (b2 !== null) bonusFromReserve = bonusFromReserve === null ? b2 : Math.max(bonusFromReserve, b2);
    }

    const bare = (first[idx('code')] ?? '').split('.')[1] ?? '';
    const announcementDate = optionalDate(first[idx(CORP_ACTION_ANNOUNCEMENT_FIELD)]);
    const recordDate = optionalDate(first[idx(CORP_ACTION_RECORD_FIELD)]);
    const exDate = optionalDate(first[idx(CORP_ACTION_EX_FIELD)]);
    const payoutDate = optionalDate(first[idx(CORP_ACTION_PAY_FIELD)]);
    const stockMarketDate = optionalDate(first[idx(CORP_ACTION_STOCK_MARKET_FIELD)]);
    const bonus = (bonusFromProfit ?? 0) + (bonusFromReserve ?? 0);
    const isCash = gross !== null && gross > 0;
    const isShareCredit = bonus > 0;

    const identity = corporateActionIdentity({
      symbol: bare,
      announcementDate, recordDate, exDate, payoutDate,
      grossCashPerShare: gross, bonusSharesPerShare: bonus,
    });
    if (seenIdentities.has(identity)) { dupes += 1; continue; }
    seenIdentities.add(identity);

    // G1-R2-08: closure is action-type aware.
    //  - cash dividend : needs record + ex + pay (cash arrives on pay)
    //  - share credit  : needs record + ex only; a reserve-to-share
    //                   transfer pays no cash, so no payout date exists.
    const payable = isCash
      ? (recordDate !== null && exDate !== null && payoutDate !== null)
      : (isShareCredit && recordDate !== null && exDate !== null);
    const missingLedger: string[] = [];
    if (recordDate === null) missingLedger.push('recordDate');
    if (exDate === null) missingLedger.push('exDate');
    if (isCash && payoutDate === null) missingLedger.push('payoutDate');
    if (!isCash && !isShareCredit) missingLedger.push('actionTypeUndetermined');

    facts.push({
      id: sha256Of(`corporate_actions|${bare}|${identity}|${state.payloadSha256}`),
      symbol: bare,
      actionIdentity: identity,
      announcementDate,
      recordDate,
      exDate,
      payoutDate,
      agmDate: optionalDate(first[idx(CORP_ACTION_AGM_FIELD)]),
      stockMarketDate,
      actionType: isCash ? 'cash_dividend' : (isShareCredit ? 'share_credit' : 'other_distribution'),
      grossCashPerShare: gross,
      netCashPerShare: null,                    // conditional prose column; never guessed
      bonusSharesPerShare: bonusFromProfit,     // 送股 (profit reserve)
      reserveToStockPerShare: bonusFromReserve, // 转增 (capital reserve)
      shareCreditPerShare: bonus,
      currency: 'CNY',
      visibleForSignal: announcementDate !== null,
      payableInLedger: payable,
      verificationStatus: payable ? 'verified' : 'fail_closed',
      failClosedReason: missingLedger.length > 0 ? `missing ledger date(s): ${missingLedger.join(',')}` : null,
      closureRule: isCash
        ? 'cash_dividend requires recordDate + exDate + payoutDate'
        : 'share_credit requires recordDate + exDate; no payout date exists for a non-cash distribution',
      sourceRowCount: grouped.rows.length,
      observedAt,
      provider: payload.provider ?? 'baostock',
      sourceRefs: [relativeRepo(payloadPath)],
      payloadHash: state.payloadSha256,
      chunkKey: `corporate_actions/${symbol}/${year}`,
      rowIndexInChunk: entry.index,
    });
  }
  state.sourceRows = rows.length;
  state.facts = facts.length;
  state.rejectedDuplicates = dupes;
  if (dupes > 0) {
    state.state = 'invalid_content';
    state.detail = `${dupes} duplicate action identity/identities rejected`;
  } else {
    state.state = 'valid';
  }
  writeRunFacts(NORMALIZED_ROOT, RUN_ID, 'corporate_actions', symbol, year, facts);
  return state;
}

function readObservedAt(dir: string): string {
  const metaPath = join(dir, 'metadata.json');
  if (existsSync(metaPath)) {
    try {
      const m = JSON.parse(readFileSync(metaPath, 'utf8')) as { fetchedAt?: string };
      if (typeof m.fetchedAt === 'string') return m.fetchedAt;
    } catch { /* fall through */ }
  }
  return new Date().toISOString();
}

/**
 * Stable, machine-independent source reference for a raw payload.
 *
 * The path is always expressed RELATIVE TO THE SNAPSHOT ROOT, prefixed with
 * the logical root name. It never falls back to an absolute path: an
 * absolute path would make `datasetHash` depend on WHERE the snapshot tree
 * happens to live, so the same captured data would hash differently after a
 * copy into a temp directory, and two runs of the same data would produce
 * different dataset hashes.
 */
function relativeRepo(abs: string): string {
  return `snapshots/${relative(SNAPSHOT_ROOT, abs).split(/[\\/]/).join('/')}`;
}

// ---------------------------------------------------------------------------

function main(): number {
  if (!RUN_ID) {
    process.stderr.write('--run-id is required\n');
    return 1;
  }
  assertRunIdShape(RUN_ID);
  if (!SEMANTIC_LOCK_PATH) {
    process.stderr.write(
      'REFUSED: --semantic-lock is required. Normalization must read field units from the\n' +
      'run-owned semantic lock, never from a mutable global registry.\n',
    );
    return 2;
  }
  const lock = loadSemanticLock(SEMANTIC_LOCK_PATH);
  lockRegistry = lock.registry as typeof lockRegistry;
  lockRegistryVersion = 'dlv3-field-semantics.v3';
  lockSemanticHash = lock.semanticContentHash;
  if (lock.runId !== RUN_ID) {
    process.stderr.write(`REFUSED: semantic lock runId ${lock.runId} does not match --run-id ${RUN_ID}\n`);
    return 2;
  }
  const symbols = readSampleSymbols();
  process.stdout.write(`DLV3 run-scoped normalizer\n`);
  process.stdout.write(`  runId=${RUN_ID}\n`);
  process.stdout.write(`  symbols=${symbols.length} priceYears=${PRICE_YEARS.join(',')} pitYears=${PIT_YEARS.join(',')}\n`);
  process.stdout.write(`  normalizedRoot=${NORMALIZED_ROOT}\n`);

  const domains: Record<string, { domain: CorpusDomain; partitions: CorpusPartition[]; rowCount: number }> = {};
  for (const d of CORPUS_DOMAINS) domains[d] = { domain: d, partitions: [], rowCount: 0 };
  const stateCounts: Record<string, Record<string, number>> = {};

  let failures = 0;
  for (const domain of CORPUS_DOMAINS) {
    stateCounts[domain] = {};
    for (const s of PARTITION_STATES) stateCounts[domain]![s] = 0;
  }

  for (const symbol of symbols) {
    for (const domain of CORPUS_DOMAINS) {
      const years = YEARS_FOR[domain];
      for (const year of years) {
        const factsAbs = join(
          NORMALIZED_ROOT, 'runs', RUN_ID, domain, symbol, year, 'facts.json',
        );
        const st =
          domain === 'security_daily_state' ? normalizeDailyState(symbol, year)
          : domain === 'fundamentals' ? normalizeFundamentals(symbol, year)
          : normalizeCorporateActions(symbol, year);

        stateCounts[domain]![st.state] = (stateCounts[domain]![st.state] ?? 0) + 1;

        if (!existsSync(factsAbs)) {
          // A partition the run expected but could not produce is a real
          // failure: it must stay visible rather than vanish from the
          // denominator.
          failures += 1;
          process.stderr.write(
            `  FAIL ${domain} ${symbol} ${year}: ${st.state} ${st.detail ?? ''}\n`,
          );
          continue;
        }
        // factsPath is run-root-relative so an isolated copy of this run
        // reads its own facts (never the shared tree).
        domains[domain]!.partitions.push({
          domain,
          symbol,
          year,
          factsPath: `${domain}/${symbol}/${year}/facts.json`,
          factsSha256: sha256Of(readFileSync(factsAbs, 'utf8')),
          rowCount: st.facts,
          // G1-R2-07: the manifest carries the partition's own state and
          // quality. A consumer can therefore tell a healthy partition
          // from a quarantined one WITHOUT re-deriving it, and refuses
          // anything that is not valid/valid_empty.
          partitionState: st.state,
          quality: st.facts === 0 ? 'empty'
            : st.facts < st.sourceRows ? 'partial'
            : 'complete',
        });
        domains[domain]!.rowCount += st.facts;
      }
    }
  }

  const manifest = {
    schemaVersion: 'dividend-low-vol-stock-v3.run-corpus-manifest.v1' as const,
    runId: RUN_ID,
    protocolHash: PROTOCOL_HASH,
    generatedAt: new Date().toISOString(),
    domains: Object.fromEntries(
      CORPUS_DOMAINS.map((d) => [d, {
        domain: d,
        partitionCount: domains[d]!.partitions.length,
        rowCount: domains[d]!.rowCount,
        stateCounts: stateCounts[d]!,
        partitions: domains[d]!.partitions.sort((a, b) =>
          `${a.symbol}${a.year}` < `${b.symbol}${b.year}` ? -1 : 1),
      }]),
    ),
    totals: {
      partitionCount: CORPUS_DOMAINS.reduce((a, d) => a + domains[d]!.partitions.length, 0),
      rowCount: CORPUS_DOMAINS.reduce((a, d) => a + domains[d]!.rowCount, 0),
    },
  };
  writeCorpusManifest(NORMALIZED_ROOT, manifest);

  process.stdout.write('');
  for (const d of CORPUS_DOMAINS) {
    process.stdout.write(`  ${d}: partitions=${domains[d]!.partitions.length} rows=${domains[d]!.rowCount} states=${JSON.stringify(stateCounts[d])}\n`);
  }
  process.stdout.write(`  manifest totals: partitions=${manifest.totals.partitionCount} rows=${manifest.totals.rowCount}\n`);
  process.stdout.write(`  trade-state mapping: tradestatus=1 -> suspended=false, tradestatus=0 -> suspended=true\n`);
  if (failures > 0) {
    process.stdout.write(`FAIL: ${failures} partition(s) produced no facts file\n`);
    return 1;
  }
  process.stdout.write('PASS: run-scoped normalization complete\n');
  return 0;
}

process.exit(main());
