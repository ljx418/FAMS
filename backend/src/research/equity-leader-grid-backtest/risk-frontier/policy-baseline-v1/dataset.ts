/** B-phase source decoder. It grants neither action qualification nor execution authority. */
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';

export interface MarketArtifactPins {
  compressedSha256: string;
  indexSha256: string;
  logicalCellSha256: string;
}
export interface PreparedMarketSeries {
  readonly openFen: readonly (number | null)[];
  readonly highFen: readonly (number | null)[];
  readonly lowFen: readonly (number | null)[];
  readonly closeFen: readonly (number | null)[];
  readonly volume: readonly (number | null)[];
  readonly isSt: readonly (boolean | null)[];
  readonly stLabel: readonly (string | null)[];
  readonly tradingStatus: readonly ('TRADABLE' | 'SUSPENDED' | null)[];
  readonly allowedActions: readonly (readonly ('buy' | 'sell')[] | null)[];
}
type Axis = 'raw_daily_bars' | 'st_risk_warning' | 'suspension_resume';
interface Section { name: string; type: string; offset: number; bytes: number; length: number }
interface Source { name: string; sha256: string; bytes: number; sourceRows: number; selectedRows: number }
interface Index {
  codec: string; byteorder: string; dates: string[]; symbols: string[];
  axes: Axis[]; kinds: string[]; grades: string[]; unknownReasons: (string | null)[];
  statusPayloads: unknown[]; sections: Section[]; sourceChunks: number[][]; sources: Source[];
}
export interface PreparedMarket {
  readonly kind: 'PREPARED_SOURCE_MARKET_ONLY';
  readonly economicDataReady: false;
  readonly executionAuthorized: false;
  readonly historicalPITQualified: false;
  readonly dates: readonly string[];
  readonly symbols: readonly string[];
  readonly series: ReadonlyMap<string, PreparedMarketSeries>;
  readonly logicalCellSha256: string;
  readonly counts: Readonly<Record<string, number>>;
  readonly sourceAt: (axis: Axis, symbol: string, date: string) => {
    file: string; fileSha256: string; row: number; kind: string; grade: string; unknownReason: string | null;
  };
}
function requireValue(value: unknown, reason: string): asserts value { if (!value) throw new Error(reason); }
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const integer = (n: unknown): n is number => Number.isSafeInteger(n) && Number(n) >= 0;
const hash = (s: unknown): s is string => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s);
const iso = (d: unknown): d is string => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d)
  && Number.isFinite(Date.parse(d)) && new Date(d).toISOString().slice(0, 10) === d;

/** Pins come from the Root receipt, never from the candidate's own readiness fields. */
export function decodePreparedMarket(compressed: Uint8Array, indexBytes: Uint8Array, pins: MarketArtifactPins): PreparedMarket {
  requireValue(hash(pins.compressedSha256) && hash(pins.indexSha256) && hash(pins.logicalCellSha256), 'EXTERNAL_MARKET_PINS_REQUIRED');
  requireValue(compressed.byteLength <= 3 * 1024 * 1024 && indexBytes.byteLength <= 262144, 'MARKET_INPUT_SIZE_BOUND');
  const compressedBuffer = Buffer.from(compressed), indexBuffer = Buffer.from(indexBytes);
  requireValue(sha(compressedBuffer) === pins.compressedSha256 && sha(indexBuffer) === pins.indexSha256, 'MARKET_ARTIFACT_IDENTITY_MISMATCH');
  const x = JSON.parse(indexBuffer.toString('utf8')) as Index;
  requireValue(x.codec === 'LOSSLESS_COLUMNAR_GZIP_V1' && x.byteorder === 'little', 'MARKET_CODEC_UNSUPPORTED');
  requireValue(Array.isArray(x.dates) && x.dates.length === 2548 && x.dates.every(iso)
    && x.dates.every((d, i) => !i || d > x.dates[i - 1]) && x.dates[120] === '2016-10-28' && x.dates.at(-1) === '2026-10-28', 'MARKET_CALENDAR_MISMATCH');
  requireValue(Array.isArray(x.symbols) && x.symbols.length === 100 && new Set(x.symbols).size === 100
    && x.symbols.every(s => typeof s === 'string' && /^[0-9]{6}$/.test(s)), 'MARKET_UNIVERSE_MISMATCH');
  requireValue(JSON.stringify(x.axes) === JSON.stringify(['raw_daily_bars', 'st_risk_warning', 'suspension_resume'])
    && JSON.stringify(x.kinds) === JSON.stringify(['OBSERVED', 'DERIVED', 'UNKNOWN'])
    && JSON.stringify(x.grades) === JSON.stringify(['A', 'B', 'C', 'D', 'U']), 'MARKET_DICTIONARY_MISMATCH');
  requireValue(Array.isArray(x.unknownReasons) && x.unknownReasons.every(v => v === null || typeof v === 'string')
    && Array.isArray(x.statusPayloads) && x.statusPayloads[0] === null, 'MARKET_STATUS_DICTIONARY_INVALID');
  const body = gunzipSync(compressedBuffer, { maxOutputLength: 16 * 1024 * 1024 });
  const n = 100 * 2548;
  const expected: [string, string, number, number][] = [['tags', 'B', 3 * n, 1], ['reasonIds', 'H', 3 * n, 2],
    ...[0, 1, 2, 3].map(k => [`priceDelta${k}`, 'i', n, 4] as [string, string, number, number]),
    ['volume', 'Q', n, 8], ['statusPayloadIds', 'H', 2 * n, 2]];
  requireValue(Array.isArray(x.sections) && x.sections.length === expected.length, 'MARKET_SECTIONS_INVALID');
  const sections = new Map<string, Section>(); let offset = 0;
  expected.forEach(([name, type, length, width], i) => {
    const p = x.sections[i];
    requireValue(p && p.name === name && p.type === type && p.offset === offset && p.length === length && p.bytes === length * width, 'MARKET_SECTION_BOUNDS');
    offset += p.bytes; sections.set(name, p);
  });
  requireValue(offset === body.byteLength, 'MARKET_BODY_LENGTH_MISMATCH');
  const view = new DataView(body.buffer, body.byteOffset, body.byteLength);
  const read = (name: string, i: number): number => {
    const p = sections.get(name)!; requireValue(integer(i) && i < p.length, 'MARKET_CELL_BOUNDS');
    if (p.type === 'B') return view.getUint8(p.offset + i);
    if (p.type === 'H') return view.getUint16(p.offset + i * 2, true);
    if (p.type === 'i') return view.getInt32(p.offset + i * 4, true);
    const v = view.getBigUint64(p.offset + i * 8, true); requireValue(v <= BigInt(Number.MAX_SAFE_INTEGER), 'MARKET_VOLUME_UNSAFE'); return Number(v);
  };
  const mutable = new Map(x.symbols.map(s => [s, {
    openFen: Array<number | null>(2548).fill(null), highFen: Array<number | null>(2548).fill(null),
    lowFen: Array<number | null>(2548).fill(null), closeFen: Array<number | null>(2548).fill(null), volume: Array<number | null>(2548).fill(null),
    isSt: Array<boolean | null>(2548).fill(null), stLabel: Array<string | null>(2548).fill(null),
    tradingStatus: Array<'TRADABLE' | 'SUSPENDED' | null>(2548).fill(null), allowedActions: Array<readonly ('buy' | 'sell')[] | null>(2548).fill(null),
  }]));
  const payloadAt = (ordinal: number): unknown[] | null => {
    const axis = Math.floor(ordinal / n), cell = ordinal % n, s = Math.floor(cell / 2548), d = cell % 2548;
    const tag = read('tags', ordinal), kind = tag & 3, grade = tag >> 2;
    const ri = read('reasonIds', ordinal);
    requireValue(kind < 3 && grade < 5 && ri < x.unknownReasons.length, 'MARKET_CELL_TAG_INVALID');
    const series = mutable.get(x.symbols[s])!;
    if (kind === 2) {
      requireValue(Boolean(x.unknownReasons[ri]), 'MARKET_UNKNOWN_REASON_REQUIRED');
      requireValue(axis ? read('statusPayloadIds', (axis - 1) * n + cell) === 0
        : [0, 1, 2, 3].every(k => read(`priceDelta${k}`, cell) === 0) && read('volume', cell) === 0, 'MARKET_UNKNOWN_STORAGE_NOT_NULL');
      return null;
    }
    if (!axis) {
      requireValue(kind === 0, 'DERIVED_RAW_BAR_NOT_EXECUTION_INPUT');
      return [series.openFen[d], series.highFen[d], series.lowFen[d], series.closeFen[d], series.volume[d]];
    }
    const payload = x.statusPayloads[read('statusPayloadIds', (axis - 1) * n + cell)];
    requireValue(Array.isArray(payload) && payload.length === 2, 'MARKET_STATUS_PAYLOAD_INVALID');
    if (axis === 1) requireValue(typeof payload[0] === 'boolean' && (payload[1] === null || typeof payload[1] === 'string'), 'MARKET_ST_PAYLOAD_INVALID');
    else requireValue(['TRADABLE', 'SUSPENDED'].includes(payload[0]) && Array.isArray(payload[1])
      && payload[1].every((a: unknown) => a === 'buy' || a === 'sell'), 'MARKET_SUSPENSION_PAYLOAD_INVALID');
    return payload;
  };
  for (let s = 0; s < 100; s++) {
    const a = mutable.get(x.symbols[s])!; let previousClose = 0;
    for (let d = 0; d < 2548; d++) {
      const i = s * 2548 + d, kind = read('tags', i) & 3;
      if (kind === 2) { payloadAt(i); continue; }
      requireValue(kind === 0, 'DERIVED_RAW_BAR_NOT_EXECUTION_INPUT');
      const op = previousClose + read('priceDelta0', i), hi = op + read('priceDelta1', i), lo = op + read('priceDelta2', i), cl = op + read('priceDelta3', i);
      requireValue(0 < lo && lo <= op && op <= hi && lo <= cl && cl <= hi, 'MARKET_RAW_PRICE_INVALID');
      a.openFen[d] = op; a.highFen[d] = hi; a.lowFen[d] = lo; a.closeFen[d] = cl; a.volume[d] = read('volume', i); previousClose = cl;
    }
  }
  requireValue(Array.isArray(x.sources) && x.sources.length === 21 && x.sources.every(p => p && hash(p.sha256)
    && /^shard-[0-9]{5}\.jsonl$/.test(p.name) && integer(p.sourceRows) && p.sourceRows > 0 && p.sourceRows <= 0xffffffff), 'MARKET_SOURCE_INDEX_INVALID');
  const shard = new Uint16Array(3 * n), row = new Uint32Array(3 * n), seen = new Uint8Array(3 * n);
  const digest = createHash('sha256'), counts: Record<string, number> = {};
  requireValue(Array.isArray(x.sourceChunks) && x.sourceChunks.length <= 1000, 'MARKET_SOURCE_CHUNKS_INVALID');
  for (const chunk of x.sourceChunks) {
    requireValue(Array.isArray(chunk) && chunk.length === 4 && chunk.every(integer), 'MARKET_SOURCE_CHUNK_INVALID');
    const [start, length, source, firstRow] = chunk;
    requireValue(length > 0 && start + length <= 3 * n && source < x.sources.length && firstRow > 0
      && firstRow + length - 1 <= x.sources[source].sourceRows, 'MARKET_SOURCE_CHUNK_BOUNDS');
    for (let k = 0; k < length; k++) {
      const i = start + k; requireValue(!seen[i], 'MARKET_DUPLICATE_SOURCE_CELL'); seen[i] = 1; shard[i] = source; row[i] = firstRow + k;
      const axis = Math.floor(i / n), cell = i % n, s = Math.floor(cell / 2548), d = cell % 2548, tag = read('tags', i), kind = tag & 3, grade = tag >> 2;
      const payload = payloadAt(i), reason = x.unknownReasons[read('reasonIds', i)], a = mutable.get(x.symbols[s])!;
      if (payload && axis === 1) { a.isSt[d] = payload[0] as boolean; a.stLabel[d] = payload[1] as string | null; }
      if (payload && axis === 2) { a.tradingStatus[d] = payload[0] as 'TRADABLE' | 'SUSPENDED'; a.allowedActions[d] = Object.freeze([...(payload[1] as ('buy' | 'sell')[])]); }
      digest.update(JSON.stringify([s, d, axis, kind, grade, payload, source, firstRow + k, reason]) + '\n');
      const key = `${x.axes[axis]}:${x.kinds[kind]}`; counts[key] = (counts[key] ?? 0) + 1;
    }
  }
  requireValue(seen.every(v => v === 1), 'MARKET_MISSING_SOURCE_CELLS');
  const logicalCellSha256 = digest.digest('hex'); requireValue(logicalCellSha256 === pins.logicalCellSha256, 'MARKET_LOGICAL_CELL_IDENTITY_MISMATCH');
  for (const a of mutable.values()) { for (const v of Object.values(a)) Object.freeze(v); Object.freeze(a); }
  // A readonly TypeScript annotation alone would still expose Map.set/delete to JS callers.
  const series: ReadonlyMap<string, PreparedMarketSeries> = Object.freeze({
    get size() { return mutable.size; },
    get: (key: string) => mutable.get(key), has: (key: string) => mutable.has(key),
    keys: () => mutable.keys(), values: () => mutable.values(), entries: () => mutable.entries(),
    [Symbol.iterator]: () => mutable.entries(),
    forEach(callback: (value: PreparedMarketSeries, key: string, map: ReadonlyMap<string, PreparedMarketSeries>) => void, thisArg?: unknown) {
      mutable.forEach((value, key) => callback.call(thisArg, value, key, series));
    },
  });
  return Object.freeze({ kind: 'PREPARED_SOURCE_MARKET_ONLY', economicDataReady: false, executionAuthorized: false, historicalPITQualified: false,
    dates: Object.freeze([...x.dates]), symbols: Object.freeze([...x.symbols]), series, logicalCellSha256, counts: Object.freeze(counts),
    sourceAt(axis: Axis, symbol: string, date: string) {
      const ai = x.axes.indexOf(axis), si = x.symbols.indexOf(symbol), di = x.dates.indexOf(date);
      requireValue(ai >= 0 && si >= 0 && di >= 0, 'MARKET_PROVENANCE_KEY_UNKNOWN');
      const i = ai * n + si * 2548 + di, tag = read('tags', i), p = x.sources[shard[i]];
      return { file: p.name, fileSha256: p.sha256, row: row[i], kind: x.kinds[tag & 3], grade: x.grades[tag >> 2], unknownReason: x.unknownReasons[read('reasonIds', i)] };
    } });
}
