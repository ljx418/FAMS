import { constants, closeSync, fstatSync, lstatSync, openSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';

const START = '1999-01-01', END = '2015-12-31';
const SYMBOLS = ['QQQ', 'SPY'] as const;
type Symbol = typeof SYMBOLS[number];
type Bar = { date: string; open: number; high: number; low: number; close: number; volume: number };
type Entry = { state: 'AVAILABLE_CANDIDATE'; file: string; sha256: string; bytes: number; rowCount: number;
  coverage: { start: string; end: string }; quality: { warnings: string[]; longGaps: { from: string; to: string; calendarDays: number }[] };
  provenance: { rawSHA256: string; decoderSHA256: string; sourceURL: string; capturedJobId: string; adapter: string } };
type QuarantinedEntry = { state: 'QUARANTINED'; reason: string; provenance: Entry['provenance'] };
type Manifest = { schemaVersion: string; provider: string; adjustment: string; qualification: string;
  nominalExecutionQualified: false; researchWindow: { start: string; end: string }; symbols: Record<Symbol, Entry | QuarantinedEntry> };
export class SinaDataError extends Error {
  constructor(public readonly code: string, public readonly statusCode = 503) { super(code); }
}
const hash = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const isHash = (x: unknown): x is string => typeof x === 'string' && /^[a-f0-9]{64}$/.test(x);
const sourceURLValid = (url: unknown, symbol: Symbol): boolean => url === 'https://finance.sina.com.cn/us_stock/company/hisdata/klc_kl_' + symbol + '.js'
  || url === 'https://finance.sina.com.cn/staticdata/us/' + symbol;
const dateOK = (x: unknown): x is string => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x)
  && Number.isFinite(Date.parse(x + 'T00:00:00Z')) && new Date(x + 'T00:00:00Z').toISOString().slice(0, 10) === x;
function exactKeys(value: object, keys: string[]): boolean { return Object.keys(value).sort().join(',') === keys.sort().join(','); }
function regular(file: string, max: number): Buffer {
  if (!path.isAbsolute(file)) throw new SinaDataError('SINA_ARTIFACT_PATH');
  let at = path.parse(file).root;
  for (const part of file.slice(at.length).split(path.sep)) {
    at = path.join(at, part);
    if (lstatSync(at).isSymbolicLink()) throw new SinaDataError('SINA_ARTIFACT_SYMLINK');
  }
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const st = fstatSync(fd);
    if (!st.isFile() || st.size > max) throw new SinaDataError('SINA_ARTIFACT_SIZE');
    const raw = readFileSync(fd);
    if (raw.length !== st.size || raw.length > max) throw new SinaDataError('SINA_ARTIFACT_SIZE');
    return raw;
  } finally { closeSync(fd); }
}
function bars(raw: Buffer): Bar[] {
  const rows = JSON.parse(raw.toString('utf8')) as Bar[];
  if (!Array.isArray(rows) || rows.length < 1 || rows.length > 20000) throw new SinaDataError('SINA_BAR_COUNT');
  let previous = '';
  for (const r of rows) {
    if (!r || !exactKeys(r, ['date','open','high','low','close','volume']) || !dateOK(r.date)
        || r.date < START || r.date > END || r.date <= previous) throw new SinaDataError('SINA_BAR_SCHEMA_DATE');
    if (['open','high','low','close','volume'].some(k => typeof r[k as keyof Bar] !== 'number' || !Number.isFinite(r[k as keyof Bar]))
        || Math.min(r.open,r.high,r.low,r.close) <= 0 || r.volume < 0
        || !(r.low <= Math.min(r.open,r.close) && Math.max(r.open,r.close) <= r.high)) throw new SinaDataError('SINA_BAR_DOMAIN');
    previous = r.date;
  }
  return rows;
}

/** Reads a caller-pinned development snapshot. No network, database, cache or fallback. */
export class SinaUsMarketDataService {
  constructor(private readonly directory?: string, private readonly manifestSHA256?: string) {}
  private snapshot(requestedSymbol?: Symbol): { manifest: Manifest; data: Partial<Record<Symbol, Bar[]>> } {
    if (!this.directory || !this.manifestSHA256) throw new SinaDataError('SINA_NOT_CONFIGURED');
    try {
      if (!isHash(this.manifestSHA256)) throw new SinaDataError('SINA_MANIFEST_PIN');
      const raw = regular(path.join(this.directory, 'manifest.json'), 128 * 1024);
      if (hash(raw) !== this.manifestSHA256) throw new SinaDataError('SINA_MANIFEST_HASH');
      const m = JSON.parse(raw.toString('utf8')) as Manifest;
      if (m.schemaVersion !== 'fams.sina-us.daily.v1' || m.provider !== 'SINA_US_AKSHARE'
          || m.adjustment !== 'UNKNOWN_PROVIDER_NATIVE' || m.qualification !== 'CANDIDATE_PROVIDER_NATIVE'
          || m.nominalExecutionQualified !== false || m.researchWindow?.start !== START || m.researchWindow?.end !== END
          || !m.symbols || !exactKeys(m.symbols, [...SYMBOLS])) throw new SinaDataError('SINA_MANIFEST_SCHEMA');
      const data: Partial<Record<Symbol, Bar[]>> = {};
      for (const symbol of SYMBOLS) {
        const e = m.symbols[symbol];
        if (e?.state === 'QUARANTINED') {
          if (!exactKeys(e, ['state','reason','provenance']) || !/^BAR_[A-Z_]+$/.test(e.reason)
              || !isHash(e.provenance?.rawSHA256) || !isHash(e.provenance?.decoderSHA256)
              || !sourceURLValid(e.provenance.sourceURL, symbol)
              || typeof e.provenance.capturedJobId !== 'string' || e.provenance.adapter !== 'sina_normalize.v1') throw new SinaDataError('SINA_QUARANTINE_SCHEMA');
          continue;
        }
        if (!e || e.state !== 'AVAILABLE_CANDIDATE' || e.file !== symbol + '.daily.json' || !isHash(e.sha256)
            || !Number.isInteger(e.bytes) || e.bytes < 1 || e.bytes > 4 * 1024 * 1024
            || !Number.isInteger(e.rowCount) || e.rowCount < 1 || !dateOK(e.coverage?.start) || !dateOK(e.coverage?.end)
            || !isHash(e.provenance?.rawSHA256) || !isHash(e.provenance?.decoderSHA256)
            || !sourceURLValid(e.provenance?.sourceURL, symbol)
            || typeof e.provenance?.capturedJobId !== 'string' || e.provenance?.adapter !== 'sina_normalize.v1'
            || !Array.isArray(e.quality?.warnings) || e.quality.warnings.some(x => typeof x !== 'string')
            || !Array.isArray(e.quality?.longGaps)) throw new SinaDataError('SINA_ENTRY_SCHEMA');
        if (requestedSymbol && requestedSymbol !== symbol) continue;
        const b = regular(path.join(this.directory, e.file), 4 * 1024 * 1024);
        if (b.length !== e.bytes || hash(b) !== e.sha256) throw new SinaDataError('SINA_DATA_HASH');
        const rows = bars(b);
        if (rows.length !== e.rowCount || rows[0].date !== e.coverage.start || rows.at(-1)!.date !== e.coverage.end) throw new SinaDataError('SINA_COVERAGE');
        data[symbol] = rows;
      }
      return { manifest: m, data };
    } catch (e) {
      if (e instanceof SinaDataError) throw e;
      throw new SinaDataError('SINA_ARTIFACT_INVALID');
    }
  }
  status(): unknown {
    const { manifest } = this.snapshot();
    return { ...manifest, manifestSHA256: this.manifestSHA256, servingPartition: 'DEVELOPMENT_ONLY', QQQ1Accepted: false };
  }
  daily(symbol: string, query: Record<string, unknown>): unknown {
    if (!SYMBOLS.includes(symbol as Symbol)) throw new SinaDataError('SINA_SYMBOL_UNSUPPORTED', 404);
    if (Object.keys(query).some(k => !['start','end','limit','offset'].includes(k))) throw new SinaDataError('SINA_QUERY', 400);
    const start = query.start ?? START, end = query.end ?? END;
    if (!dateOK(start) || !dateOK(end) || start < START || end > END || start > end) throw new SinaDataError('SINA_DATE_RANGE', 400);
    const integer = (value: unknown, fallback: number, min: number, max: number): number => {
      if (value === undefined) return fallback;
      if (typeof value !== 'string' || !/^(?:0|[1-9]\d*)$/.test(value)) throw new SinaDataError('SINA_PAGINATION', 400);
      const n = Number(value);
      if (!Number.isSafeInteger(n) || n < min || n > max) throw new SinaDataError('SINA_PAGINATION', 400);
      return n;
    };
    const limit = integer(query.limit, 250, 1, 2000), offset = integer(query.offset, 0, 0, 20000);
    const key = symbol as Symbol, { manifest, data } = this.snapshot(key);
    if (manifest.symbols[key].state === 'QUARANTINED') throw new SinaDataError('SINA_SYMBOL_QUARANTINED');
    const rows = data[key]!;
    const matched = rows.filter(b => b.date >= start && b.date <= end);
    return { schemaVersion: manifest.schemaVersion, provider: manifest.provider, symbol,
      adjustment: manifest.adjustment, qualification: manifest.qualification, nominalExecutionQualified: false,
      manifestSHA256: this.manifestSHA256, servingPartition: 'DEVELOPMENT_ONLY', ...manifest.symbols[key],
      start, end, total: rows.length, matched: matched.length, limit, offset,
      nextOffset: offset + limit < matched.length ? offset + limit : null, bars: matched.slice(offset, offset + limit) };
  }
}
export const configuredSinaUsMarketDataService = (): SinaUsMarketDataService => new SinaUsMarketDataService(
  process.env['FAMS_SINA_US_ARTIFACT_DIR'], process.env['FAMS_SINA_US_MANIFEST_SHA256']);
