/**
 * DLV3-201/202 — the PIT adapter: the ONLY place where selection reads time.
 *
 * Every fact that enters the selection comes from the read-only Gate 3 accepted
 * candidate, and every date that enters the selection is checked against the
 * upstream read policy BEFORE it is used:
 *
 *   * a research purpose (selection, tuning, performance, holdings) may only
 *     read the DEVELOPMENT window. A hold-out date raises the unique guard
 *     `IN_FINAL_HOLDOUT` — the same guard the Gate 3 candidate publishes;
 *   * the decision dates are DERIVED from the upstream calendar with the
 *     upstream algorithm, never from a constant;
 *   * the active-member denominator is DERIVED from the upstream membership
 *     intervals, so a missing row can only raise `missing`, never shrink the
 *     denominator.
 *
 * The adapter never mutates its inputs and never reads the wall clock.
 */

import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import {
  canonicalJson, forbiddenHoldoutDates, L2_SCOPE, researchReadableDecisionDates,
  resolveScope, type ScopeSpec,
} from '../data/l1-scope.js';
import { assertReadable, type AccessPurpose } from '../data/l2-access-policy.js';
import {
  buildScopedIdentities, decisionDatesFromCalendar, membersOn, type MembershipInterval,
} from '../data/l1-identities.js';
import {
  FIELD_SPECS, type ActionFact, type CashFact, type DividendPartitionFact, type FieldFacts,
  type IndustryFact, type MasterFact, type PriceRow, type ProfitFact, type ProtocolV2Facts,
} from '../data/l1-field-evaluation.js';
import type { UpstreamBinding, UpstreamBindingCheck } from './contracts.js';

export interface UpstreamCandidate {
  binding: UpstreamBinding;
  scope: ScopeSpec;
  /** every decision date of the formal window, derived from the upstream calendar */
  allDecisionDates: string[];
  /** the decision dates a selection may read */
  researchDecisionDates: string[];
  /** the decision dates a selection may never read */
  forbiddenHoldoutDates: string[];
  membershipIntervals: MembershipInterval[];
  /** active member symbols per research decision date */
  membersByDecisionDate: Map<string, string[]>;
  facts: FieldFacts;
  /** the benchmark calendar the upstream plan used */
  tradingDates: string[];
}

const readJson = <T>(p: string): T => JSON.parse(readFileSync(p, 'utf8')) as T;

/** Resolve a candidate artefact, tolerating the level-token casing. */
export function findFile(root: string, rel: string): string {
  const direct = join(root, rel);
  try {
    readFileSync(direct);
    return direct;
  } catch {
    /* fall through to the case-insensitive search */
  }
  const parts = rel.split('/');
  const base = parts.pop()!;
  const dir = join(root, ...parts);
  const hit = readdirSync(dir).find((n) => n.toLowerCase() === base.toLowerCase());
  if (!hit) throw new Error(`upstream candidate artefact not found: ${rel}`);
  return join(dir, hit);
}

/**
 * Assert that a date may be read for a research purpose.
 *
 * This is the single fail-closed guard: a hold-out read raises the upstream
 * `IN_FINAL_HOLDOUT` error, and nothing in the selection stage may catch it.
 */
export function assertSelectionReadable(date: string, purpose: AccessPurpose = 'selection', scope: ScopeSpec = L2_SCOPE): void {
  assertReadable(date, purpose, scope);
}

/** The upstream binding check: every declared hash must match the candidate. */
export function checkUpstreamBinding(root: string, expected: UpstreamBinding): UpstreamBindingCheck {
  const release = readJson<{
    runId?: string; datasetHash?: string; normalizedDatasetHash?: string; payloadHash?: string; protocolHash?: string;
  }>(findFile(root, 'release-metadata.json'));
  const manifest = readJson<{ canonicalizationVersion?: string }>(findFile(root, 'dataset-manifest.json'));
  const observed: Partial<UpstreamBinding> = {
    runId: release.runId,
    datasetHash: release.datasetHash,
    normalizedDatasetHash: release.normalizedDatasetHash,
    payloadHash: release.payloadHash,
    protocolHash: release.protocolHash,
    canonicalizationVersion: manifest.canonicalizationVersion,
  };
  const mismatches: string[] = [];
  for (const key of ['runId', 'datasetHash', 'normalizedDatasetHash', 'payloadHash', 'protocolHash'] as const) {
    if (observed[key] !== expected[key]) mismatches.push(`${key}: candidate=${String(observed[key])} expected=${expected[key]}`);
  }
  return { ok: mismatches.length === 0, expected, observed, mismatches };
}

function groupBySymbol<T extends { symbol: string }>(rows: T[]): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const r of rows) m.set(r.symbol, [...(m.get(r.symbol) ?? []), r]);
  return m;
}

/** Load the upstream facts into the production evaluator's shape. */
function loadFacts(root: string): { facts: FieldFacts; tradingDates: string[] } {
  const prices = readJson<Array<{ symbol: string; rows: PriceRow[] }>>(findFile(root, 'price-facts-l2.json'));
  const profit = readJson<ProfitFact[]>(findFile(root, 'profit-fundamentals-l2.json'));
  const cash = readJson<CashFact[]>(findFile(root, 'cashflow-fundamentals-l2.json'));
  const silverActions = readJson<ActionFact[]>(findFile(root, 'corporate-actions-l2.json'));
  const master = readJson<MasterFact[]>(findFile(root, 'security-master-l2.json'));
  const partitions = readJson<DividendPartitionFact[]>(findFile(root, 'dividend-partitions-l2.json'));
  const industry = readJson<IndustryFact[]>(findFile(root, 'industry-intervals-l2.json'));
  const v2Industries = readJson<{
    intervals?: Array<{ symbol: string; industryCode: string; effectiveFrom: string; effectiveTo: string | null; availableAt: string }>;
    currentLabelsAsRejectionFixtures?: Array<{ symbol: string }>;
  }>(findFile(root, 'l2v2/industry-intervals-v2.json'));
  const v2Actions = readJson<{ actions?: ActionFact[] }>(findFile(root, 'l2v2/corporate-actions-v2.json'));
  const lineage = readJson<{ rows?: Array<{ symbol: string; reportPeriod: string | null; dividendPerShare: number }> }>(findFile(root, 'l2v2/e11-lineage.json'));
  const signal = readJson<{ windows?: Array<{ decisionAt: string; symbol: string; returns: number[] }> }>(findFile(root, 'l2v2/e16-signal-series.json'));
  const benchmark = readJson<{ rows?: Array<{ date: string }> }>(findFile(root, 'benchmark-calendar-source-l2.json'));

  const facts: FieldFacts = {
    prices: new Map(),
    profit: groupBySymbol(profit),
    cash: groupBySymbol(cash),
    actions: groupBySymbol(silverActions),
    dividendPartitions: new Map(),
    industry: groupBySymbol(industry),
    master: new Map(),
    intervals: [],
  };
  for (const entry of prices) facts.prices.set(entry.symbol, new Map(entry.rows.map((r) => [r.date, r])));
  for (const f of partitions) facts.dividendPartitions.set(`${f.symbol}|${f.year}`, f);
  for (const f of master) facts.master.set(f.symbol, f);
  // The v2 corporate actions are the CANONICALLY DE-DUPLICATED set and are
  // what the accepted Gate 3 candidate itself evaluated.
  if (v2Actions.actions) facts.actions = groupBySymbol(v2Actions.actions);

  // ---- protocol-v2 facts
  const v2: ProtocolV2Facts = {
    industryIntervals: new Map(),
    signalWindows: new Map(),
    annualFundamentals: new Map(),
    payoutByPeriod: new Map(),
    dependencyEvaluations: new Map(),
    conservationHeld: true,
    dependencySetPresent: true,
    sourceManifestPresent: true,
    accountingPresent: true,
  };
  for (const fixture of v2Industries.currentLabelsAsRejectionFixtures ?? []) {
    // A CURRENT label is NOT a historical interval. It is recorded so the guard
    // can prove it is rejected, never so that it can be used.
    if (!v2.industryIntervals.has(fixture.symbol)) v2.industryIntervals.set(fixture.symbol, []);
  }
  for (const interval of v2Industries.intervals ?? []) {
    v2.industryIntervals.set(interval.symbol, [...(v2.industryIntervals.get(interval.symbol) ?? []), {
      ...interval,
      industryName: (interval as { industryName?: string | null }).industryName ?? null,
    }]);
  }
  for (const w of signal.windows ?? []) {
    v2.signalWindows.set(`${w.symbol}|${w.decisionAt}`, { decisionAt: w.decisionAt, symbol: w.symbol, returns: w.returns });
  }
  for (const s of facts.profit.keys()) v2.annualFundamentals.set(s, new Map());
  for (const p of profit) {
    if (!/Q4$/.test(String(p.reportPeriod))) continue;
    const annual = v2.annualFundamentals.get(p.symbol)!;
    annual.set(String(p.reportPeriod), {
      operatingRevenueCny: p.operatingRevenueCny ?? null,
      attributableNetProfitCny: p.netProfit ?? null,
      roeAvg: p.roeAvg ?? null,
      availableAt: p.availableAt,
    });
  }
  for (const r of lineage.rows ?? []) {
    if (!r.reportPeriod) continue;
    v2.payoutByPeriod.set(`${r.symbol}|${r.reportPeriod}`, (v2.payoutByPeriod.get(`${r.symbol}|${r.reportPeriod}`) ?? 0) + r.dividendPerShare);
  }
  facts.v2 = v2;

  const tradingDates = (benchmark.rows ?? []).map((r) => r.date).filter(Boolean).sort();
  return { facts, tradingDates };
}

/**
 * Load the upstream candidate and DERIVE the development decision dates and
 * the active-member denominator from it.
 */
export function loadUpstreamCandidate(root: string, scopeName = 'l2'): UpstreamCandidate {
  const scope = resolveScope(scopeName);
  const { facts, tradingDates } = loadFacts(root);
  const membership = readJson<{ intervals?: MembershipInterval[]; closure?: { intervals?: MembershipInterval[] } }>(
    findFile(root, 'membership-intervals-l2.json'),
  );
  const intervals = membership.intervals ?? membership.closure?.intervals ?? [];
  facts.intervals = intervals;

  const allDecisionDates = decisionDatesFromCalendar(tradingDates, scope);
  const researchDecisionDates = researchReadableDecisionDates(allDecisionDates, scope);
  const holdoutDates = forbiddenHoldoutDates(allDecisionDates, scope);

  const membersByDecisionDate = new Map<string, string[]>();
  for (const d of researchDecisionDates) {
    membersByDecisionDate.set(d, membersOn(intervals, d) ?? []);
  }

  const release = readJson<{ runId?: string; datasetHash?: string; normalizedDatasetHash?: string; payloadHash?: string; protocolHash?: string }>(
    findFile(root, 'release-metadata.json'),
  );
  const manifest = readJson<{ canonicalizationVersion?: string }>(findFile(root, 'dataset-manifest.json'));
  const binding: UpstreamBinding = {
    runId: String(release.runId ?? ''),
    datasetHash: String(release.datasetHash ?? ''),
    normalizedDatasetHash: String(release.normalizedDatasetHash ?? ''),
    payloadHash: String(release.payloadHash ?? ''),
    protocolHash: String(release.protocolHash ?? ''),
    canonicalizationVersion: String(manifest.canonicalizationVersion ?? ''),
    candidateDirectory: root,
  };

  return {
    binding,
    scope,
    allDecisionDates,
    researchDecisionDates,
    forbiddenHoldoutDates: holdoutDates,
    membershipIntervals: intervals,
    membersByDecisionDate,
    facts,
    tradingDates,
  };
}

/** Stage 10's one-shot authority. Default selection paths never call this. */
export function loadFinalHoldoutCandidate(root: string, authorizationSha256: string): UpstreamCandidate {
  if (authorizationSha256 !== '46c151e2fbcf3bbcc8080511ea054cbd5f5753a6209f98588eb8ff536b88faa5') {
    throw new Error('STAGE10_AUTHORIZATION_MISMATCH');
  }
  const base = loadUpstreamCandidate(root, 'l2');
  const membersByDecisionDate = new Map<string, string[]>();
  for (const date of base.forbiddenHoldoutDates) membersByDecisionDate.set(date, membersOn(base.membershipIntervals, date) ?? []);
  return { ...base, researchDecisionDates: [...base.forbiddenHoldoutDates], forbiddenHoldoutDates: [], membersByDecisionDate };
}

/** Build the Stage 10 denominator after the explicit one-shot authority is bound. */
export function buildAuthorizedHoldoutIdentities(upstream: UpstreamCandidate): Array<{ decisionAt: string; symbol: string }> {
  const out: Array<{ decisionAt: string; symbol: string }> = [];
  for (const date of upstream.researchDecisionDates) {
    for (const symbol of upstream.membersByDecisionDate.get(date) ?? []) out.push({ decisionAt: date, symbol });
  }
  return out.sort((a, b) => a.decisionAt.localeCompare(b.decisionAt) || a.symbol.localeCompare(b.symbol));
}

/**
 * The expected identities of the development window.
 *
 * The denominator is built from the membership intervals and the decision
 * dates BEFORE any observed fact is read: a missing member row can only
 * increase `missing`, it can never shrink the denominator.
 */
export function buildExpectedIdentities(upstream: UpstreamCandidate): Array<{ decisionAt: string; symbol: string }> {
  const out: Array<{ decisionAt: string; symbol: string }> = [];
  for (const d of upstream.researchDecisionDates) {
    assertSelectionReadable(d, 'selection', upstream.scope);
    for (const s of upstream.membersByDecisionDate.get(d) ?? []) out.push({ decisionAt: d, symbol: s });
  }
  return out.sort((a, b) => (a.decisionAt === b.decisionAt ? (a.symbol < b.symbol ? -1 : 1) : (a.decisionAt < b.decisionAt ? -1 : 1)));
}

/** The per-date decision identities of the whole formal window (for assertions). */
export function buildFullWindowPriceIdentities(upstream: UpstreamCandidate): string[] {
  return buildScopedIdentities(upstream.membershipIntervals, upstream.allDecisionDates, 'decisionPrice').identities;
}

/**
 * The 251 trading dates of the E16 signal window, ending at the decision
 * instant. The window rule is the frozen protocol's: 251 consecutive CSI 300
 * benchmark trading dates ending at decisionAt.
 */
export function signalWindowDates(tradingDates: readonly string[], decisionAt: string, windowSize = 251): string[] {
  const upto = tradingDates.filter((d) => d <= decisionAt);
  return upto.slice(-windowSize);
}

/** The sha256 of a sealed upstream artefact, for the source provenance. */
export function upstreamFileSha256(root: string, rel: string): string {
  return createHash('sha256').update(readFileSync(findFile(root, rel))).digest('hex');
}

/** The frozen field ids, in field order. */
export function applicableFieldIds(): string[] {
  return FIELD_SPECS.map((f) => f.id).sort();
}

/** The canonical JSON of any value, used for the stage's own hashes. */
export function canonical(value: unknown): string {
  return canonicalJson(value);
}
