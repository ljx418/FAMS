/**
 * DLV3 C1-T operational shadow — the canonical economic identity.
 *
 * Two runs of the same economic facts must produce the SAME identity, whatever the run id,
 * the absolute path, the inode, the pid or the transport timestamp were. The identity is
 * therefore derived from the ECONOMIC BYTES only:
 *
 *   - the strategy, the rules and the inputs;
 *   - the prediction, the target, the intents, the fills;
 *   - the cash, the holdings, the receivables;
 *   - the fees, the taxes and the corporate actions;
 *   - the NAV, the benchmarks and the qualification;
 *   - the schema version.
 *
 * The NON-ECONOMIC fields (the run id, the paths, the inode, the pid, the lease token and
 * the transport timestamps) are kept in the lineage envelope and are NEVER hashed into an
 * economic identity.
 */

import { createHash } from 'node:crypto';

/** The canonical serialisation: sorted keys, arrays keep their order. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const object = value as Record<string, unknown>;
    return `{${Object.keys(object).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(object[key])}`).join(',')}}`;
  }
  return JSON.stringify(value === undefined ? null : value);
}

/** The digest of the canonical bytes. */
export function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

/** The digest of any value, taken over its canonical bytes. */
export function hashOf(value: unknown): string {
  return sha256(canonicalJson(value));
}

/**
 * The fields that are lineage, not economics. They are stripped before an economic
 * identity is derived, so two roots that differ only in where they ran agree.
 */
export const NON_ECONOMIC_FIELDS = Object.freeze([
  'runId',
  'root',
  'path',
  'databasePath',
  'device',
  'inode',
  'pid',
  'leaseToken',
  'transportTimestamp',
  'observedAt',
  'retrievedAt',
  'recordedAt',
] as const);

export type NonEconomicField = (typeof NON_ECONOMIC_FIELDS)[number];

/** Remove the lineage fields, recursively. */
export function economicBytes(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(economicBytes);
  if (value !== null && typeof value === 'object') {
    const source = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(source).sort()) {
      if ((NON_ECONOMIC_FIELDS as readonly string[]).includes(key)) continue;
      out[key] = economicBytes(source[key]);
    }
    return out;
  }
  return value;
}

/** The economic identity of a value: the digest of its economic bytes. */
export function economicHash(value: unknown): string {
  return sha256(canonicalJson(economicBytes(value)));
}

/**
 * The canonical order of the shadow's economic rows:
 * `(tradingDate, eventSequence, symbol, eventType, derivedId)`.
 */
export function canonicalOrder<T extends {
  tradingDate: string;
  eventSequence: number;
  symbol: string;
  eventType: string;
  derivedId: string;
}>(rows: readonly T[]): T[] {
  return [...rows].sort((left, right) => {
    if (left.tradingDate !== right.tradingDate) return left.tradingDate < right.tradingDate ? -1 : 1;
    if (left.eventSequence !== right.eventSequence) return left.eventSequence - right.eventSequence;
    if (left.symbol !== right.symbol) return left.symbol < right.symbol ? -1 : 1;
    if (left.eventType !== right.eventType) return left.eventType < right.eventType ? -1 : 1;
    return left.derivedId < right.derivedId ? -1 : left.derivedId > right.derivedId ? 1 : 0;
  });
}

/** The identity of a derived row: a short, stable, human-readable prefix of its hash. */
export function derivedId(kind: string, hash: string): string {
  return `${kind}-${hash.slice(0, 24)}`;
}
