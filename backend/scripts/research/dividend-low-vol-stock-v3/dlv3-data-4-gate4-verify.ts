#!/usr/bin/env node
/**
 * DLV3-206-G4-R1 — the INDEPENDENT Gate 4 verifier.
 *
 * The verifier is read-only and it is INDEPENDENT of the production selection
 * code. It may share the sealed constants and the authoritative E01..E17
 * evaluator, but it must NOT import the production score-input mapping, the
 * signal-history adapter, the industry accessor, the score maths, the ranking
 * or the allocation. Every one of those is re-implemented HERE, from the sealed
 * protocol bytes, so a defect in the production implementation cannot hide
 * behind the same code.
 *
 * It compares EVERY score input, EVERY score component, the serialized score,
 * the ranking, the allocation and the summaries — not only the selected set.
 */

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { canonicalJson } from '../../../src/research/dividend-low-vol-stock-v3/data/l1-scope.js';
import {
  evaluateField, type FieldEvaluation, type FieldFacts, type FieldIdentity,
} from '../../../src/research/dividend-low-vol-stock-v3/data/l1-field-evaluation.js';
import {
  ALLOCATION, TERMINAL_STATES, type TerminalState,
} from '../../../src/research/dividend-low-vol-stock-v3/selection/contracts.js';

const argv = process.argv.slice(2);
function arg(name: string, dflt = ''): string {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] !== undefined && !argv[i + 1]!.startsWith('--') ? argv[i + 1]! : dflt;
}
const DIR = arg('dir');
const UPSTREAM = arg('upstream');
const NEGATIVE = argv.includes('--negative');
const MODE = arg('mode', 'full');

const sha256Of = (v: string | Buffer): string => createHash('sha256').update(v).digest('hex');
const readJson = <T>(p: string): T => JSON.parse(readFileSync(p, 'utf8')) as T;

interface Problem { code: string; message: string }

function artefact(root: string, rel: string): string {
  const direct = join(root, rel);
  if (existsSync(direct)) return direct;
  const parts = rel.split('/');
  const base = parts.pop()!;
  const dir = join(root, ...parts);
  const hit = readdirSync(dir).find((n) => n.toLowerCase() === base.toLowerCase());
  if (!hit) throw new Error(`artefact not found: ${rel}`);
  return join(dir, hit);
}

// ===========================================================================
// The verifier's own loader of the SEALED upstream bytes.
// ===========================================================================

interface PriceRow { date: string; close: number | null; amount: number | null; tradestatus: string | null; isST: string | null }
interface V2Interval { symbol: string; industryCode: string; industryName: string | null; effectiveFrom: string; effectiveTo: string | null; availableAt: string }
interface SignalWindow { decisionAt: string; symbol: string; returns: number[] }

interface UpstreamFacts {
  prices: Map<string, Map<string, PriceRow>>;
  profit: Map<string, Array<Record<string, unknown>>>;
  cash: Map<string, Array<Record<string, unknown>>>;
  actions: Map<string, Array<Record<string, unknown>>>;
  partitions: Map<string, { symbol: string; year: number; state: string; inputFactRefs: string[] }>;
  master: Map<string, { symbol: string; code: string | null; ipoDate: string | null; outDate: string | null; status?: string | null; type?: string | null }>;
  intervals: Array<{ effectiveFrom: string; effectiveTo: string | null; members: string[] }>;
  v2Industries: Map<string, V2Interval[]>;
  industryFacts: Array<{ symbol: string; industry: string | null; industryCode: string | null; updateDate: string }>;
  signalWindows: Map<string, SignalWindow>;
  annual: Map<string, Map<string, { operatingRevenueCny: number | null; attributableNetProfitCny: number | null; roeAvg: number | null; availableAt: string }>>;
  payoutByPeriod: Map<string, number>;
  tradingDates: string[];
  signalSourceSha256: string;
}

function groupBySymbol<T extends { symbol: string }>(rows: T[]): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const r of rows) m.set(r.symbol, [...(m.get(r.symbol) ?? []), r]);
  return m;
}

function loadUpstreamFacts(root: string): UpstreamFacts {
  const prices = readJson<Array<{ symbol: string; rows: PriceRow[] }>>(artefact(root, 'price-facts-l2.json'));
  const profit = readJson<Array<{ symbol: string; [key: string]: unknown }>>(artefact(root, 'profit-fundamentals-l2.json'));
  const cash = readJson<Array<{ symbol: string; [key: string]: unknown }>>(artefact(root, 'cashflow-fundamentals-l2.json'));
  const silverActions = readJson<Array<{ symbol: string; [key: string]: unknown }>>(artefact(root, 'corporate-actions-l2.json'));
  const v2Actions = readJson<{ actions?: Array<{ symbol: string; [key: string]: unknown }> }>(artefact(root, 'l2v2/corporate-actions-v2.json'));
  const master = readJson<Array<Record<string, unknown>>>(artefact(root, 'security-master-l2.json'));
  const partitions = readJson<Array<Record<string, unknown>>>(artefact(root, 'dividend-partitions-l2.json'));
  const v2Industries = readJson<{ intervals?: V2Interval[] }>(artefact(root, 'l2v2/industry-intervals-v2.json'));
  const signal = readJson<{ windows?: SignalWindow[] }>(artefact(root, 'l2v2/e16-signal-series.json'));
  const lineage = readJson<{ rows?: Array<{ symbol: string; reportPeriod: string | null; dividendPerShare: number }> }>(artefact(root, 'l2v2/e11-lineage.json'));
  const membership = readJson<{ intervals?: Array<{ effectiveFrom: string; effectiveTo: string | null; members: string[] }> }>(artefact(root, 'membership-intervals-l2.json'));
  const industryFacts = readJson<Array<{ symbol: string; industry: string | null; industryCode: string | null; updateDate: string }>>(artefact(root, 'industry-intervals-l2.json'));
  const benchmark = readJson<{ rows?: Array<{ date: string }> }>(artefact(root, 'benchmark-calendar-source-l2.json'));

  const out: UpstreamFacts = {
    prices: new Map(),
    profit: groupBySymbol(profit),
    cash: groupBySymbol(cash),
    actions: groupBySymbol(v2Actions.actions ?? silverActions),
    partitions: new Map(),
    master: new Map(),
    intervals: membership.intervals ?? [],
    v2Industries: new Map(),
    industryFacts,
    signalWindows: new Map(),
    annual: new Map(),
    payoutByPeriod: new Map(),
    tradingDates: (benchmark.rows ?? []).map((r) => r.date).filter(Boolean).sort(),
    signalSourceSha256: sha256Of(readFileSync(artefact(root, 'l2v2/e16-signal-series.json'))),
  };
  for (const e of prices) out.prices.set(e.symbol, new Map(e.rows.map((r) => [r.date, r])));
  for (const r of partitions) {
    const row = r as unknown as { symbol: string; year: number; state: string; inputFactRefs: string[] };
    out.partitions.set(`${row.symbol}|${row.year}`, row);
  }
  for (const r of master) {
    const row = r as unknown as { symbol: string; code: string | null; ipoDate: string | null; outDate: string | null; status?: string | null; type?: string | null };
    out.master.set(row.symbol, row);
  }
  for (const iv of v2Industries.intervals ?? []) out.v2Industries.set(iv.symbol, [...(out.v2Industries.get(iv.symbol) ?? []), iv]);
  for (const w of signal.windows ?? []) out.signalWindows.set(`${w.symbol}|${w.decisionAt}`, w);
  for (const s of out.profit.keys()) out.annual.set(s, new Map());
  for (const r of profit) {
    if (!/Q4$/.test(String(r['reportPeriod']))) continue;
    const sym = String(r['symbol']);
    out.annual.get(sym)?.set(String(r['reportPeriod']), {
      operatingRevenueCny: (r['operatingRevenueCny'] as number | null) ?? null,
      attributableNetProfitCny: (r['netProfit'] as number | null) ?? null,
      roeAvg: (r['roeAvg'] as number | null) ?? null,
      availableAt: String(r['availableAt']),
    });
  }
  for (const r of lineage.rows ?? []) {
    if (!r.reportPeriod) continue;
    const key = `${r.symbol}|${r.reportPeriod}`;
    out.payoutByPeriod.set(key, (out.payoutByPeriod.get(key) ?? 0) + r.dividendPerShare);
  }
  return out;
}

// ===========================================================================
// The verifier's own identity derivation and E01..E17 evaluation.
// ===========================================================================

function membersOn(intervals: UpstreamFacts['intervals'], date: string): string[] | null {
  const hits = intervals.filter((iv) => iv.effectiveFrom <= date && (iv.effectiveTo === null || date <= iv.effectiveTo));
  return hits.length === 1 ? hits[0]!.members : null;
}

function decisionDatesFromCalendar(tradingDates: string[], from: string, to: string): string[] {
  const byMonth = new Map<string, string[]>();
  for (const d of tradingDates) {
    if (d < from || d > to) continue;
    const k = d.slice(0, 7);
    byMonth.set(k, [...(byMonth.get(k) ?? []), d]);
  }
  return [...byMonth.keys()].sort().map((k) => byMonth.get(k)!.sort().slice(-1)[0]!);
}

const HOLDOUT_FROM = '2025-10-01';
const WINDOW_FROM = '2021-10-01';
const WINDOW_TO = '2026-09-30';
const DECISION_FIELDS = ['E01', 'E03', 'E04', 'E06', 'E07', 'E08', 'E09', 'E10', 'E11', 'E12', 'E13', 'E14', 'E15', 'E16', 'E17'];

function buildFacts(u: UpstreamFacts): FieldFacts {
  const v2 = {
    industryIntervals: new Map<string, V2Interval[]>(),
    signalWindows: new Map<string, SignalWindow>(),
    annualFundamentals: u.annual,
    payoutByPeriod: u.payoutByPeriod,
    dependencyEvaluations: new Map(),
    conservationHeld: true,
    dependencySetPresent: true,
    sourceManifestPresent: true,
    accountingPresent: true,
  };
  for (const [sym, list] of u.v2Industries) v2.industryIntervals.set(sym, list);
  for (const [k, w] of u.signalWindows) v2.signalWindows.set(k, w);
  const master = new Map<string, { symbol: string; code: string | null; ipoDate: string | null; outDate: string | null; status?: string | null; type?: string | null }>();
  for (const [k, v] of u.master) master.set(k, v);
  // The historical industry facts are needed: the E11 payout band and the E13
  // sector exemption are decided from them.
  const industry = new Map<string, Array<{ symbol: string; industry: string | null; industryCode: string | null; updateDate: string }>>();
  for (const row of u.industryFacts) {
    industry.set(row.symbol, [...(industry.get(row.symbol) ?? []), row]);
  }
  return {
    prices: u.prices,
    profit: u.profit as never,
    cash: u.cash as never,
    actions: u.actions as never,
    dividendPartitions: u.partitions as never,
    industry: industry as never,
    master,
    intervals: u.intervals as never,
    v2: v2 as never,
  };
}

function independentE05(facts: FieldFacts, decisionAt: string, symbol: string, year: number): FieldEvaluation {
  const identity: FieldIdentity = { fieldId: 'E05', scope: 'symbolYear', symbol, decisionAt: null, year, key: `E05|${symbol}|${year}` };
  const periods = [year - 2, year - 1, year];
  const observations = periods.map((periodYear) => {
    const partition = facts.dividendPartitions.get(`${symbol}|${periodYear}`);
    const actions = (facts.actions.get(symbol) ?? []).filter((action) => action.sourceYear === periodYear && action.availableAt <= decisionAt);
    return { periodYear, partition, actions };
  });
  const refs = observations.flatMap(({ periodYear, partition, actions }) => [
    ...(partition?.inputFactRefs ?? []).map((ref) => `partition:${periodYear}|${ref}`),
    ...actions.map((action) => `action:${periodYear}|action:${symbol}|${action.sourceYear}|${action.announceDate}`),
  ]);
  const availableAtMax = observations.flatMap(({ actions }) => actions.map((action) => action.availableAt)).sort().at(-1) ?? null;
  const empty = observations.find(({ partition }) => partition?.state === 'valid_empty');
  if (empty) return { identity, decisionAt: null, year, inputFactRefs: refs, availableAtMax: null, value: null, unit: 'cny_per_share', evidenceState: 'missing', eligibility: 'not_evaluable', reasonCode: 'DIVIDEND_EMPTY_PARTITION_NOT_PIT_CLOSED' };
  const bad = observations.find(({ partition, actions }) => !partition || partition.state === 'missing' || partition.state === 'invalid' || partition.state === 'failed' || actions.length === 0);
  if (bad) {
    const state = bad.partition?.state === 'invalid' || bad.partition?.state === 'failed' ? 'invalid' : 'missing';
    const reasonCode = !bad.partition || bad.partition.state === 'missing' ? 'DIVIDEND_PARTITION_MISSING'
      : bad.partition.state === 'invalid' || bad.partition.state === 'failed' ? `DIVIDEND_PARTITION_${bad.partition.state.toUpperCase()}`
        : 'DIVIDEND_NOT_VISIBLE_AT_DECISION';
    return { identity, decisionAt: null, year, inputFactRefs: refs, availableAtMax, value: null, unit: 'cny_per_share', evidenceState: state, eligibility: 'not_evaluable', reasonCode };
  }
  const totals = observations.map(({ actions }) => actions.reduce((sum, action) => sum + action.dividendPerShare, 0));
  const consecutive = totals.every((value) => value > 0);
  return {
    identity, decisionAt: null, year, inputFactRefs: refs, availableAtMax,
    value: totals.at(-1)!, unit: 'cny_per_share', evidenceState: 'verified',
    eligibility: consecutive ? 'pass' : 'fail',
    reasonCode: consecutive ? 'THREE_VISIBLE_CASH_DIVIDEND_YEARS' : 'THREE_YEAR_DIVIDEND_RULE_FAILED',
  };
}

function independentE17(facts: FieldFacts, decisionAt: string, symbol: string, dependencies: readonly FieldEvaluation[]): FieldEvaluation {
  const identity: FieldIdentity = { fieldId: 'E17', scope: 'decisionDate', symbol, decisionAt, year: null, key: `E17|${symbol}|${decisionAt}` };
  const byField = new Map(dependencies.map((evaluation) => [evaluation.identity.fieldId, evaluation]));
  const required = Array.from({ length: 16 }, (_, index) => `E${String(index + 1).padStart(2, '0')}`);
  const flags = required.map((fieldId) => {
    const evaluation = byField.get(fieldId);
    const verified = evaluation?.evidenceState === 'verified';
    return { verified, pinned: verified && evaluation!.inputFactRefs.length > 0, temporal: verified && evaluation!.availableAtMax !== null && evaluation!.availableAtMax <= decisionAt };
  });
  const verified = flags.filter((flag) => flag.verified).length;
  const pinned = flags.filter((flag) => flag.verified && flag.pinned).length;
  const temporal = flags.filter((flag) => flag.verified && flag.temporal).length;
  const score = 50 * verified / 16
    + 20 * (verified === 0 ? 0 : pinned / verified)
    + 20 * (verified === 0 ? 0 : temporal / verified)
    + 10 * (facts.v2?.conservationHeld ? 1 : 0);
  return {
    identity, decisionAt, year: null,
    inputFactRefs: required.map((fieldId) => `dep:${fieldId}|${symbol}|${decisionAt}`),
    availableAtMax: dependencies.map((evaluation) => evaluation.availableAtMax).filter((value): value is string => typeof value === 'string').sort().at(-1) ?? null,
    value: score, unit: 'score_0_100', evidenceState: 'verified', eligibility: score >= 50 ? 'pass' : 'fail', reasonCode: 'EVIDENCE_QUALITY_SCORE',
  };
}

function evaluateIdentity(facts: FieldFacts, decisionAt: string, symbol: string): FieldEvaluation[] {
  const identities = [
    ...DECISION_FIELDS.filter((fieldId) => fieldId !== 'E17').map((fieldId) => ({ fieldId, scope: 'decisionDate' as const, symbol, decisionAt, year: null, key: `${fieldId}|${symbol}|${decisionAt}` })),
    { fieldId: 'E02', scope: 'universeSymbol' as const, symbol, decisionAt: null, year: null, key: `E02|${symbol}` },
  ];
  // The year-scoped field has no decision date of its own, so the most recent
  // year whose three-period window is fully visible at the decision instant is
  // used. The facts it may see are the ones announced by then.
  const visibleFacts: FieldFacts = {
    ...facts,
    actions: new Map([...facts.actions].map(([s, rows]) => [s, rows.filter((a) => a.availableAt <= decisionAt)])),
  };
  const year = Number(decisionAt.slice(0, 4));
  let chosen: FieldEvaluation | null = null;
  let fallback: FieldEvaluation | null = null;
  for (let y = year; y >= year - 3; y -= 1) {
    const ev = independentE05(visibleFacts, decisionAt, symbol, y);
    fallback ??= ev;
    if (ev.evidenceState === 'verified') { chosen = ev; break; }
  }
  const e05 = chosen ?? fallback!;
  const evaluated = [...identities.map((identity) => evaluateField(identity, visibleFacts)), e05];
  evaluated.push(independentE17(visibleFacts, decisionAt, symbol, evaluated));
  return evaluated.sort((a, b) => (a.identity.fieldId < b.identity.fieldId ? -1 : 1));
}

// ===========================================================================
// The verifier's OWN input mapping, signal series, applicability and score.
// ===========================================================================

interface ScoreInput {
  symbol: string;
  decisionAt: string;
  industry: string | null;
  industryCode: string | null;
  leaderScore?: number;
  lowVolScore?: number;
  evidenceQualityScore?: number;
  payoutRatio?: number;
  operatingCashFlowToNetProfit?: number;
  totalMarketCap?: number;
  avgTurnoverAmount60?: number;
  price?: number;
  ttmDividendPerShare?: number;
  dividendRecords: Array<{ year: number; dividendPerShare: number }>;
  history: Array<{ date: string; close: number; amount: number | undefined }>;
  isST: boolean;
  isSuspended: boolean;
  isDelisted: boolean;
  listingAgeDays?: number;
  signalHistoryBasis: string | null;
  signalHistoryDigest: string | null;
  signalHistorySource: string | null;
  signalHistorySourceSha256: string | null;
  applicability: Record<string, string>;
  evidenceRefs: string[];
  availableAtMax: string | null;
}

const EXEMPT_REASONS = new Set(['OCF_TO_NET_INCOME_FINANCIAL_EXEMPT']);

function independentApplicability(evals: readonly FieldEvaluation[]): Record<string, 'applicable' | 'not_applicable' | 'unresolved'> {
  const by = new Map(evals.map((e) => [e.identity.fieldId, e]));
  const verified = (id: string): boolean => by.get(id)?.evidenceState === 'verified';
  const exempt = (id: string): boolean => EXEMPT_REASONS.has(by.get(id)?.reasonCode ?? '');
  const notEvaluable = (id: string): boolean => by.get(id)?.eligibility === 'not_evaluable';
  const map: Record<string, 'applicable' | 'not_applicable' | 'unresolved'> = {
    leaderScore: verified('E08') ? 'applicable' : 'unresolved',
    lowVolScore: verified('E16') ? 'applicable' : 'unresolved',
    evidenceQualityScore: verified('E17') ? 'applicable' : 'unresolved',
    payoutRatio: verified('E11') ? (exempt('E11') ? 'not_applicable' : 'applicable') : 'unresolved',
    operatingCashFlowToNetProfit: verified('E13') ? (exempt('E13') ? 'not_applicable' : 'applicable') : 'unresolved',
    totalMarketCap: verified('E10') ? 'applicable' : 'unresolved',
    avgTurnoverAmount60: verified('E09') ? 'applicable' : 'unresolved',
    signalHistory: 'applicable',
    dividendRecords: 'applicable',
    industry: verified('E08') ? 'applicable' : 'unresolved',
  };
  for (const [id, key] of [['E08', 'leaderScore'], ['E11', 'payoutRatio'], ['E13', 'operatingCashFlowToNetProfit']] as const) {
    if (notEvaluable(id) && !exempt(id)) map[key] = 'unresolved';
  }
  return map;
}

/** The verifier's own PIT-visible industry decision. */
function independentIndustry(u: UpstreamFacts, symbol: string, decisionAt: string): { code: string | null; name: string | null } {
  const visible = (u.v2Industries.get(symbol) ?? []).filter((iv) => (
    iv.effectiveFrom <= decisionAt && (iv.effectiveTo === null || decisionAt < iv.effectiveTo) && iv.availableAt <= decisionAt
  ));
  if (visible.length !== 1) return { code: null, name: null };
  return { code: visible[0]!.industryCode, name: visible[0]!.industryName ?? null };
}

/** The verifier's own signal window: 251 trading dates ending at the decision instant. */
function independentWindowDates(tradingDates: string[], decisionAt: string): string[] {
  return tradingDates.filter((d) => d <= decisionAt).slice(-251);
}

/** The verifier's own canonical signal path, anchored at the raw close. */
function independentSignalPath(
  u: UpstreamFacts, symbol: string, decisionAt: string, mode: 'signal' | 'raw',
): { dates: string[]; levels: number[]; returns: number[] } | undefined {
  if (mode === 'raw') {
    const rows = [...(u.prices.get(symbol)?.entries() ?? [])].filter(([d]) => d <= decisionAt).sort((a, b) => (a[0] < b[0] ? -1 : 1));
    return { dates: rows.map(([d]) => d), levels: rows.map(([, r]) => r.close ?? NaN), returns: [] };
  }
  const win = u.signalWindows.get(`${symbol}|${decisionAt}`);
  if (!win || win.returns.length !== 250) return undefined;
  const dates = independentWindowDates(u.tradingDates, decisionAt);
  if (dates.length !== 251) return undefined;
  const anchor = u.prices.get(symbol)?.get(decisionAt)?.close ?? undefined;
  if (anchor === undefined || anchor === null || !(anchor > 0)) return undefined;
  const levels: number[] = [1];
  for (const r of win.returns) levels.push(levels[levels.length - 1]! * Math.exp(r));
  const scale = anchor / levels[levels.length - 1]!;
  return { dates, levels: levels.map((l) => l * scale), returns: [...win.returns] };
}

function independentScoreInput(
  u: UpstreamFacts, decisionAt: string, symbol: string, evals: readonly FieldEvaluation[], mode: 'signal' | 'raw' = 'signal',
): ScoreInput {
  const by = new Map(evals.map((e) => [e.identity.fieldId, e]));
  const num = (id: string): number | undefined => {
    const e = by.get(id);
    if (!e || e.evidenceState !== 'verified' || typeof e.value !== 'number') return undefined;
    return e.value;
  };
  const app = independentApplicability(evals);
  const pick = (key: string, raw: number | undefined): number | undefined => (app[key] === 'applicable' ? raw : undefined);
  const industry = independentIndustry(u, symbol, decisionAt);
  const row = u.prices.get(symbol)?.get(decisionAt);
  const m = u.master.get(symbol);
  const from = new Date(Date.parse(`${decisionAt}T00:00:00Z`) - 365 * 86_400_000).toISOString().slice(0, 10);
  const acts = (u.actions.get(symbol) ?? []).filter((a) => String(a['availableAt']) <= decisionAt && String(a['announceDate']) > from && String(a['announceDate']) <= decisionAt);
  const ttm = acts.length ? acts.reduce((s, a) => s + Number(a['dividendPerShare'] ?? 0), 0) : undefined;
  const byYear = new Map<number, number>();
  for (const a of u.actions.get(symbol) ?? []) {
    if (String(a['availableAt']) > decisionAt) continue;
    const y = Number(a['sourceYear']);
    byYear.set(y, (byYear.get(y) ?? 0) + Number(a['dividendPerShare'] ?? 0));
  }
  const dividendRecords = [...byYear.entries()].map(([year, dividendPerShare]) => ({ year, dividendPerShare })).sort((a, b) => a.year - b.year);
  const path = independentSignalPath(u, symbol, decisionAt, mode);
  const history = (path?.dates ?? []).map((d, i) => ({ date: d, close: path!.levels[i]!, amount: undefined }));
  return {
    symbol,
    decisionAt,
    industry: industry.name,
    industryCode: industry.code,
    leaderScore: pick('leaderScore', num('E08')),
    lowVolScore: pick('lowVolScore', num('E16')),
    evidenceQualityScore: pick('evidenceQualityScore', num('E17')),
    payoutRatio: (() => { const v = pick('payoutRatio', num('E11')); return v === undefined ? undefined : v * 100; })(),
    operatingCashFlowToNetProfit: pick('operatingCashFlowToNetProfit', num('E13')),
    totalMarketCap: pick('totalMarketCap', num('E10')),
    avgTurnoverAmount60: pick('avgTurnoverAmount60', num('E09')),
    price: row?.close ?? undefined,
    ttmDividendPerShare: ttm,
    dividendRecords,
    history,
    isST: row?.isST === '1',
    isSuspended: row?.tradestatus === '0',
    isDelisted: !!m?.outDate && m.outDate <= decisionAt,
    listingAgeDays: m?.ipoDate ? Math.round((Date.parse(`${decisionAt}T00:00:00Z`) - Date.parse(`${m.ipoDate}T00:00:00Z`)) / 86_400_000) : undefined,
    signalHistoryBasis: path ? 'gate3_e16_signal_total_return' : null,
    signalHistoryDigest: path ? sha256Of(`${symbol}|${decisionAt}|${path.dates.join(',')}|${path.returns.join(',')}`) : null,
    signalHistorySource: path ? 'gate3_accepted_candidate:l2v2/e16-signal-series.json' : null,
    signalHistorySourceSha256: path ? u.signalSourceSha256 : null,
    applicability: app,
    evidenceRefs: [...new Set(evals.flatMap((evaluation) => evaluation.inputFactRefs))].sort(),
    availableAtMax: evals.map((evaluation) => evaluation.availableAtMax).filter((value): value is string => typeof value === 'string').sort().at(-1) ?? null,
  };
}

// --- the verifier's own score maths, re-implemented from the frozen contract
const num2 = (v: unknown): number | undefined => {
  const p = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(p) ? p : undefined;
};
const clamp = (v: number, min = 0, max = 100): number => Math.max(min, Math.min(max, v));
const rnd = (v: number | null | undefined, precision = 2): number | undefined => {
  if (typeof v !== 'number' || !Number.isFinite(v)) return undefined;
  const f = 10 ** precision;
  return Math.round(v * f) / f;
};
const pctFrom = (v: number | undefined, lo: number, hi: number): number | undefined => (v === undefined ? undefined : clamp(((v - lo) / (hi - lo)) * 100));
const invPct = (v: number | undefined, lo: number, hi: number): number | undefined => { const p = pctFrom(v, lo, hi); return p === undefined ? undefined : clamp(100 - p); };
const avg = (xs: number[]): number | undefined => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : undefined);
const ma = (xs: number[], n: number): number | undefined => rnd(avg(xs.slice(-n)));
const vol = (xs: number[], n: number): number | undefined => {
  const s = xs.slice(-(n + 1));
  if (s.length < Math.min(n, 20)) return undefined;
  const rs: number[] = [];
  for (let i = 1; i < s.length; i += 1) if (s[i - 1]! > 0) rs.push((s[i]! - s[i - 1]!) / s[i - 1]!);
  const a = avg(rs);
  if (a === undefined || rs.length < 2) return undefined;
  const varr = rs.reduce((a2, r) => a2 + (r - a) ** 2, 0) / (rs.length - 1);
  return rnd(Math.sqrt(varr) * Math.sqrt(252) * 100);
};
const maxdd = (xs: number[], n: number): number | undefined => {
  const s = xs.slice(-n);
  if (s.length < Math.min(n, 20)) return undefined;
  let peak = s[0]!;
  let dd = 0;
  for (const v of s) { peak = Math.max(peak, v); if (peak > 0) dd = Math.min(dd, ((v - peak) / peak) * 100); }
  return rnd(Math.abs(dd));
};
const rsiOf = (xs: number[], n = 14): number | undefined => {
  const s = xs.slice(-(n + 1));
  if (s.length < n + 1) return undefined;
  let g = 0;
  let l = 0;
  for (let i = 1; i < s.length; i += 1) { const ch = s[i]! - s[i - 1]!; if (ch >= 0) g += ch; else l += Math.abs(ch); }
  if (l === 0) return 100;
  return rnd(100 - (100 / (1 + (g / l))));
};
const ddHigh = (xs: number[], n: number): number | undefined => {
  const s = xs.slice(-n);
  const last = s.at(-1);
  const high = s.length ? Math.max(...s) : undefined;
  if (!last || !high || high <= 0) return undefined;
  return rnd(((high - last) / high) * 100);
};
const wsum = (parts: Array<[number | undefined, number]>, fallback = 0): number => {
  let sc = 0;
  let w = 0;
  for (const [v, pw] of parts) { if (v === undefined) continue; sc += v * pw; w += pw; }
  return rnd(w > 0 ? sc / w : fallback) || 0;
};
const payoutSafety = (ratio: number | undefined, industry?: string | null): number | undefined => {
  if (ratio === undefined) return undefined;
  const mature = /银行|保险|公用|高速|电力|水务|燃气|货币金融/.test(industry ?? '');
  const upper = mature ? 90 : 80;
  if (ratio < 0 || ratio > 100) return 0;
  if (ratio >= 35 && ratio <= 65) return 100;
  if (ratio >= 20 && ratio < 35) return 70 + ((ratio - 20) / 15) * 30;
  if (ratio > 65 && ratio <= upper) return 100 - ((ratio - 65) / Math.max(upper - 65, 1)) * 40;
  return 0;
};

interface ScoreComponents {
  dividendScore: number; leaderScore: number; dividendQualityScore: number; lowVolScore: number;
  valuationScore: number; timingScore: number; riskScore: number; financialRiskScore: number;
  evidenceQualityScore: number; totalResearchScore: number; evidenceAdjustedScore: number;
}

function independentScore(input: ScoreInput): ScoreComponents {
  const series = input.history.map((h) => h.close).filter((c) => Number.isFinite(c) && c > 0);
  const latestPrice = num2(input.price) ?? series.at(-1);
  const allDividends = [...input.dividendRecords].sort((a, b) => a.year - b.year);
  const positive = allDividends.filter((d) => d.dividendPerShare > 0);
  const uniqueYears = [...new Set(positive.map((d) => d.year))].sort((a, b) => b - a);
  let consecutive = 0;
  if (uniqueYears.length > 0) {
    consecutive = 1;
    for (let i = 1; i < uniqueYears.length; i += 1) { if (uniqueYears[i] === uniqueYears[i - 1]! - 1) consecutive += 1; else break; }
  }
  const recentThree = positive.slice(-3);
  const recentEvidence = allDividends.slice(-3);
  const ttmDps = num2(input.ttmDividendPerShare) ?? recentEvidence.at(-1)?.dividendPerShare;
  const ttmYield = latestPrice && ttmDps !== undefined ? rnd((ttmDps / latestPrice) * 100) : undefined;
  const avgYield3y = latestPrice && recentEvidence.length > 0
    ? rnd(((recentEvidence.reduce((s, d) => s + d.dividendPerShare, 0) / recentEvidence.length) / latestPrice) * 100)
    : undefined;
  const first = recentThree.at(0)?.dividendPerShare;
  const last = recentThree.at(-1)?.dividendPerShare;
  const dpsGrowth = first && last ? rnd(((last - first) / first) * 100) : undefined;

  const payoutRatio = num2(input.payoutRatio);
  const cfo = num2(input.operatingCashFlowToNetProfit);
  const financialIndustry = /银行|保险|货币金融|证券/.test(input.industry ?? '');

  const dividendYieldScore = ttmYield === undefined ? undefined : clamp(((ttmYield - 4) / (8 - 4)) * 100);
  const avgYieldScore = avgYield3y === undefined ? undefined : clamp(((avgYield3y - 3.5) / (7 - 3.5)) * 100);
  const consecutiveScore = clamp((consecutive / 10) * 100);
  const dpsScore = pctFrom(dpsGrowth, -20, 20);
  const stabilityScore = input.dividendRecords.length >= 3 ? 80 : input.dividendRecords.length ? 45 : 0;
  const dividendScore = wsum([[dividendYieldScore, 0.45], [avgYieldScore, 0.25], [consecutiveScore, 0.15], [dpsScore, 0.1], [stabilityScore, 0.05]]);

  const payoutSafetyScore = payoutSafety(payoutRatio, input.industry);
  const cashflowCoverage = cfo === undefined ? (financialIndustry ? 70 : undefined) : clamp(((cfo - 0.8) / (1.5 - 0.8)) * 100);
  const dividendQualityScore = wsum([[payoutSafetyScore, 0.25], [cashflowCoverage, 0.25], [undefined, 0.2], [undefined, 0.15], [undefined, 0.15]]);

  const computedLowVol = wsum([
    [invPct(vol(series, 250), 8, 55), 0.35],
    [invPct(vol(series, 120), 8, 55), 0.25],
    [invPct(maxdd(series, 250), 5, 60), 0.2],
    [70, 0.1],
    [input.history.some((h) => (h.amount || 0) > 0) ? 70 : 45, 0.1],
  ]);
  const lowVolScore = input.lowVolScore !== undefined ? input.lowVolScore : computedLowVol;
  const marketCapScore = input.totalMarketCap === undefined ? undefined : clamp(((input.totalMarketCap / 100_000_000) - 100) / (3000 - 100) * 100);
  const turnoverScore = input.avgTurnoverAmount60 === undefined ? undefined : clamp((input.avgTurnoverAmount60 - 50_000_000) / (500_000_000 - 50_000_000) * 100);
  const leaderScore = input.leaderScore !== undefined ? input.leaderScore : wsum([
    [marketCapScore, 0.3], [undefined, 0.25], [undefined, 0.25], [undefined, 0.1], [turnoverScore, 0.1],
  ], input.industry && marketCapScore !== undefined ? marketCapScore : 0);
  const dividendYieldPct = pctFrom(ttmYield, 1, 7);
  const valuationScore = wsum([[dividendYieldPct, 0.4], [undefined, 0.2], [undefined, 0.15], [undefined, 0.15], [payoutSafetyScore, 0.1]]);
  const ma250 = ma(series, 250);
  const ddh = ddHigh(series, 250);
  const lowZoneScore = wsum([[dividendYieldPct, 0.35], [valuationScore, 0.25], [ddh ? clamp((ddh / 25) * 100) : undefined, 0.2], [lowVolScore, 0.2]]);
  const rsi14 = rsiOf(series);
  const highZoneScore = wsum([
    [dividendYieldPct === undefined ? undefined : 100 - dividendYieldPct, 0.35],
    [valuationScore === undefined ? undefined : 100 - valuationScore, 0.25],
    [rsi14, 0.2],
    [ma250 && latestPrice ? clamp(((latestPrice - ma250) / ma250) * 100 * 3) : undefined, 0.2],
  ]);
  const riskScore = wsum([[payoutSafetyScore, 0.25], [cashflowCoverage, 0.25], [undefined, 0.2], [lowVolScore, 0.2], [input.isST || input.isSuspended || input.isDelisted ? 0 : 90, 0.1]]);
  const financialRiskScore = clamp(100 - riskScore);
  const evidenceQualityScore = input.evidenceQualityScore !== undefined ? input.evidenceQualityScore : 0;
  const timingScore = Math.max(lowZoneScore, highZoneScore >= 70 ? highZoneScore : 0);
  const totalResearchScore = wsum([
    [leaderScore, 0.2], [dividendScore, 0.2], [dividendQualityScore, 0.2], [lowVolScore, 0.15],
    [valuationScore, 0.1], [timingScore, 0.1], [evidenceQualityScore, 0.05],
  ]) - (financialRiskScore * 0.2);
  const evidenceAdjustedScore = rnd(totalResearchScore * (0.45 + evidenceQualityScore / 180)) || 0;
  return {
    dividendScore, leaderScore, dividendQualityScore, lowVolScore, valuationScore, timingScore,
    riskScore, financialRiskScore, evidenceQualityScore,
    totalResearchScore: rnd(totalResearchScore) || 0,
    evidenceAdjustedScore,
  };
}

const publishedScore = (v: number): number => Math.round(v * 10 ** 6) / 10 ** 6;

/** The verifier's own ranking and allocation. */
function independentRank<T extends { symbol: string; score: number }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => (a.score !== b.score ? b.score - a.score : (a.symbol < b.symbol ? -1 : a.symbol > b.symbol ? 1 : 0)));
}

function independentAllocate(rows: Array<{ symbol: string; score: number; industryCode: string | null }>): {
  selected: string[]; capped: string[]; capacity: string[]; industryWeights: Record<string, number>; cashWeight: number; selectedWeight: number;
} {
  const ordered = independentRank(rows);
  const selected: string[] = [];
  const capped: string[] = [];
  const capacity: string[] = [];
  const industryWeights: Record<string, number> = {};
  let weight = 0;
  for (const r of ordered) {
    if (selected.length >= ALLOCATION.maxSelectedCount) { capacity.push(r.symbol); continue; }
    if (r.industryCode === null) throw new Error(`ALLOCATOR_UNVERIFIED_INDUSTRY: ${r.symbol}`);
    const cur = industryWeights[r.industryCode] ?? 0;
    if (cur + ALLOCATION.perNameTargetWeight > ALLOCATION.maxIndustryTargetWeight + ALLOCATION.cashWeightTolerence) {
      industryWeights[r.industryCode] = cur;
      capped.push(r.symbol);
      continue;
    }
    industryWeights[r.industryCode] = cur + ALLOCATION.perNameTargetWeight;
    weight += ALLOCATION.perNameTargetWeight;
    selected.push(r.symbol);
  }
  return { selected, capped, capacity, industryWeights, cashWeight: 1 - weight, selectedWeight: weight };
}

/** The verifier's own classification. */
function independentClassify(evals: readonly FieldEvaluation[]): { state: TerminalState; reasons: string[] } {
  const ordered = [...evals].sort((a, b) => (a.identity.fieldId < b.identity.fieldId ? -1 : 1));
  const reasons = ordered.map((e) => `${e.identity.fieldId}:${e.reasonCode}:${e.evidenceState}:${e.eligibility}`);
  const notApplicable = (e: FieldEvaluation): boolean => EXEMPT_REASONS.has(e.reasonCode);
  if (ordered.some((e) => e.evidenceState !== 'verified')) return { state: 'data_insufficient', reasons };
  if (ordered.some((e) => e.eligibility === 'fail')) return { state: 'rule_failed', reasons };
  if (ordered.some((e) => e.eligibility === 'not_evaluable' && !notApplicable(e))) return { state: 'data_insufficient', reasons };
  return { state: 'eligible_selected', reasons };
}

// ===========================================================================
// The rebuild and the comparison.
// ===========================================================================

interface RebuildSummary {
  identityCount: number;
  counts: Record<TerminalState, number>;
  perDate: Map<string, { eligible: number; selected: string[]; cashWeight: number; industryWeights: Record<string, number> }>;
  scores: Map<string, Map<string, ScoreComponents>>;
  inputs: Map<string, Map<string, ScoreInput>>;
}

function rebuild(u: UpstreamFacts): RebuildSummary {
  const facts = buildFacts(u);
  const allDates = decisionDatesFromCalendar(u.tradingDates, WINDOW_FROM, WINDOW_TO);
  const researchDates = allDates.filter((d) => d < HOLDOUT_FROM);
  const counts = Object.fromEntries(TERMINAL_STATES.map((s) => [s, 0])) as Record<TerminalState, number>;
  const perDate = new Map<string, { eligible: number; selected: string[]; cashWeight: number; industryWeights: Record<string, number> }>();
  const scores = new Map<string, Map<string, ScoreComponents>>();
  const inputs = new Map<string, Map<string, ScoreInput>>();
  let identityCount = 0;

  for (const d of researchDates) {
    const members = (membersOn(u.intervals, d) ?? []).slice().sort();
    identityCount += members.length;
    const dateScores = new Map<string, ScoreComponents>();
    const dateInputs = new Map<string, ScoreInput>();
    const eligible: Array<{ symbol: string; score: number; industryCode: string | null }> = [];
    for (const symbol of members) {
      const evals = evaluateIdentity(facts, d, symbol);
      const verdict = independentClassify(evals);
      counts[verdict.state] += 1;
      if (verdict.state !== 'eligible_selected') continue;
      const input = independentScoreInput(u, d, symbol, evals);
      const vector = independentScore(input);
      dateInputs.set(symbol, input);
      dateScores.set(symbol, vector);
      eligible.push({ symbol, score: vector.evidenceAdjustedScore, industryCode: input.industryCode });
    }
    const allocation = independentAllocate(eligible);
    perDate.set(d, {
      eligible: eligible.length,
      selected: allocation.selected,
      cashWeight: allocation.cashWeight,
      industryWeights: allocation.industryWeights,
    });
    scores.set(d, dateScores);
    inputs.set(d, dateInputs);
  }
  return { identityCount, counts, perDate, scores, inputs };
}

const SCORE_COMPONENT_KEYS = [
  'dividendScore', 'leaderScore', 'dividendQualityScore', 'lowVolScore', 'valuationScore',
  'timingScore', 'riskScore', 'financialRiskScore', 'evidenceQualityScore', 'totalResearchScore', 'evidenceAdjustedScore',
] as const;

function verify(root: string): Problem[] {
  const problems: Problem[] = [];
  const add = (code: string, message: string): void => { problems.push({ code, message }); };

  verifyUpstreamBinding(root, add);

  if (MODE === 'seal') {
    // The byte-level cases need the upstream binding, the addendum source
    // hashes and the artefact set, not the full rebuild: the rebuild is not what
    // they mutate.
    verifyUpstreamBinding(root, add);
    verifyAddendumSourceHashes(root, add);
    verifySeal(root, add);
    return problems;
  }
  const u = loadUpstreamFacts(UPSTREAM);
  const rebuilt = rebuild(u);

  const snapshots = readJson<{ snapshots: Array<{
    decisionAt: string; expectedIdentityCount: number; eligibleCount: number; selectedSymbols: string[];
    cashWeight: number; industryWeights: Record<string, number>;
    scores: Array<{ symbol: string; score: number; scoreVector: Record<string, unknown> }>;
    allocations: Array<{ symbol: string; selected: boolean; targetWeight: number; terminalState: string }>;
    classificationCounts: Record<string, number>;
  }> }>(artefact(root, 'gold/gate4-snapshots.json'));
  const classifications = readJson<{ total: number; classificationCounts: Record<string, number>; records: Array<{ decisionAt: string; symbol: string; terminalState: string }> }>(artefact(root, 'gold/gate4-classifications.json'));
  const vectors = readJson<{ records: Array<{ decisionAt: string; symbol: string; vector: Record<string, number> }> }>(artefact(root, 'gold/gate4-score-vectors.json'));

  if (classifications.total !== rebuilt.identityCount) add('EXPECTED_IDENTITY_COUNT_MISMATCH', `published ${classifications.total} rebuilt ${rebuilt.identityCount}`);
  for (const state of TERMINAL_STATES) {
    const p = classifications.classificationCounts[state] ?? -1;
    const r = rebuilt.counts[state] ?? -1;
    if (p !== r) add('CLASSIFICATION_COUNT_MISMATCH', `${state}: published ${p} rebuilt ${r}`);
  }
  const keys = new Set(classifications.records.map((r) => `${r.decisionAt}|${r.symbol}`));
  if (keys.size !== classifications.records.length) add('DUPLICATE_IDENTITY', 'the published classification set contains a duplicate identity');

  for (const s of snapshots.snapshots) {
    const r = rebuilt.perDate.get(s.decisionAt);
    if (!r) { add('DECISION_DATE_MISSING', s.decisionAt); continue; }
    if (s.eligibleCount !== r.eligible) add('ELIGIBLE_COUNT_MISMATCH', `${s.decisionAt}: published ${s.eligibleCount} rebuilt ${r.eligible}`);
    if (s.selectedSymbols.join(',') !== r.selected.join(',')) add('SELECTION_SET_MISMATCH', `${s.decisionAt}: published [${s.selectedSymbols.join(',')}] rebuilt [${r.selected.join(',')}]`);
    if (Math.abs(s.cashWeight - r.cashWeight) > 1e-9) add('CASH_WEIGHT_MISMATCH', `${s.decisionAt}: published ${s.cashWeight} rebuilt ${r.cashWeight}`);
    if (JSON.stringify(Object.entries(s.industryWeights).sort()) !== JSON.stringify(Object.entries(r.industryWeights).sort())) {
      add('INDUSTRY_WEIGHT_MISMATCH', `${s.decisionAt}`);
    }
    const selectedRows = s.allocations.filter((a) => a.selected);
    if (selectedRows.length > ALLOCATION.maxSelectedCount) add('ALLOCATION_CAP_VIOLATION', `${s.decisionAt}: ${selectedRows.length} selected`);
    for (const a of selectedRows) if (Math.abs(a.targetWeight - ALLOCATION.perNameTargetWeight) > 1e-9) add('ALLOCATION_WEIGHT_VIOLATION', `${s.decisionAt}|${a.symbol}`);
    const w = selectedRows.reduce((a, x) => a + x.targetWeight, 0);
    if (Math.abs(w + s.cashWeight - 1) > 1e-9) add('CASH_CONSERVATION_VIOLATION', `${s.decisionAt}`);

    const rebuiltScores = rebuilt.scores.get(s.decisionAt) ?? new Map<string, ScoreComponents>();
    const rebuiltInputs = rebuilt.inputs.get(s.decisionAt) ?? new Map<string, ScoreInput>();
    for (const published of s.scores) {
      const mine = rebuiltScores.get(published.symbol);
      if (!mine) { add('PUBLISHED_SCORE_FOR_UNKNOWN_SYMBOL', `${s.decisionAt}|${published.symbol}`); continue; }
      if (Math.abs(published.score - publishedScore(mine.evidenceAdjustedScore)) > 1e-9) {
        add('SCORE_VECTOR_MISMATCH', `${s.decisionAt}|${published.symbol}: published ${published.score} rebuilt ${publishedScore(mine.evidenceAdjustedScore)}`);
      }
      for (const key of SCORE_COMPONENT_KEYS) {
        const pv = published.scoreVector[key];
        const mv = mine[key];
        if (typeof pv !== 'number' || Math.abs(pv - mv) > 1e-9) {
          add('SCORE_COMPONENT_MISMATCH', `${s.decisionAt}|${published.symbol}.${key}: published ${String(pv)} rebuilt ${mv}`);
        }
      }
      const mineInput = rebuiltInputs.get(published.symbol);
      if (mineInput) {
        const publishedInputs = (published.scoreVector['inputs'] ?? published.scoreVector) as Record<string, unknown>;
        const pairs: Array<[string, unknown, unknown]> = [
          ['industry', publishedInputs['industry'], mineInput.industry],
          ['industryCode', publishedInputs['industryCode'], mineInput.industryCode],
          ['leaderScore', publishedInputs['leaderScore'], mineInput.leaderScore],
          ['lowVolScore', publishedInputs['lowVolScore'], mineInput.lowVolScore],
          ['evidenceQualityScore', publishedInputs['evidenceQualityScore'], mineInput.evidenceQualityScore],
          ['payoutRatio', publishedInputs['payoutRatio'], mineInput.payoutRatio],
          ['operatingCashFlowToNetProfit', publishedInputs['operatingCashFlowToNetProfit'], mineInput.operatingCashFlowToNetProfit],
          ['totalMarketCap', publishedInputs['totalMarketCap'], mineInput.totalMarketCap],
          ['avgTurnoverAmount60', publishedInputs['avgTurnoverAmount60'], mineInput.avgTurnoverAmount60],
          ['price', publishedInputs['price'], mineInput.price],
          ['ttmDividendPerShare', publishedInputs['ttmDividendPerShare'], mineInput.ttmDividendPerShare],
          ['dividendRecords', publishedInputs['dividendRecords'], mineInput.dividendRecords],
          ['signalHistoryBasis', publishedInputs['signalHistoryBasis'], mineInput.signalHistoryBasis],
          ['signalHistoryDigest', publishedInputs['signalHistoryDigest'], mineInput.signalHistoryDigest],
          ['signalHistorySource', publishedInputs['signalHistorySource'], mineInput.signalHistorySource],
          ['signalHistorySourceSha256', publishedInputs['signalHistorySourceSha256'], mineInput.signalHistorySourceSha256],
          ['applicability', publishedInputs['applicability'], mineInput.applicability],
          ['isST', publishedInputs['isST'], mineInput.isST],
          ['isSuspended', publishedInputs['isSuspended'], mineInput.isSuspended],
          ['isDelisted', publishedInputs['isDelisted'], mineInput.isDelisted],
          ['listingAgeDays', publishedInputs['listingAgeDays'], mineInput.listingAgeDays],
          ['evidenceRefs', publishedInputs['evidenceRefs'], mineInput.evidenceRefs],
          ['availableAtMax', publishedInputs['availableAtMax'], mineInput.availableAtMax],
        ];
        for (const [key, pv, mv] of pairs) {
          const same = (typeof pv === 'number' && typeof mv === 'number')
            ? Math.abs(pv - mv) <= 1e-9
            : canonicalJson(pv ?? null) === canonicalJson(mv ?? null);
          if (!same) add('SCORE_INPUT_MISMATCH', `${s.decisionAt}|${published.symbol}.${key}: published ${JSON.stringify(pv)} rebuilt ${JSON.stringify(mv)}`);
        }
        const publishedHistory = Array.isArray(publishedInputs['history']) ? (publishedInputs['history'] as Array<{ date?: string; close?: number }>) : [];
        const rebuiltHistory = mineInput.history;
        if (publishedHistory.length !== rebuiltHistory.length) {
          add('SIGNAL_HISTORY_MISMATCH', `${s.decisionAt}|${published.symbol}: published ${publishedHistory.length} rows rebuilt ${rebuiltHistory.length}`);
        } else {
          for (let i = 0; i < rebuiltHistory.length; i += 1) {
            const pv = publishedHistory[i];
            const mv = rebuiltHistory[i]!;
            if (pv?.date !== mv.date || Math.abs((pv?.close ?? NaN) - mv.close) > 1e-6) {
              add('SIGNAL_HISTORY_MISMATCH', `${s.decisionAt}|${published.symbol}[${i}]: published ${JSON.stringify(pv)} rebuilt ${JSON.stringify(mv)}`);
              break;
            }
          }
        }
      }
    }
  }

  for (const rec of vectors.records) {
    const rebuiltScores = rebuilt.scores.get(rec.decisionAt) ?? new Map<string, ScoreComponents>();
    const mine = rebuiltScores.get(rec.symbol);
    if (!mine) { add('PUBLISHED_SCORE_FOR_UNKNOWN_SYMBOL', `${rec.decisionAt}|${rec.symbol}`); continue; }
    for (const key of ['evidenceAdjustedScore', 'lowVolScore', 'leaderScore', 'evidenceQualityScore'] as const) {
      const pv = rec.vector[key];
      const mv = mine[key];
      if (typeof pv !== 'number' || Math.abs(pv - mv) > 1e-9) {
        add('SCORE_COMPONENT_MISMATCH', `${rec.decisionAt}|${rec.symbol}.${key}: published ${String(pv)} rebuilt ${mv}`);
      }
    }
  }

  const identity = readJson<{ combinedProtocolHash: string; addendumHash: string; baseProtocolHash: string }>(artefact(root, 'protocol/selection-protocol-identity.json'));
  const addendumBytes = readFileSync(artefact(root, 'protocol/selection-protocol-addendum.json'));
  if (sha256Of(addendumBytes) !== identity.addendumHash) add('PROTOCOL_ADDENDRUM_DRIFT', 'the addendum bytes do not match the sealed addendum hash');
  const addendum = JSON.parse(addendumBytes.toString('utf8')) as Record<string, unknown>;
  const combined = sha256Of(canonicalJson({
    schemaVersion: 'dividend_low_vol_stock_v3.protocol_identity.v3.selection',
    selectionProtocolVersion: addendum['selectionProtocolVersion'],
    baseProtocolHash: identity.baseProtocolHash,
    addendumHash: identity.addendumHash,
    compositionAlgorithm: 'sha256(canonicalJson({schemaVersion,selectionProtocolVersion,baseProtocolHash,addendumHash,compositionAlgorithm}))',
  }));
  if (combined !== identity.combinedProtocolHash) add('PROTOCOL_HASH_MISMATCH', 'the combined protocol hash does not recompute');

  verifyAddendumSourceHashes(root, add);

  verifyPayloadLayers(root, add);
  verifySeal(root, add);
  return problems;
}

function verifyPayloadLayers(root: string, add: (code: string, message: string) => void): void {
  const path = join(root, 'payload-manifest.json');
  // The staged semantic verifier runs before Layer B and its payload binding
  // are assembled. Once release metadata exists, the manifest is mandatory.
  if (!existsSync(path) && !existsSync(join(root, 'release-metadata.json'))) return;
  if (!existsSync(path)) { add('PAYLOAD_MANIFEST_MISSING', 'payload-manifest.json is absent'); return; }
  const bytes = readFileSync(path);
  const manifest = JSON.parse(bytes.toString('utf8')) as {
    schemaVersion?: string;
    layerA?: { files?: Array<{ path: string; sizeBytes: number; sha256: string }> };
    layerB?: { excludedFromLayerAHash?: string[]; seal?: string };
  };
  if (manifest.schemaVersion !== 'dividend_low_vol_stock_v3.gate4-payload-manifest.v2') {
    add('PAYLOAD_MANIFEST_VERSION', `unexpected payload manifest version ${String(manifest.schemaVersion)}`);
    return;
  }
  const layerA = manifest.layerA?.files ?? [];
  const layerB = manifest.layerB?.excludedFromLayerAHash ?? [];
  const declared = [...layerA.map((entry) => entry.path), ...layerB].sort();
  if (new Set(declared).size !== declared.length) add('PAYLOAD_SET_MISMATCH', 'a path is duplicated across payload layers');
  const walk = (directory: string): string[] => {
    const output: string[] = [];
    for (const name of readdirSync(directory).sort()) {
      const child = join(directory, name);
      if (statSync(child).isDirectory()) output.push(...walk(child));
      else output.push(child.slice(root.length + 1).split(/[\\/]/).join('/'));
    }
    return output;
  };
  const actual = walk(root).filter((entry) => entry !== 'SHA256SUMS' && entry !== 'payload-manifest.json').sort();
  if (canonicalJson(declared) !== canonicalJson(actual)) add('PAYLOAD_SET_MISMATCH', `declared=${declared.length} actual=${actual.length}`);
  for (const entry of layerA) {
    const file = join(root, entry.path);
    if (!existsSync(file)) { add('PAYLOAD_LAYER_A_MISSING', entry.path); continue; }
    const observed = readFileSync(file);
    if (observed.length !== entry.sizeBytes || sha256Of(observed) !== entry.sha256) add('PAYLOAD_LAYER_A_DRIFT', entry.path);
  }
  const payloadHash = sha256Of(bytes);
  for (const rel of ['release-metadata.json', 'candidate-packet.json']) {
    const file = join(root, rel);
    if (!existsSync(file)) { add('PAYLOAD_BINDING_MISSING', rel); continue; }
    const recorded = readJson<{ payloadHash?: string }>(file);
    if (recorded.payloadHash !== payloadHash) add('PAYLOAD_BINDING_DRIFT', `${rel}: ${String(recorded.payloadHash)} != ${payloadHash}`);
  }
  if (manifest.layerB?.seal !== 'SHA256SUMS') add('PAYLOAD_LAYER_B_UNSEALED', 'Layer B does not name SHA256SUMS as its outer seal');
}

/**
 * The upstream binding is RE-DERIVED: the candidate's recorded hashes are
 * compared with the upstream candidate's own release metadata, so a candidate
 * that records a different upstream is rejected even if its own `ok` flag says
 * otherwise.
 */
function verifyUpstreamBinding(root: string, add: (code: string, message: string) => void): void {
  const recorded = readJson<{ expected?: Record<string, string>; observed?: Record<string, string> }>(artefact(root, 'gold/gate4-upstream-binding.json'));
  const upstreamRelease = readJson<Record<string, string>>(artefact(UPSTREAM, 'release-metadata.json'));
  for (const key of ['runId', 'datasetHash', 'normalizedDatasetHash', 'payloadHash', 'protocolHash']) {
    const expected = recorded.expected?.[key];
    const actual = upstreamRelease[key];
    if (expected === undefined) { add('UPSTREAM_BINDING_DRIFT', `the candidate records no ${key}`); continue; }
    if (expected !== actual) add('UPSTREAM_BINDING_DRIFT', `${key}: the candidate binds ${expected} but the upstream publishes ${actual}`);
  }
}

/** Every addendum source hash must be non-null and must name a SEALED source. */
function verifyAddendumSourceHashes(root: string, add: (code: string, message: string) => void): void {
  const addendum = readJson<{ inputContract?: Array<{ field: string; sourceSha256: string | null }> }>(artefact(root, 'protocol/selection-protocol-addendum.json'));
  const sources = readJson<{ files: Array<{ path: string; sha256: string }> }>(artefact(root, 'changed-files.json'));
  const sealedHashes = new Set(sources.files.map((f) => f.sha256));
  for (const entry of addendum.inputContract ?? []) {
    if (!entry.sourceSha256) { add('SELECTION_SOURCE_HASH_MISSING', `the addendum entry ${entry.field} has no source hash`); continue; }
    if (!sealedHashes.has(entry.sourceSha256)) add('SELECTION_SOURCE_HASH_DRIFT', `the addendum entry ${entry.field} names a source hash that no sealed source carries`);
  }
}

function verifySeal(root: string, add: (code: string, message: string) => void): void {
  const sumsPath = join(root, 'SHA256SUMS');
  if (!existsSync(sumsPath)) { add('MISSING_SHA256SUMS', 'the candidate is not sealed'); return; }
  const declared = new Map(readFileSync(sumsPath, 'utf8').split('\n').filter(Boolean).map((l) => {
    const [hash, ...rest] = l.split('  ');
    return [rest.join('  '), hash!] as [string, string];
  }));
  const walk = (d: string): string[] => {
    const out: string[] = [];
    for (const n of readdirSync(d).sort()) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) out.push(...walk(p));
      else out.push(p.slice(root.length + 1).split(/[\\/]/).join('/'));
    }
    return out;
  };
  const actual = walk(root).filter((f) => f !== 'SHA256SUMS');
  for (const f of actual) {
    if (!declared.has(f)) { add('UNDECLARED_FILE', f); continue; }
    if (sha256Of(readFileSync(join(root, f))) !== declared.get(f)) add('HASH_DRIFT', f);
  }
  for (const f of declared.keys()) if (!actual.includes(f)) add('MISSING_FILE', f);
  for (const f of declared.keys()) if (f.includes('..') || f.startsWith('/') || f.includes('.staging-')) add('PATH_ESCAPE', f);
}

/**
 * The targeted negative suite: the two defects the previous review found must
 * be caught by THIS verifier, independently of the production implementation.
 */
function negativeSuite(root: string): Array<{ id: string; caught: boolean; detail: string }> {
  const out: Array<{ id: string; caught: boolean; detail: string }> = [];
  const u = loadUpstreamFacts(UPSTREAM);
  const facts = buildFacts(u);
  const published = readJson<{ snapshots: Array<{ decisionAt: string; scores: Array<{ symbol: string; score: number }> }> }>(artefact(root, 'gold/gate4-snapshots.json'));
  const publishedScores = published.snapshots.flatMap((s) => s.scores.map((x) => ({ d: s.decisionAt, symbol: x.symbol, score: x.score })));
  const dates = decisionDatesFromCalendar(u.tradingDates, WINDOW_FROM, WINDOW_TO).filter((d) => d < HOLDOUT_FROM);

  let total = 0;
  let signalMatches = 0;
  let rawMatches = 0;
  let leakMatches = 0;
  let rawDiffers = 0;
  let leakDiffers = 0;
  for (const d of dates) {
    const members = membersOn(u.intervals, d) ?? [];
    for (const symbol of members) {
      const evals = evaluateIdentity(facts, d, symbol);
      if (independentClassify(evals).state !== 'eligible_selected') continue;
      const signalInput = independentScoreInput(u, d, symbol, evals, 'signal');
      const signal = independentScore(signalInput);
      const raw = independentScore(independentScoreInput(u, d, symbol, evals, 'raw'));
      const leaked = independentScore({ ...signalInput, operatingCashFlowToNetProfit: 3.5 });
      total += 1;
      const pub = publishedScores.find((p) => p.d === d && p.symbol === symbol);
      if (!pub) continue;
      if (Math.abs(pub.score - publishedScore(signal.evidenceAdjustedScore)) <= 1e-9) signalMatches += 1;
      if (Math.abs(pub.score - publishedScore(raw.evidenceAdjustedScore)) <= 1e-9) rawMatches += 1;
      if (Math.abs(pub.score - publishedScore(leaked.evidenceAdjustedScore)) <= 1e-9) leakMatches += 1;
      if (Math.abs(signal.evidenceAdjustedScore - raw.evidenceAdjustedScore) > 1e-9) rawDiffers += 1;
      if (Math.abs(signal.evidenceAdjustedScore - leaked.evidenceAdjustedScore) > 1e-9) leakDiffers += 1;
    }
  }
  out.push({
    id: 'VN-publishedScoresMatchTheSignalComputation',
    caught: total > 0 && signalMatches === total,
    detail: `${signalMatches} of ${total} published scores equal the SIGNAL-series recomputation`,
  });
  out.push({
    id: 'VN-publishedScoresDoNotUseRawHistory',
    // The signal series and the raw close series COINCIDE for a name with no
    // distribution in the window, so the raw computation may legitimately match
    // there. What must never happen is a match where the two computations
    // differ: that would mean the raw history was scored.
    caught: rawMatches <= total - rawDiffers,
    detail: `${rawMatches} of ${total} published scores match the RAW-HISTORY computation, and ${rawDiffers} records have a different raw score`,
  });
  out.push({
    id: 'VN-publishedScoresDoNotLeakExemptE13',
    caught: leakMatches <= total - leakDiffers,
    detail: `${leakMatches} of ${total} published scores match the LEAKED-E13 computation, and ${leakDiffers} records would change under the leak`,
  });
  out.push({
    id: 'VN-exemptE13LeakIsObservable',
    caught: leakDiffers > 0,
    detail: `filling the exempt financial ratio changes the score for ${leakDiffers} of ${total} eligible records`,
  });
  return out;
}

function main(): number {
  if (!DIR || !UPSTREAM) { process.stderr.write('--dir and --upstream are required\n'); return 2; }
  process.stdout.write('DLV3-206-G4-R1 independent Gate 4 verification\n');
  process.stdout.write('================================================\n');
  process.stdout.write(`  dir=${DIR}\n`);
  process.stdout.write(`  upstream=${UPSTREAM}\n`);
  let problems: Problem[] = [];
  try {
    problems = verify(DIR);
  } catch (e) {
    const err = e as Error;
    const where = String(err.stack ?? '').split('\n')[1]?.trim() ?? '';
    problems = [{ code: 'VERIFIER_ERROR', message: `${err.message}${where ? ` @ ${where}` : ''}` }];
  }
  for (const p of problems) process.stdout.write(`  FAIL  ${p.code}: ${p.message}\n`);
  process.stdout.write(`  baseline verification: ${problems.length === 0 ? 'PASS' : `FAIL (${problems.length})`}\n`);

  if (NEGATIVE) {
    const negs = negativeSuite(DIR);
    for (const n of negs) process.stdout.write(`  ${n.caught ? 'PASS' : 'FAIL'}  ${n.id} ${n.detail}\n`);
    const missed = negs.filter((n) => !n.caught);
    process.stdout.write(`  negative suite: ${negs.length - missed.length}/${negs.length} caught\n`);
    if (missed.length > 0) problems = [...problems, ...missed.map((n) => ({ code: n.id, message: n.detail }))];
  }

  process.stdout.write('  overall: ' + (problems.length === 0 ? 'PASS' : 'FAIL') + '\n');
  return problems.length === 0 ? 0 : 1;
}

process.exit(main());
