import { createHash } from 'node:crypto';
import type { BenchmarkPartitionPin, ProjectedBenchmarkLevel } from './benchmark-coverage.js';

const CODE = { B0: 'H00300', B1: 'H20269' } as const;
const hash = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex');
function date(s: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/u.test(s) && Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s;
}

/** Extracts approved dates from direct CSI envelopes after admission. Never opens a file. */
export function projectCsiBenchmark(bytes: Uint8Array, pin: BenchmarkPartitionPin & {
  sourceBytes: number; requestedDates: readonly string[]; requestedDatesSha256: string;
}): ProjectedBenchmarkLevel[] {
  if (!Object.hasOwn(CODE, pin.role) || CODE[pin.role] !== pin.indexCode ||
      bytes.byteLength !== pin.sourceBytes || pin.sourceBytes <= 0 || pin.sourceBytes > 4 * 1024 * 1024 ||
      hash(bytes) !== pin.sourceSha256) throw new Error('C1T_CSI_SOURCE_IDENTITY');
  if (!date(pin.from) || !date(pin.through) || pin.from > pin.through || !pin.requestedDates.length ||
      hash(JSON.stringify(pin.requestedDates)) !== pin.requestedDatesSha256 ||
      pin.requestedDates.some((d, i) => !date(d) || d < pin.from || d > pin.through ||
        (i > 0 && d <= pin.requestedDates[i - 1]!))) throw new Error('C1T_CSI_DATE_DENOMINATOR');
  const body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  if (body?.code !== '200' || !Array.isArray(body.data)) throw new Error('C1T_CSI_SOURCE_SCHEMA');
  const expected = new Set(pin.requestedDates);
  const projected = new Map<string, ProjectedBenchmarkLevel>();
  for (const row of body.data) {
    const rawDate = String(row?.tradeDate ?? '');
    const day = /^\d{8}$/u.test(rawDate) ? `${rawDate.slice(0, 4)}-${rawDate.slice(4, 6)}-${rawDate.slice(6)}` : rawDate;
    if (!date(day) || day < pin.from || day > pin.through) throw new Error('C1T_CSI_SOURCE_DATE_ESCAPE');
    if (!expected.has(day)) continue;
    const cn = typeof row.indexNameCnAll === 'string' ? row.indexNameCnAll : '';
    const en = typeof row.indexNameEnAll === 'string' ? row.indexNameEnAll : '';
    if (projected.has(day) || (row.indexCode !== undefined && row.indexCode !== pin.indexCode) ||
        (!cn.includes('全收益') && !/total\s+return/iu.test(en))) throw new Error('C1T_CSI_ROW_IDENTITY');
    const level = row.close;
    if ((typeof level !== 'number' && (typeof level !== 'string' || !/^\d+(?:\.\d+)?$/u.test(level))) ||
        !Number.isFinite(Number(level)) || Number(level) <= 0) throw new Error('C1T_CSI_LEVEL_INVALID');
    projected.set(day, { date: day, indexCode: pin.indexCode, role: pin.role, close: Number(level),
      sourceSha256: pin.sourceSha256, basis: 'official_total_return' });
  }
  const missing = pin.requestedDates.filter(d => !projected.has(d));
  if (missing.length) throw new Error(`C1T_CSI_DATES_MISSING:${missing.join(',')}`);
  return pin.requestedDates.map(d => projected.get(d)!);
}
