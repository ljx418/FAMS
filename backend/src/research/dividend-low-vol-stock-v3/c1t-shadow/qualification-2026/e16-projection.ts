import { createHash } from 'node:crypto';
import { membershipDigest } from './decision-evaluation.js';

type SignalWindow = { symbol: string; decisionAt: string; returns: readonly number[] };
const hash = (input: Uint8Array | string) => createHash('sha256').update(input).digest('hex');
const hashPattern = /^[0-9a-f]{64}$/u;
const date = (s: string) => /^\d{4}-\d{2}-\d{2}$/u.test(s) && Number.isFinite(Date.parse(s)) &&
  new Date(s).toISOString().slice(0, 10) === s;

/** Emits E16 facts only, never vintage scores, targets or adjusted execution prices.
 * The mixed-date source bytes must have separate read admission.
 */
export function projectE16DecisionWindows(bytes: Uint8Array, pin: {
  sourceSha256: string; sourceBytes: number; runId: string; decisionAt: string;
  expectedSymbols: readonly string[]; membershipSha256: string;
  scoreDates: readonly string[]; scoreDatesSha256: string;
}) {
  if (!hashPattern.test(pin.sourceSha256) || !Number.isSafeInteger(pin.sourceBytes) ||
      pin.sourceBytes <= 0 || pin.sourceBytes > 128 * 1024 * 1024 ||
      pin.sourceBytes !== bytes.byteLength || hash(bytes) !== pin.sourceSha256) {
    throw new Error('C1T_E16_SOURCE_IDENTITY');
  }
  const expected = new Set(pin.expectedSymbols);
  if (!expected.size || expected.size !== pin.expectedSymbols.length ||
      pin.expectedSymbols.some(s => !/^\d{6}$/u.test(s)) || membershipDigest(pin.expectedSymbols) !== pin.membershipSha256 ||
      pin.scoreDates.length !== 251 || pin.scoreDates.at(-1) !== pin.decisionAt ||
      pin.scoreDates.some((d, i) => !date(d) || (i > 0 && pin.scoreDates[i - 1]! >= d)) ||
      hash(JSON.stringify(pin.scoreDates)) !== pin.scoreDatesSha256) throw new Error('C1T_E16_DENOMINATOR');
  const body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  if (body?.schemaVersion !== 'dividend_low_vol_stock_v3.e16-signal-series.v2' || body.runId !== pin.runId ||
      !Array.isArray(body.windows) || !Array.isArray(body.unresolved) || body.windowCount !== body.windows.length ||
      body.incomplete !== body.unresolved.length) throw new Error('C1T_E16_SOURCE_SCHEMA');
  const windows = new Map<string, SignalWindow>();
  const unresolved = new Map<string, string>();
  for (const row of body.windows) {
    if (row?.decisionAt !== pin.decisionAt || !expected.has(row.symbol)) continue;
    if (windows.has(row.symbol) || !Array.isArray(row.returns) || row.returns.length !== 250 ||
        row.returns.some((n: unknown) => typeof n !== 'number' || !Number.isFinite(n))) throw new Error('C1T_E16_ROW_INVALID');
    windows.set(row.symbol, { symbol: row.symbol, decisionAt: row.decisionAt, returns: [...row.returns] });
  }
  for (const row of body.unresolved) {
    if (row?.decisionAt !== pin.decisionAt || !expected.has(row.symbol)) continue;
    if (windows.has(row.symbol) || unresolved.has(row.symbol) || typeof row.reason !== 'string' || !row.reason) {
      throw new Error('C1T_E16_ROW_CONFLICT');
    }
    unresolved.set(row.symbol, row.reason);
  }
  return {
    sourceSha256: pin.sourceSha256, decisionAt: pin.decisionAt, scoreDatesSha256: pin.scoreDatesSha256,
    windows: [...expected].sort().flatMap(s => windows.has(s) ? [windows.get(s)!] : []),
    missing: [...expected].sort().flatMap(symbol => !windows.has(symbol)
      ? [{ symbol, reason: unresolved.get(symbol) ?? 'E16_SOURCE_ROW_MISSING' }] : []),
  };
}
