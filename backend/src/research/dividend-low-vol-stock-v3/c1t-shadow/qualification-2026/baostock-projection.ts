/** Read-free projector for the Gate 3 BaoStock bronze pair. Call only after binding a source receipt. */
import { createHash } from 'node:crypto';

const validHash = /^[a-f0-9]{64}$/u;
function sha(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}
function day(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/u.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
}
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('C1T_BRONZE_SCHEMA');
  return value as Record<string, unknown>;
}
export interface BronzePricePin {
  symbol: string;
  code: string;
  metadataSha256: string;
  payloadSha256: string;
  payloadSize: number;
  /** Physical bounds of the original file; not the projection window. */
  sourceFrom: string;
  sourceThrough: string;
  projectorFrom: string;
  projectorThrough: string;
  requestedDates: readonly string[];
}
export type ProjectedRawPrice = Readonly<{
  date: string; symbol: string; open: string | null; high: string | null; low: string | null;
  close: string | null; preclose: string | null; amount: string | null; isST: '0' | '1';
  /** BaoStock's explicit suspension indication, not a limit-state determination. */
  tradeStatus: '0' | '1';
  basis: 'raw_unadjusted'; sourceSha256: string;
}>;

const names = ['date', 'code', 'open', 'high', 'low', 'close', 'preclose', 'amount', 'tradestatus', 'isST'] as const;
function decimal(v: unknown, optional: boolean, allowZero = false): string | null {
  if (optional && v === '') return null;
  if (typeof v !== 'string' || !/^\d+(?:\.\d+)?$/u.test(v) ||
      !Number.isFinite(Number(v)) || (!allowZero && Number(v) <= 0)) {
    throw new Error('C1T_BRONZE_PRICE_INVALID');
  }
  return v;
}

/** Emits only requested rows and whitelisted fields, after hashes and exact set pass.
 * It consumes supplied bytes, not paths, and does not grant authority to load any file.
 */
export function projectBronzePrices(
  pin: Readonly<BronzePricePin>, metadataBytes: Buffer, payloadBytes: Buffer,
): readonly ProjectedRawPrice[] {
  const { requestedDates } = pin;
  if (!/^\d{6}$/u.test(pin.symbol) || !/^(sh|sz)\.\d{6}$/u.test(pin.code) || !pin.code.endsWith(pin.symbol) ||
      !validHash.test(pin.metadataSha256) || !validHash.test(pin.payloadSha256) ||
      !Number.isSafeInteger(pin.payloadSize) || pin.payloadSize <= 0 || pin.payloadSize > 16 * 1024 * 1024 ||
      !day(pin.sourceFrom) || !day(pin.sourceThrough) || !day(pin.projectorFrom) || !day(pin.projectorThrough) ||
      pin.sourceFrom > pin.projectorFrom || pin.projectorThrough > pin.sourceThrough || pin.projectorFrom > pin.projectorThrough ||
      !requestedDates.length || new Set(requestedDates).size !== requestedDates.length ||
      requestedDates.some(d => !day(d) || d < pin.projectorFrom || d > pin.projectorThrough)) {
    throw new Error('C1T_BRONZE_PROJECTION_PIN');
  }
  if (metadataBytes.length > 65_536 || payloadBytes.length !== pin.payloadSize ||
      sha(metadataBytes) !== pin.metadataSha256 || sha(payloadBytes) !== pin.payloadSha256) {
    throw new Error('C1T_BRONZE_SOURCE_BYTES');
  }
  const meta = object(JSON.parse(metadataBytes.toString('utf8')));
  const query = object(meta.params);
  if (meta.provider !== 'baostock' || meta.endpoint !== 'query_history_k_data_plus' ||
      meta.payloadSha256 !== pin.payloadSha256 || query.adjustflag !== '3' ||
      query.frequency !== 'd' || query.code !== pin.code ||
      query.start !== pin.sourceFrom || query.end !== pin.sourceThrough) {
    throw new Error('C1T_BRONZE_SOURCE_SCOPE');
  }
  const data = object(JSON.parse(payloadBytes.toString('utf8')));
  if (data.valid_empty !== false || !Array.isArray(data.rows) || !Array.isArray(data.fields) ||
      new Set(data.fields).size !== data.fields.length || names.some(n => !(data.fields as unknown[]).includes(n))) {
    throw new Error('C1T_BRONZE_SCHEMA');
  }
  const wanted = new Set(requestedDates);
  const projected = new Map<string, ProjectedRawPrice>();
  const physicalDates = new Set<string>();
  for (const value of data.rows) {
    const r = object(value);
    if (!day(r.date) || r.date < pin.sourceFrom || r.date > pin.sourceThrough ||
        r.code !== pin.code || ('adjustflag' in r && r.adjustflag !== '3') || physicalDates.has(r.date)) {
      throw new Error('C1T_BRONZE_ROW_IDENTITY');
    }
    physicalDates.add(r.date);
    if (!wanted.has(r.date)) continue;
    if ((r.tradestatus !== '0' && r.tradestatus !== '1') || (r.isST !== '0' && r.isST !== '1')) {
      throw new Error('C1T_BRONZE_MISSING_STATE');
    }
    const suspended = r.tradestatus === '0';
    const open = decimal(r.open, suspended), high = decimal(r.high, suspended);
    const low = decimal(r.low, suspended), close = decimal(r.close, suspended);
    if (!suspended && (Number(high) < Math.max(Number(open), Number(low), Number(close)) ||
                       Number(low) > Math.min(Number(open), Number(close)))) throw new Error('C1T_BRONZE_PRICE_INVALID');
    projected.set(r.date, Object.freeze({
      date: r.date, symbol: pin.symbol, open, high, low, close,
      preclose: decimal(r.preclose, suspended), amount: decimal(r.amount, suspended, true),
      tradeStatus: r.tradestatus, isST: r.isST, basis: 'raw_unadjusted', sourceSha256: pin.payloadSha256,
    }));
  }
  if (projected.size !== wanted.size) throw new Error('C1T_BRONZE_MISSING_DATE');
  return Object.freeze([...projected.values()].sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}
