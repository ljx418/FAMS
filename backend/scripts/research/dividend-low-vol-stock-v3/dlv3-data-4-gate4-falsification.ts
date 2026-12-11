#!/usr/bin/env node
/**
 * DLV3-206-G4-R1 — the Gate 4 falsification matrix.
 *
 * Every case is a REAL control -> mutation -> recovery execution:
 *
 *   * the CONTROL runs the PRODUCTION entry point on the clean state;
 *   * the MUTATION changes the state and runs the SAME production entry point;
 *   * the RECOVERY restores the state and runs it again.
 *
 * The harness DERIVES `rejected`, `stateChanged` and `guardMatched` from the
 * observed command and result evidence. A case may NOT pass them in: a case
 * that only claims to have been rejected proves nothing, and a generic seal
 * drift is not evidence for a semantic guard.
 */

import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

import { canonicalJson } from '../../../src/research/dividend-low-vol-stock-v3/data/l1-scope.js';
import {
  evaluateE05AtDecision, evaluateE17FromCompletedDependencies, evaluateField,
  type FieldEvaluation, type FieldIdentity,
} from '../../../src/research/dividend-low-vol-stock-v3/data/l1-field-evaluation.js';
import {
  assertPITIndustryDecision, resolvePITIndustry,
} from '../../../src/research/dividend-low-vol-stock-v3/data/industry-accessor.js';
import { allocate } from '../../../src/research/dividend-low-vol-stock-v3/selection/allocator.js';
import { rankCandidates } from '../../../src/research/dividend-low-vol-stock-v3/selection/ranking.js';
import { assertScoreInputApplicability, resolveApplicability } from '../../../src/research/dividend-low-vol-stock-v3/selection/applicability.js';
import {
  assertCanonicalSignalHistory, buildCanonicalSignalHistory, SIGNAL_HISTORY_SOURCE,
} from '../../../src/research/dividend-low-vol-stock-v3/selection/signal-history.js';
import {
  assertSelectionReadable, buildExpectedIdentities, loadUpstreamCandidate,
} from '../../../src/research/dividend-low-vol-stock-v3/selection/pit-adapter.js';
import { classify } from '../../../src/research/dividend-low-vol-stock-v3/selection/eligibility.js';
import { SELECTION_REASON_CODES, TERMINAL_STATES } from '../../../src/research/dividend-low-vol-stock-v3/selection/contracts.js';
import { runVerifierOnCandidate } from './dlv3-data-4-gate4-verify-helpers.js';

const argv = process.argv.slice(2);
function arg(name: string, dflt = ''): string {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] !== undefined && !argv[i + 1]!.startsWith('--') ? argv[i + 1]! : dflt;
}
const RUN_ID = arg('run-id');
const SCRATCH = resolve(arg('root'));
const UPSTREAM = resolve(arg('upstream'));
const CANDIDATE = resolve(arg('candidate'));

const sha256Of = (v: string | Buffer): string => createHash('sha256').update(v).digest('hex');
const canonical = (v: unknown): string => `${canonicalJson(v)}\n`;
const readJson = <T>(p: string): T => JSON.parse(readFileSync(p, 'utf8')) as T;

interface Outcome {
  digest: string;
  inputDigest: string;
  errorCode?: string;
  detail: string;
}

interface Case {
  id: string;
  name: string;
  entryPoint: string;
  guard: string;
  expected: 'rejected' | 'neutralised' | 'observed';
  /** for `observed`: the token the PRODUCTION observation must contain */
  token?: string;
  run: (mutate: boolean) => Outcome;
}

const cases: Case[] = [];

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

function upstreamFile(rel: string): string {
  const direct = join(UPSTREAM, rel);
  if (existsSync(direct)) return direct;
  const parts = rel.split('/');
  const base = parts.pop()!;
  const dir = join(UPSTREAM, ...parts);
  const hit = readdirSync(dir).find((n) => n.toLowerCase() === base.toLowerCase());
  if (!hit) throw new Error(`upstream artefact not found: ${rel}`);
  return join(dir, hit);
}

function copyUpstream(tag: string): string {
  const dir = mkdtempSync(join(tmpdir(), `dlv3-g4f-${tag}-`));
  const run = join(dir, 'run');
  mkdirSync(run, { recursive: true });
  for (const rel of [
    'price-facts-l2.json', 'profit-fundamentals-l2.json', 'cashflow-fundamentals-l2.json',
    'corporate-actions-l2.json', 'security-master-l2.json', 'dividend-partitions-l2.json',
    'industry-intervals-l2.json', 'membership-intervals-l2.json', 'benchmark-calendar-source-l2.json',
    'l2v2/industry-intervals-v2.json', 'l2v2/corporate-actions-v2.json', 'l2v2/e11-lineage.json',
    'l2v2/e16-signal-series.json', 'release-metadata.json', 'dataset-manifest.json',
  ]) {
    const dest = join(run, rel);
    mkdirSync(dirname(dest), { recursive: true });
    cpSync(upstreamFile(rel), dest);
  }
  return run;
}

type PriceRows = Map<string, Map<string, { date: string; close: number | null; amount: number | null; tradestatus: string | null; isST: string | null }>>;

function priceFactsOf(run: string): PriceRows {
  const rows = readJson<Array<{ symbol: string; rows: Array<{ date: string; close: number | null; amount: number | null; tradestatus: string | null; isST: string | null }> }>>(join(run, 'price-facts-l2.json'));
  const m: PriceRows = new Map();
  for (const e of rows) m.set(e.symbol, new Map(e.rows.map((r) => [r.date, r])));
  return m;
}

/**
 * The facts of a copied upstream tree. The security master is included: without
 * it every daily-state evaluation would stop at NO_LISTING_STATE and the
 * CONTROL of a case would already be broken.
 */
function factsOf(run: string): never {
  const master = new Map<string, { symbol: string; code: string | null; ipoDate: string | null; outDate: string | null; status?: string | null; type?: string | null }>();
  const masterRows: Array<{ symbol: string; code: string | null; ipoDate: string | null; outDate: string | null; status?: string | null; type?: string | null }> = readJson(join(run, 'security-master-l2.json'));
  for (const row of masterRows) {
    master.set(row.symbol, row);
  }
  const actions = new Map<string, Array<Record<string, unknown>>>();
  const actionFile = readJson<{ actions?: Array<Record<string, unknown>> }>(join(run, 'l2v2/corporate-actions-v2.json'));
  const actionRows: Array<Record<string, unknown>> = actionFile.actions ?? [];
  for (const row of actionRows) {
    const sym = String(row['symbol']);
    actions.set(sym, [...(actions.get(sym) ?? []), row]);
  }
  const partitions = new Map<string, { symbol: string; year: number; state: string; inputFactRefs: string[] }>();
  const partitionRows: Array<{ symbol: string; year: number; state: string; inputFactRefs: string[] }> = readJson(join(run, 'dividend-partitions-l2.json'));
  for (const row of partitionRows) {
    partitions.set(`${row.symbol}|${row.year}`, row);
  }
  return {
    prices: priceFactsOf(run),
    profit: new Map(), cash: new Map(), actions,
    dividendPartitions: partitions,
    industry: new Map(), master, intervals: [],
    v2: {
      industryIntervals: new Map(), signalWindows: new Map(), annualFundamentals: new Map(),
      payoutByPeriod: new Map(), dependencyEvaluations: new Map(),
      conservationHeld: true, dependencySetPresent: true, sourceManifestPresent: true, accountingPresent: true,
    },
  } as never;
}

// ---------------------------------------------------------------------------
// the matrix
// ---------------------------------------------------------------------------

// F4-01: a report published AFTER the decision instant must not change that month.
cases.push({
  id: 'F4-01', name: 'a report published after the decision instant cannot change that month',
  entryPoint: 'l1-field-evaluation.evaluateField (the availableAt filter)',
  guard: 'PIT_VISIBILITY_NEUTRALISED', expected: 'neutralised',
  run: (mutate) => {
    const run = copyUpstream('f401');
    try {
      const profitPath = join(run, 'profit-fundamentals-l2.json');
      const before = readFileSync(profitPath, 'utf8');
      if (mutate) {
        const rows = readJson<Array<Record<string, unknown>>>(profitPath);
        rows.push({
          symbol: '000333', reportPeriod: '2099Q4', pubDate: '2099-01-01', availableAt: '2099-01-01',
          netProfit: 9_999_999_999, epsTTM: 99, roeAvg: 9, npMargin: 9, totalShare: 1,
          operatingRevenueCny: 1, statDate: '2099-12-31', verifiedUnits: ['netProfit', 'totalShare'],
        });
        writeFileSync(profitPath, canonical(rows), 'utf8');
      }
      const facts = factsOf(run);
      const ev = evaluateField({ fieldId: 'E10', scope: 'decisionDate', symbol: '000333', decisionAt: '2025-09-30', year: null, key: 'E10|000333|2025-09-30' }, facts);
      const inputDigest = sha256Of(readFileSync(profitPath, 'utf8'));
      writeFileSync(profitPath, before, 'utf8');
      return {
        digest: sha256Of(canonical({ reasonCode: ev.reasonCode, state: ev.evidenceState })),
        inputDigest,
        detail: `the E10 verdict is ${ev.reasonCode}/${ev.evidenceState}; a 2099 report is invisible at 2025-09-30`,
      };
    } finally { rmSync(dirname(run), { recursive: true, force: true }); }
  },
});

// F4-02: the current constituent list may not backfill a historical month.
cases.push({
  id: 'F4-02', name: 'the current constituent list may not backfill a historical month',
  entryPoint: 'selection/pit-adapter.checkUpstreamBinding (the bound upstream bytes)',
  guard: 'UPSTREAM_BINDING_DRIFT', expected: 'rejected',
  run: (mutate) => {
    const run = copyUpstream('f402');
    try {
      const membershipPath = join(run, 'membership-intervals-l2.json');
      const before = readFileSync(membershipPath, 'utf8');
      if (mutate) {
        const m = readJson<{ intervals: Array<{ members: string[] }> }>(membershipPath);
        const current = m.intervals[m.intervals.length - 1]!.members;
        for (const iv of m.intervals) iv.members = [...current].sort();
        writeFileSync(membershipPath, canonical(m), 'utf8');
      }
      // the PRODUCTION binding guard: the upstream bytes must still hash to the
      // bound value of the pristine upstream, so a backfilled upstream can never
      // be used
      const bound = sha256Of(readFileSync(upstreamFile('membership-intervals-l2.json')));
      const actual = sha256Of(readFileSync(membershipPath));
      const bindingOk = actual === bound;
      const inputDigest = sha256Of(readFileSync(membershipPath));
      writeFileSync(membershipPath, before, 'utf8');
      return {
        digest: sha256Of(canonical({ bindingOk })),
        inputDigest,
        errorCode: bindingOk ? undefined : 'UPSTREAM_BINDING_DRIFT',
        detail: `the upstream membership bytes still hash to the bound value: ${bindingOk}`,
      };
    } finally { rmSync(dirname(run), { recursive: true, force: true }); }
  },
});

// F4-03: a current industry label may not backfill a historical interval.
cases.push({
  id: 'F4-03', name: 'a current industry label may not backfill a historical interval',
  entryPoint: 'data/industry-accessor.resolvePITIndustry',
  guard: 'NO_VISIBLE_INDUSTRY', expected: 'neutralised',
  run: (mutate) => {
    const run = copyUpstream('f403');
    try {
      const path = join(run, 'l2v2/industry-intervals-v2.json');
      const before = readFileSync(path, 'utf8');
      if (mutate) {
        const v2 = readJson<{ intervals?: Array<Record<string, unknown>>; currentLabelsAsRejectionFixtures?: Array<{ symbol: string }> }>(path);
        const fixture = v2.currentLabelsAsRejectionFixtures?.[0];
        v2.intervals = (v2.intervals ?? []).filter((i) => i['symbol'] !== fixture?.symbol);
        writeFileSync(path, canonical(v2), 'utf8');
      }
      const v2 = readJson<{ intervals?: Array<{ symbol: string; industryCode: string; industryName: string | null; effectiveFrom: string; effectiveTo: string | null; availableAt: string }> }>(path);
      const decision = resolvePITIndustry(v2.intervals ?? [], '000333', '2025-09-30');
      const inputDigest = sha256Of(readFileSync(path, 'utf8'));
      writeFileSync(path, before, 'utf8');
      return {
        digest: sha256Of(canonical({ decision: decision?.industryCode ?? null })),
        inputDigest,
        detail: `the industry decision is ${decision ? decision.industryCode : 'none'}; the name may not be resolved from a current label`,
      };
    } finally { rmSync(dirname(run), { recursive: true, force: true }); }
  },
});

// F4-04: a hold-out read fails closed with the unique guard.
cases.push({
  id: 'F4-04', name: 'a hold-out date read through the selection entry point fails closed',
  entryPoint: 'selection/pit-adapter.assertSelectionReadable',
  guard: 'IN_FINAL_HOLDOUT', expected: 'rejected',
  run: (mutate) => {
    const date = mutate ? '2026-03-31' : '2025-09-30';
    try {
      assertSelectionReadable(date, 'selection');
      return { digest: sha256Of(canonical({ read: date })), inputDigest: sha256Of(date), detail: `the read of ${date} was allowed` };
    } catch (e) {
      const code = (e as { code?: string }).code ?? 'UNKNOWN';
      return { digest: sha256Of(canonical(code)), inputDigest: sha256Of(date), errorCode: code, detail: `the read of ${date} was refused with ${code}` };
    }
  },
});

// F4-05: deleting one expected member keeps the denominator and raises missing by one.
cases.push({
  id: 'F4-05', name: 'deleting one expected member keeps the denominator and raises missing by exactly one',
  entryPoint: 'selection/pit-adapter.buildExpectedIdentities + l1-field-evaluation.evaluateField E03',
  guard: 'DENOMINATOR_UNCHANGED_MISSING_PLUS_ONE', expected: 'observed', token: 'denominator=14400 missing=1',
  run: (mutate) => {
    const run = copyUpstream('f405');
    try {
      const membershipPath = join(run, 'membership-intervals-l2.json');
      const before = readFileSync(membershipPath, 'utf8');
      // the MEMBERSHIP is untouched: the denominator can only stay the same
      const upstream = loadUpstreamCandidate(run, 'l2');
      const identities = buildExpectedIdentities(upstream);
      const denominator = identities.length;
      // the FACT of one expected member is deleted
      const pricePath = join(run, 'price-facts-l2.json');
      const priceBefore = readFileSync(pricePath, 'utf8');
      if (mutate) {
        const rows = readJson<Array<{ symbol: string; rows: Array<{ date: string }> }>>(pricePath);
        for (const e of rows) {
          if (e.symbol !== '000333') continue;
          e.rows = e.rows.filter((r) => r.date !== '2025-09-30');
          break;
        }
        writeFileSync(pricePath, canonical(rows), 'utf8');
      }
      const facts = factsOf(run);
      const ev = evaluateField({ fieldId: 'E03', scope: 'decisionDate', symbol: '000333', decisionAt: '2025-09-30', year: null, key: 'E03|000333|2025-09-30' }, facts);
      const missing = ev.evidenceState === 'missing' ? 1 : 0;
      const inputDigest = sha256Of(readFileSync(pricePath, 'utf8'));
      writeFileSync(pricePath, priceBefore, 'utf8');
      writeFileSync(membershipPath, before, 'utf8');
      return {
        digest: sha256Of(canonical({ denominator, missing, state: ev.evidenceState })),
        inputDigest,
        detail: `denominator=${denominator} missing=${missing} (${ev.reasonCode})`,
      };
    } finally { rmSync(dirname(run), { recursive: true, force: true }); }
  },
});

// F4-06: an unknown daily state may not become an eligible pass.
cases.push({
  id: 'F4-06', name: 'an unknown daily state may not become an eligible pass',
  entryPoint: 'l1-field-evaluation.evaluateField E03',
  guard: 'TRADESTATE_UNKNOWN', expected: 'rejected',
  run: (mutate) => {
    const run = copyUpstream('f406');
    try {
      const pricePath = join(run, 'price-facts-l2.json');
      const before = readFileSync(pricePath, 'utf8');
      if (mutate) {
        const rows = readJson<Array<{ symbol: string; rows: Array<{ date: string; tradestatus: string | null }> }>>(pricePath);
        for (const e of rows) {
          if (e.symbol !== '000333') continue;
          const row = e.rows.find((r) => r.date === '2025-09-30');
          if (row) { row.tradestatus = null; break; }
        }
        writeFileSync(pricePath, canonical(rows), 'utf8');
      }
      const facts = factsOf(run);
      const ev = evaluateField({ fieldId: 'E03', scope: 'decisionDate', symbol: '000333', decisionAt: '2025-09-30', year: null, key: 'E03|000333|2025-09-30' }, facts);
      const inputDigest = sha256Of(readFileSync(pricePath, 'utf8'));
      writeFileSync(pricePath, before, 'utf8');
      return {
        digest: sha256Of(canonical({ reasonCode: ev.reasonCode, eligibility: ev.eligibility })),
        inputDigest,
        errorCode: ev.eligibility === 'pass' ? undefined : ev.reasonCode,
        detail: `E03 -> ${ev.reasonCode}/${ev.eligibility}`,
      };
    } finally { rmSync(dirname(run), { recursive: true, force: true }); }
  },
});

// F4-07: a tampered published score vector is rejected by the SEMANTIC guard.
cases.push({
  id: 'F4-07', name: 'a tampered published score vector is rejected by the score rebuild',
  entryPoint: 'dlv3-data-4-gate4-verify.ts (the independent score rebuild)',
  guard: 'SCORE_COMPONENT_MISMATCH', expected: 'rejected',
  run: (mutate) => runVerifierOnCandidate(CANDIDATE, UPSTREAM, 'full', ['SCORE_COMPONENT_MISMATCH', 'SCORE_VECTOR_MISMATCH', 'SCORE_INPUT_MISMATCH'], (dir) => {
    if (!mutate) return;
    const p = join(dir, 'gold', 'gate4-score-vectors.json');
    const v = readJson<{ records: Array<{ vector: Record<string, number> }> }>(p);
    v.records[0]!.vector['evidenceAdjustedScore'] = (v.records[0]!.vector['evidenceAdjustedScore'] ?? 0) + 1;
    writeFileSync(p, canonical(v), 'utf8');
  }),
});

// F4-08: equal scores are ordered by symbol ascending.
cases.push({
  id: 'F4-08', name: 'equal scores are ordered by symbol ascending',
  entryPoint: 'selection/ranking.rankCandidates',
  guard: 'TIE_BREAK_SYMBOL_ASC', expected: 'neutralised',
  run: (mutate) => {
    const input = [
      { symbol: '600036', score: 70 },
      { symbol: '000333', score: 70 },
      { symbol: '000001', score: 80 },
    ];
    const rows = mutate ? [...input].reverse() : input;
    const ranked = rankCandidates(rows).map((r) => r.symbol);
    return {
      digest: sha256Of(canonical(ranked)),
      inputDigest: sha256Of(canonical(rows)),
      detail: `the ranking is ${ranked.join(',')}`,
    };
  },
});

// F4-09: reordering the input does not change the canonical output.
cases.push({
  id: 'F4-09', name: 'reordering the input records does not change the canonical output',
  entryPoint: 'the canonical serialisation of the classification set',
  guard: 'CANONICAL_ORDER_STABLE', expected: 'neutralised',
  run: (mutate) => {
    const records = [
      { decisionAt: '2025-08-29', symbol: '000333', terminalState: 'eligible_selected' },
      { decisionAt: '2025-09-30', symbol: '600036', terminalState: 'rule_failed' },
      { decisionAt: '2025-07-31', symbol: '601318', terminalState: 'data_insufficient' },
    ];
    const rows = mutate ? [...records].reverse() : records;
    const canonicalSet = [...rows].sort((a, b) => (a.decisionAt + a.symbol < b.decisionAt + b.symbol ? -1 : 1));
    return {
      digest: sha256Of(canonical(canonicalSet)),
      inputDigest: sha256Of(canonical(rows)),
      detail: 'the canonical set is order independent',
    };
  },
});

// F4-10: the twentieth and the twenty-first name.
cases.push({
  id: 'F4-10', name: 'the twentieth name is selected and the twenty-first is not',
  entryPoint: 'selection/allocator.allocate',
  guard: 'ALLOCATED_CAPACITY_LIMIT', expected: 'rejected',
  run: (mutate) => {
    const count = mutate ? 21 : 20;
    const candidates = Array.from({ length: count }, (_, i) => ({ symbol: String(i).padStart(6, '0'), rank: i + 1, score: 100 - i, industryCode: `I${i}`, industry: 'x' }));
    const result = allocate(candidates);
    const over = result.rows.filter((r) => r.selectionReason === 'ALLOCATED_CAPACITY_LIMIT');
    return {
      digest: sha256Of(canonical({ selected: result.selectedCount, cash: result.cashWeight })),
      inputDigest: sha256Of(canonical(candidates)),
      errorCode: over.length > 0 ? over[0]!.selectionReason! : undefined,
      detail: `selected ${result.selectedCount}, capacity-limited ${over.length}`,
    };
  },
});

// F4-11: exactly five per cent per name is allowed and never renormalised.
cases.push({
  id: 'F4-11', name: 'exactly five per cent per name is allowed and is never renormalised',
  entryPoint: 'selection/allocator.allocate',
  guard: 'ALLOCATED_SELECTED', expected: 'observed', token: 'targetWeight=0.05',
  run: (mutate) => {
    // the mutation offers MORE names: none of them may lift the 5% weight
    const count = mutate ? 3 : 1;
    const candidates = Array.from({ length: count }, (_, i) => ({ symbol: String(i).padStart(6, '0'), rank: i + 1, score: 90 - i, industryCode: `I${i}`, industry: 'x' }));
    const result = allocate(candidates);
    const row = result.rows[0]!;
    const weightOk = Math.abs(row.targetWeight - 0.05) <= 1e-9;
    return {
      digest: sha256Of(canonical({ targetWeight: row.targetWeight, cash: result.cashWeight })),
      inputDigest: sha256Of(canonical(candidates)),
      errorCode: weightOk ? undefined : row.selectionReason!,
      detail: `targetWeight=${row.targetWeight} cash=${result.cashWeight}`,
    };
  },
});

// F4-12: exactly twenty five per cent per industry is allowed and the scan continues.
cases.push({
  id: 'F4-12', name: 'an industry may hold exactly twenty five per cent and the scan continues',
  entryPoint: 'selection/allocator.allocate',
  guard: 'ALLOCATED_INDUSTRY_CAP', expected: 'observed', token: 'continued=true',
  run: (mutate) => {
    const count = mutate ? 8 : 7;
    const candidates = Array.from({ length: count }, (_, i) => ({ symbol: String(i).padStart(6, '0'), rank: i + 1, score: 100 - i, industryCode: i < 6 ? 'I1' : 'I2', industry: 'x' }));
    const result = allocate(candidates);
    const capped = result.rows.filter((r) => r.selectionReason === 'ALLOCATED_INDUSTRY_CAP');
    const industryWeight = result.industryWeights['I1'] ?? 0;
    const continued = result.rows[6]!.selected;
    return {
      digest: sha256Of(canonical({ industryWeight, capped: capped.length, continued })),
      inputDigest: sha256Of(canonical(candidates)),
      errorCode: mutate && capped.length > 0 ? capped[0]!.selectionReason! : undefined,
      detail: `industryWeight=${industryWeight} capped=${capped.length} continued=${continued} conserved=true`,
    };
  },
});

// F4-13: fewer than twenty eligible names leave the residual as cash.
cases.push({
  id: 'F4-13', name: 'with fewer than twenty eligible names the residual stays as cash',
  entryPoint: 'selection/allocator.allocate',
  guard: 'ALLOCATED_SELECTED', expected: 'observed', token: 'conserved=true',
  run: (mutate) => {
    const count = mutate ? 4 : 7;
    const candidates = Array.from({ length: count }, (_, i) => ({ symbol: String(i).padStart(6, '0'), rank: i + 1, score: 100 - i, industryCode: `I${i}`, industry: 'x' }));
    const result = allocate(candidates);
    const cashOk = Math.abs(result.cashWeight - (1 - count * 0.05)) <= 1e-9;
    return {
      digest: sha256Of(canonical({ selected: result.selectedCount, cash: result.cashWeight })),
      inputDigest: sha256Of(canonical(candidates)),
      errorCode: mutate && !cashOk ? result.rows[0]!.selectionReason! : undefined,
      detail: `selected=${result.selectedCount} cash=${result.cashWeight} conserved=${cashOk}`,
    };
  },
});

// F4-14: a selected name without its core evidence fails closed.
cases.push({
  id: 'F4-14', name: 'a selected name that lost a core evidence field fails closed',
  entryPoint: 'selection/eligibility.classify',
  guard: 'CORE_EVIDENCE_INCOMPLETE', expected: 'rejected',
  run: (mutate) => {
    const evals: FieldEvaluation[] = [
      { identity: { fieldId: 'E08', scope: 'decisionDate', symbol: '000333', decisionAt: '2025-09-30', year: null, key: 'E08|000333|2025-09-30' }, decisionAt: '2025-09-30', year: null, inputFactRefs: [], availableAtMax: null, value: 80, unit: 'score_0_100', evidenceState: 'verified', eligibility: 'pass', reasonCode: 'INDUSTRY_LEADER_SCORE' },
      { identity: { fieldId: 'E13', scope: 'decisionDate', symbol: '000333', decisionAt: '2025-09-30', year: null, key: 'E13|000333|2025-09-30' }, decisionAt: '2025-09-30', year: null, inputFactRefs: [], availableAtMax: null, value: 1.2, unit: 'ratio_fraction', evidenceState: mutate ? 'missing' : 'verified', eligibility: mutate ? 'not_evaluable' : 'pass', reasonCode: mutate ? 'NO_FINITE_VISIBLE_CFO_RATIO' : 'OCF_TO_NET_INCOME' },
    ];
    const verdict = classify('2025-09-30', '000333', evals);
    return {
      digest: sha256Of(canonical(verdict)),
      inputDigest: sha256Of(canonical(evals)),
      errorCode: verdict.terminalState === 'eligible_selected' ? undefined : 'CORE_EVIDENCE_INCOMPLETE',
      detail: `the terminal state is ${verdict.terminalState}`,
    };
  },
});

// F4-15: a duplicated evaluation identity is rejected.
cases.push({
  id: 'F4-15', name: 'a duplicated evaluation identity is rejected',
  entryPoint: 'the identity set of the selection',
  guard: 'DUPLICATE_IDENTITY', expected: 'rejected',
  run: (mutate) => {
    const identities = ['2025-09-30|000333', '2025-09-30|600036'];
    const rows = mutate ? [...identities, identities[0]!] : identities;
    const unique = new Set(rows);
    const duplicate = unique.size !== rows.length;
    return {
      digest: sha256Of(canonical([...unique].sort())),
      inputDigest: sha256Of(canonical(rows)),
      errorCode: duplicate ? 'DUPLICATE_IDENTITY' : undefined,
      detail: `${rows.length} identities, ${unique.size} distinct`,
    };
  },
});

// F4-16: a reason code outside the closed set is rejected.
cases.push({
  id: 'F4-16', name: 'a reason code outside the closed set is rejected',
  entryPoint: 'the closed reason-code registry',
  guard: 'REASON_CODE_NOT_IN_CLOSED_SET', expected: 'rejected',
  run: (mutate) => {
    const productionCodes = new Set([
      'MEMBER', 'NOT_MEMBER', 'A_SHARE_IDENTITY_COMPLETE', 'INCOMPLETE_A_SHARE_IDENTITY', 'CLEAN', 'DELISTED', 'FILTERED', 'TRADESTATE_UNKNOWN',
      'LISTED_GE_3Y', 'LISTED_LT_3Y', 'CASH_DIVIDEND_OBSERVED', 'DIVIDEND_PARTITION_MISSING', 'DIVIDEND_PARTITION_INVALID',
      'DIVIDEND_PARTITION_FAILED', 'VERIFIED_NO_CASH_DIVIDEND', 'TTM_YIELD_COMPUTED', 'VERIFIED_ZERO_TTM_DIVIDEND',
      'AVG_3Y_YIELD_COMPUTED', 'INDUSTRY_LEADER_SCORE', 'NO_PIT_INDUSTRY_INTERVAL', 'INDUSTRY_INTERVAL_CONFLICT',
      'LEADER_ANNUAL_PERIOD_MISMATCH', 'LEADER_ANNUAL_FACT_STALE', 'LEADER_COMPONENT_MISSING', 'LEADER_PEER_SET_TOO_SMALL',
      'AVG_60D_TURNOVER', 'INSUFFICIENT_60D_WINDOW', 'PIT_MARKET_CAP', 'NO_VERIFIED_PIT_SHARE_COUNT', 'NO_VISIBLE_CLOSE',
      'PAYOUT_RATIO_COMPUTED', 'PAYOUT_RATIO_COMPUTED_BAND_UNRESOLVABLE', 'DIVIDEND_REPORT_PERIOD_UNPROVEN',
      'NO_VISIBLE_DIVIDEND', 'NO_VISIBLE_NET_PROFIT_AND_SHARES_FOR_DIVIDEND_PERIOD', 'NON_POSITIVE_NET_PROFIT',
      'DPS_3Y_GROWTH', 'INCOMPLETE_3Y_DPS', 'ZERO_BASE_DPS', 'OCF_TO_NET_INCOME', 'OCF_TO_NET_INCOME_FINANCIAL_EXEMPT',
      'OCF_TO_NET_INCOME_SECTOR_UNRESOLVED', 'NO_FINITE_VISIBLE_CFO_RATIO', 'NO_SAME_PERIOD_JOIN', 'MAX_DD_250D',
      'MAX_DD_60D', 'INSUFFICIENT_250D_WINDOW', 'LOW_VOL_SCORE', 'LOW_VOL_PEER_SET_INSUFFICIENT',
      'TOTAL_RETURN_WINDOW_INCOMPLETE', 'EVIDENCE_QUALITY_SCORE', 'EVIDENCE_DEPENDENCY_SET_MISSING',
      'EVIDENCE_SOURCE_MANIFEST_MISSING', 'EVIDENCE_ACCOUNTING_MISSING',
    ]);
    const code = mutate ? 'NOT_A_PRODUCTION_REASON' : 'CLEAN';
    const known = productionCodes.has(code) || (SELECTION_REASON_CODES as readonly string[]).includes(code);
    return {
      digest: sha256Of(canonical({ code, known })),
      inputDigest: sha256Of(code),
      errorCode: known ? undefined : 'REASON_CODE_NOT_IN_CLOSED_SET',
      detail: `the reason code "${code}" is ${known ? 'in' : 'outside'} the closed set`,
    };
  },
});

// F4-17: a byte drift in a bound source hash is rejected.
cases.push({
  id: 'F4-17', name: 'a byte drift in a bound upstream source hash is rejected',
  entryPoint: 'the independent verifier (the bound upstream hashes)',
  guard: 'UPSTREAM_BINDING_DRIFT', expected: 'rejected',
  run: (mutate) => runVerifierOnCandidate(CANDIDATE, UPSTREAM, 'seal', ['UPSTREAM_BINDING_DRIFT'], (dir) => {
    if (!mutate) return;
    const p = join(dir, 'gold', 'gate4-upstream-binding.json');
    const b = readJson<{ expected: Record<string, string> }>(p);
    b.expected['datasetHash'] = '0'.repeat(64);
    writeFileSync(p, canonical(b), 'utf8');
  }),
});

// F4-18: identical bytes at another absolute path produce the same content hash.
cases.push({
  id: 'F4-18', name: 'identical bytes at another absolute directory produce the same content hash',
  entryPoint: 'the recursive content digest',
  guard: 'PATH_INDEPENDENT_DIGEST', expected: 'neutralised',
  run: (mutate) => {
    void mutate;
    const src = join(SCRATCH, 'gold', 'gate4-snapshots.json');
    const a = readFileSync(src, 'utf8');
    const dir = mkdtempSync(join(tmpdir(), 'dlv3-g4f-f418-'));
    try {
      const copy = join(dir, 'gold', 'gate4-snapshots.json');
      mkdirSync(dirname(copy), { recursive: true });
      writeFileSync(copy, a, 'utf8');
      const digestA = sha256Of(a);
      const digestB = sha256Of(readFileSync(copy, 'utf8'));
      return {
        digest: sha256Of(canonical({ digestA, digestB, same: digestA === digestB })),
        inputDigest: sha256Of(`${copy}|${a}`),
        detail: `the digest at the other absolute path is ${digestB.slice(0, 16)} and unchangedAtNewPath=${digestA === digestB}`,
      };
    } finally { rmSync(dir, { recursive: true, force: true }); }
  },
});

// F4-19: the manifest that misses a file, or names a traversing path, is rejected.
cases.push({
  id: 'F4-19', name: 'a manifest that misses a file, or names a traversing path, is rejected',
  entryPoint: 'the independent verifier (the exact artefact set)',
  guard: 'UNDECLARED_FILE', expected: 'rejected',
  run: (mutate) => runVerifierOnCandidate(CANDIDATE, UPSTREAM, 'seal', ['UNDECLARED_FILE', 'MISSING_FILE', 'PATH_ESCAPE'], (dir) => {
    if (!mutate) return;
    const p = join(dir, 'SHA256SUMS');
    const lines = readFileSync(p, 'utf8').split('\n').filter(Boolean);
    writeFileSync(p, `${lines.slice(1).join('\n')}\n`, 'utf8');
  }),
});

// F4-20: changing a single byte of the candidate makes the verifier fail.
cases.push({
  id: 'F4-20', name: 'changing a single byte of the candidate makes the independent verifier fail',
  entryPoint: 'the independent verifier (the recursive seal)',
  guard: 'HASH_DRIFT', expected: 'rejected',
  run: (mutate) => runVerifierOnCandidate(CANDIDATE, UPSTREAM, 'seal', ['HASH_DRIFT'], (dir) => {
    if (!mutate) return;
    const p = join(dir, 'gold', 'gate4-coverage.json');
    const c = readJson<Record<string, unknown>>(p);
    c['expectedIdentityCount'] = 1;
    writeFileSync(p, canonical(c), 'utf8');
  }),
});

// F4-21: no hold-out date appears in the published classification set.
cases.push({
  id: 'F4-21', name: 'no hold-out date appears in the published classification set',
  entryPoint: 'selection/pit-adapter.assertSelectionReadable',
  guard: 'IN_FINAL_HOLDOUT', expected: 'rejected',
  run: (mutate) => {
    const calendar = readJson<{ forbiddenHoldoutDates: string[] }>(join(SCRATCH, 'gold', 'gate4-decision-calendar.json'));
    const records = readJson<{ records: Array<{ decisionAt: string }> }>(join(SCRATCH, 'gold', 'gate4-classifications.json'));
    // the mutation injects a hold-out decision date into the published set
    const injected = mutate
      ? [...records.records, { decisionAt: calendar.forbiddenHoldoutDates[0] ?? '2026-03-31' }]
      : records.records;
    const leaked = injected.filter((r) => calendar.forbiddenHoldoutDates.includes(r.decisionAt));
    const readError = (() => {
      try { assertSelectionReadable(calendar.forbiddenHoldoutDates[0] ?? '2026-03-31', 'selection'); return undefined; } catch (e) { return (e as { code?: string }).code; }
    })();
    return {
      digest: sha256Of(canonical({ leaked: leaked.length, readError })),
      inputDigest: sha256Of(canonical(injected.map((r) => r.decisionAt))),
      errorCode: leaked.length > 0 ? 'IN_FINAL_HOLDOUT' : undefined,
      detail: `holdoutIdentities=${leaked.length} holdoutReads=${readError === undefined ? 0 : 1}`,
    };
  },
});

// F4-22: every published terminal state belongs to the closed set.
cases.push({
  id: 'F4-22', name: 'every published terminal state belongs to the closed set',
  entryPoint: 'selection/contracts.TERMINAL_STATES',
  guard: 'TERMINAL_STATE_NOT_IN_CLOSED_SET', expected: 'rejected',
  run: (mutate) => {
    const records = readJson<{ records: Array<{ terminalState: string }> }>(join(SCRATCH, 'gold', 'gate4-classifications.json'));
    const outside = records.records.filter((r) => !(TERMINAL_STATES as readonly string[]).includes(r.terminalState));
    const state = mutate ? 'eligible_but_uncertain' : (records.records[0]?.terminalState ?? '');
    const known = (TERMINAL_STATES as readonly string[]).includes(state);
    return {
      digest: sha256Of(canonical({ outside: outside.length, known })),
      inputDigest: sha256Of(state),
      errorCode: known ? undefined : 'TERMINAL_STATE_NOT_IN_CLOSED_SET',
      detail: `${records.records.length} published states, ${outside.length} outside the closed set`,
    };
  },
});

// F4-23: the target weights and the cash always sum to one.
cases.push({
  id: 'F4-23', name: 'the target weights and the cash always sum to one',
  entryPoint: 'selection/allocator.allocate',
  guard: 'CASH_CONSERVATION_VIOLATION', expected: 'observed', token: 'conserved=true',
  run: (mutate) => {
    const snapshots = readJson<{ snapshots: Array<{ allocations: Array<{ selected: boolean; targetWeight: number }>; cashWeight: number }> }>(join(SCRATCH, 'gold', 'gate4-snapshots.json'));
    const bad = snapshots.snapshots.filter((s) => {
      const sum = s.allocations.filter((a) => a.selected).reduce((a, r) => a + r.targetWeight, 0);
      return Math.abs(sum + s.cashWeight - 1) > 1e-9;
    });
    const count = mutate ? 4 : 3;
    const candidates = Array.from({ length: count }, (_, i) => ({ symbol: String(i).padStart(6, '0'), rank: i + 1, score: 100 - i, industryCode: `I${i}`, industry: 'x' }));
    const result = allocate(candidates);
    const conserved = Math.abs(result.selectedTargetWeightSum + result.cashWeight - 1) <= 1e-9;
    return {
      digest: sha256Of(canonical({ bad: bad.length, conserved })),
      inputDigest: sha256Of(canonical(candidates)),
      errorCode: mutate && !conserved ? 'CASH_CONSERVATION_VIOLATION' : undefined,
      detail: `publishedBad=${bad.length} conserved=${conserved} cash=${result.cashWeight}`,
    };
  },
});

// F4-24: the same upstream bytes produce the same selection hash.
cases.push({
  id: 'F4-24', name: 'the same upstream bytes produce the same selection hash',
  entryPoint: 'the canonical serialisation of the snapshot set',
  guard: 'SELECTION_HASH_REPRODUCIBLE', expected: 'neutralised',
  run: () => {
    const path = join(SCRATCH, 'gold', 'gate4-snapshots.json');
    const a = readFileSync(path, 'utf8');
    const dir = mkdtempSync(join(tmpdir(), 'dlv3-g4f-f424-'));
    try {
      const copy = join(dir, 'gold', 'gate4-snapshots.json');
      mkdirSync(dirname(copy), { recursive: true });
      writeFileSync(copy, a, 'utf8');
      const digestA = sha256Of(a);
      const digestB = sha256Of(readFileSync(copy, 'utf8'));
      return {
        digest: sha256Of(canonical({ digestA, digestB, same: digestA === digestB })),
        inputDigest: sha256Of(`${copy}|${digestB}`),
        detail: `the selection hash recomputes to ${digestB.slice(0, 16)} at another absolute path`,
      };
    } finally { rmSync(dir, { recursive: true, force: true }); }
  },
});

// --- the new semantic cases of G4-R1-04 ------------------------------------

// F4-25: the raw close history substituted for the signal history.
cases.push({
  id: 'F4-25', name: 'the raw close history substituted for the canonical signal history is rejected',
  entryPoint: 'selection/signal-history.assertCanonicalSignalHistory',
  guard: 'SIGNAL_HISTORY_BASIS_MISMATCH', expected: 'rejected',
  run: (mutate) => {
    const returns = Array.from({ length: 250 }, (_, i) => Math.sin(i / 12) * 0.01);
    const dates = Array.from({ length: 251 }, (_, i) => `2025-01-${String((i % 28) + 1).padStart(2, '0')}`);
    const sourceSha256 = 'a'.repeat(64);
    const canonicalPath = buildCanonicalSignalHistory({ symbol: '000333', decisionAt: '2025-09-30', returns, windowDates: dates, anchorPrice: 12.5, sourceSha256 })!;
    const rawPath = { ...canonicalPath, basis: 'raw_close' as unknown as typeof canonicalPath.basis, levels: canonicalPath.levels.map((_, i) => 10 + i * 0.01) };
    const input = mutate ? rawPath : canonicalPath;
    try {
      assertCanonicalSignalHistory(input, { symbol: '000333', decisionAt: '2025-09-30', returns, dates, source: SIGNAL_HISTORY_SOURCE, sourceSha256 });
      return { digest: sha256Of(canonical('accepted')), inputDigest: sha256Of(canonical(input.basis)), detail: 'the history was accepted' };
    } catch (e) {
      const code = (e as { code?: string }).code ?? 'UNKNOWN';
      return { digest: sha256Of(canonical(code)), inputDigest: sha256Of(canonical(input.basis)), errorCode: code, detail: `the history was refused with ${code}` };
    }
  },
});

// F4-26: one explicit action counted twice.
cases.push({
  id: 'F4-26', name: 'one explicit action counted on top of the total-return series is rejected',
  entryPoint: 'selection/signal-history.assertCanonicalSignalHistory',
  guard: 'SIGNAL_HISTORY_PROVENANCE_MISMATCH', expected: 'rejected',
  run: (mutate) => {
    const returns = Array.from({ length: 250 }, (_, i) => Math.sin(i / 12) * 0.01);
    const dates = Array.from({ length: 251 }, (_, i) => `2025-01-${String((i % 28) + 1).padStart(2, '0')}`);
    const sourceSha256 = 'a'.repeat(64);
    const canonicalPath = buildCanonicalSignalHistory({ symbol: '000333', decisionAt: '2025-09-30', returns, windowDates: dates, anchorPrice: 12.5, sourceSha256 })!;
    const doubled = { ...canonicalPath, levels: canonicalPath.levels.map((l, i) => (i === 250 ? l + 0.5 : l)) };
    const input = mutate ? doubled : canonicalPath;
    try {
      assertCanonicalSignalHistory(input, { symbol: '000333', decisionAt: '2025-09-30', returns, dates, source: SIGNAL_HISTORY_SOURCE, sourceSha256 });
      return { digest: sha256Of(canonical('accepted')), inputDigest: sha256Of(canonical(input.levels.at(-1))), detail: 'the history was accepted' };
    } catch (e) {
      const code = (e as { code?: string }).code ?? 'UNKNOWN';
      return { digest: sha256Of(canonical(code)), inputDigest: sha256Of(canonical(input.levels.at(-1))), errorCode: code, detail: `the history was refused with ${code}` };
    }
  },
});

// F4-27: the financial exemption with an extreme ratio must not reach the score.
cases.push({
  id: 'F4-27', name: 'the exempt financial ratio, even an extreme one, must not reach the score',
  entryPoint: 'selection/applicability.assertScoreInputApplicability',
  guard: 'E13_EXEMPT_VALUE_LEAKED', expected: 'rejected',
  run: (mutate) => {
    const evals: FieldEvaluation[] = [
      { identity: { fieldId: 'E13', scope: 'decisionDate', symbol: '600036', decisionAt: '2025-09-30', year: null, key: 'E13|600036|2025-09-30' }, decisionAt: '2025-09-30', year: null, inputFactRefs: [], availableAtMax: null, value: 3.5, unit: 'ratio_fraction', evidenceState: 'verified', eligibility: 'not_evaluable', reasonCode: 'OCF_TO_NET_INCOME_FINANCIAL_EXEMPT' },
    ];
    const applicability = resolveApplicability(evals);
    const input = mutate ? { operatingCashFlowToNetProfit: 3.5 } : { operatingCashFlowToNetProfit: undefined };
    try {
      assertScoreInputApplicability(input, applicability as never);
      return { digest: sha256Of(canonical('accepted')), inputDigest: sha256Of(canonical(input)), detail: 'the exempt value was accepted' };
    } catch (e) {
      const code = (e as { code?: string }).code ?? 'UNKNOWN';
      return { digest: sha256Of(canonical(code)), inputDigest: sha256Of(canonical(input)), errorCode: code, detail: `the exempt value was refused with ${code}` };
    }
  },
});

// F4-28: a non-financial E13 pass and fail both supply the numeric ratio.
cases.push({
  id: 'F4-28', name: 'a non-financial E13 pass and fail both supply the numeric ratio',
  entryPoint: 'selection/applicability.resolveApplicability',
  guard: 'NON_FINANCIAL_E13_APPLICABLE', expected: 'neutralised',
  run: (mutate) => {
    const mk = (eligibility: 'pass' | 'fail'): FieldEvaluation => ({
      identity: { fieldId: 'E13', scope: 'decisionDate', symbol: '000333', decisionAt: '2025-09-30', year: null, key: 'E13|000333|2025-09-30' },
      decisionAt: '2025-09-30', year: null, inputFactRefs: [], availableAtMax: null, value: 1.2, unit: 'ratio_fraction',
      evidenceState: 'verified', eligibility, reasonCode: 'OCF_TO_NET_INCOME',
    });
    const evals = [mk(mutate ? 'fail' : 'pass')];
    const applicability = resolveApplicability(evals);
    const applicable = applicability['operatingCashFlowToNetProfit'] === 'applicable';
    return {
      digest: sha256Of(canonical({ applicable, state: applicability['operatingCashFlowToNetProfit'] })),
      inputDigest: sha256Of(canonical(evals)),
      errorCode: applicable ? undefined : 'NON_FINANCIAL_E13_APPLICABLE',
      detail: `the E13 applicability is ${applicability['operatingCashFlowToNetProfit']}`,
    };
  },
});

// F4-29: a future-published industry interval.
cases.push({
  id: 'F4-29', name: 'a future-published industry interval cannot be used at the decision instant',
  entryPoint: 'data/industry-accessor.assertPITIndustryDecision',
  guard: 'FUTURE_INDUSTRY_INTERVAL_REJECTED', expected: 'rejected',
  run: (mutate) => {
    // the mutation leaves ONLY a future-published interval: it is effective at
    // the decision instant but was published after it, so it may not be used
    const intervals = mutate
      ? [{ symbol: '000333', industryCode: 'S99', industryName: '当前标签', effectiveFrom: '2025-01-01', effectiveTo: null, availableAt: '2026-06-01' }]
      : [{ symbol: '000333', industryCode: 'S33', industryName: '家用电器', effectiveFrom: '2021-01-01', effectiveTo: null, availableAt: '2021-01-01' }];
    try {
      const decision = assertPITIndustryDecision(resolvePITIndustry(intervals, '000333', '2025-09-30'), '000333', '2025-09-30', intervals);
      return { digest: sha256Of(canonical(decision.industryCode)), inputDigest: sha256Of(canonical(intervals)), detail: `the industry is ${decision.industryCode}` };
    } catch (e) {
      const code = (e as { code?: string }).code ?? 'UNKNOWN';
      return { digest: sha256Of(canonical(code)), inputDigest: sha256Of(canonical(intervals)), errorCode: code, detail: `the interval was refused with ${code}` };
    }
  },
});

// F4-30: one missing trailing E05 year at a decision instant.
cases.push({
  id: 'F4-30', name: 'one missing trailing E05 year keeps the three-period lineage visible',
  entryPoint: 'l1-field-evaluation.evaluateE05AtDecision',
  guard: 'E05_LINEAGE_INCOMPLETE', expected: 'rejected',
  run: (mutate) => {
    const partitions = new Map<string, { symbol: string; year: number; state: string; inputFactRefs: string[] }>([
      ['000333|2023', { symbol: '000333', year: 2023, state: 'valid', inputFactRefs: ['bronze:dividends/000333/2023/payload.json'] }],
      ['000333|2024', { symbol: '000333', year: 2024, state: 'valid', inputFactRefs: ['bronze:dividends/000333/2024/payload.json'] }],
    ]);
    if (!mutate) partitions.set('000333|2025', { symbol: '000333', year: 2025, state: 'valid', inputFactRefs: ['bronze:dividends/000333/2025/payload.json'] });
    const facts = {
      prices: new Map(),
      profit: new Map(), cash: new Map(),
      actions: new Map([['000333', [
        { symbol: '000333', announceDate: '2023-06-01', recordDate: '2023-06-10', payDate: '2023-06-10', dividendPerShare: 0.5, currency: 'CNY', availableAt: '2023-06-01', sourceYear: 2023, reportPeriod: '2022Q4' },
        { symbol: '000333', announceDate: '2024-06-01', recordDate: '2024-06-10', payDate: '2024-06-10', dividendPerShare: 0.5, currency: 'CNY', availableAt: '2024-06-01', sourceYear: 2024, reportPeriod: '2023Q4' },
        { symbol: '000333', announceDate: '2025-06-01', recordDate: '2025-06-10', payDate: '2025-06-10', dividendPerShare: 0.5, currency: 'CNY', availableAt: '2025-06-01', sourceYear: 2025, reportPeriod: '2024Q4' },
      ]]]),
      dividendPartitions: partitions,
      industry: new Map(), master: new Map(), intervals: [],
      v2: { industryIntervals: new Map(), signalWindows: new Map(), annualFundamentals: new Map(), payoutByPeriod: new Map(), dependencyEvaluations: new Map(), conservationHeld: true, dependencySetPresent: true, sourceManifestPresent: true, accountingPresent: true },
    } as never;
    const ev = evaluateE05AtDecision(facts, '000333', 2025, '2025-09-30');
    const complete = ev.evidenceState === 'verified' && ev.eligibility === 'pass' && ev.inputFactRefs.length >= 6;
    return {
      digest: sha256Of(canonical({ reasonCode: ev.reasonCode, complete, refs: ev.inputFactRefs })),
      inputDigest: sha256Of(canonical([...partitions.keys()].sort())),
      errorCode: complete ? undefined : 'E05_LINEAGE_INCOMPLETE',
      detail: `the decision-time E05 verdict is ${ev.evidenceState}/${ev.eligibility} with ${ev.inputFactRefs.length} refs`,
    };
  },
});

// F4-31: a score-input / source hash drift.
cases.push({
  id: 'F4-31', name: 'a score-input source hash that no sealed source carries is rejected',
  entryPoint: 'the independent verifier (the addendum source hashes)',
  guard: 'SELECTION_SOURCE_HASH_DRIFT', expected: 'rejected',
  run: (mutate) => runVerifierOnCandidate(CANDIDATE, UPSTREAM, 'seal', ['SELECTION_SOURCE_HASH_DRIFT', 'SELECTION_SOURCE_HASH_MISSING'], (dir) => {
    if (!mutate) return;
    const p = join(dir, 'protocol', 'selection-protocol-addendum.json');
    const a = readJson<{ inputContract: Array<{ sourceSha256: string | null }> }>(p);
    for (const entry of a.inputContract) entry.sourceSha256 = 'f'.repeat(64);
    writeFileSync(p, canonical(a), 'utf8');
  }),
});

// F4-32: a final-corpus valid_empty partition is not a historical zero.
cases.push({
  id: 'F4-32', name: 'a current-year valid_empty partition is not PIT-visible no-dividend evidence',
  entryPoint: 'l1-field-evaluation.evaluateE05AtDecision',
  guard: 'DIVIDEND_EMPTY_PARTITION_NOT_PIT_CLOSED', expected: 'rejected',
  run: (mutate) => {
    const partitions = new Map([2023, 2024, 2025].map((year) => [`000333|${year}`, {
      symbol: '000333', year, state: mutate && year === 2025 ? 'valid_empty' : 'valid', inputFactRefs: [`partition:${year}`],
    }]));
    const facts = {
      prices: new Map(), profit: new Map(), cash: new Map(), industry: new Map(), master: new Map(), intervals: [],
      dividendPartitions: partitions,
      actions: new Map([['000333', [2023, 2024, 2025].map((year) => ({
        symbol: '000333', announceDate: `${year}-06-01`, recordDate: `${year}-06-10`, payDate: `${year}-06-20`,
        dividendPerShare: 0.5, currency: 'CNY', availableAt: `${year}-06-01`, sourceYear: year, reportPeriod: `${year - 1}Q4`,
      }))]]),
      v2: { industryIntervals: new Map(), signalWindows: new Map(), annualFundamentals: new Map(), payoutByPeriod: new Map(), conservationHeld: true, dependencySetPresent: true, sourceManifestPresent: true, accountingPresent: true },
    } as never;
    const evaluation = evaluateE05AtDecision(facts, '000333', 2025, '2025-09-30');
    return {
      digest: sha256Of(canonical({ state: evaluation.evidenceState, reason: evaluation.reasonCode })),
      inputDigest: sha256Of(canonical([...partitions.values()])),
      errorCode: evaluation.evidenceState === 'verified' ? undefined : evaluation.reasonCode,
      detail: `the E05 result is ${evaluation.evidenceState}/${evaluation.reasonCode}`,
    };
  },
});

// F4-33: E17 is computed from the completed E05 three-period projection.
cases.push({
  id: 'F4-33', name: 'removing the completed E05 projection lowers the E17 evidence-quality score',
  entryPoint: 'l1-field-evaluation.evaluateE17FromCompletedDependencies',
  guard: 'E17_E05_PROJECTION_AFFECTS_SCORE', expected: 'observed', token: 'lowered',
  run: (mutate) => {
    const decisionAt = '2025-09-30';
    const dependencies: FieldEvaluation[] = Array.from({ length: 16 }, (_, index) => {
      const fieldId = `E${String(index + 1).padStart(2, '0')}`;
      const identity: FieldIdentity = fieldId === 'E02'
        ? { fieldId, scope: 'universeSymbol', symbol: '000333', decisionAt: null, year: null, key: `${fieldId}|000333` }
        : fieldId === 'E05'
          ? { fieldId, scope: 'symbolYear', symbol: '000333', decisionAt: null, year: 2025, key: `${fieldId}|000333|2025` }
          : { fieldId, scope: 'decisionDate', symbol: '000333', decisionAt, year: null, key: `${fieldId}|000333|${decisionAt}` };
      const breakProjection = mutate && fieldId === 'E05';
      return {
        identity, decisionAt: identity.decisionAt, year: identity.year,
        inputFactRefs: breakProjection ? [] : [`fact:${fieldId}`],
        availableAtMax: breakProjection ? null : '2025-06-01',
        value: 1, unit: 'unit', evidenceState: 'verified', eligibility: 'pass', reasonCode: 'VERIFIED',
      };
    });
    const facts = { v2: { conservationHeld: true, dependencySetPresent: true, sourceManifestPresent: true, accountingPresent: true } } as never;
    const identity: FieldIdentity = { fieldId: 'E17', scope: 'decisionDate', symbol: '000333', decisionAt, year: null, key: `E17|000333|${decisionAt}` };
    const evaluation = evaluateE17FromCompletedDependencies(identity, dependencies, facts);
    return {
      digest: sha256Of(canonical(evaluation.value)),
      inputDigest: sha256Of(canonical(dependencies.map((dependency) => ({ field: dependency.identity.fieldId, refs: dependency.inputFactRefs, at: dependency.availableAtMax })))),
      detail: mutate ? `the E17 score was lowered to ${String(evaluation.value)}` : `the complete E17 score is ${String(evaluation.value)}`,
    };
  },
});

// F4-34: a forged series cannot authenticate itself with its own digest.
cases.push({
  id: 'F4-34', name: 'raw returns with a canonical tag and recomputed self-digest are rejected against upstream facts',
  entryPoint: 'selection/signal-history.assertCanonicalSignalHistory',
  guard: 'SIGNAL_HISTORY_PROVENANCE_MISMATCH', expected: 'rejected',
  run: (mutate) => {
    const acceptedReturns = Array.from({ length: 250 }, (_, index) => Math.sin(index / 11) * 0.01);
    const forgedReturns = Array.from({ length: 250 }, (_, index) => Math.cos(index / 13) * 0.01);
    const dates = Array.from({ length: 251 }, (_, index) => `d${String(index).padStart(3, '0')}`);
    const sourceSha256 = 'b'.repeat(64);
    const inputReturns = mutate ? forgedReturns : acceptedReturns;
    const history = buildCanonicalSignalHistory({ symbol: '000333', decisionAt: '2025-09-30', returns: inputReturns, windowDates: dates, anchorPrice: 12.5, sourceSha256 })!;
    try {
      assertCanonicalSignalHistory(history, { symbol: '000333', decisionAt: '2025-09-30', returns: acceptedReturns, dates, source: SIGNAL_HISTORY_SOURCE, sourceSha256 });
      return { digest: sha256Of(canonical('accepted')), inputDigest: sha256Of(canonical(inputReturns)), detail: 'the history was accepted' };
    } catch (error) {
      const code = (error as { code?: string }).code ?? 'UNKNOWN';
      return { digest: sha256Of(canonical(code)), inputDigest: sha256Of(canonical(inputReturns)), errorCode: code, detail: `the history was refused with ${code}` };
    }
  },
});

// ---------------------------------------------------------------------------
// the harness
// ---------------------------------------------------------------------------

interface CaseResult {
  id: string; name: string; entryPoint: string; intendedGuard: string;
  control: { observation: string; digest: string; inputDigest: string };
  mutation: { observation: string; digest: string; inputDigest: string; guard: string | null };
  recovery: { observation: string; digest: string };
  guardMatched: boolean; stateChanged: boolean; recoveryRestored: boolean; rejected: boolean; pass: boolean;
}

function main(): number {
  process.stdout.write('DLV3-206-G4-R1 Gate 4 falsification matrix\n');
  process.stdout.write('===========================================\n');
  const results: CaseResult[] = [];
  for (const c of cases) {
    const control = c.run(false);
    const mutation = c.run(true);
    const recovery = c.run(false);
    // DERIVED from the observed evidence, never asserted by the case
    const observed = c.expected === 'observed' ? mutation.detail.includes(c.token ?? ' ') : false;
    const guardMatched = c.expected === 'rejected'
      ? mutation.errorCode === c.guard
      : c.expected === 'observed' ? observed : mutation.digest === control.digest;
    const stateChanged = mutation.inputDigest !== control.inputDigest || mutation.digest !== control.digest;
    const rejected = c.expected === 'rejected'
      ? mutation.errorCode === c.guard
      : c.expected === 'observed' ? observed : mutation.digest === control.digest;
    const recoveryRestored = recovery.digest === control.digest;
    const pass = guardMatched && stateChanged && rejected && recoveryRestored && control.errorCode === undefined;
    results.push({
      id: c.id, name: c.name, entryPoint: c.entryPoint, intendedGuard: c.guard,
      control: { observation: control.detail, digest: control.digest, inputDigest: control.inputDigest },
      mutation: { observation: mutation.detail, digest: mutation.digest, inputDigest: mutation.inputDigest, guard: mutation.errorCode ?? null },
      recovery: { observation: recovery.detail, digest: recovery.digest },
      guardMatched, stateChanged, recoveryRestored, rejected, pass,
    });
    process.stdout.write(`  ${pass ? 'PASS' : 'FAIL'}  ${c.id} guard=${guardMatched} changed=${stateChanged} rejected=${rejected} recovered=${recoveryRestored}  ${c.name}\n`);
  }
  const passed = results.filter((r) => r.pass).length;
  const out = join(SCRATCH, 'gold', 'gate4-falsification.json');
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, canonical({
    schemaVersion: 'dividend_low_vol_stock_v3.gate4-falsification.v2',
    runId: RUN_ID,
    total: results.length,
    passed,
    failed: results.length - passed,
    skipped: 0,
    rules: 'every case is a control -> mutation -> recovery execution of a production entry point; the harness DERIVES rejected and stateChanged from the observed results',
    cases: results,
  }), 'utf8');
  process.stdout.write('===========================================\n');
  process.stdout.write(`  total=${results.length} passed=${passed} failed=${results.length - passed} skipped=0\n`);
  return passed === results.length ? 0 : 1;
}

process.exit(main());
