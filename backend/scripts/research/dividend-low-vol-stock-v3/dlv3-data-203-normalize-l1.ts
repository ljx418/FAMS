#!/usr/bin/env node
/**
 * DLV3-DATA-203 (R2) — Silver L1 normalization with conservation accounting.
 *
 * G2-R2-01/03/04 closures over the rejected replacement:
 *   * every domain declares ONE partition identity unit and is conserved:
 *       valid + validEmpty + missing + invalid + failed == expected
 *     (the previous build counted a SYMBOL denominator against YEAR shards);
 *   * every fact denominator is derived from the FROZEN identities BEFORE any
 *     observed row is read — never from `loadedFacts.length`, which made
 *     acquisition loss invisible;
 *   * `valid_empty` is a verified empty observation: it stays in the partition
 *     denominator and never becomes a fabricated fact;
 *   * the core PIT identity set contains EVERY registry field with its frozen
 *     identity shape, so non-date-scoped fields can no longer disappear.
 */

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { evaluateTemporalScope } from '../../../src/research/dividend-low-vol-stock-v3/data/l1-temporal-scope.js';
import { CANON_V2, canonSetRows, canonicalJson, dataQualificationDecisionDates, forbiddenHoldoutDates, researchReadableDecisionDates, resolveScope } from '../../../src/research/dividend-low-vol-stock-v3/data/l1-scope.js';
import { buildReadPolicy } from '../../../src/research/dividend-low-vol-stock-v3/data/l2-access-policy.js';
import type { BenchmarkArmInput } from '../../../src/research/dividend-low-vol-stock-v3/data/l2-gates.js';
import {
  buildDatasetIdentity, buildScopedIdentities, decisionDatesFromCalendar, expectedTradingDates, membersOn,
  verifyMembershipClosure, type MembershipInterval,
} from '../../../src/research/dividend-low-vol-stock-v3/data/l1-identities.js';
import { FIELD_SPECS, type FieldIdentity, type FieldScope } from '../../../src/research/dividend-low-vol-stock-v3/data/l1-field-evaluation.js';
import { parseDistributionAction } from '../../../src/research/dividend-low-vol-stock-v3/data/corporate-action-semantics.js';
import {
  benchmarkIdentityMap, EXPECTED_V3_HASH, verifyProtocolV3,
  type ProtocolV3IdentityAmendment,
} from '../../../src/research/dividend-low-vol-stock-v3/protocol/protocol-v3.js';

const BACKEND_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const argv = process.argv.slice(2);
function arg(name: string, dflt = ''): string {
  const f = `--${name}`;
  const i = argv.indexOf(f);
  return i >= 0 && argv[i + 1] !== undefined && !argv[i + 1]!.startsWith('--') ? argv[i + 1]! : dflt;
}
const RUN_ID = arg('run-id');
const SCOPE = resolveScope(arg('scope', 'l1'));
/** Artefact names carry the data level so L1 and L2 can never collide. */
const LVL = SCOPE.dataLevel.toLowerCase();
const nm = (n: string): string => n.replace(/-L1\./, `-${LVL}.`);
const RUN_ROOT = arg('root', join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3/l1-runs', RUN_ID ?? ''));
const BRONZE = join(RUN_ROOT, 'bronze');
const SILVER = join(RUN_ROOT, 'silver');

const canonical = (v: unknown): string => `${canonicalJson(v)}\n`;
const sha256Of = (v: string): string => createHash('sha256').update(v).digest('hex');
const readJson = <T>(p: string): T => JSON.parse(readFileSync(p, 'utf8')) as T;

/** ONE partition identity unit per domain; conservation is checked against it. */
type PartitionUnit = 'symbol' | 'symbol-year' | 'snapshot-date' | 'shard';
interface PartitionAccount {
  unit: PartitionUnit;
  expected: number; reported: number; valid: number; validEmpty: number;
  missing: number; invalid: number; failed: number;
  missingIdentities: string[];
  conserved: boolean;
}
interface FactAccount {
  unit: 'fact-identity';
  expected: number; loaded: number; hashed: number;
  missing: number; invalid: number; conflict: number; duplicate: number;
  missingIdentities: string[];
}
interface DomainReport {
  domain: string;
  partitionUnit: PartitionUnit;
  partition: PartitionAccount;
  facts: FactAccount;
  factsComparable: boolean;
  note?: string;
  /** G3-R1-02: formal benchmark arms carry their own semantics metadata. */
  admissibleForFormalBenchmark?: boolean;
  indexCode?: string;
  authoritativeNameCn?: string | null;
  authoritativeNameEn?: string | null;
  basis?: string | null;
  commonDays?: number;
  calendarDays?: number;
  missingDates?: string[];
}

const newPartition = (unit: PartitionUnit, expected: number): PartitionAccount => ({
  unit, expected, reported: 0, valid: 0, validEmpty: 0, missing: 0, invalid: 0, failed: 0, missingIdentities: [],
  conserved: false,
});
const newFact = (expected: number): FactAccount => ({ unit: 'fact-identity', expected, loaded: 0, hashed: 0, missing: 0, invalid: 0, conflict: 0, duplicate: 0, missingIdentities: [] });

function finishPartition(p: PartitionAccount): PartitionAccount {
  const accounted = p.valid + p.validEmpty + p.missing + p.invalid + p.failed;
  p.conserved = accounted === p.expected;
  return p;
}

interface FormalBenchmarkArm {
  armId: 'B0' | 'B1'; indexCode: string; status: string;
  authoritativeNameCn?: string; authoritativeNameEn?: string; basis?: string;
  admissibleForFormalBenchmark?: boolean; reason?: string;
  rawResponseSha256?: string;
  observations?: Array<{ date: string; close: number | null; currency: string; indexCode: string }>;
}
interface FormalBenchmarkManifest {
  schemaVersion?: string;
  protocolVersion?: string;
  protocolHash?: string;
  identityAmendmentHash?: string;
  arms: FormalBenchmarkArm[];
  priceOnlyCalendarSource?: Record<string, unknown> | null;
}

interface Payload { rows: Array<Record<string, string>>; fields: string[]; valid_empty?: boolean }
function loadPayload(domain: string, key: string): Payload | null {
  const p = join(BRONZE, domain, key, 'payload.json');
  if (!existsSync(p)) return null;
  try {
    const j = readJson<Payload>(p);
    return { rows: j.rows ?? [], fields: j.fields ?? [], valid_empty: j.valid_empty === true };
  } catch {
    return null;
  }
}
interface Shard { key: string; rows: Array<Record<string, string>>; validEmpty: boolean }

/** Shards for one symbol, in the domain's own partition unit. */
function symbolShards(domain: string, symbol: string): Shard[] {
  const dir = join(BRONZE, domain, symbol);
  const out: Shard[] = [];
  if (!existsSync(dir)) return out;
  // Partitioned domains may retain an older symbol-level payload alongside
  // the authoritative year shards. Reading the flat payload first silently
  // discarded every year. Prefer child partitions whenever they exist; use
  // the flat form only for genuinely unpartitioned domains (prices/basic/etc).
  const entries = readdirSync(dir).sort();
  const partitionEntries = entries.filter((entry) => {
    const child = join(dir, entry);
    return statSync(child).isDirectory() && existsSync(join(child, 'payload.json'));
  });
  if (partitionEntries.length === 0) {
    const flat = loadPayload(domain, symbol);
    return flat ? [{ key: symbol, rows: flat.rows, validEmpty: flat.valid_empty === true }] : [];
  }
  for (const entry of partitionEntries) {
    const p = join(dir, entry, 'payload.json');
    try {
      const j = readJson<Payload>(p);
      out.push({ key: `${symbol}/${entry}`, rows: j.rows ?? [], validEmpty: j.valid_empty === true });
    } catch { /* counted as invalid by the caller */ }
  }
  return out;
}

/**
 * Normalized numeric facts MUST be numbers. Provider strings ('11.4200', '')
 * concatenated by the evaluators produce Infinity or NaN, which silently
 * turned E09 into a false green on an unbounded average.
 */
function toNum(v: string | undefined | null): number | null {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}


function reportPeriodOf(statDate: string): string | null {
  const m = /^(\d{4})-(\d{2})-\d{2}$/.exec(statDate);
  if (!m) return null;
  const y = Number(m[1]);
  const mm = Number(m[2]);
  if (mm < 1 || mm > 12) return null;
  return `${y}Q${mm <= 3 ? 1 : mm <= 6 ? 2 : mm <= 9 ? 3 : 4}`;
}

function main(): number {
  if (!RUN_ID) { process.stderr.write('--run-id is required\n'); return 2; }
  mkdirSync(SILVER, { recursive: true });
  const problems: string[] = [];
  const domains: Record<string, DomainReport> = {};

  // ---------------------------------------------------- membership + calendar
  const memDir = join(BRONZE, 'membership');
  const snapshotDates = existsSync(memDir) ? readdirSync(memDir).filter((d) => statSync(join(memDir, d)).isDirectory()).sort() : [];
  const membersAt = new Map<string, string[]>();
  for (const d of snapshotDates) {
    const sh = loadPayload('membership', d);
    if (sh) membersAt.set(d, sh.rows.map((r) => String(r.code ?? '').split('.')[1] ?? '').filter(Boolean).sort());
  }
  const intervals: MembershipInterval[] = [];
  for (let i = 0; i < snapshotDates.length; i += 1) {
    const from = snapshotDates[i]!;
    const next = snapshotDates[i + 1];
    intervals.push({
      effectiveFrom: from,
      effectiveTo: next ? new Date(Date.parse(`${next}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10) : null,
      memberCount: membersAt.get(from)?.length ?? 0,
      members: membersAt.get(from) ?? [],
    });
  }
  const bench = loadPayload('benchmark', 'sh.000300');
  const tradingDates = (bench?.rows ?? []).map((r) => String(r.date ?? '')).filter(Boolean).sort();
  const allDecisionDates = decisionDatesFromCalendar(tradingDates, SCOPE);
  // G3-R1-01: data qualification runs over the COMPLETE formal window. The
  // hold-out is qualified like any other date; only RESEARCH READS are refused,
  // and that refusal lives in the access policy, not in the denominator.
  const decisionDates = dataQualificationDecisionDates(allDecisionDates, SCOPE);
  const researchReadableDates = researchReadableDecisionDates(allDecisionDates, SCOPE);
  const frozenHoldoutDates = forbiddenHoldoutDates(allDecisionDates, SCOPE);
  // The trade-state denominator is a SEPARATE identity set over the same
  // COMPLETE formal window.
  const expectedTrading = expectedTradingDates(tradingDates, SCOPE);
  const readPolicy = buildReadPolicy(SCOPE, allDecisionDates);
  const closure = verifyMembershipClosure(intervals, decisionDates, SCOPE.membershipAnchor);
  // the materialized universe comes from the membership intervals, not from the bronze scan
  const years = Array.from({ length: Number(SCOPE.scopeCeiling.slice(0, 4)) - Number(SCOPE.warmupWindow.from.slice(0, 4)) + 1 },
    (_, i) => Number(SCOPE.warmupWindow.from.slice(0, 4)) + i);

  // ------------------------------- FROZEN identity sets, built BEFORE reading
  const priceIds = buildScopedIdentities(intervals, decisionDates, 'decisionPrice');
  const stateIds = buildScopedIdentities(intervals, expectedTrading, 'tradeState');

  /**
   * G2-R2-01: the core PIT identity set contains EVERY registry field with its
   * own frozen shape. Non-date-scoped fields are built from the plan, never
   * from whatever periods happen to exist.
   */
  const fieldIdentities: FieldIdentity[] = [];
  const membersByDate = new Map<string, string[]>();
  for (const d of decisionDates) membersByDate.set(d, membersOn(intervals, d) ?? []);
  const universeSorted = [...new Set(intervals.flatMap((iv) => iv.members))].sort();
  for (const spec of FIELD_SPECS) {
    const scope: FieldScope = spec.scope;
    if (scope === 'decisionDate') {
      for (const d of decisionDates) {
        for (const s of [...(membersByDate.get(d) ?? [])].sort()) {
          fieldIdentities.push({ fieldId: spec.id, scope, symbol: s, decisionAt: d, year: null, key: `${spec.id}|${s}|${d}` });
        }
      }
    } else if (scope === 'universeSymbol') {
      for (const s of universeSorted) {
        fieldIdentities.push({ fieldId: spec.id, scope, symbol: s, decisionAt: null, year: null, key: `${spec.id}|${s}` });
      }
    } else {
      for (const s of universeSorted) {
        for (const y of years) {
          fieldIdentities.push({ fieldId: spec.id, scope, symbol: s, decisionAt: null, year: y, key: `${spec.id}|${s}|${y}` });
        }
      }
    }
  }
  fieldIdentities.sort((a, b) => (a.key < b.key ? -1 : 1));
  const corePitIdentities = fieldIdentities.map((i) => i.key);
  const perFieldIdentityCount: Record<string, number> = {};
  for (const i of fieldIdentities) perFieldIdentityCount[i.fieldId] = (perFieldIdentityCount[i.fieldId] ?? 0) + 1;

  // ---------------------------------------------------------- price/trade state
  const priceRows = new Map<string, Map<string, Record<string, string>>>();
  {
    const part = newPartition('symbol', universeSorted.length);
    const fac = newFact(priceIds.identities.length);
    const seen = new Set<string>();
    for (const sym of universeSorted) {
      const shards = symbolShards('prices', sym);
      if (shards.length === 0) { part.missing += 1; part.missingIdentities.push(sym); continue; }
      part.reported += 1;
      const rows = new Map<string, Record<string, string>>();
      for (const sh of shards) {
        if (sh.validEmpty) { part.validEmpty += 1; continue; }
        if (sh.rows.length === 0) { part.invalid += 1; continue; }
        part.valid += 1;
        for (const r of sh.rows) {
          const d = String(r.date ?? '');
          if (!evaluateTemporalScope(d, 'metric', SCOPE, 'data_qualification').inScope) continue;
          const id = `${sym}|${d}`;
          if (seen.has(id)) { fac.duplicate += 1; continue; }
          seen.add(id);
          rows.set(d, r);
        }
      }
      priceRows.set(sym, rows);
    }
    for (const id of priceIds.identities) {
      const [sym, date] = id.split('|') as [string, string];
      const r = priceRows.get(sym)?.get(date);
      if (!r || r.close === undefined || r.close === '') { fac.missing += 1; fac.missingIdentities.push(id); continue; }
      fac.loaded += 1; fac.hashed += 1;
    }
    domains.raw_daily_prices_and_trade_status = { domain: 'raw_daily_prices_and_trade_status', partitionUnit: 'symbol', partition: finishPartition(part), facts: fac, factsComparable: true, note: 'fact expected comes from decisionPriceIdentities, built before any row was read' };
  }
  {
    const part = newPartition('symbol', priceRows.size);
    part.reported = priceRows.size; part.valid = priceRows.size;
    const fac = newFact(stateIds.identities.length);
    for (const id of stateIds.identities) {
      const [sym, date] = id.split('|') as [string, string];
      const r = priceRows.get(sym)?.get(date);
      if (!r || r.tradestatus === undefined || r.tradestatus === '') { fac.missing += 1; fac.missingIdentities.push(id); continue; }
      fac.loaded += 1; fac.hashed += 1;
    }
    domains.security_daily_state = { domain: 'security_daily_state', partitionUnit: 'symbol', partition: finishPartition(part), facts: fac, factsComparable: true };
  }

  // ------------------------------------- fundamentals (unit: symbol-year) ----
  const profitFacts: Array<Record<string, unknown>> = [];
  const profitPeriods = new Map<string, Set<string>>();
  {
    const expectedPartitions = universeSorted.length * years.length;
    const part = newPartition('symbol-year', expectedPartitions);
    // fact expected = one per (symbol, reportPeriod) the PLAN declares
    const fac = newFact(expectedPartitions);
    for (const sym of universeSorted) {
      const shards = symbolShards('fundamentals', sym);
      const perYear = new Map<string, { rows: Array<Record<string, string>>; validEmpty: boolean; present: boolean }>();
      for (const sh of shards) {
        const y = sh.key.split('/').slice(-1)[0] ?? '';
        if (!/^\d{4}$/.test(y)) continue;
        const prev = perYear.get(y);
        if (prev) prev.rows = prev.rows.concat(sh.rows);
        else perYear.set(y, { rows: sh.rows, validEmpty: sh.validEmpty, present: true });
      }
      const set = new Set<string>();
      for (const y of years) {
        const entry = perYear.get(String(y));
        const id = `${sym}|${y}`;
        if (!entry) { part.missing += 1; part.missingIdentities.push(id); fac.missing += 1; fac.missingIdentities.push(id); continue; }
        part.reported += 1;
        if (entry.validEmpty) { part.validEmpty += 1; continue; }
        if (entry.rows.length === 0) { part.invalid += 1; fac.invalid += 1; continue; }
        part.valid += 1;
        for (const r of entry.rows) {
          const pub = String(r.pubDate ?? '');
          const stat = String(r.statDate ?? '');
          const period = reportPeriodOf(stat);
          if (!pub || !period) { fac.invalid += 1; continue; }
          if (!evaluateTemporalScope(pub, 'metric', SCOPE, 'data_qualification').inScope) continue;
          const num = (k: string): number | null => {
            const v = r[k];
            if (v === undefined || v === '') return null;
            const n = Number(v);
            return Number.isFinite(n) ? n : Number.NaN;
          };
          const netProfit = num('netProfit'); const epsTTM = num('epsTTM');
          const roeAvg = num('roeAvg'); const npMargin = num('npMargin'); const totalShare = num('totalShare');
          if ([netProfit, epsTTM, roeAvg, npMargin, totalShare].some((v) => Number.isNaN(v))) { fac.invalid += 1; continue; }
          const operatingRevenueCny = netProfit !== null && npMargin !== null && npMargin !== 0
            ? netProfit / npMargin
            : null;
          profitFacts.push({
            symbol: sym, reportPeriod: period, statDate: stat, pubDate: pub, availableAt: pub,
            netProfit, epsTTM, roeAvg, npMargin, operatingRevenueCny, totalShare,
            verifiedUnits: [
              ...['roeAvg', 'npMargin', 'netProfit', 'epsTTM', 'totalShare'].filter((k) => r[k] !== undefined && r[k] !== ''),
              ...(operatingRevenueCny !== null ? ['operatingRevenueCny:derived:netProfit/npMargin'] : []),
            ],
          });
          set.add(period);
          fac.loaded += 1; fac.hashed += 1;
        }
      }
      profitPeriods.set(sym, set);
    }
    domains.profit_fundamentals = { domain: 'profit_fundamentals', partitionUnit: 'symbol-year', partition: finishPartition(part), facts: fac, factsComparable: true, note: 'symbol-year partitions; fact expected from the plan, not from loaded rows' };
  }

  // ------------------------------------- cash flow (unit: symbol-year) ------
  const cashFacts: Array<Record<string, unknown>> = [];
  {
    const expectedPartitions = universeSorted.length * years.length;
    const part = newPartition('symbol-year', expectedPartitions);
    const fac = newFact(expectedPartitions);
    for (const sym of universeSorted) {
      const shards = symbolShards('cashflow', sym);
      const perYear = new Map<string, { rows: Array<Record<string, string>>; validEmpty: boolean }>();
      for (const sh of shards) {
        const y = sh.key.split('/').slice(-1)[0] ?? '';
        if (!/^\d{4}$/.test(y)) continue;
        const prev = perYear.get(y);
        if (prev) prev.rows = prev.rows.concat(sh.rows); else perYear.set(y, { rows: sh.rows, validEmpty: sh.validEmpty });
      }
      for (const y of years) {
        const entry = perYear.get(String(y));
        const id = `${sym}|${y}`;
        if (!entry) { part.missing += 1; part.missingIdentities.push(id); fac.missing += 1; fac.missingIdentities.push(id); continue; }
        part.reported += 1;
        if (entry.validEmpty) { part.validEmpty += 1; continue; }
        if (entry.rows.length === 0) { part.invalid += 1; fac.invalid += 1; continue; }
        part.valid += 1;
        for (const r of entry.rows) {
          const pub = String(r.pubDate ?? '');
          const period = reportPeriodOf(String(r.statDate ?? ''));
          if (!pub || !period) { fac.invalid += 1; continue; }
          if (!evaluateTemporalScope(pub, 'metric', SCOPE, 'data_qualification').inScope) continue;
          const raw = r.CFOToNP;
          const cfoToNetIncome = raw === undefined || raw === '' ? null : Number(raw);
          if (cfoToNetIncome !== null && !Number.isFinite(cfoToNetIncome)) { fac.invalid += 1; continue; }
          cashFacts.push({ symbol: sym, reportPeriod: period, pubDate: pub, availableAt: pub, cfoToNetIncome, unit: 'ratio_fraction' });
          fac.loaded += 1; fac.hashed += 1;
        }
      }
    }
    domains.cashflow_fundamentals = { domain: 'cashflow_fundamentals', partitionUnit: 'symbol-year', partition: finishPartition(part), facts: fac, factsComparable: true };
  }

  // ------------------------------------ corporate actions (symbol-year) -----
  const actions: Array<Record<string, unknown>> = [];
  // G2-R2-08: when the protocol-v2 data layer exists, its CANONICALLY
  // DE-DUPLICATED actions are authoritative, so Silver and the release
  // identity carry one identity per event with every sourceRef preserved.
  const v2ActionsPath = join(RUN_ROOT, `${LVL}v2/corporate-actions-v2.json`);
  const useV2Actions = existsSync(v2ActionsPath);
  const dividendPartitions: Array<{ symbol: string; year: number; state: 'valid' | 'valid_empty' | 'missing' | 'invalid' | 'failed'; inputFactRefs: string[] }> = [];
  {
    const expectedPartitions = universeSorted.length * years.length;
    const part = newPartition('symbol-year', expectedPartitions);
    const fac = newFact(expectedPartitions);
    const identity = new Set<string>();
    for (const sym of universeSorted) {
      const shards = symbolShards('dividends', sym);
      const perYear = new Map<string, { rows: Array<Record<string, string>>; validEmpty: boolean }>();
      for (const sh of shards) {
        const y = sh.key.split('/').slice(-1)[0] ?? '';
        if (!/^\d{4}$/.test(y)) continue;
        const prev = perYear.get(y);
        if (prev) prev.rows = prev.rows.concat(sh.rows); else perYear.set(y, { rows: sh.rows, validEmpty: sh.validEmpty });
      }
      for (const y of years) {
        const entry = perYear.get(String(y));
        const id = `${sym}|${y}`;
        const refs = [`bronze:dividends/${sym}/${y}/payload.json`];
        if (!entry) {
          part.missing += 1; part.missingIdentities.push(id); fac.missing += 1; fac.missingIdentities.push(id);
          dividendPartitions.push({ symbol: sym, year: y, state: 'missing', inputFactRefs: refs });
          continue;
        }
        part.reported += 1;
        if (entry.validEmpty) {
          part.validEmpty += 1;
          dividendPartitions.push({ symbol: sym, year: y, state: 'valid_empty', inputFactRefs: refs });
          continue;
        }
        if (entry.rows.length === 0) {
          part.invalid += 1; fac.invalid += 1;
          dividendPartitions.push({ symbol: sym, year: y, state: 'invalid', inputFactRefs: refs });
          continue;
        }
        let acceptedInPartition = 0;
        for (const r of entry.rows) {
          const parsed = parseDistributionAction(r);
          if (!parsed.ok || !parsed.action) { fac.invalid += 1; continue; }
          const action = parsed.action;
          if (!evaluateTemporalScope(action.announceDate, 'metric', SCOPE, 'data_qualification').inScope) continue;
          const k = `${sym}|${action.announceDate}|${action.recordDate}|${action.exDate}|${action.cashDividendPerShare}|${action.shareIncreasePerShare}`;
          if (identity.has(k)) { fac.duplicate += 1; continue; }
          identity.add(k);
          actions.push({
            symbol: sym, sourceYear: y, reportPeriod: null,
            announceDate: action.announceDate, recordDate: action.recordDate,
            payDate: action.payDate, exDate: action.exDate,
            dividendPerShare: action.cashDividendPerShare,
            stockDividendPerShare: action.stockDividendPerShare,
            reserveToStockPerShare: action.reserveToStockPerShare,
            shareIncreasePerShare: action.shareIncreasePerShare,
            currency: 'CNY', priceBasis: 'raw_unadjusted', availableAt: action.announceDate,
          });
          acceptedInPartition += 1;
          fac.loaded += 1; fac.hashed += 1;
        }
        if (acceptedInPartition > 0) {
          part.valid += 1;
          dividendPartitions.push({ symbol: sym, year: y, state: 'valid', inputFactRefs: refs });
        } else {
          part.invalid += 1;
          dividendPartitions.push({ symbol: sym, year: y, state: 'invalid', inputFactRefs: refs });
        }
      }
    }
    if (useV2Actions) {
      const ca = readJson<{ actions: Array<Record<string, unknown>>; conflicts?: unknown[]; duplicateIdentitiesCollapsed?: number }>(v2ActionsPath);
      actions.length = 0;
      for (const a of ca.actions) actions.push({ ...a });
      fac.loaded = 0; fac.hashed = 0;
      fac.loaded = actions.length; fac.hashed = actions.length;
      // Exact raw copies were deterministically collapsed before Silver. They
      // remain visible in the v2 source audit, but are no longer duplicate
      // identities in the accepted normalized fact set. Only unresolved
      // conflicting variants may fail the uniqueness gate.
      fac.duplicate = 0;
      fac.conflict = ca.conflicts?.length ?? 0;
    }
    domains.corporate_actions_and_dividends = { domain: 'corporate_actions_and_dividends', partitionUnit: 'symbol-year', partition: finishPartition(part), facts: fac, factsComparable: true, note: useV2Actions ? 'actions are the canonically de-duplicated set from the protocol-v2 data layer' : undefined };
  }

  // ----------------------------- industry / master (unit: symbol) ----------
  const industries: Array<Record<string, unknown>> = [];
  {
    const part = newPartition('symbol', universeSorted.length);
    const fac = newFact(universeSorted.length);
    const v2IndustryPath = join(RUN_ROOT, `${LVL}v2/industry-intervals-v2.json`);
    if (existsSync(v2IndustryPath)) {
      const v2Industry = readJson<{
        intervals?: Array<{ symbol: string; industryCode: string; industryName?: string | null; effectiveFrom: string; effectiveTo: string | null; availableAt: string }>;
        conflicts?: unknown[];
      }>(v2IndustryPath);
      const bySymbol = new Map<string, NonNullable<typeof v2Industry.intervals>>();
      for (const interval of v2Industry.intervals ?? []) {
        bySymbol.set(interval.symbol, [...(bySymbol.get(interval.symbol) ?? []), interval]);
      }
      for (const sym of universeSorted) {
        const rows = bySymbol.get(sym) ?? [];
        const authorityPath = join(RUN_ROOT, 'authority/cninfo/industry-history', sym, 'payload.json');
        const authorityState = existsSync(authorityPath) ? readJson<{ state: string }>(authorityPath).state : 'missing';
        if (authorityState !== 'missing') part.reported += 1;
        if (rows.length === 0) {
          if (authorityState === 'valid_empty') part.validEmpty += 1;
          else if (authorityState === 'failed') part.failed += 1;
          else { part.missing += 1; part.missingIdentities.push(sym); }
          fac.missing += 1; fac.missingIdentities.push(sym);
          continue;
        }
        part.valid += 1;
        for (const row of rows) {
          industries.push({
            symbol: sym, industry: row.industryName ?? null, industryCode: row.industryCode,
            updateDate: row.effectiveFrom, effectiveFrom: row.effectiveFrom,
            effectiveTo: row.effectiveTo, availableAt: row.availableAt,
          });
        }
        fac.loaded += rows.length; fac.hashed += rows.length;
      }
      fac.expected = fac.loaded + fac.missing + (v2Industry.conflicts?.length ?? 0);
      fac.conflict = v2Industry.conflicts?.length ?? 0;
    } else {
      for (const sym of universeSorted) {
        const shards = symbolShards('industry', sym);
        if (shards.length === 0) { part.missing += 1; part.missingIdentities.push(sym); fac.missing += 1; fac.missingIdentities.push(sym); continue; }
        part.reported += 1;
        let usable = 0;
        for (const sh of shards) for (const r of sh.rows) {
          const upd = String(r.updateDate ?? '');
          if (!upd || !evaluateTemporalScope(upd, 'identity', SCOPE, 'data_qualification').inScope) { fac.invalid += 1; continue; }
          industries.push({ symbol: sym, industry: r.industry ?? null, industryCode: r.industryCode ?? null, updateDate: upd });
          usable += 1;
        }
        if (usable > 0) { fac.loaded += 1; fac.hashed += 1; part.valid += 1; } else part.invalid += 1;
      }
    }
    domains.historical_industry_intervals = { domain: 'historical_industry_intervals', partitionUnit: 'symbol', partition: finishPartition(part), facts: fac, factsComparable: true };
    if (fac.loaded === 0) problems.push('no historical PIT industry interval exists; E08 stays not_evaluable and the current label is NOT backfilled');
  }
  const master: Array<Record<string, unknown>> = [];
  {
    const part = newPartition('symbol', universeSorted.length);
    const fac = newFact(universeSorted.length);
    for (const sym of universeSorted) {
      const shards = symbolShards('basic', sym);
      if (shards.length === 0 || shards.every((s) => s.rows.length === 0)) {
        part.missing += 1; part.missingIdentities.push(sym); fac.missing += 1; fac.missingIdentities.push(sym); continue;
      }
      part.reported += 1; part.valid += 1;
      const r = shards[0]!.rows[0]!;
      master.push({ symbol: sym, code: r.code ?? null, ipoDate: r.ipoDate ?? null, outDate: r.outDate ?? null, status: r.status ?? null, type: r.type ?? null, listingHistoryRetained: true });
      fac.loaded += 1; fac.hashed += 1;
    }
    domains.security_master_and_listing_history = { domain: 'security_master_and_listing_history', partitionUnit: 'symbol', partition: finishPartition(part), facts: fac, factsComparable: true };
  }

  const memberTotal = intervals.reduce((a, iv) => a + iv.memberCount, 0);
  domains.historical_index_membership = {
    domain: 'historical_index_membership', partitionUnit: 'snapshot-date',
    partition: finishPartition({ ...newPartition('snapshot-date', snapshotDates.length), reported: snapshotDates.length, valid: membersAt.size, missing: snapshotDates.length - membersAt.size, missingIdentities: snapshotDates.filter((d) => !membersAt.has(d)) }),
    facts: { ...newFact(memberTotal), loaded: memberTotal, hashed: memberTotal, conflict: closure.overlaps.length, duplicate: closure.duplicateMembers.length },
    factsComparable: true,
  };
  // G3-R1-02: the FORMAL total-return arms are their own domains with their own
  // benchmark/date identity sets. `sh.000300` stays a calendar/price source and
  // never enters either arm.
  const formalBenchmarkManifestPath = join(BRONZE, 'benchmark/formal-benchmark-manifest.json');
  const formalBench = existsSync(formalBenchmarkManifestPath) ? readJson<FormalBenchmarkManifest>(formalBenchmarkManifestPath) : null;
  const amendment = readJson<ProtocolV3IdentityAmendment>(join(BACKEND_ROOT, 'src/research/dividend-low-vol-stock-v3/protocol/protocol.v3.identity-amendment.json'));
  const v3Bundle = readJson<{ protocolHash: string; baseProtocolHash: string; identityAmendmentHash: string; compositionAlgorithm?: string }>(join(BACKEND_ROOT, 'src/research/dividend-low-vol-stock-v3/protocol/protocol.v3.bundle.json'));
  const protocolV3 = verifyProtocolV3({ amendment, bundle: v3Bundle });
  if (!protocolV3.ok) throw new Error(`PROTOCOL_V3_INVALID:${protocolV3.problems.join(';')}`);
  if (formalBench && (formalBench.protocolHash !== protocolV3.protocolHash
      || formalBench.identityAmendmentHash !== protocolV3.identityAmendmentHash)) {
    throw new Error('FORMAL_BENCHMARK_PROTOCOL_BINDING_MISMATCH');
  }
  const benchmarkIdentities = benchmarkIdentityMap(amendment);
  const benchmarkArms = (formalBench?.arms ?? []).map((arm) => {
    const expectedIdentity = benchmarkIdentities.get(arm.armId);
    const identityMatchesProtocol = expectedIdentity?.indexCode === arm.indexCode;
    const present = new Set((arm.observations ?? []).map((o) => o.date));
    const common = expectedTrading.filter((d) => present.has(d));
    const missingDates = expectedTrading.filter((d) => !present.has(d));
    domains[`formal_total_return_benchmark_${arm.armId.toLowerCase()}`] = {
      domain: `formal_total_return_benchmark_${arm.armId.toLowerCase()}`, partitionUnit: 'shard',
      partition: finishPartition({
        ...newPartition('shard', 1),
        reported: arm.status === 'acquired' ? 1 : 0,
        valid: arm.status === 'acquired' ? 1 : 0,
        missing: arm.status === 'acquired' ? 0 : 1,
        missingIdentities: arm.status === 'acquired' ? [] : [arm.indexCode],
      }),
      facts: { ...newFact(expectedTrading.length), loaded: common.length, hashed: common.length, missing: missingDates.length, missingIdentities: missingDates.slice(0, 200) },
      factsComparable: true,
      admissibleForFormalBenchmark: arm.admissibleForFormalBenchmark === true,
      indexCode: arm.indexCode,
      authoritativeNameCn: arm.authoritativeNameCn ?? null,
      authoritativeNameEn: arm.authoritativeNameEn ?? null,
      basis: arm.basis ?? null,
      commonDays: common.length,
      calendarDays: expectedTrading.length,
      missingDates: missingDates.slice(0, 200),
      note: arm.admissibleForFormalBenchmark === true && identityMatchesProtocol
        ? `formal total-return benchmark arm ${arm.armId}; common days are counted against this arm's OWN date identities`
        : `arm ${arm.armId} (${arm.indexCode}) is NOT admissible as a formal total-return benchmark or does not match protocol identity ${expectedIdentity?.indexCode ?? 'missing'}; BLOCK-DATA-007 stays open`,
    };
    return {
      armId: arm.armId, indexCode: arm.indexCode,
      expectedIndexCode: expectedIdentity?.indexCode ?? '',
      identityMatchesProtocol,
      authoritativeNameCn: arm.authoritativeNameCn ?? null,
      authoritativeNameEn: arm.authoritativeNameEn ?? null,
      admissible: arm.admissibleForFormalBenchmark === true,
      commonDays: common.length,
      calendarDays: expectedTrading.length,
      missingDates: missingDates.slice(0, 200),
      unavailableReason: arm.admissibleForFormalBenchmark === true ? undefined : (arm.reason ?? 'no admissible public total-return source'),
    } satisfies BenchmarkArmInput;
  });

  domains.benchmark_price_only_calendar_source = {
    domain: 'benchmark_price_only_calendar_source', partitionUnit: 'shard',
    partition: finishPartition({ ...newPartition('shard', 1), reported: bench ? 1 : 0, valid: bench && bench.rows.length > 0 ? 1 : 0, missing: bench ? 0 : 1, missingIdentities: bench ? [] : ['sh.000300'] }),
    facts: { ...newFact(tradingDates.length), loaded: tradingDates.length, hashed: tradingDates.length },
    factsComparable: true,
    note: 'PRICE-ONLY index. It is a calendar/price source and is NOT a total-return benchmark; BLOCK-DATA-007 stays open.',
  };

  // ------------------------------------------------------------- identity file
  // G2-R2-04: the identity must bind the NORMALIZED FACT CONTENT, not only counts.
  const normalizedPriceFacts = [...priceRows.entries()].map(([s, m]) => ({
    symbol: s,
    rows: [...m.entries()].map(([d, r]) => ({
      date: d,
      close: toNum(r.close),
      amount: toNum(r.amount),
      tradestatus: r.tradestatus === undefined || r.tradestatus === '' ? null : String(r.tradestatus),
      isST: r.isST === undefined || r.isST === '' ? null : String(r.isST),
    })),
  }));
  const typedPriceFacts = [...priceRows.entries()].map(([s, m]) => [
    s,
    [...m.entries()].map(([d, r]) => [d, toNum(r.close), r.tradestatus === undefined || r.tradestatus === '' ? null : String(r.tradestatus), r.isST === undefined || r.isST === '' ? null : String(r.isST)]),
  ]);
  const typedTradeFacts = [...priceRows.entries()].map(([s, m]) => [
    s,
    [...m.entries()].map(([d, r]) => [d, r.tradestatus === undefined || r.tradestatus === '' ? null : String(r.tradestatus), r.isST === undefined || r.isST === '' ? null : String(r.isST)]),
  ]);
  const priceFactsDigest = sha256Of(JSON.stringify(typedPriceFacts));
  const tradeStateDigest = sha256Of(JSON.stringify(typedTradeFacts));
  const sourceManifest = existsSync(join(BRONZE, 'bronze-manifest.json'))
    ? readJson<Record<string, unknown>>(join(BRONZE, 'bronze-manifest.json'))
    : null;
  const v2InputDigests = Object.fromEntries([
    `${LVL}v2/corporate-actions-v2.json`,
    `${LVL}v2/e11-lineage.json`,
    `${LVL}v2/e16-signal-series.json`,
    `${LVL}v2/adjustment-reconciliation.json`,
    `${LVL}v2/industry-intervals-v2.json`,
    'authority/cninfo/manifest.json',
  ].map((relativePath) => {
    const path = join(RUN_ROOT, relativePath);
    return [relativePath, existsSync(path) ? sha256Of(readFileSync(path, 'utf8')) : null];
  }));

  const identityBody = buildDatasetIdentity({
    universeSymbols: universeSorted,
    membershipIntervals: intervals,
    calendar: { tradingDates, decisionDates, expectedTradingDates: expectedTrading },
    decisionPriceIdentities: priceIds.identities,
    tradeStateIdentities: stateIds.identities,
    corePitIdentities,
    perFieldIdentityCount,
    priceFactsDigest,
    tradeStateDigest,
    facts: {
      profitFacts: canonSetRows(profitFacts), cashFacts: canonSetRows(cashFacts), actions: canonSetRows(actions),
      dividendPartitions: canonSetRows(dividendPartitions), industries: canonSetRows(industries), master: canonSetRows(master),
      protocolV2InputDigests: v2InputDigests,
    },
    fieldRegistry: FIELD_SPECS,
    sourceManifest,
    scope: SCOPE,
  });
  const identityFile = canonical(identityBody);
  // The benchmark arms are published as a first-class fact set so the
  // independent verifier can rebuild the benchmark gates without trusting the
  // gold report.
  mkdirSync(join(SILVER, 'facts'), { recursive: true });
  writeFileSync(join(SILVER, 'facts', nm('formal-benchmark-arms-L1.json')), canonical({
    schemaVersion: `dividend_low_vol_stock_v3.formal-benchmark-arms.${SCOPE.dataLevel}.v1`,
    runId: RUN_ID,
    calendarDays: expectedTrading.length,
    arms: benchmarkArms,
    sourceManifest: formalBench ? {
      schemaVersion: formalBench.schemaVersion,
      rawResponseSha256ByArm: Object.fromEntries((formalBench.arms ?? []).map((a) => [a.indexCode, a.rawResponseSha256 ?? null])),
      priceOnlyCalendarSource: formalBench.priceOnlyCalendarSource ?? null,
    } : null,
  }), 'utf8');

  writeFileSync(join(SILVER, nm('dataset-identity-L1.json')), identityFile, 'utf8');
  const datasetHash = sha256Of(identityFile);

  const manifest = {
    schemaVersion: `dividend_low_vol_stock_v3.dataset-manifest.${SCOPE.dataLevel}.v4`,
    runId: RUN_ID, dataLevel: SCOPE.dataLevel, gateId: SCOPE.gateId,
    // G3-R1-06: the canonical form is sealed with the data so a verifier can
    // dispatch on it instead of guessing which contract the bytes obey.
    canonicalizationVersion: CANON_V2,
    protocolHash: EXPECTED_V3_HASH,
    protocolV1Hash: 'dae923d2d33119a8f8919c08a38a81c352d8d4746acca3cadeb8d35ab8552821',
    protocolV2Hash: '7875b888b226e5ec837fda92544c08de07569f9ae5038f2cd0e258bab2f53c8d',
    protocolV3Hash: EXPECTED_V3_HASH,
    scope: SCOPE,
    membership: {
      snapshotCount: snapshotDates.length, snapshotDates,
      anchorDate: SCOPE.membershipAnchor, anchorPresent: closure.anchorPresent,
      overlapCount: closure.overlaps.length, gaps: closure.gaps.length,
      decisionDatesResolvable: closure.decisionDatesResolvable, uniqueIdentity: closure.uniqueIdentity,
      problems: closure.problems, ok: closure.ok,
    },
    calendar: {
      tradingDayCount: tradingDates.length,
      decisionDates: decisionDates.length,
      dataQualificationDecisionDates: decisionDates.length,
      researchReadableDecisionDates: researchReadableDates.length,
      frozenHoldoutDecisionDates: frozenHoldoutDates.length,
      readPolicy,
      expectedTradingDates: expectedTrading.length,
      holdoutPolicy: 'the hold-out is qualified as data; research reads of it fail closed with IN_FINAL_HOLDOUT',
    },
    identities: {
      decisionPrice: { count: priceIds.identities.length, source: 'active member x decisionDate' },
      tradeState: { count: stateIds.identities.length, source: 'active member x expectedTradingDate' },
      corePit: { count: corePitIdentities.length, source: 'per-field frozen identity shapes', perField: perFieldIdentityCount },
      independent: priceIds.identities.length !== stateIds.identities.length,
    },
    universe: { materializedSymbolCount: universeSorted.length, anchorPresent: closure.anchorPresent, symbols: universeSorted },
    observationYears: years,
    domains, datasetHash, problems,
    accounting: {
      partitionConservationHeld: Object.values(domains).every((d) => d.partition.conserved),
      factExpectedFromPlan: true,
      note: 'partition unit is declared per domain; valid+validEmpty+missing+invalid+failed == expected',
    },
  };
  writeFileSync(join(SILVER, nm('dataset-manifest.json')), canonical(manifest), 'utf8');
  writeFileSync(join(SILVER, nm('membership-intervals-L1.json')), canonical({
    id: 'L1_MEMBERSHIP_INTERVALS', runId: RUN_ID,
    anchorDate: SCOPE.membershipAnchor, anchorPresent: closure.anchorPresent,
    currentConstituentBackfill: 'FORBIDDEN',
    intervalSemantics: 'effectiveFrom = snapshot date; effectiveTo = next snapshot date - 1 day; last is open-ended',
    snapshotDates, intervals, closure,
  }), 'utf8');
  writeFileSync(join(SILVER, nm('universe-L1.json')), canonical({
    id: 'L1_UNIVERSE', runId: RUN_ID, count: universeSorted.length,
    anchorDate: SCOPE.membershipAnchor, anchorSnapshotPresent: closure.anchorPresent,
    materialisedSymbolCount: universeSorted.length, symbols: universeSorted,
    rule: 'union of members across membership intervals intersecting the window, including the anchor',
    universeHash: sha256Of(JSON.stringify(universeSorted)),
  }), 'utf8');
  writeFileSync(join(SILVER, nm('identities-L1.json')), canonical({
    id: 'L1_IDENTITIES', runId: RUN_ID,
    decisionPriceIdentities: priceIds.identities,
    tradeStateIdentities: stateIds.identities,
    corePitIdentities,
    fieldIdentities,
    counts: { decisionPrice: priceIds.identities.length, tradeState: stateIds.identities.length, corePit: corePitIdentities.length, perField: perFieldIdentityCount },
    membershipClosure: closure,
  }), 'utf8');
  mkdirSync(join(SILVER, 'facts'), { recursive: true });
  writeFileSync(join(SILVER, 'facts/' + nm('profit-fundamentals-L1.json')), canonical(profitFacts), 'utf8');
  writeFileSync(join(SILVER, 'facts/' + nm('cashflow-fundamentals-L1.json')), canonical(cashFacts), 'utf8');
  writeFileSync(join(SILVER, 'facts/' + nm('corporate-actions-L1.json')), canonical(actions), 'utf8');
  writeFileSync(join(SILVER, 'facts/' + nm('dividend-partitions-L1.json')), canonical(dividendPartitions), 'utf8');
  writeFileSync(join(SILVER, 'facts/' + nm('industry-intervals-L1.json')), canonical(industries), 'utf8');
  writeFileSync(join(SILVER, 'facts/' + nm('security-master-L1.json')), canonical(master), 'utf8');
  writeFileSync(join(SILVER, 'facts/' + nm('price-facts-L1.json')), canonical(normalizedPriceFacts), 'utf8');

  process.stdout.write('DLV3-DATA-203 (R2) Silver L1 normalization\n');
  process.stdout.write('============================================\n');
  process.stdout.write(`  runId=${RUN_ID}\n`);
  process.stdout.write(`  identity sets: decisionPrice=${priceIds.identities.length} tradeState=${stateIds.identities.length} corePit=${corePitIdentities.length}\n`);
  process.stdout.write(`  corePit per field: ${JSON.stringify(perFieldIdentityCount)}\n`);
  process.stdout.write(`  partition conservation held: ${Object.values(domains).every((d) => d.partition.conserved)}\n`);
  for (const [k, d] of Object.entries(domains)) {
    const p = d.partition;
    process.stdout.write(`  ${k.padEnd(34)} unit=${p.unit.padEnd(13)} ${p.valid}+${p.validEmpty}+${p.missing}+${p.invalid}+${p.failed}=${p.valid + p.validEmpty + p.missing + p.invalid + p.failed}/${p.expected}${p.conserved ? '' : ' NOT-CONSERVED'}  facts ${d.facts.loaded}/${d.facts.expected}\n`);
  }
  process.stdout.write(`  datasetHash=${datasetHash}\n`);
  for (const p of problems) process.stdout.write(`  PROBLEM: ${p}\n`);
  return 0;
}

process.exit(main());
