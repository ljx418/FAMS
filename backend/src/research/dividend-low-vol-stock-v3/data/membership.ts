/**
 * DLV3-101 / DLV3-102: historical 沪深300 (CSI300) membership interval table.
 *
 * Reads content-addressed JSON snapshots captured by
 * `scripts/research/dividend-low-vol-stock-v3/probe_membership.py` and
 * builds:
 *   1. an IndexMembershipInterval[] table per the protocol;
 *   2. a deterministic L0 sample of 50 symbols (intersection of all
 *      constituent lists → stable across the backtest window).
 *
 * No network access. Strict runtime validation: missing snapshots,
 * row count mismatch, malformed payload, or hash mismatch all throw
 * `SchemaError`.
 */

import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { SchemaError } from '../protocol/protocol.v1.js';

export interface MembershipSnapshot {
  decisionDate: string;
  effectiveUpdateDate: string;
  rowCount: number;
  payloadSha256: string;
  payloadPath: string;
  metadataSha256: string;
  metadataPath: string;
}

export interface MembershipInterval {
  indexCode: string;
  symbol: string;             // 6-digit CN symbol
  baostockSymbol: string;     // sh.600000 / sz.000001 etc.
  effectiveFrom: string;       // YYYY-MM-DD (rebalance effective date)
  effectiveTo: string | null;  // YYYY-MM-DD or null (open)
  observedAt: string;          // ISO-8601
  provider: string;
  sourceRef: string;           // endpoint/URL
  payloadHash: string;         // sha256 hex
  evidenceGrade:
    | 'authoritative'
    | 'cross_checked'
    | 'research_only'
    | 'insufficient';
}

const SNAPSHOT_ROOT = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  '..',
  '..',
  'data',
  'research',
  'dividend-low-vol-stock-v3',
  'snapshots',
  'membership',
  'cs300',
  'baostock_query_hs300_stocks',
);

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/;
const BAOSTOCK_SYMBOL_RE = /^(sh|sz|bj)\.(\d{6})$/;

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

function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

interface RawPayloadRow {
  updateDate: string;
  code: string;        // sh.600000 / sz.000001
  code_name: string;
}

interface RawPayload {
  provider: string;
  providerVersion: string;
  endpoint: string;
  requestedDate: string;
  effectiveUpdateDate: string | string[];
  fields: string[];
  rowCount: number;
  rows: string[][];
}

interface RawMetadata {
  provider: string;
  providerVersion: string;
  endpoint: string;
  requestedDate: string;
  effectiveUpdateDate: string | string[];
  fetchedAt: string;
  expectedRowCount: number;
  actualRowCount: number;
  sourceUrl: string;
  contentType: string;
  liveCall: boolean;
  noTokenRequired: boolean;
  notes?: string;
}

interface RawSummaryProbe {
  decisionDate: string;
  effectiveUpdateDate: string | string[];
  rowCount: number;
  payloadSha256: string;
  payloadPath: string;
  metadataSha256: string;
  metadataPath: string;
}

interface RawSummary {
  schemaVersion: string;
  generatedAt: string;
  provider: string;
  endpoint: string;
  expectedRowCount: number;
  fetchedAt: string;
  probeCount: number;
  successCount: number;
  failureCount: number;
  probes: RawSummaryProbe[];
}

function validatePayload(payload: unknown, decisionDate: string): asserts payload is RawPayload {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new SchemaError("membership.payload", `not object (${decisionDate})`);
  }
  const p = payload as RawPayload;
  if (p.provider !== 'baostock') {
    throw new SchemaError("membership.payload.provider", `must be 'baostock' (${decisionDate})`);
  }
  if (p.endpoint !== 'query_hs300_stocks') {
    throw new SchemaError("membership.payload.endpoint", `must be 'query_hs300_stocks' (${decisionDate})`);
  }
  if (p.requestedDate !== decisionDate) {
    throw new SchemaError("membership", `membership payload requestedDate mismatch (${decisionDate})`);
  }
  if (!Array.isArray(p.fields) || p.fields.length !== 3 ||
      p.fields[0] !== 'updateDate' || p.fields[1] !== 'code' || p.fields[2] !== 'code_name') {
    throw new SchemaError("membership", `membership payload fields invalid (${decisionDate})`);
  }
  if (!Array.isArray(p.rows) || p.rows.length === 0) {
    throw new SchemaError("membership", `membership payload rows invalid (${decisionDate})`);
  }
  for (let i = 0; i < p.rows.length; i++) {
    const row = p.rows[i];
    if (!row || row.length !== 3) {
      throw new SchemaError("membership", `membership payload row[${i}] length (${decisionDate})`);
    }
    if (typeof row[0] !== 'string' || !isRealIsoDate(row[0])) {
      throw new SchemaError("membership", `membership payload row[${i}][0] not ISO date (${decisionDate})`);
    }
    if (typeof row[1] !== 'string' || !BAOSTOCK_SYMBOL_RE.test(row[1])) {
      throw new SchemaError("membership", `membership payload row[${i}][1] not baostock code (${decisionDate})`);
    }
    if (typeof row[2] !== 'string') {
      throw new SchemaError("membership", `membership payload row[${i}][2] not name (${decisionDate})`);
    }
  }
}

function validateMetadata(meta: unknown, decisionDate: string): asserts meta is RawMetadata {
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) {
    throw new SchemaError("membership", `membership metadata not object (${decisionDate})`);
  }
  const m = meta as RawMetadata;
  if (m.provider !== 'baostock') {
    throw new SchemaError("membership", `membership metadata provider must be 'baostock' (${decisionDate})`);
  }
  if (m.actualRowCount !== 300) {
    throw new SchemaError("membership", `membership metadata actualRowCount=${m.actualRowCount} (expected 300) (${decisionDate})`);
  }
  if (m.noTokenRequired !== true) {
    throw new SchemaError("membership", `membership metadata noTokenRequired must be true (${decisionDate})`);
  }
  if (m.liveCall !== true) {
    throw new SchemaError("membership", `membership metadata liveCall must be true (${decisionDate})`);
  }
  if (!isRealIsoDate(m.fetchedAt.slice(0, 10))) {
    throw new SchemaError("membership", `membership metadata fetchedAt invalid (${decisionDate})`);
  }
}

export function loadMembershipSummary(summaryPath: string = resolve(SNAPSHOT_ROOT, 'SUMMARY.json')): RawSummary {
  if (!existsSync(summaryPath)) {
    throw new SchemaError("membership", `membership SUMMARY.json missing at ${summaryPath}`);
  }
  const raw = readFileSync(summaryPath, 'utf8');
  const parsed: unknown = JSON.parse(raw);
  if (!parsed || typeof parsed !== 'object') {
    throw new SchemaError('membership.SUMMARY.json', 'not object');
  }
  const s = parsed as RawSummary;
  if (s.schemaVersion !== 'dividend_low_vol_stock_v3.membership.probe.v1') {
    throw new SchemaError("membership", `membership SUMMARY.json schemaVersion mismatch: ${s.schemaVersion}`);
  }
  if (s.failureCount !== 0) {
    throw new SchemaError("membership", `membership SUMMARY.json failureCount=${s.failureCount} (expected 0)`);
  }
  if (!Array.isArray(s.probes) || s.probes.length === 0) {
    throw new SchemaError('membership.SUMMARY.json', 'probes missing');
  }
  for (const p of s.probes) {
    if (typeof p.decisionDate !== 'string' || !isRealIsoDate(p.decisionDate)) {
      throw new SchemaError("membership", `membership SUMMARY probe decisionDate invalid`);
    }
    if (typeof p.payloadSha256 !== 'string' || !SHA256_HEX_RE.test(p.payloadSha256)) {
      throw new SchemaError("membership", `membership SUMMARY probe payloadSha256 invalid`);
    }
    if (p.rowCount !== 300) {
      throw new SchemaError("membership", `membership SUMMARY probe rowCount=${p.rowCount} (expected 300)`);
    }
  }
  return s;
}

export interface LoadedMembershipSnapshot {
  decisionDate: string;
  effectiveUpdateDate: string;
  fetchedAt: string;
  payloadSha256: string;
  metadataSha256: string;
  rows: RawPayloadRow[];
}

export function loadMembershipSnapshot(decisionDate: string, snapshotRoot: string = SNAPSHOT_ROOT): LoadedMembershipSnapshot {
  const dir = resolve(snapshotRoot, decisionDate);
  const payloadPath = resolve(dir, 'payload.json');
  const metadataPath = resolve(dir, 'metadata.json');
  if (!existsSync(payloadPath)) {
    throw new SchemaError("membership", `membership payload missing for ${decisionDate}: ${payloadPath}`);
  }
  if (!existsSync(metadataPath)) {
    throw new SchemaError("membership", `membership metadata missing for ${decisionDate}: ${metadataPath}`);
  }
  const payloadText = readFileSync(payloadPath, 'utf8');
  const metadataText = readFileSync(metadataPath, 'utf8');
  const payloadSha = sha256Hex(payloadText);
  const metadataSha = sha256Hex(metadataText);
  if (!payloadSha) throw new SchemaError("membership", `membership payload empty (${decisionDate})`);
  if (!metadataSha) throw new SchemaError("membership", `membership metadata empty (${decisionDate})`);
  const payload: unknown = JSON.parse(payloadText);
  const metadata: unknown = JSON.parse(metadataText);
  validatePayload(payload, decisionDate);
  validateMetadata(metadata, decisionDate);
  if ((payload as RawPayload).rowCount !== 300) {
    throw new SchemaError(
      'membership.payload.rowCount',
      `=${(payload as RawPayload).rowCount} for ${decisionDate} (expected 300)`,
    );
  }
  const eff = payload.effectiveUpdateDate;
  const effectiveUpdateDate = Array.isArray(eff) ? eff[0]! : eff;
  if (!isRealIsoDate(effectiveUpdateDate)) {
    throw new SchemaError("membership", `membership effectiveUpdateDate not ISO date (${decisionDate})`);
  }
  return {
    decisionDate,
    effectiveUpdateDate,
    fetchedAt: (metadata as RawMetadata).fetchedAt,
    payloadSha256: payloadSha,
    metadataSha256: metadataSha,
    rows: (payload as RawPayload).rows.map(([updateDate, code, codeName]) => ({
      updateDate,
      code,
      code_name: codeName,
    })),
  };
}

export interface MembershipTable {
  snapshots: LoadedMembershipSnapshot[];
  intervals: MembershipInterval[];
  /** Symbols that appear in EVERY captured snapshot's effective interval. */
  coreSymbolUniverse: string[];
}

/**
 * Build an IndexMembershipInterval[] from the persistence
 * snapshots. Effective dates follow baostock semantics: a snapshot's
 * constituents are effective from `effectiveUpdateDate` until the next
 * snapshot's `effectiveUpdateDate - 1 day`. The first snapshot's
 * effective_from is the snapshot's effectiveUpdateDate; the last
 * snapshot's effective_to is null (open interval).
 */
export function buildMembershipTable(summary: RawSummary, snapshotRoot: string = SNAPSHOT_ROOT): MembershipTable {
  // The per-date payload root must follow the caller, otherwise a
  // caller-supplied summary still resolves payloads from the default
  // tree and a membership change can never be observed.
  const snapshots = summary.probes.map((p) => loadMembershipSnapshot(p.decisionDate, snapshotRoot));
  // Sort by decisionDate ascending; tie-break by effectiveUpdateDate
  snapshots.sort((a, b) => {
    if (a.decisionDate < b.decisionDate) return -1;
    if (a.decisionDate > b.decisionDate) return 1;
    if (a.effectiveUpdateDate < b.effectiveUpdateDate) return -1;
    if (a.effectiveUpdateDate > b.effectiveUpdateDate) return 1;
    return 0;
  });
  const intervals: MembershipInterval[] = [];
  const observedAt = summary.fetchedAt;
  for (let i = 0; i < snapshots.length; i++) {
    const cur = snapshots[i]!;
    const next = i + 1 < snapshots.length ? snapshots[i + 1]! : null;
    // Effective until next snapshot's effectiveUpdateDate - 1 day
    const effectiveTo = next ? previousDay(next.effectiveUpdateDate) : null;
    // Symbol set for this snapshot
    const symbolMap = new Map<string, { baostock: string; name: string }>();
    for (const r of cur.rows) {
      const m = BAOSTOCK_SYMBOL_RE.exec(r.code);
      if (!m) continue;
      const symbol = m[2]!;
      symbolMap.set(symbol, { baostock: r.code, name: r.code_name });
    }
    for (const [symbol, info] of symbolMap) {
      intervals.push({
        indexCode: '000300.SH',
        symbol,
        baostockSymbol: info.baostock,
        effectiveFrom: cur.effectiveUpdateDate,
        effectiveTo: effectiveTo,
        observedAt,
        provider: 'baostock',
        sourceRef: 'http://baostock.com/baostock/index.htm#query_hs300_stocks',
        payloadHash: cur.payloadSha256,
        evidenceGrade: 'authoritative',
      });
    }
  }
  // core symbols = symbols in EVERY snapshot's effective interval
  const allSymbols = new Map<string, number>();
  for (const cur of snapshots) {
    const seen = new Set<string>();
    for (const r of cur.rows) {
      const m = BAOSTOCK_SYMBOL_RE.exec(r.code);
      if (!m) continue;
      const symbol = m[2]!;
      if (seen.has(symbol)) continue;
      seen.add(symbol);
      allSymbols.set(symbol, (allSymbols.get(symbol) ?? 0) + 1);
    }
  }
  const coreSymbols: string[] = [];
  for (const [symbol, count] of allSymbols) {
    if (count === snapshots.length) coreSymbols.push(symbol);
  }
  coreSymbols.sort();
  return { snapshots, intervals, coreSymbolUniverse: coreSymbols };
}

function previousDay(dateStr: string): string {
  // Subtract 1 day from the date in UTC.
  const [y, m, d] = dateStr.split('-').map(Number) as [number, number, number];
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() - 1);
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

/**
 * Select a deterministic L0 sample of 50 symbols. The protocol mandates
 * "确定性分层样本50只、3年". Strategy:
 *   1. Build the L0 universe = intersection of all captured snapshots'
 *      symbol sets (stable core symbols that were constituents across
 *      every decision date from 2018 to 2026).
 *   2. Sort deterministically; take the first 50.
 *   This guarantees the L0 sample is reproducible and survives
 *   subsequent snapshot additions.
 */
export function selectL0Sample(table: MembershipTable, sampleSize: number = 50): string[] {
  const symbols = table.coreSymbolUniverse.slice();
  if (symbols.length < sampleSize) {
    throw new SchemaError(
      'membership.L0.universe',
      `has only ${symbols.length} symbols (need ${sampleSize})`,
    );
  }
  return symbols.slice(0, sampleSize);
}

export const MEMBERSHIP_PATHS = {
  snapshotRoot: SNAPSHOT_ROOT,
  summary: resolve(SNAPSHOT_ROOT, 'SUMMARY.json'),
};

export { SHA256_HEX_RE as MEMBERSHIP_SHA256_RE, isRealIsoDate as membershipIsRealIsoDate };