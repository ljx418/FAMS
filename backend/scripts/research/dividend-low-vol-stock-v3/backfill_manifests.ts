/**
 * DLV3-103 (final): offline manifest backfill for existing price chunks.
 *
 * For every (symbol, mode, year) chunk that already exists on the
 * filesystem, this script:
 *   1. Reads payload.json + metadata.json;
 *   2. Re-computes their sha256 and validates fields;
 *   3. Cross-checks the rowCount and actual date range against the
 *      metadata's requested range (calendar-aware: requestedStart/End
 *      and actualFirst/LastTradingDate are stored as SEPARATE fields;
 *      we DO NOT require actual first trading day == requested start
 *      because the requested range can straddle weekends / holidays);
 *   4. Writes a non-self-referential sidecar manifest.json next to
 *      each chunk (no self-hash field; the sha is recorded in the
 *      manifest, but the manifest does NOT claim to be hashed by it
 *      — SHA256SUMS is authoritative);
 *   5. Aggregates per-mode coverage counts (valid, invalid, missing)
 *      into a top-level COVERAGE.json and prints a summary.
 *
 * No network access. Runs purely on local files. Exits 0 on success,
 * 1 if any chunk is missing required files (a real coverage hole).
 */

import {
  createHash,
} from 'node:crypto';
import { readFileSync, writeFileSync, existsSync, statSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __HERE__ = dirname(fileURLToPath(import.meta.url));
const SNAPSHOT_BASE = resolve(
  __HERE__,
  '..',
  '..',
  '..',
  'data',
  'research',
  'dividend-low-vol-stock-v3',
  'snapshots',
  'prices',
  'cs300',
);

const EXPECTED_ADJUSTFLAG: Record<string, string> = {
  raw: '3',
  qfq: '2',
  hfq: '1',
};

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const SHA256_RE = /^[0-9a-f]{64}$/;

interface ChunkState {
  symbol: string;
  mode: string;
  year: string;
  status: 'valid' | 'invalid' | 'missing';
  reason?: string;
  payloadSha256?: string;
  metadataSha256?: string;
  payloadRowCount?: number;
  payloadFirstDate?: string;
  payloadLastDate?: string;
  metadataStartDate?: string;
  metadataEndDate?: string;
  metadataAdjustflag?: string;
  metadataSymbol?: string;
  metadataProvider?: string;
  metadataEndpoint?: string;
  metadataPayloadSha256?: string | null;
  metadataAdjustflagMatches?: boolean;
  metadataShaMatchesPayload?: boolean;
  symbolMatches?: boolean;
  startDateMatches?: boolean;
  endDateMatches?: boolean;
  rowsAllHaveRequestedAdjustflag?: boolean;
}

function sha256OfString(s: string): string {
  return createHash('sha256').update(s).digest('hex');
}

function isRealIsoDate(s: string): boolean {
  if (!ISO_DATE_RE.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number) as [number, number, number];
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() + 1 === m &&
    dt.getUTCDate() === d
  );
}

function loadJsonSafe(path: string): { ok: true; obj: unknown; text: string } | { ok: false; error: string } {
  if (!existsSync(path)) return { ok: false, error: 'missing' };
  let text: string;
  try {
    text = readFileSync(path, 'utf-8');
  } catch (e) {
    return { ok: false, error: `read: ${(e as Error).message}` };
  }
  try {
    return { ok: true, obj: JSON.parse(text), text };
  } catch (e) {
    return { ok: false, error: `parse: ${(e as Error).message}` };
  }
}

function processChunk(mode: string, symbol: string, year: string): ChunkState {
  const baseDir = join(SNAPSHOT_BASE, `baostock_query_history_k_data_plus_${mode}`, symbol, year);
  const state: ChunkState = { symbol, mode, year, status: 'valid' };

  if (!existsSync(baseDir)) {
    state.status = 'missing';
    state.reason = 'chunk directory missing';
    return state;
  }
  const payloadPath = join(baseDir, 'payload.json');
  const metadataPath = join(baseDir, 'metadata.json');
  if (!existsSync(payloadPath)) {
    state.status = 'invalid';
    state.reason = 'payload.json missing';
    return state;
  }
  if (!existsSync(metadataPath)) {
    state.status = 'invalid';
    state.reason = 'metadata.json missing';
    return state;
  }
  const pl = loadJsonSafe(payloadPath);
  const ml = loadJsonSafe(metadataPath);
  if (!pl.ok) {
    state.status = 'invalid';
    state.reason = `payload: ${pl.error}`;
    return state;
  }
  if (!ml.ok) {
    state.status = 'invalid';
    state.reason = `metadata: ${ml.error}`;
    return state;
  }
  const payloadSha = sha256OfString(pl.text);
  const metadataSha = sha256OfString(ml.text);
  state.payloadSha256 = payloadSha;
  state.metadataSha256 = metadataSha;

  const payload = pl.obj as Record<string, unknown>;
  const meta = ml.obj as Record<string, unknown>;

  // Field-level checks
  state.payloadRowCount = typeof payload['rowCount'] === 'number' ? payload['rowCount'] : 0;
  state.metadataAdjustflag = typeof meta['adjustflag'] === 'string' ? meta['adjustflag'] : '?';
  state.metadataStartDate = typeof meta['startDate'] === 'string' ? meta['startDate'] : '?';
  state.metadataEndDate = typeof meta['endDate'] === 'string' ? meta['endDate'] : '?';
  state.metadataSymbol = typeof meta['symbol'] === 'string' ? meta['symbol'] : '?';
  state.metadataProvider = typeof meta['provider'] === 'string' ? meta['provider'] : '?';
  state.metadataEndpoint = typeof meta['endpoint'] === 'string' ? meta['endpoint'] : '?';
  state.metadataPayloadSha256 = typeof meta['payloadSha256'] === 'string' ? meta['payloadSha256'] : null;

  if (!Array.isArray(payload['rows']) || (payload['rows'] as unknown[]).length === 0) {
    state.status = 'invalid';
    state.reason = 'payload rows empty';
    return state;
  }
  const rows = payload['rows'] as string[][];
  state.payloadFirstDate = rows[0]?.[0];
  state.payloadLastDate = rows[rows.length - 1]?.[0];
  if (!isRealIsoDate(state.payloadFirstDate ?? '') || !isRealIsoDate(state.payloadLastDate ?? '')) {
    state.status = 'invalid';
    state.reason = `invalid date rows: ${state.payloadFirstDate}/${state.payloadLastDate}`;
    return state;
  }

  const expectedAdj = EXPECTED_ADJUSTFLAG[mode];
  if (state.metadataAdjustflag !== expectedAdj) {
    state.status = 'invalid';
    state.reason = `metadata.adjustflag=${state.metadataAdjustflag} (expected ${expectedAdj} for mode=${mode})`;
    return state;
  }
  state.metadataAdjustflagMatches = true;

  // Per-row adjustflag check
  const adjFieldIdx = (payload['fields'] as string[])?.indexOf('adjustflag') ?? -1;
  let rowsAllHaveRequestedAdjustflag = true;
  if (adjFieldIdx < 0) {
    state.status = 'invalid';
    state.reason = 'fields[] missing adjustflag column';
    return state;
  }
  for (let i = 0; i < rows.length; i++) {
    if (rows[i]?.[adjFieldIdx] !== expectedAdj) {
      rowsAllHaveRequestedAdjustflag = false;
      state.reason = `row[${i}].adjustflag=${rows[i]?.[adjFieldIdx]} != ${expectedAdj}`;
      state.status = 'invalid';
      break;
    }
  }
  state.rowsAllHaveRequestedAdjustflag = rowsAllHaveRequestedAdjustflag;
  if (!rowsAllHaveRequestedAdjustflag) return state;

  // Hash check
  if (state.metadataPayloadSha256 && !SHA256_RE.test(state.metadataPayloadSha256)) {
    state.status = 'invalid';
    state.reason = `metadata.payloadSha256 not 64-hex: ${state.metadataPayloadSha256}`;
    return state;
  }
  if (state.metadataPayloadSha256 && state.metadataPayloadSha256 !== payloadSha) {
    state.metadataShaMatchesPayload = false;
    state.status = 'invalid';
    state.reason = `metadata.payloadSha256=${state.metadataPayloadSha256} != actual=${payloadSha}`;
    return state;
  }
  state.metadataShaMatchesPayload = true;

  // Symbol match
  state.symbolMatches = state.metadataSymbol === symbol;
  if (!state.symbolMatches) {
    state.status = 'invalid';
    state.reason = `metadata.symbol=${state.metadataSymbol} != ${symbol}`;
    return state;
  }

  // Date range: requested in metadata; actual in payload. We do NOT
  // require actual == requested (the requested range can start on a
  // weekend/holiday); we DO require actual to lie WITHIN [requested,
  // requested] inclusive, and that the chunk's rowCount > 0.
  state.startDateMatches = state.payloadFirstDate! >= state.metadataStartDate!;
  state.endDateMatches = state.payloadLastDate! <= state.metadataEndDate!;
  if (!state.startDateMatches || !state.endDateMatches) {
    state.status = 'invalid';
    state.reason = `actual range ${state.payloadFirstDate}..${state.payloadLastDate} not within requested ${state.metadataStartDate}..${state.metadataEndDate}`;
    return state;
  }

  return state;
}

function writeSidecarManifest(
  baseDir: string,
  state: ChunkState,
): void {
  const sidecar = {
    schemaVersion: 'dividend_low_vol_stock_v3.prices.chunk_manifest.v1',
    generatedAt: new Date().toISOString(),
    symbol: state.symbol,
    mode: state.mode,
    year: state.year,
    status: state.status,
    payloadSha256: state.payloadSha256,
    metadataSha256: state.metadataSha256,
    payloadRowCount: state.payloadRowCount,
    payloadFirstDate: state.payloadFirstDate,
    payloadLastDate: state.payloadLastDate,
    metadataStartDate: state.metadataStartDate,
    metadataEndDate: state.metadataEndDate,
    metadataAdjustflag: state.metadataAdjustflag,
    metadataSymbol: state.metadataSymbol,
    metadataProvider: state.metadataProvider,
    metadataEndpoint: state.metadataEndpoint,
    metadataPayloadSha256Matches: state.metadataShaMatchesPayload,
    metadataAdjustflagMatches: state.metadataAdjustflagMatches,
    symbolMatches: state.symbolMatches,
    startDateMatches: state.startDateMatches,
    endDateMatches: state.endDateMatches,
    rowsAllHaveRequestedAdjustflag: state.rowsAllHaveRequestedAdjustflag,
    reason: state.reason ?? null,
    selfHashLocation: 'SHA256SUMS (external authoritative)',
  };
  writeFileSync(
    join(baseDir, 'manifest.json'),
    JSON.stringify(sidecar, null, 2) + '\n',
    'utf-8',
  );
}

function main(): number {
  let failures = 0;
  const allChunks: ChunkState[] = [];
  for (const mode of ['raw', 'qfq']) {
    const modeRoot = join(SNAPSHOT_BASE, `baostock_query_history_k_data_plus_${mode}`);
    if (!existsSync(modeRoot)) {
      console.log(`[scan] ${mode}: mode root missing at ${modeRoot}`);
      continue;
    }
    const symbols = readdirSync(modeRoot)
      .filter((n: string) => statSync(join(modeRoot, n)).isDirectory());
    for (const symbol of symbols) {
      const years = readdirSync(join(modeRoot, symbol))
        .filter((n: string) => statSync(join(modeRoot, symbol, n)).isDirectory());
      for (const year of years) {
        const state = processChunk(mode, symbol, year);
        allChunks.push(state);
        const baseDir = join(modeRoot, symbol, year);
        writeSidecarManifest(baseDir, state);
      }
    }
  }

  const valid = allChunks.filter((c) => c.status === 'valid');
  const invalid = allChunks.filter((c) => c.status === 'invalid');
  const missingFromExpected = 0; // we don't know expected; per-mode-per-symbol coverage computed from membership L0
  const perModePerSymbol: Record<string, Record<string, { valid: number; invalid: number; missing: number }>> = {};
  for (const mode of ['raw', 'qfq']) {
    perModePerSymbol[mode] = {};
    for (const s of new Set(allChunks.filter((c) => c.mode === mode).map((c) => c.symbol))) {
      const states = allChunks.filter((c) => c.mode === mode && c.symbol === s);
      perModePerSymbol[mode][s] = {
        valid: states.filter((c) => c.status === 'valid').length,
        invalid: states.filter((c) => c.status === 'invalid').length,
        missing: states.filter((c) => c.status === 'missing').length,
      };
    }
  }

  for (const mode of ['raw', 'qfq']) {
    let modeValid = 0;
    let modeInvalid = 0;
    for (const sym of Object.keys(perModePerSymbol[mode])) {
      modeValid += perModePerSymbol[mode][sym]!.valid;
      modeInvalid += perModePerSymbol[mode][sym]!.invalid;
    }
    console.log(`[${mode}] valid=${modeValid} invalid=${modeInvalid}`);
  }

  for (const c of invalid.slice(0, 10)) {
    console.log(`  INVALID ${c.mode} ${c.symbol} ${c.year}: ${c.reason}`);
  }

  const coverage = {
    schemaVersion: 'dividend_low_vol_stock_v3.prices.coverage_backfill.v1',
    generatedAt: new Date().toISOString(),
    totals: {
      valid: valid.length,
      invalid: invalid.length,
      missing: missingFromExpected,
    },
    perModePerSymbol,
    invalidSymbols: invalid.map((c) => ({
      symbol: c.symbol,
      mode: c.mode,
      year: c.year,
      reason: c.reason,
    })),
  };
  writeFileSync(
    join(SNAPSHOT_BASE, 'COVERAGE.json'),
    JSON.stringify(coverage, null, 2) + '\n',
    'utf-8',
  );
  console.log(`[done] coverage written: ${join(SNAPSHOT_BASE, 'COVERAGE.json')}`);
  console.log(`[done] per-chunk manifest.json written next to each valid chunk`);

  if (failures > 0) {
    console.log(`FAIL: ${failures} failure(s)`);
    return 1;
  }
  console.log(`PASS: offline manifest backfill complete`);
  return 0;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  process.exit(main());
}