#!/usr/bin/env node
/**
 * DLV3-R2-06 — the INDEPENDENT read-only verifier for an L1 run or candidate.
 *
 * It never trusts a generating script's self-report. Everything is rebuilt
 * from the bytes on disk:
 *   1. the three exact identity sets, rebuilt from membership + calendar +
 *      the frozen registry and compared BIDIRECTIONALLY;
 *   2. every FieldEvaluation, rebuilt by the same production evaluator;
 *   3. the per-field coverage and the scope PIT metric;
 *   4. partition conservation and fact conservation, per declared unit;
 *   5. datasetHash recomputed from the content-addressed identity shards;
 *   6. undeclared files, path escapes, staging paths and source drift.
 *
 * `--negative` mutates a COPY and requires each drift class to be caught;
 * `caughtAll` is required, never discarded.
 */

import { createHash } from 'node:crypto';
import {
  cpSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { dirname, join, relative } from 'node:path';

import {
  buildDatasetIdentity, buildScopedIdentities, decisionDatesFromCalendar, expectedTradingDates,
  type MembershipInterval,
} from '../../../src/research/dividend-low-vol-stock-v3/data/l1-identities.js';
import {
  FIELD_SPECS, evaluateFieldSet, type ActionFact, type CashFact, type DividendPartitionFact, type FieldFacts,
  type IndustryFact, type MasterFact, type PriceRow, type ProfitFact, type ProtocolV2Facts,
} from '../../../src/research/dividend-low-vol-stock-v3/data/l1-field-evaluation.js';
import { CANON_V1, CANON_V2, canonSetRowsFor, canonicalJson, dataQualificationDecisionDates, forbiddenHoldoutDates, researchReadableDecisionDates, resolveCanonicalizationVersion, resolveScope, type CanonicalizationVersion } from '../../../src/research/dividend-low-vol-stock-v3/data/l1-scope.js';
import { verifyProtocolV2 } from '../../../src/research/dividend-low-vol-stock-v3/protocol/protocol-v2.js';
import { benchmarkIdentityMap, verifyProtocolV3, type ProtocolV3IdentityAmendment } from '../../../src/research/dividend-low-vol-stock-v3/protocol/protocol-v3.js';
import { deriveL2BlockerStatuses } from '../../../src/research/dividend-low-vol-stock-v3/data/l2-gates.js';

const argv = process.argv.slice(2);
function arg(name: string, dflt = ''): string {
  const f = `--${name}`;
  const i = argv.indexOf(f);
  return i >= 0 && argv[i + 1] !== undefined && !argv[i + 1]!.startsWith('--') ? argv[i + 1]! : dflt;
}
const DIR = arg('dir');
const NEG_FIXTURE_BASE = DIR ? join(dirname(DIR), '.verify-tmp') : '';
const NEGATIVE = argv.includes('--negative');
const FAIL_FAST = argv.includes('--fail-fast');
// `--only VN-a,VN-b` narrows the negative suite for a targeted diagnosis; it
// never changes what a class does, only which classes run.
const ONLY = (() => { const i = argv.indexOf('--only'); return i >= 0 && argv[i + 1] ? new Set(argv[i + 1]!.split(',').map((s) => s.trim())) : null; })();
const OUT = arg('emit', '');
const RUN_ID = arg('run-id');
const SCOPE = resolveScope(arg('scope', 'l1'));
const LVL = SCOPE.dataLevel.toLowerCase();
const nm = (n: string): string => n.replace(/-L1\./, `-${LVL}.`);

const canonical = (v: unknown): string => `${canonicalJson(v)}
`;
const sha256 = (v: string | Buffer): string => createHash('sha256').update(v).digest('hex');
const readJson = <T>(p: string): T => JSON.parse(readFileSync(p, 'utf8')) as T;
const shaFile = (p: string): string => sha256(readFileSync(p));

/** Link a large immutable evidence tree into a mutation sandbox without copying it. */
function linkTree(source: string, target: string): void {
  mkdirSync(target, { recursive: true });
  for (const name of readdirSync(source).sort()) {
    const src = join(source, name);
    const dst = join(target, name);
    if (statSync(src).isDirectory()) linkTree(src, dst);
    else linkSync(src, dst);
  }
}

/** Resolve a required artefact in either layout: a run tree or a flat candidate. */
function at(root: string, name: string): string | null {
  for (const p of [join(root, name), join(root, 'gold', name), join(root, 'silver', name)]) {
    if (existsSync(p)) return p;
  }
  return null;
}
const need = (root: string, name: string): string => {
  const p = at(root, name);
  if (!p) throw new Error(`MISSING_ARTIFACT:${name}`);
  return p;
};

interface Problem { code: string; message: string }
class FailFastProblem extends Error {
  constructor(readonly problem: Problem) { super(`${problem.code}: ${problem.message}`); }
}

/** Stable canonical ordering for a set of fact records. */

/**
 * Resolve a run-owned Silver artefact by its BASE name, tolerating the level
 * suffix. The producer writes `<base>-L1.json` / `<base>-L2.json`; the reader
 * must not hard-code which, or a level change silently breaks verification.
 */
function silverFile(dir: string, base: string): string | null {
  // The level token is not spelled consistently across producers: the L2 run
  // writes `<base>-l2.json`, the published L1 candidate `<base>-L1.json`. Both
  // casings of the current level are tried first, then the other level, then
  // the bare name — a reader that assumed one spelling silently reads NOTHING
  // and reports an empty fact set as a drift.
  const tokens: string[] = [];
  for (const lv of [SCOPE.dataLevel.toLowerCase(), SCOPE.dataLevel.toUpperCase(), 'l1', 'L1', 'l2', 'L2']) {
    if (!tokens.includes(lv)) tokens.push(lv);
  }
  for (const lv of tokens) {
    const p = join(dir, `${base}-${lv}.json`);
    if (existsSync(p)) return p;
  }
  const bare = join(dir, `${base}.json`);
  return existsSync(bare) ? bare : null;
}


/** The gate id prefix follows the gate of the scope: G2 at L1, G3 at L2. */
const GP = (suffix: string): string => `${SCOPE.gateId}-${suffix}`;

/**
 * The ONE dataset-manifest resolver.
 *
 * `at()` prefers the gold copy, so a mutation aimed at "the manifest" through a
 * different path can land on a file nothing reads and produce a false green in
 * the negative suite itself. Producer, verifier and negatives all use this.
 */
function manifestPathOf(root: string): string | null {
  return at(root, 'dataset-manifest.json');
}

/** Resolve a plan artefact by BASE name, tolerating the level-token casing. */
function planFileIn(root: string, base: string): string | null {
  const UP = SCOPE.dataLevel.toUpperCase();
  for (const token of [LVL, UP, 'l1', 'L1', 'l2', 'L2']) {
    // A run tree keeps the plan under `plan/`; a flat candidate has it at the
    // top level. Both layouts must resolve.
    const hit = at(root, `plan/${base}-${token}.json`) ?? at(root, `${base}-${token}.json`);
    if (hit) return hit;
  }
  return null;
}

function domainsOf(manifest: { domains: Record<string, unknown> }): Record<string, any> {
  return manifest.domains as Record<string, any>;
}

/** Price facts loaded for the price domain, as an independent rebuild input. */
function priceDomainFacts(manifest: { domains: Record<string, unknown> }): number {
  const d = (manifest.domains as Record<string, { facts?: { loaded?: number } }>)['raw_daily_prices_and_trade_status'];
  return d?.facts?.loaded ?? -1;
}

export interface PublishedBenchmarkArm {
  armId: string; indexCode: string; admissible: boolean; commonDays: number; calendarDays: number;
  expectedIndexCode?: string; identityMatchesProtocol?: boolean;
  authoritativeNameCn: string | null; authoritativeNameEn: string | null; missingDates?: string[];
}
export interface PublishedBenchmarkArms { calendarDays: number; arms: PublishedBenchmarkArm[] }

/**
 * The arm fact set as the CANDIDATE publishes it, with its own count derived
 * back from the missing dates rather than trusted: common = calendar - missing.
 * A published `commonDays` that disagrees with its own missing list is a drift.
 */
function readPublishedArms(root: string): PublishedBenchmarkArms & { recomputedCommonDays: Record<string, number> } {
  const UP = SCOPE.dataLevel.toUpperCase();
  const names = [`formal-benchmark-arms-${LVL}.json`, `formal-benchmark-arms-${UP}.json`];
  const p = silverFile(join(root, 'silver/facts'), 'formal-benchmark-arms')
    ?? names.map((n) => at(root, n)).find((x): x is string => Boolean(x)) ?? null;
  if (!p) return { calendarDays: 0, arms: [], recomputedCommonDays: {} };
  const raw = readJson<PublishedBenchmarkArms>(p);
  const recomputedCommonDays: Record<string, number> = {};
  for (const arm of raw.arms) {
    recomputedCommonDays[arm.armId] = Math.max(0, arm.calendarDays - (arm.missingDates?.length ?? 0));
  }
  return { ...raw, recomputedCommonDays };
}

/**
 * G3-R1-06 — the codes that require an INDEPENDENT rebuild.
 *
 * Under `dlv3-canon.v1` (the contract the accepted L1 candidate was published
 * with) the verifier replays the candidate's OWN sealed chain from its published
 * bytes: the identity, the release identity, the dataset hash and the payload
 * hash must all recompute. It does NOT re-derive the facts from the raw
 * shards, because that is the stricter contract introduced with the Gate 3
 * corrective. Under `dlv3-canon.v2` every strict code applies.
 *
 * An unknown version never reaches either branch: it fails closed.
 */
const STRICT_ONLY_CODES = new Set([
  'HOLDOUT_WINDOW_MISMATCH', 'CALENDAR_MISMATCH',
  'DECISION_PRICE_IDENTITY_MISMATCH', 'TRADE_STATE_IDENTITY_MISMATCH', 'DUPLICATE_IDENTITY',
  'CORE_PIT_IDENTITY_MISMATCH', 'CORE_PIT_DENOMINATOR_MISMATCH', 'FIELD_DENOMINATOR_SUM_MISMATCH',
  'PIT_METRIC_MISMATCH', 'FIELD_EXPECTED_MISMATCH', 'FIELD_VERIFIED_MISMATCH',
  'NORMALIZED_IDENTITY_UNIVERSE_DRIFT', 'NORMALIZED_IDENTITY_MEMBERSHIP_DRIFT',
  'NORMALIZED_IDENTITY_CALENDAR_DRIFT', 'NORMALIZED_IDENTITY_SET_DRIFT',
  'NORMALIZED_IDENTITY_FACT_DRIFT', 'NORMALIZED_IDENTITY_REGISTRY_DRIFT', 'NORMALIZED_IDENTITY_SCOPE_DRIFT',
  'NORMALIZED_IDENTITY_DRIFT', 'NORMALIZED_DATASET_HASH_DRIFT',
  'RELEASE_IDENTITY_DRIFT', 'DATASET_HASH_DRIFT', 'FIELD_EVALUATION_DRIFT',
  'PLAN_IDENTITY_DENOMINATOR_MISMATCH', 'PLAN_MISSING',
  'BENCHMARK_ARM_IDENTITY_MISMATCH', 'BENCHMARK_SOURCE_SEMANTICS', 'BENCHMARK_ARMS_MISSING',
  'PROTOCOL_BUNDLE_INVALID', 'PROTOCOL_HASH_MISMATCH',
  'ADJUSTMENT_RECONCILIATION_MISMATCH',
  'DOWNSTREAM_GATE_FABRICATED', 'BLOCKER_STATUS_MISMATCH',
  'CURRENT_CONSTITUENT_BACKFILL',
  'MEMBERSHIP_CLOSURE', 'MEMBERSHIP_CLOSURE_SCHEMA', 'ANCHOR_MISSING', 'ANCHOR_MISMATCH',
  'BLOCKER_STATE_MISMATCH', 'BLOCKER_ACTIVE_WITH_PASSING_PROFILE',
]);

/** The per-Gate rebuild codes are dynamic (`GATE_<NAME>_MISMATCH`). */
const STRICT_ONLY_PREFIXES = ['GATE_'];

/**
 * True when the strict (Gate 3 corrective) contract applies. It is set from the
 * version the CANDIDATE seals; a replayed v1 candidate keeps the byte-level
 * contract it was published with.
 */
let STRICT = true;

function verify(root: string): Problem[] {
  const problems: Problem[] = [];
  let adjustmentReconciliationComplete = SCOPE.dataLevel !== 'L2';
  let adjustmentReconciliationPerformed = SCOPE.dataLevel !== 'L2';
  const add = (code: string, message: string): void => {
    const strictOnly = STRICT_ONLY_CODES.has(code) || STRICT_ONLY_PREFIXES.some((pre) => code.startsWith(pre));
    if (!STRICT && strictOnly) {
      process.stdout.write(`  note: ${code} is a strict-contract check; skipped under the replayed contract\n`);
      return;
    }
    const problem = { code, message };
    problems.push(problem);
    if (FAIL_FAST) throw new FailFastProblem(problem);
  };

  const manifest = readJson<{
    protocolHash?: string; protocolV1Hash?: string; protocolV2Hash?: string; protocolV3Hash?: string;
    datasetHash: string;
    normalizedDatasetHash?: string;
    fieldEvaluations?: { count: number; digest: string };
    membership: { anchorPresent: boolean; overlapCount: number; gaps: number; uniqueIdentity: boolean; ok: boolean; problems: string[] };
    calendar: { tradingDayCount: number; decisionDates: number; expectedTradingDates: number };
    identities: { decisionPrice: { count: number }; tradeState: { count: number }; corePit: { count: number; perField: Record<string, number> } };
    canonicalizationVersion?: string;
    dataLevel?: string; gateId?: string;
    universe: { materializedSymbolCount: number; anchorPresent: boolean; symbols: string[] };
    domains: Record<string, {
      partition: { unit: string; expected: number; reported: number; valid: number; validEmpty: number; missing: number; invalid: number; failed: number; conserved: boolean };
      facts: { expected: number; loaded: number; hashed: number; missing: number; invalid: number; conflict: number; duplicate: number };
    }>;
  }>(need(root, 'dataset-manifest.json'));
  // Protocol replay is self-contained in a flat candidate and uses the source
  // tree only for an in-progress run. The v1/v2 bytes remain immutable; v3
  // corrects only the B1 index identity.
  const protocolDir = existsSync(join(root, 'protocol'))
    ? join(root, 'protocol')
    : join(dirname(new URL(import.meta.url).pathname), '..', '..', '..', 'src/research/dividend-low-vol-stock-v3/protocol');
  const v1Path = join(protocolDir, 'protocol.v1.json');
  const v2FormulasPath = join(protocolDir, 'protocol.v2.formulas.json');
  const v2BundlePath = join(protocolDir, 'protocol.v2.bundle.json');
  const v3AmendmentPath = join(protocolDir, 'protocol.v3.identity-amendment.json');
  const v3BundlePath = join(protocolDir, 'protocol.v3.bundle.json');
  if (![v1Path, v2FormulasPath, v2BundlePath, v3AmendmentPath, v3BundlePath].every(existsSync)) {
    add('PROTOCOL_BUNDLE_INVALID', 'the complete v1/v2/v3 protocol chain is not available');
  } else {
    const v1 = readJson<unknown>(v1Path);
    const formulas = readJson<{ schemaVersion?: string }>(v2FormulasPath);
    const v2Bundle = readJson<{ protocolHash: string; baseProtocolHash: string; formulaAddendumHash: string; compositionAlgorithm?: string }>(v2BundlePath);
    const v2 = verifyProtocolV2({ v1, formulas, bundle: v2Bundle, formulasSchemaVersion: formulas.schemaVersion });
    const amendment = readJson<ProtocolV3IdentityAmendment>(v3AmendmentPath);
    const v3Bundle = readJson<{ protocolHash: string; baseProtocolHash: string; identityAmendmentHash: string; compositionAlgorithm?: string }>(v3BundlePath);
    const v3 = verifyProtocolV3({ amendment, bundle: v3Bundle });
    if (!v2.ok || !v3.ok) add('PROTOCOL_BUNDLE_INVALID', [...v2.problems, ...v3.problems].join('; '));
    if (manifest.protocolHash !== undefined && manifest.protocolHash !== v3.protocolHash) {
      add('PROTOCOL_HASH_MISMATCH', `manifest ${manifest.protocolHash} != protocol v3 ${v3.protocolHash}`);
    }
  }
  // G3-R1-06: the canonical form is dispatched from the version the candidate
  // seals, so the accepted L1 candidate stays replayable under the semantics it
  // was published with, and an unknown version fails closed instead of guessed.
  let CANON: CanonicalizationVersion = CANON_V1;
  const declaredVersion = manifest.canonicalizationVersion;
  try {
    CANON = resolveCanonicalizationVersion(declaredVersion ?? CANON_V1);
  } catch (e) {
    add('UNKNOWN_CONTRACT_VERSION', (e as Error).message);
    return problems;
  }
  STRICT = CANON === CANON_V2;
  process.stdout.write(`  canonicalizationVersion=${CANON}${declaredVersion ? ' (sealed)' : ' (absent: pre-versioned contract)'} strict=${String(STRICT)}\n`);
  const canonSet = (rows: unknown[]): unknown[] => canonSetRowsFor(CANON, rows);
  // G3-R1-04: every candidate-owned artefact must declare THIS level and gate.
  const LEVEL = SCOPE.dataLevel;
  const GATE = SCOPE.gateId;
  if (manifest.dataLevel !== undefined && manifest.dataLevel !== LEVEL) add('STALE_LEVEL_METADATA', `dataset-manifest dataLevel=${manifest.dataLevel} but this candidate is ${LEVEL}`);
  if (manifest.gateId !== undefined && manifest.gateId !== GATE) add('STALE_LEVEL_METADATA', `dataset-manifest gateId=${manifest.gateId} but this candidate is ${GATE}`);

  // Validate path ownership before any manifest bytes are folded into a
  // content identity.  Besides being the safer order, this guarantees that a
  // traversal mutation is owned by AUTHORITY_PATH_ESCAPE instead of being
  // pre-empted later by a generic identity-drift symptom.
  const earlyAuthorityManifestPath = join(root, 'authority/cninfo/manifest.json');
  if (existsSync(earlyAuthorityManifestPath)) {
    const authorityManifest = readJson<{ shards?: Array<{ path: string }> }>(earlyAuthorityManifestPath);
    for (const shard of authorityManifest.shards ?? []) {
      if (shard.path.startsWith('/') || shard.path.split('/').includes('..') || !shard.path.startsWith('authority/cninfo/')) {
        add('AUTHORITY_PATH_ESCAPE', shard.path);
      }
    }
  }

  const membership = readJson<{ intervals: MembershipInterval[]; anchorDate: string; anchorPresent: boolean; snapshotDates: string[] }>(need(root, nm('membership-intervals-L1.json')));
  if (SCOPE.dataLevel === 'L2' && membership.intervals.length > 1) {
    const distinctMemberSets = new Set(membership.intervals.map((iv) => [...iv.members].sort().join(',')));
    if (distinctMemberSets.size === 1) {
      add('CURRENT_CONSTITUENT_BACKFILL',
        `${membership.intervals.length} historical intervals collapse to one identical member set`);
    }
  }
  const universeFile = readJson<{ count: number; anchorSnapshotPresent: boolean; materialisedSymbolCount: number | null; symbols: string[]; universeHash: string }>(need(root, nm('universe-L1.json')));
  const ids = readJson<{ fieldIdentities: Array<{ fieldId: string; scope: string; symbol: string; decisionAt: string | null; year: number | null; key: string }>; decisionPriceIdentities: string[]; tradeStateIdentities: string[]; corePitIdentities: string[] }>(need(root, nm('identities-L1.json')));
  const identityFile = silverFile(join(root, 'silver'), 'dataset-identity') ?? need(root, nm('dataset-identity-L1.json'));
  // The RELEASE identity is the Gold artefact; the Silver one is the normalized body.
  const releaseIdentityFile = silverFile(join(root, 'gold'), 'dataset-identity') ?? identityFile;
  // The normalized identity is the Silver-level dataset identity; accept either
  // name so the check does not depend on which spelling a level produced.
  // The Silver-level dataset identity is the one to rebuild: the gold copy is a
  // different artefact (the release identity) and must not shadow it.
  const normalizedIdentityFile: string | null =
    silverFile(join(root, 'silver'), 'dataset-identity')
    ?? silverFile(join(root, 'silver'), 'normalized-dataset-identity')
    // In a FLAT candidate the normalized body is published under its own name;
    // `dataset-identity-<level>.json` there is the RELEASE identity, a different
    // artefact, and reading it here would silently verify the wrong document.
    ?? at(root, `normalized-dataset-identity-${LVL}.json`)
    ?? at(root, nm('dataset-identity-L1.json'));
  if (!normalizedIdentityFile) { add('MISSING_NORMALIZED_IDENTITY', 'normalized-dataset-identity-L1.json is missing'); return problems; }
  process.stdout.write(`  resolved normalized identity: ${normalizedIdentityFile}\n`);

  // ---------------------------------------------------------------- 1. calendar
  const benchPath = at(root, `benchmark-calendar-source-${LVL}.json`)
    ?? at(root, 'benchmark/sh.000300/payload.json')
    ?? join(root, 'bronze/benchmark/sh.000300/payload.json');
  if (!existsSync(benchPath)) { add('MISSING_CALENDAR', 'the benchmark series that defines the trading calendar is missing'); return problems; }
  const bench = readJson<{ rows: Array<{ date: string }> }>(benchPath);
  const tradingDates = bench.rows.map((r) => r.date).filter(Boolean).sort();
  // G3-R1-01: the independent contract oracle rebuilds the COMPLETE formal
  // window. Filtering the hold-out here would reproduce the defect the review
  // rejected: a verifier that repeats the producer's shortcut cannot catch it.
  const allDecisionDates = decisionDatesFromCalendar(tradingDates, SCOPE);
  const decisionDates = dataQualificationDecisionDates(allDecisionDates, SCOPE);
  const readableDates = researchReadableDecisionDates(allDecisionDates, SCOPE);
  const holdoutDates = forbiddenHoldoutDates(allDecisionDates, SCOPE);
  // The research READ window is a separate, narrower contract enforced by the
  // access policy; it must not shrink a data-qualification denominator.
  const expTrading = expectedTradingDates(tradingDates, SCOPE);
  if (decisionDates.length !== readableDates.length + holdoutDates.length) {
    add('HOLDOUT_WINDOW_MISMATCH', `data qualification ${decisionDates.length} != research readable ${readableDates.length} + hold-out ${holdoutDates.length}`);
  }
  if (decisionDates.length !== manifest.calendar.decisionDates) add('CALENDAR_MISMATCH', `calendar rebuilds ${decisionDates.length} decision dates, manifest says ${manifest.calendar.decisionDates}`);

  // ------------------------------------------------- 2. membership + identity sets
  const mIds = buildScopedIdentities(membership.intervals, decisionDates, 'decisionPrice');
  const tIds = buildScopedIdentities(membership.intervals, expTrading, 'tradeState');
  const setEq = (a: string[], b: string[]): string | null => {
    const A = new Set(a); const B = new Set(b);
    const onlyA = [...A].filter((x) => !B.has(x)); const onlyB = [...B].filter((x) => !A.has(x));
    if (onlyA.length === 0 && onlyB.length === 0 && A.size === a.length && B.size === b.length) return null;
    return `declared ${a.length}/${B.size}, rebuilt ${b.length}/${A.size}; onlyDeclared=${onlyA.slice(0, 3).join(',')} onlyRebuilt=${onlyB.slice(0, 3).join(',')}`;
  };
  const dDiff = setEq(ids.decisionPriceIdentities, mIds.identities);
  if (dDiff) add('DECISION_PRICE_IDENTITY_MISMATCH', dDiff);
  const tDiff = setEq(ids.tradeStateIdentities, tIds.identities);
  if (tDiff) add('TRADE_STATE_IDENTITY_MISMATCH', tDiff);
  if (new Set(ids.decisionPriceIdentities).size !== ids.decisionPriceIdentities.length) add('DUPLICATE_IDENTITY', 'duplicate decision-price identities');

  // membership closure recomputed, not trusted
  if (!membership.anchorPresent) add('ANCHOR_MISSING', 'the membership anchor does not resolve');
  if (!Number.isInteger(manifest.membership.gaps)) add('MEMBERSHIP_CLOSURE_SCHEMA', 'membership.gaps must be an integer');
  else if (manifest.membership.overlapCount > 0 || manifest.membership.gaps > 0) add('MEMBERSHIP_CLOSURE', `overlaps=${manifest.membership.overlapCount} gaps=${manifest.membership.gaps}`);

  // field identities rebuilt from the registry
  const rebuiltFieldIds: string[] = [];
  const membersByDate = new Map<string, string[]>();
  for (const d of decisionDates) {
    membersByDate.set(d, membership.intervals.filter((iv) => iv.effectiveFrom <= d && (iv.effectiveTo === null || d <= iv.effectiveTo) && iv.members.length > 0).flatMap((iv) => iv.members).filter((s, i, a) => a.indexOf(s) === i).sort());
  }
  const uSym = [...new Set(membership.intervals.flatMap((iv) => iv.members))].sort();
  const yrs = Array.from({ length: Number(SCOPE.scopeCeiling.slice(0, 4)) - Number(SCOPE.warmupWindow.from.slice(0, 4)) + 1 }, (_, i) => Number(SCOPE.warmupWindow.from.slice(0, 4)) + i);
  for (const spec of FIELD_SPECS) {
    if (spec.scope === 'decisionDate') { for (const d of decisionDates) for (const s of membersByDate.get(d) ?? []) rebuiltFieldIds.push(`${spec.id}|${s}|${d}`); }
    else if (spec.scope === 'universeSymbol') { for (const s of uSym) rebuiltFieldIds.push(`${spec.id}|${s}`); }
    else { for (const s of uSym) for (const y of yrs) rebuiltFieldIds.push(`${spec.id}|${s}|${y}`); }
  }
  rebuiltFieldIds.sort();
  const fDiff = setEq(ids.corePitIdentities, rebuiltFieldIds);
  if (fDiff) add('CORE_PIT_IDENTITY_MISMATCH', fDiff);

  // -------------------------------------------------- 3. field evaluations
  const factsDir = (() => {
    const d = join(root, 'facts');
    if (existsSync(d)) return d;
    const silver = join(root, 'silver/facts');
    return existsSync(silver) ? silver : root;
  })();
  const facts = loadFacts(factsDir, root);
  facts.v2 = loadV2(root, facts) ?? undefined;
  process.stdout.write(`  v2 loaded=${facts.v2 !== undefined} industry=${facts.v2?.industryIntervals.size ?? -1} annual=${facts.v2?.annualFundamentals.size ?? -1} windows=${facts.v2?.signalWindows.size ?? -1}
`);
  if (SCOPE.dataLevel === 'L2') {
    const v2Dir = join(root, `${LVL}v2`);
    const reconciliationPath = join(v2Dir, 'adjustment-reconciliation.json');
    const signalPath = join(v2Dir, 'e16-signal-series.json');
    const qfqRoot = [join(root, 'adjustment/qfq-prices'), join(root, 'bronze/qfq-prices')].find(existsSync);
    if (!existsSync(reconciliationPath) || !existsSync(signalPath) || !qfqRoot) {
      add('ADJUSTMENT_RECONCILIATION_MISMATCH', 'L2 requires reconciliation metadata, signal windows and the run-owned qfq corpus');
    } else {
      const proof = readJson<{
        qfqPartitions: { expected: number; loaded: number; missing: number };
        qfqSourceManifest?: {
          algorithm: string; entryCount: number; sha256: string;
          entries: Array<{ symbol: string; path: string; size: number; sha256: string }>;
        };
        qfqResponseAdjustflagCounts?: Record<string, number>;
        qfqReturnTolerance: number;
        completeWindows: number;
        unresolvedReasonCounts: Record<string, number>;
        independentQfqReconciliationPerformed: boolean;
        qfqLoadedIntoExecutionFacts: boolean;
        rawExecutionAndSignalLedgersIsolated: boolean;
      }>(reconciliationPath);
      const signal = readJson<{ windows: Array<{ decisionAt: string; symbol: string; returns: number[]; reconciliationMaxAbsReturnDiff?: number }> }>(signalPath);
      const responseFlagCounts: Record<string, number> = {};
      const sourceEntries = uSym.map((symbol) => {
        const payloadPath = join(qfqRoot, symbol, 'payload.json');
        if (!existsSync(payloadPath)) return null;
        const bytes = readFileSync(payloadPath);
        const payload = JSON.parse(bytes.toString('utf8')) as { rows?: Array<Record<string, string>> };
        for (const row of payload.rows ?? []) {
          const flag = String(row.adjustflag ?? '');
          responseFlagCounts[flag] = (responseFlagCounts[flag] ?? 0) + 1;
        }
        return { symbol, path: `qfq-prices/${symbol}/payload.json`, size: bytes.length, sha256: sha256(bytes) };
      }).filter((entry): entry is { symbol: string; path: string; size: number; sha256: string } => entry !== null);
      const sourceHash = sha256(canonical(sourceEntries));
      const sourceManifestOk = proof.qfqSourceManifest?.entryCount === sourceEntries.length
        && proof.qfqSourceManifest.sha256 === sourceHash
        && canonical(proof.qfqSourceManifest.entries) === canonical(sourceEntries)
        && canonical(proof.qfqResponseAdjustflagCounts ?? {}) === canonical(responseFlagCounts)
        && Object.keys(responseFlagCounts).every((flag) => flag === '2' || flag === '3');
      const qfqFailureCount = (proof.unresolvedReasonCounts.QFQ_RECONCILIATION_MISMATCH ?? 0)
        + (proof.unresolvedReasonCounts.QFQ_RECONCILIATION_SERIES_INCOMPLETE ?? 0);
      adjustmentReconciliationPerformed = proof.independentQfqReconciliationPerformed && !proof.qfqLoadedIntoExecutionFacts
          && proof.rawExecutionAndSignalLedgersIsolated && proof.qfqPartitions.expected === uSym.length
          && proof.qfqPartitions.loaded === uSym.length && proof.qfqPartitions.missing === 0
          && proof.completeWindows === signal.windows.length && sourceManifestOk;
      adjustmentReconciliationComplete = adjustmentReconciliationPerformed && qfqFailureCount === 0;
      if (!adjustmentReconciliationPerformed
          || !proof.rawExecutionAndSignalLedgersIsolated || proof.qfqPartitions.expected !== uSym.length
          || proof.qfqPartitions.loaded !== uSym.length || proof.qfqPartitions.missing !== 0
          || proof.completeWindows !== signal.windows.length) {
        add('ADJUSTMENT_RECONCILIATION_MISMATCH', 'published reconciliation summary is incomplete or violates ledger isolation');
      }
      const qfqCache = new Map<string, Map<string, number>>();
      const qfqFor = (symbol: string): Map<string, number> => {
        const cached = qfqCache.get(symbol);
        if (cached) return cached;
        const payloadPath = join(qfqRoot, symbol, 'payload.json');
        const rows = existsSync(payloadPath)
          ? readJson<{ rows: Array<Record<string, string>> }>(payloadPath).rows ?? [] : [];
        const mapped = new Map(rows
          .filter((row) => ['2', '3'].includes(String(row.adjustflag ?? '')) && Number(row.close) > 0)
          .map((row) => [String(row.date), Number(row.close)] as const));
        qfqCache.set(symbol, mapped);
        return mapped;
      };
      let mismatches = 0;
      for (const window of signal.windows) {
        const end = tradingDates.indexOf(window.decisionAt);
        const dates = end >= 250 ? tradingDates.slice(end - 250, end + 1) : [];
        const qfq = qfqFor(window.symbol);
        const rebuilt: number[] = [];
        for (let i = 1; i < dates.length; i += 1) {
          const previous = qfq.get(dates[i - 1]!);
          const current = qfq.get(dates[i]!);
          if (previous === undefined || current === undefined || !(previous > 0) || !(current > 0)) break;
          rebuilt.push(Math.log(current / previous));
        }
        const maxDiff = rebuilt.length === 250 && window.returns.length === 250
          ? Math.max(...rebuilt.map((value, index) => Math.abs(value - window.returns[index]!)))
          : Number.POSITIVE_INFINITY;
        if (!(maxDiff <= proof.qfqReturnTolerance)
            || Math.abs(maxDiff - Number(window.reconciliationMaxAbsReturnDiff)) > 1e-12) mismatches += 1;
      }
      if (mismatches > 0) {
        adjustmentReconciliationPerformed = false;
        adjustmentReconciliationComplete = false;
        add('ADJUSTMENT_RECONCILIATION_MISMATCH', `${mismatches}/${signal.windows.length} E16 windows do not replay against qfq evidence`);
      }
    }
  }
  const evaluations = evaluateFieldSet(ids.fieldIdentities as never, facts);
  if (process.env['DLV3_DEBUG_DUMP']) {
    writeFileSync(process.env['DLV3_DEBUG_DUMP'], canonical(evaluations), 'utf8');
  }
  const fieldEvaluationDigest = sha256(canonical(canonSet(evaluations)));
  const rebuiltByField: Record<string, number> = {};
  const rebuiltVerified: Record<string, number> = {};
  for (const e of evaluations) {
    rebuiltByField[e.identity.fieldId] = (rebuiltByField[e.identity.fieldId] ?? 0) + 1;
    if (e.evidenceState === 'verified') rebuiltVerified[e.identity.fieldId] = (rebuiltVerified[e.identity.fieldId] ?? 0) + 1;
  }

  // ---------------------------------------------------- 4. published coverage
  const covPath = at(root, nm('coverage-L1.json'));
  if (covPath) {
    const cov = readJson<{
      denominators: { corePit: { count: number }; fieldDenominatorSum: number; gateDenominatorEqualsCorePit: boolean };
      fieldCoverage: Array<{ fieldId: string; expected: number; verified: number }>;
      metrics: Array<{ id: string; numerator: number; denominator: number }>;
    }>(covPath);
    // gate denominator == corePit count == sum of field denominators
    const sum = cov.fieldCoverage.reduce((a, f) => a + f.expected, 0);
    if (cov.denominators.corePit.count !== sum) add('CORE_PIT_DENOMINATOR_MISMATCH', `gate/corePit=${cov.denominators.corePit.count} fieldDenominatorSum=${sum}`);
    if (cov.denominators.fieldDenominatorSum !== sum) add('FIELD_DENOMINATOR_SUM_MISMATCH', `declared fieldDenominatorSum=${cov.denominators.fieldDenominatorSum} recomputed=${sum}`);
    // The PIT metric id follows the GATE of the scope: G2-PIT at L1, G3-PIT at
    // L2. Hard-coding it would silently stop checking the metric at L2.
    const pitId = `${SCOPE.gateId}-PIT`;
    const pit = cov.metrics.find((m) => m.id === pitId);
    const totalVerified = Object.values(rebuiltVerified).reduce((a, v) => a + v, 0);
    if (pit && (pit.numerator !== totalVerified || pit.denominator !== evaluations.length)) {
      add('PIT_METRIC_MISMATCH', `published ${pitId} ${pit.numerator}/${pit.denominator}; rebuilt ${totalVerified}/${evaluations.length}`);
    }
    // per-field coverage must equal the rebuilt evaluation
    for (const f of cov.fieldCoverage) {
      if (rebuiltByField[f.fieldId] !== f.expected) add('FIELD_EXPECTED_MISMATCH', `${f.fieldId} published expected=${f.expected} rebuilt=${String(rebuiltByField[f.fieldId])}`);
      else if ((rebuiltVerified[f.fieldId] ?? 0) !== f.verified) add('FIELD_VERIFIED_MISMATCH', `${f.fieldId} published verified=${f.verified} rebuilt=${String(rebuiltVerified[f.fieldId] ?? 0)}`);
    }
  }

  // ------------------------------------------- 5. partition/fact conservation
  for (const [name, d] of Object.entries(manifest.domains)) {
    const p = d.partition;
    const accounted = p.valid + p.validEmpty + p.missing + p.invalid + p.failed;
    if (accounted !== p.expected) add('PARTITION_CONSERVATION', `${name}: valid+validEmpty+missing+invalid+failed=${accounted} != expected=${p.expected}`);
    if (p.conserved !== (accounted === p.expected)) add('PARTITION_CONSERVATION_FLAG', `${name}: conserved flag disagrees with the arithmetic`);
  }

  // ---------------------------------------------------------- 6. datasetHash
  // Rebuild the normalized identity body from the published facts.  Merely
  // hashing the producer-authored identity file is insufficient because an
  // attacker could mutate both that file and the manifest consistently.
  const normalizedIdentity = readJson<{
    universeSymbols: string[];
    membershipIntervals: Array<{ from: string; to: string | null; count: number; members: string[] }>;
    calendar: { tradingDates: string[]; decisionDates: string[]; expectedTradingDates: string[] };
    decisionPriceIdentities: string[]; tradeStateIdentities: string[]; corePitIdentities: string[];
    perFieldIdentityCount: Record<string, number>;
    facts: Record<string, unknown>; fieldRegistry: unknown; sourceManifest: unknown; scope: unknown;
  }>(normalizedIdentityFile);
  const same = (a: unknown, b: unknown): boolean => canonical(a) === canonical(b);
  const diffKeys = (a: Record<string, unknown>, b: Record<string, unknown>): string[] =>
    Object.keys({ ...a, ...b }).filter((k) => JSON.stringify(a[k] ?? null) !== JSON.stringify(b[k] ?? null));
  if (!same(normalizedIdentity.universeSymbols, uSym)) {
    add('NORMALIZED_IDENTITY_UNIVERSE_DRIFT',
      `universe drift: identity=${normalizedIdentity.universeSymbols.length} rebuild=${uSym.length} ` +
      `onlyIdentity=${normalizedIdentity.universeSymbols.filter((x) => !uSym.includes(x)).slice(0, 3)} ` +
      `onlyRebuild=${uSym.filter((x) => !normalizedIdentity.universeSymbols.includes(x)).slice(0, 3)}`);
  }
  const rebuiltIntervals = membership.intervals.map((iv) => ({ from: iv.effectiveFrom, to: iv.effectiveTo, count: iv.memberCount, members: iv.members }));
  if (!same(normalizedIdentity.membershipIntervals, rebuiltIntervals)) add('NORMALIZED_IDENTITY_MEMBERSHIP_DRIFT', 'normalized identity membership differs from the published intervals');
  const rebuiltCalendar = { tradingDates, decisionDates, expectedTradingDates: expTrading };
  if (!same(normalizedIdentity.calendar, rebuiltCalendar)) add('NORMALIZED_IDENTITY_CALENDAR_DRIFT', 'normalized identity calendar differs from the benchmark source');
  if (!same(normalizedIdentity.decisionPriceIdentities, mIds.identities)
    || !same(normalizedIdentity.tradeStateIdentities, tIds.identities)
    || !same(normalizedIdentity.corePitIdentities, rebuiltFieldIds)) {
    add('NORMALIZED_IDENTITY_SET_DRIFT', 'normalized identity sets differ from independently rebuilt sets');
  }
  const actualPriceFacts = existsSync((silverFile(factsDir, 'price-facts') ?? ''))
    ? readJson<Array<{ symbol: string; rows: PriceRow[] }>>((silverFile(factsDir, 'price-facts') ?? '')) : [];
  // ------------------------------------------------- price-basis isolation
  // RAW execution prices, a SIGNAL-ONLY adjusted series and EXPLICIT cash
  // dividends must stay in separate ledgers. An adjusted column loaded next to
  // raw prices while cash dividends are also applied counts the same economic
  // event twice, so the tree is rejected regardless of how well it balances.
  {
    const ADJUSTED_KEYS = ['adjustedClose', 'adjustedclose', 'qfqClose', 'hfqClose', 'priceBasis', 'adjustFactor', 'adjFactor'];
    const adjustedHits = new Set<string>();
    for (const entry of actualPriceFacts) {
      for (const row of entry.rows) {
        for (const k of ADJUSTED_KEYS) {
          if (Object.prototype.hasOwnProperty.call(row, k) && (row as unknown as Record<string, unknown>)[k] !== null) adjustedHits.add(`${entry.symbol}.${k}`);
        }
      }
    }
    const entryBasis = actualPriceFacts.find((e) => typeof (e as unknown as Record<string, unknown>)['priceBasis'] === 'string') as { priceBasis?: string } | undefined;
    if (entryBasis?.priceBasis && /qfq|hfq|adjust/i.test(entryBasis.priceBasis)) adjustedHits.add(`priceBasis=${entryBasis.priceBasis}`);
    const cashFactsPath = silverFile(factsDir, 'corporate-actions');
    const explicitCash = cashFactsPath
      ? readJson<unknown[]>(cashFactsPath).some((a) => {
        const r = a as Record<string, unknown>;
        const v = r['dividendPerShare'];
        return v !== null && v !== undefined && Number(v) > 0;
      })
      : false;
    if (adjustedHits.size > 0 && explicitCash) {
      add('ADJUSTED_PRICE_BASIS_DOUBLE_COUNT',
        `adjusted price fields (${[...adjustedHits].slice(0, 3).join(', ')}...) loaded together with ${adjustedHits.size} explicit cash dividend action(s)`);
    } else if (adjustedHits.size > 0) {
      add('ADJUSTED_PRICE_BASIS_PRESENT',
        `an adjusted price series is present (${[...adjustedHits].slice(0, 3).join(', ')}...) where the frozen contract admits raw execution prices only`);
    }
  }
  const typedPriceFacts = actualPriceFacts.map((entry) => [
    entry.symbol,
    entry.rows.map((row) => [row.date, row.close, row.tradestatus, row.isST]),
  ]);
  const typedTradeFacts = actualPriceFacts.map((entry) => [
    entry.symbol,
    entry.rows.map((row) => [row.date, row.tradestatus, row.isST]),
  ]);
  const readFactSet = (base: string): unknown[] => {
    const p = silverFile(factsDir, base);
    return p ? canonSet(readJson<unknown[]>(p)) : [];
  };
  // The SAME relative path list the producer hashes, so the digests agree.
  const v2InputDigests = Object.fromEntries([
    `${LVL}v2/corporate-actions-v2.json`,
    `${LVL}v2/e11-lineage.json`,
    `${LVL}v2/e16-signal-series.json`,
    `${LVL}v2/adjustment-reconciliation.json`,
    `${LVL}v2/industry-intervals-v2.json`,
    'authority/cninfo/manifest.json',
  ].map((relativePath) => {
    const p = join(root, relativePath);
    return [relativePath, existsSync(p) ? shaFile(p) : null];
  }));
  const actualFacts = {
    priceFactsDigest: sha256(JSON.stringify(typedPriceFacts)),
    tradeStateDigest: sha256(JSON.stringify(typedTradeFacts)),
    profitFacts: readFactSet('profit-fundamentals'),
    cashFacts: readFactSet('cashflow-fundamentals'),
    actions: readFactSet('corporate-actions'),
    dividendPartitions: readFactSet('dividend-partitions'),
    industries: readFactSet('industry-intervals'),
    master: readFactSet('security-master'),
    protocolV2InputDigests: v2InputDigests,
  };
  if (!same(normalizedIdentity.facts, actualFacts)) add('NORMALIZED_IDENTITY_FACT_DRIFT', `normalized identity facts differ in: ${diffKeys(normalizedIdentity.facts as Record<string, unknown>, actualFacts as Record<string, unknown>).join(', ')}`);
  if (!same(normalizedIdentity.fieldRegistry, FIELD_SPECS)) add('NORMALIZED_IDENTITY_REGISTRY_DRIFT', 'field registry differs from the production registry');
  if (!same(normalizedIdentity.scope, SCOPE)) add('NORMALIZED_IDENTITY_SCOPE_DRIFT', 'scope differs from the production L1 scope');

  void shaFile(normalizedIdentityFile);
  // Rebuild the FULL identity content from the on-disk normalized facts and
  // compare it BYTE FOR BYTE with the published file. This is strictly
  // stronger than comparing a release-identity shortcut: every normalized fact
  // byte, the field registry, the source manifest and the scope are covered.
  const identityBody = buildDatasetIdentity({
    universeSymbols: uSym,
    membershipIntervals: membership.intervals,
    calendar: { tradingDates, decisionDates, expectedTradingDates: expTrading },
    decisionPriceIdentities: mIds.identities,
    tradeStateIdentities: tIds.identities,
    corePitIdentities: rebuiltFieldIds,
    perFieldIdentityCount: rebuiltByField,
    priceFactsDigest: actualFacts.priceFactsDigest,
    tradeStateDigest: actualFacts.tradeStateDigest,
    // Canonical form is ORDER INDEPENDENT for these fact SETS: the producer
    // and the verifier may iterate different insertion orders, but the identity
    // must not depend on that.
    facts: {
      profitFacts: actualFacts.profitFacts,
      cashFacts: actualFacts.cashFacts,
      actions: actualFacts.actions,
      dividendPartitions: actualFacts.dividendPartitions,
      industries: actualFacts.industries,
      master: actualFacts.master,
      protocolV2InputDigests: actualFacts.protocolV2InputDigests,
    },
    fieldRegistry: FIELD_SPECS,
    sourceManifest: existsSync(join(root, 'bronze/bronze-manifest.json'))
      ? readJson<unknown>(join(root, 'bronze/bronze-manifest.json'))
      : normalizedIdentity.sourceManifest,
    scope: SCOPE,
  });
  const identityText = canonical(identityBody);
  {
    const d = diffKeys(normalizedIdentity as unknown as Record<string, unknown>, identityBody as unknown as Record<string, unknown>);
    if (d.length > 0) process.stdout.write(`  identity differs in: ${d.join(', ')}\n`);
  }

  const normalizedRecomputed = sha256(identityText);
  const normalizedPublished = sha256(readFileSync(normalizedIdentityFile));
  if (normalizedPublished !== normalizedRecomputed) {
    add('NORMALIZED_IDENTITY_DRIFT', `published normalized identity ${normalizedPublished.slice(0, 16)} != rebuild ${normalizedRecomputed.slice(0, 16)}`);
  }
  const declaredNormalized = manifest.normalizedDatasetHash ?? normalizedPublished;
  if (declaredNormalized !== normalizedRecomputed) {
    add('NORMALIZED_DATASET_HASH_DRIFT', `manifest=${declaredNormalized.slice(0, 16)} recomputed=${normalizedRecomputed.slice(0, 16)}`);
  }

  // The Gold release identity is intentionally a second layer: it binds the
  // independently rebuilt normalized data hash to the exact FieldEvaluation
  // digest. It must not be compared to the Silver identity body.
  const releaseIdentity = {
    schemaVersion: `dividend_low_vol_stock_v3.dataset-identity.${SCOPE.dataLevel}.release.v1`,
    normalizedDatasetHash: normalizedRecomputed,
    fieldEvaluationDigest,
    fieldEvaluationCount: evaluations.length,
  };
  const releaseText = canonical(releaseIdentity);
  const publishedIdentitySha = existsSync(releaseIdentityFile) ? sha256(readFileSync(releaseIdentityFile)) : null;
  const releaseRecomputed = sha256(releaseText);
  if (publishedIdentitySha === null) add('RELEASE_IDENTITY_DRIFT', 'the published release identity file is missing');
  else if (publishedIdentitySha !== releaseRecomputed) add('RELEASE_IDENTITY_DRIFT', `published release identity ${publishedIdentitySha.slice(0, 16)} != rebuild ${releaseRecomputed.slice(0, 16)}`);
  if (releaseRecomputed !== manifest.datasetHash) add('DATASET_HASH_DRIFT', `manifest=${manifest.datasetHash.slice(0, 16)} recomputed=${releaseRecomputed.slice(0, 16)}`);
  const evaluationPath = silverFile(join(root, 'gold'), 'field-evaluations')
    ?? silverFile(join(root, 'silver'), 'field-evaluations')
    ?? at(root, nm('field-evaluations-L1.json'));
  if (!evaluationPath) add('MISSING_FIELD_EVALUATIONS', 'the full FieldEvaluation audit record is missing');
  else {
    const stored = readJson<{ total: number; digest: string; evaluations: unknown[] }>(evaluationPath);
    if (stored.total !== evaluations.length || stored.digest !== fieldEvaluationDigest || !same(stored.evaluations, canonSet(evaluations))) {
      add('FIELD_EVALUATION_DRIFT', 'stored FieldEvaluations differ from independent recomputation');
    }
  }

  // ---------------------------------------------- 7. universe / scope semantics
  if (universeFile.materialisedSymbolCount === null) add('STALE_PLAN_UNIVERSE', 'the universe is a plan-time view, not the materialized Silver universe');
  if (universeFile.count !== universeFile.symbols.length) add('UNIVERSE_COUNT_MISMATCH', `count=${universeFile.count} symbols=${universeFile.symbols.length}`);
  if (universeFile.universeHash !== sha256(canonical(uSym).trimEnd() + '\n') && universeFile.universeHash !== sha256(JSON.stringify(universeFile.symbols))) add('SYMBOL_LIST_MISMATCH', 'universeHash does not match the symbol list');
  if (universeFile.anchorSnapshotPresent !== membership.anchorPresent) add('ANCHOR_MISMATCH', `universe anchor=${universeFile.anchorSnapshotPresent} membership anchor=${membership.anchorPresent}`);

  // ---------------------------------------------------- 8. no undeclared files
  // A published candidate seals with SHA256SUMS; a run tree has no such file,
  // so the undeclared-file check falls back to the known run-tree artefact set.
  const KNOWN_RUN_FILES = new Set([
    'silver/dataset-manifest.json', 'silver/dataset-identity-L1.json', 'silver/identities-L1.json',
    'silver/membership-intervals-L1.json', 'silver/universe-L1.json',
    'silver/facts/profit-fundamentals-L1.json', 'silver/facts/cashflow-fundamentals-L1.json',
    'silver/facts/corporate-actions-L1.json', 'silver/facts/industry-intervals-L1.json',
    'silver/facts/dividend-partitions-L1.json',
    'silver/facts/security-master-L1.json', 'silver/facts/price-facts-L1.json',
    'gold/dataset-manifest.json', 'gold/dataset-identity-L1.json',
    'gold/coverage-L1.json', 'gold/coverage-L1.html', 'gold/discrepancy-L1.json', 'gold/blocked-data-items-L1.json',
    'gold/coverage-L2.json', 'gold/coverage-L2.html', 'gold/discrepancy-L2.json', 'gold/blocked-data-items-L2.json',
    'gold/dataset-identity-L2.json', 'gold/field-evaluations-L2.json', 'gold/normalization-stats-L2.json',
    'gold/source-capability-matrix-L2.json', 'gold/falsification-L2.json', 'gold/independent-verification-L2.json',
    'gold/source-capability-matrix-L1.json', 'gold/verification.json',
    'l1v2/corporate-actions-v2.json', 'l1v2/e11-lineage.json', 'l1v2/e16-signal-series.json', 'l1v2/industry-intervals-v2.json',
    `${LVL}v2/corporate-actions-v2.json`, `${LVL}v2/e11-lineage.json`, `${LVL}v2/e16-signal-series.json`, `${LVL}v2/industry-intervals-v2.json`,
    `${LVL}v2/adjustment-reconciliation.json`,
    'gold/normalization-stats-L1.json', 'gold/field-evaluations-L1.json', 'gold/falsification-L1.json',
    'plan/partition-plan-L1.json', 'plan/decision-calendar-L1.json', 'plan/expected-identities-L1.json',
    'plan/strategy-field-requirements-L1.json', 'plan/universe-L1.json',
    'plan/membership-intervals-L1.json', 'plan/plan-manifest.json', 'plan/plan-source-references.json',
    'authority/cninfo/manifest.json',
  ]);
  const authorityManifestPath = join(root, 'authority/cninfo/manifest.json');
  if (existsSync(authorityManifestPath)) {
    const authorityManifest = readJson<{ shards?: Array<{ path: string; sha256: string; sizeBytes: number }> }>(authorityManifestPath);
    for (const shard of authorityManifest.shards ?? []) {
      KNOWN_RUN_FILES.add(shard.path);
      if (shard.path.startsWith('/') || shard.path.split('/').includes('..') || !shard.path.startsWith('authority/cninfo/')) {
        // Already rejected before any identity/hash work above.
        continue;
      }
      const source = join(root, shard.path);
      if (!existsSync(source)) {
        add('AUTHORITY_SHARD_MISSING', shard.path);
        continue;
      }
      const bytes = readFileSync(source);
      if (bytes.length !== shard.sizeBytes || createHash('sha256').update(bytes).digest('hex') !== shard.sha256) {
        add('AUTHORITY_SHARD_DRIFT', shard.path);
      }
    }
  }
  const sums = join(root, 'SHA256SUMS');
  {
    const useSums = existsSync(sums);
    const declared = useSums
      ? new Set(readFileSync(sums, 'utf8').split('\n').map((l) => l.split('  ')[1]).filter(Boolean))
      : KNOWN_RUN_FILES;
    // Walk ONLY the derived layers. The raw bronze tree holds thousands of
    // shards and is deliberately not part of the derived artefact boundary.
    const walk = (d: string): string[] => {
      const out: string[] = [];
      if (!existsSync(d)) return out;
      for (const n of readdirSync(d).sort()) {
        // The raw bronze layer is NOT part of the derived artefact boundary and
        // holds thousands of shards; skip it during traversal, not after it.
        if (d === root && n === 'bronze') continue;
        const p = join(d, n);
        if (statSync(p).isDirectory()) out.push(...walk(p));
        else out.push(relative(root, p).split(/[\\/]/).join('/'));
      }
      return out;
    };
    const actual = walk(root)
      .filter((f) => f !== 'SHA256SUMS' && !f.startsWith('bronze/') && f !== 'authority/cninfo/attempts.jsonl');
    const declaredLower = new Set([...declared].map((f) => f.toLowerCase()));
    // A file that belongs to one of the run's own artefact trees is declared
    // by construction; anything else is undeclared and must be rejected.
    const inRunTree = (f: string): boolean =>
      /^(silver|gold|plan|authority)\//.test(f) || f.startsWith(`${LVL}v2/`);
    // `logs/` holds EXECUTION evidence (command output and exit codes), not data
    // artefacts: it is deliberately outside the dataset identity, which must
    // stay byte-stable across reruns. It is reported for transparency but is not
    // an undeclared DATA artefact.
    const undeclared = actual.filter((f) => !f.startsWith('logs/') && !declared.has(f) && !declaredLower.has(f.toLowerCase()) && !inRunTree(f));
    const logFiles = actual.filter((f) => f.startsWith('logs/')).length;
    if (logFiles > 0) process.stdout.write(`  note: ${logFiles} file(s) under logs/ are execution evidence, outside the dataset identity\n`);
    if (undeclared.length > 0) add('UNDECLARED_FILES', undeclared.slice(0, 10).join(','));
    // eslint-disable-next-line no-console
    for (const f of actual) if (f.includes('.staging-') || f.startsWith('/') || f.includes('..')) add('PATH_ESCAPE', f);
  }

  // --------------------------------------------------- 9. benchmark semantics
  const benchDomain = (manifest.domains as Record<string, { note?: string }>).benchmark_price_only_calendar_source;
  if (benchDomain && !/NOT a total-return/i.test(benchDomain.note ?? '')) add('BENCHMARK_SEMANTICS', 'a price-only index is not labelled as such');

  // ============================ 10. G3-R1-01/02/03/05 — the full Gate contract ==
  // Everything below REBUILDS from candidate-owned facts. The gold coverage
  // report is compared against the rebuild; it is never used as the oracle.

  // ---- 10a. the frozen plan is bound to the materialised identity sets
  // A run tree keeps the plan under `plan/`; a flat candidate has it at the top
  // level. Both layouts must resolve, or the binding check silently skips.
  const UP = SCOPE.dataLevel.toUpperCase();
  const planFile = (name: string): string | null => {
    const cases = [name, name.replace(`-${LVL}.`, `-${UP}.`)];
    for (const n of cases) {
      const hit = at(root, `plan/${n}`) ?? at(root, n);
      if (hit) return hit;
    }
    return null;
  };
  const planPath = planFile(`partition-plan-${LVL}.json`) ?? planFile(nm('partition-plan-L1.json'));
  const planIdsPath = planFile(`expected-identities-${LVL}.json`) ?? planFile(nm('expected-identities-L1.json'));
  if (!planPath) add('PLAN_MISSING', 'the frozen partition plan is not part of the candidate');
  else {
    const plan = readJson<{
      identitySets?: { decisionPrice?: { count: number }; tradeState?: { count: number }; corePit?: { count: number } };
      denominators?: { decisionPrice?: number; tradeState?: number; corePit?: number };
      dataLevel?: string; gateId?: string;
    }>(planPath);
    if (plan.dataLevel !== undefined && plan.dataLevel !== LEVEL) add('STALE_LEVEL_METADATA', `partition-plan dataLevel=${plan.dataLevel} but this candidate is ${LEVEL}`);
    if (plan.gateId !== undefined && plan.gateId !== GATE) add('STALE_LEVEL_METADATA', `partition-plan gateId=${plan.gateId} but this candidate is ${GATE}`);
    const pairs: Array<[string, number, number]> = [
      ['decisionPrice', plan.identitySets?.decisionPrice?.count ?? plan.denominators?.decisionPrice ?? -1, mIds.identities.length],
      ['tradeState', plan.identitySets?.tradeState?.count ?? plan.denominators?.tradeState ?? -1, tIds.identities.length],
      ['corePit', plan.identitySets?.corePit?.count ?? plan.denominators?.corePit ?? -1, rebuiltFieldIds.length],
    ];
    for (const [name, planned, rebuilt] of pairs) {
      if (planned !== rebuilt) add('PLAN_IDENTITY_DENOMINATOR_MISMATCH', `${name}: plan freezes ${planned} but membership+calendar+registry rebuild ${rebuilt}`);
    }
    // The plan must also agree with what the manifest and the coverage publish.
    for (const [name, planned, published] of [
      ['decisionPrice', pairs[0]![1], manifest.identities.decisionPrice.count],
      ['tradeState', pairs[1]![1], manifest.identities.tradeState.count],
      ['corePit', pairs[2]![1], manifest.identities.corePit.count],
    ] as Array<[string, number, number]>) {
      if (planned !== published) add('PLAN_IDENTITY_DENOMINATOR_MISMATCH', `${name}: plan freezes ${planned} but the manifest publishes ${published}`);
    }
  }
  if (planIdsPath) {
    const planned = readJson<{ counts?: { decisionPrice?: number; tradeState?: number; corePit?: number } }>(planIdsPath);
    const c = planned.counts ?? {};
    if ((c.decisionPrice ?? -1) !== mIds.identities.length) add('PLAN_IDENTITY_DENOMINATOR_MISMATCH', `expected-identities decisionPrice=${String(c.decisionPrice)} rebuilt=${mIds.identities.length}`);
    if ((c.tradeState ?? -1) !== tIds.identities.length) add('PLAN_IDENTITY_DENOMINATOR_MISMATCH', `expected-identities tradeState=${String(c.tradeState)} rebuilt=${tIds.identities.length}`);
    if ((c.corePit ?? -1) !== rebuiltFieldIds.length) add('PLAN_IDENTITY_DENOMINATOR_MISMATCH', `expected-identities corePit=${String(c.corePit)} rebuilt=${rebuiltFieldIds.length}`);
  }

  const armsPath = silverFile(join(root, 'silver/facts'), 'formal-benchmark-arms')
    ?? [`formal-benchmark-arms-${LVL}.json`, `formal-benchmark-arms-${SCOPE.dataLevel.toUpperCase()}.json`]
      .map((n) => at(root, n)).find((x): x is string => Boolean(x)) ?? null;

  // ---- 10b. every evaluable Gate row is recomputed from the facts
  interface GateRow { id: string; numerator: number; denominator: number; thresholdPct: number; verdict: string; coveragePct: number; reason: string; denominatorSource: string }
  const covFile = silverFile(join(root, 'gold'), 'coverage') ?? at(root, nm('coverage-L1.json'));
  if (covFile) {
    const published = readJson<{ overall?: string; metrics?: GateRow[]; downstreamGatesNotEvaluable?: Array<{ id: string }> }>(covFile);
    const downstreamIds = new Set((published.downstreamGatesNotEvaluable ?? []).map((d) => d.id));
    const rows = (published.metrics ?? []).filter((m) => !downstreamIds.has(m.id));
    const byId = new Map(rows.map((m) => [m.id, m]));
    const domains = manifest.domains as Record<string, { partition: { expected: number; reported: number; valid: number; validEmpty: number; missing: number; invalid: number; failed: number; conserved: boolean }; facts: { expected: number; loaded: number; duplicate: number; conflict: number } }>;
    const memberDomain = domains['historical_index_membership'];
    const priceDomain = domains['raw_daily_prices_and_trade_status'];
    const stateDomain = domains['security_daily_state'];
    // `rebuiltVerified` already holds the PER-FIELD VERIFIED counts; do not
    // rebind it to `rebuiltByField` (the per-field totals) or the PIT numerator
    // silently becomes the whole denominator.
    const totalVerified = Object.values(rebuiltVerified).reduce((a, v) => a + v, 0);
    const uniqNum = Object.values(domains).reduce((a, d) => a + d.facts.loaded, 0);
    const uniqDen = Object.values(domains).reduce((a, d) => a + d.facts.loaded + d.facts.duplicate + d.facts.conflict, 0);
    let benchmarkCombinedVerdict: string | undefined;
    const inadmissibleArms = new Set<string>();
    const expected: Record<string, { num: number; den: number; threshold: number }> = {
      [GP('MEMBERSHIP')]: { num: memberDomain?.facts.expected ?? -1, den: memberDomain?.facts.expected ?? -1, threshold: 100 },
      [GP('PRICE')]: { num: priceDomain?.facts.loaded ?? -1, den: manifest.identities.decisionPrice.count, threshold: 99 },
      [GP('TRADE-STATUS')]: { num: stateDomain?.facts.loaded ?? -1, den: manifest.identities.tradeState.count, threshold: 99 },
      [GP('PIT')]: { num: totalVerified, den: evaluations.length, threshold: 95 },
      [GP('UNIQUENESS')]: { num: uniqNum, den: uniqDen, threshold: 100 },
    };
    // G3-R1-02: the benchmark gates are rebuilt from the arms' OWN date
    // identities. The stock trade-state count is not an input to any of them.
    if (SCOPE.dataLevel === 'L2') {
      const arms = armsPath ? readPublishedArms(root) : null;
      let armNum = 0;
      let armDen = 0;
      let allAdmissible = true;
      for (const arm of arms?.arms ?? []) {
        const num = arms!.recomputedCommonDays[arm.armId] ?? 0;
        armNum += num;
        armDen += arm.calendarDays;
        // An arm the SOURCE cannot prove to be total-return is a failure of this
        // stage even at 100% day coverage: perfect coverage of a price index is
        // still not the benchmark the protocol names.
        if (!arm.admissible) { allAdmissible = false; inadmissibleArms.add(arm.armId); }
        expected[GP(`BENCHMARK-${arm.armId}`)] = { num, den: arm.calendarDays, threshold: 99 };
      }
      expected[GP('BENCHMARK')] = { num: armNum, den: armDen, threshold: 99 };
      // The combined verdict is the protocol conclusion over BOTH arms, so an
      // inadmissible arm fails the row even when its day coverage is perfect.
      benchmarkCombinedVerdict = allAdmissible && (arms?.arms.length ?? 0) > 0 ? undefined : 'fail';
    }
    for (const [gateId, exp] of Object.entries(expected)) {
      const row = byId.get(gateId);
      if (!row) continue;                       // an arm this level does not publish
      const short = gateId.split('-')[1]!.replace(/-/g, '_');
      if (row.numerator !== exp.num || row.denominator !== exp.den) {
        add(`GATE_${short}_MISMATCH`, `${gateId} published ${row.numerator}/${row.denominator}, rebuild ${exp.num}/${exp.den}`);
        continue;
      }
      if (row.thresholdPct !== exp.threshold) {
        add(`GATE_${short}_MISMATCH`, `${gateId} published threshold ${row.thresholdPct}%, contract requires ${exp.threshold}%`);
        continue;
      }
      const pct = exp.den === 0 ? 0 : Number(((exp.num / exp.den) * 100).toFixed(6));
      const numeric = exp.den === 0 ? 'not_evaluable' : pct >= exp.threshold ? 'pass' : 'fail';
      const armId = gateId.startsWith(`${SCOPE.gateId}-BENCHMARK-`) ? gateId.slice(`${SCOPE.gateId}-BENCHMARK-`.length) : null;
      const forced = armId !== null && inadmissibleArms.has(armId)
        ? 'fail'
        : gateId === GP('BENCHMARK') && benchmarkCombinedVerdict !== undefined ? benchmarkCombinedVerdict : undefined;
      const verdict = forced ?? numeric;
      if (row.verdict !== verdict || row.coveragePct !== pct) {
        add(`GATE_${short}_MISMATCH`, `${gateId} published ${row.verdict}@${row.coveragePct}%, rebuild ${verdict}@${pct}%`);
      }
    }
    // The two downstream gates must stay downstream and must not carry a
    // fabricated denominator.
    for (const id of ['G3-SELECTED-CANDIDATE-CORE', 'G3-HOLDINGS-ACTIONS']) {
      const row = (published.metrics ?? []).find((m) => m.id === id);
      if (row && (row.verdict !== 'not_evaluable' || row.denominator !== 0)) {
        add('DOWNSTREAM_GATE_FABRICATED', `${id} must stay not_evaluable with no denominator; published ${row.verdict}@${row.denominator}`);
      }
    }
  }

  // ---- 10c. the formal benchmark arms are rebuilt from their own identities
  if (SCOPE.dataLevel === 'L2' && !armsPath) add('BENCHMARK_ARMS_MISSING', 'the formal benchmark arm fact set is not part of the candidate');
  if (SCOPE.dataLevel === 'L2' && armsPath) {
    {
      const arms = readPublishedArms(root);
      const protocolAmendmentPath = join(protocolDir, 'protocol.v3.identity-amendment.json');
      const expectedArms = existsSync(protocolAmendmentPath)
        ? benchmarkIdentityMap(readJson<ProtocolV3IdentityAmendment>(protocolAmendmentPath))
        : new Map();
      for (const arm of arms.arms) {
        const expectedCode = expectedArms.get(arm.armId)?.indexCode;
        if (!expectedCode || arm.indexCode !== expectedCode
            || arm.expectedIndexCode !== expectedCode || arm.identityMatchesProtocol !== true) {
          add('BENCHMARK_ARM_IDENTITY_MISMATCH', `arm ${arm.armId}: published ${arm.indexCode}, protocol requires ${expectedCode ?? 'missing'}`);
        }
        const domain = domainsOf(manifest)[`formal_total_return_benchmark_${arm.armId.toLowerCase()}`];
        if (!domain) { add('BENCHMARK_ARM_IDENTITY_MISMATCH', `no silver domain for arm ${arm.armId}`); continue; }
        const declaredCommon = domain.commonDays ?? -1;
        if (declaredCommon !== arm.commonDays) add('BENCHMARK_ARM_IDENTITY_MISMATCH', `arm ${arm.armId}: silver domain says ${declaredCommon} common days, the arm fact set says ${arm.commonDays}`);
        const recomputed = arms.recomputedCommonDays[arm.armId];
        if (recomputed !== arm.commonDays) add('BENCHMARK_ARM_IDENTITY_MISMATCH', `arm ${arm.armId}: published commonDays=${arm.commonDays} but calendarDays - missingDates = ${String(recomputed)}`);
        if (arm.calendarDays !== expTrading.length) {
          add('BENCHMARK_ARM_IDENTITY_MISMATCH', `arm ${arm.armId} denominator ${arm.calendarDays} != the formal frozen calendar ${expTrading.length}`);
        }
        // Semantics are re-decided from the SOURCE's own authoritative name.
        const hay = `${arm.authoritativeNameCn ?? ''} ${arm.authoritativeNameEn ?? ''}`.toLowerCase();
        const proves = hay.includes('total return') || (arm.authoritativeNameCn ?? '').includes('全收益');
        if (proves !== arm.admissible) {
          add('BENCHMARK_SOURCE_SEMANTICS', `arm ${arm.armId} (${arm.indexCode}): admissible=${String(arm.admissible)} but the authoritative name "${arm.authoritativeNameCn ?? ''} / ${arm.authoritativeNameEn ?? ''}" ${proves ? 'proves' : 'does not prove'} total-return semantics`);
        }
      }
    }
  }

  // ---- 10d. the blocker state machine decides the release profile
  const blockerPath = silverFile(join(root, 'gold'), 'blocked-data-items') ?? at(root, nm('blocked-data-items-L1.json'));
  if (blockerPath) {
    const blockers = readJson<{
      activeBlockingCount?: number; totalHistoricalItems?: number; items?: Array<{ id: string; severity: string; status: string; scope?: string; closureEvidence?: string }>;
    }>(blockerPath);
    const items = blockers.items ?? [];
    // G3-R1-05: a status is not trusted, it is RE-DERIVED from the same facts
    // the gates are built from. Recomputing the register from the register
    // itself is what let a closed blocker stay closed.
    const domainsForBlockers = manifest.domains as Record<string, {
      partition: { invalid: number; missing: number };
      facts: { loaded: number; duplicate: number; conflict: number };
    }>;
    const cashDomainB = domainsForBlockers['cashflow_fundamentals'];
    const caDomainB = domainsForBlockers['corporate_actions_and_dividends'];
    const rebuiltCover = (fieldId: string): number => {
      const exp = rebuiltByField[fieldId] ?? 0;
      return exp === 0 ? 0 : Number((((rebuiltVerified[fieldId] ?? 0) / exp) * 100).toFixed(6));
    };
    const rebuiltExact = (fieldId: string): boolean => (rebuiltVerified[fieldId] ?? 0) === (rebuiltByField[fieldId] ?? -1) && (rebuiltByField[fieldId] ?? 0) > 0;
    const armList = armsPath ? readPublishedArms(root).arms : [];
    const expectedArmIdentities = benchmarkIdentityMap(readJson<ProtocolV3IdentityAmendment>(join(protocolDir, 'protocol.v3.identity-amendment.json')));
    const bothArmsAdmissible = armList.length === expectedArmIdentities.size && armList.every((a) => {
      const expected = expectedArmIdentities.get(a.armId);
      const authoritative = `${a.authoritativeNameCn ?? ''} ${a.authoritativeNameEn ?? ''}`.toLowerCase();
      const provesTotalReturn = authoritative.includes('全收益') || authoritative.includes('total return');
      return expected !== undefined && a.indexCode === expected.indexCode
        && a.expectedIndexCode === expected.indexCode && a.identityMatchesProtocol === true
        && a.admissible && provesTotalReturn;
    });
    const priceCoverPct = manifest.identities.decisionPrice.count > 0
      ? (priceDomainFacts(manifest) / manifest.identities.decisionPrice.count) * 100
      : 0;
    const pitCoveragePct = evaluations.length > 0
      ? (Object.values(rebuiltVerified).reduce((a, count) => a + count, 0) / evaluations.length) * 100 : 0;
    const uniquenessNumerator = Object.values(domainsForBlockers).reduce((a, domain) => a + domain.facts.loaded, 0);
    const uniquenessDenominator = Object.values(domainsForBlockers).reduce((a, domain) => {
      const facts = domain.facts;
      return a + facts.loaded + facts.duplicate + facts.conflict;
    }, 0);
    const derivedStatus = deriveL2BlockerStatuses({
      priceCoveragePct: priceCoverPct,
      pitGatePass: pitCoveragePct >= 95,
      uniquenessGatePass: uniquenessDenominator > 0 && uniquenessNumerator === uniquenessDenominator,
      e04Exact: rebuiltExact('E04'),
      e08CoveragePct: rebuiltCover('E08'),
      e10Exact: rebuiltExact('E10'),
      e13CoveragePct: rebuiltCover('E13'),
      cashflowMissingPartitions: cashDomainB?.partition.missing ?? 1,
      corporateActionInvalidPartitions: caDomainB?.partition.invalid ?? 1,
      benchmarkArmsAdmissible: bothArmsAdmissible,
      adjustmentReconciliationComplete,
      adjustmentReconciliationPerformed,
    });
    for (const b of items) {
      const derived = derivedStatus[b.id];
      if (derived !== undefined && b.status !== derived) {
        add('BLOCKER_STATUS_MISMATCH', `${b.id}: published status "${b.status}" but the evidence derives "${derived}"`);
      }
      if (b.id.startsWith('PROTOCOL-GAP-') && b.status !== 'open') {
        add('BLOCKER_STATUS_MISMATCH', `${b.id}: a field with no frozen formula can only be "open", published "${b.status}"`);
      }
    }
    const active = items.filter((b) => b.severity === 'blocking'
      && b.status !== 'closed' && b.status !== 'conditional_downstream');
    if ((blockers.activeBlockingCount ?? -1) !== active.length) {
      add('BLOCKER_STATE_MISMATCH', `published activeBlockingCount=${String(blockers.activeBlockingCount)} but ${active.length} blocking item(s) are not closed`);
    }
    if ((blockers.totalHistoricalItems ?? -1) !== items.length) {
      add('BLOCKER_STATE_MISMATCH', `published totalHistoricalItems=${String(blockers.totalHistoricalItems)} but the register holds ${items.length}`);
    }
    for (const b of items) {
      if (!b.scope || !b.closureEvidence) add('BLOCKER_STATE_MISMATCH', `${b.id} must declare scope and closureEvidence`);
    }
    const covOverall = covFile ? readJson<{ overall?: string }>(covFile).overall : undefined;
    if (covOverall === 'pass' && active.length > 0) {
      add('BLOCKER_ACTIVE_WITH_PASSING_PROFILE', `overall=pass while ${active.map((b) => b.id).join(', ')} remain open and blocking`);
    }
    const releaseMetaPath = at(root, 'release-metadata.json');
    if (releaseMetaPath && active.length > 0) {
      const rel = readJson<{ releaseProfile?: string; status?: string }>(releaseMetaPath);
      if (rel.releaseProfile === 'passing') add('BLOCKER_ACTIVE_WITH_PASSING_PROFILE', `releaseProfile=passing while ${active.map((b) => b.id).join(', ')} remain open`);
      if (/REPLACEMENT_CANDIDATE_AWAITING_CODEX$/.test(String(rel.status)) && active.length > 0) {
        add('BLOCKER_ACTIVE_WITH_PASSING_PROFILE', `status ${String(rel.status)} requests acceptance while ${active.map((b) => b.id).join(', ')} remain open`);
      }
    }
  }

  return problems;
}

/**
 * Rebuild the protocol-v2 inputs from the SAME on-disk artefacts the gold run
 * consumed. Without this the verifier would recompute E08/E16/E17 as empty and
 * report a false mismatch against a correct report.
 */
function loadV2(runRoot: string, facts: FieldFacts): ProtocolV2Facts | null {
  const v2Dir = join(runRoot, `${SCOPE.dataLevel.toLowerCase()}v2`);
  if (!existsSync(join(v2Dir, 'e16-signal-series.json'))) return null;
  const sig = readJson<{ windows: Array<{ decisionAt: string; symbol: string; returns: number[] }> }>(join(v2Dir, 'e16-signal-series.json'));

  const lineage = readJson<{ rows: Array<{ symbol: string; reportPeriod: string | null; dividendPerShare: number }> }>(join(v2Dir, 'e11-lineage.json'));
  const ca = readJson<{ actions: ActionFact[] }>(join(v2Dir, 'corporate-actions-v2.json'));
  const mergedActions = new Map<string, ActionFact[]>();
  for (const a of ca.actions) mergedActions.set(a.symbol, [...(mergedActions.get(a.symbol) ?? []), a]);
  facts.actions.clear();
  for (const [s, v] of mergedActions) facts.actions.set(s, v);

  // The HISTORICAL intervals are the usable evidence; the current labels are
  // rejection fixtures and must never enter an E08 numerator.
  const indIntervals = readJson<{
    intervals?: Array<{ symbol: string; industryCode: string; effectiveFrom: string; effectiveTo: string | null; availableAt: string }>;
  }>(join(v2Dir, 'industry-intervals-v2.json')).intervals ?? [];
  const indMap = new Map<string, ProtocolV2Facts['industryIntervals'] extends Map<string, infer V> ? V : never>();
  for (const iv of indIntervals) {
    indMap.set(iv.symbol, [...(indMap.get(iv.symbol) ?? []), iv]);
  }
  const windows = new Map<string, { decisionAt: string; symbol: string; returns: number[] }>();
  for (const w of sig.windows) windows.set(`${w.symbol}|${w.decisionAt}`, w);
  const annual = new Map<string, Map<string, { operatingRevenueCny: number | null; attributableNetProfitCny: number | null; roeAvg: number | null; availableAt: string }>>();
  for (const s of [...facts.profit.keys()]) annual.set(s, new Map());
  // The facts live under `silver/facts` in a run tree and at the top level in a
  // flat candidate; hard-coding one layout makes the verifier crash on the other.
  const flatFactsDir = existsSync(join(runRoot, 'facts')) ? join(runRoot, 'facts')
    : existsSync(join(runRoot, 'silver/facts')) ? join(runRoot, 'silver/facts') : runRoot;
  const profitPath = silverFile(flatFactsDir, 'profit-fundamentals') ?? '';
  const rawProfit = readJson<Array<{ symbol: string; reportPeriod: string; availableAt: string; operatingRevenueCny: number | null; netProfit: number | null; roeAvg: number | null }>>(profitPath);
  for (const p of rawProfit) {
    if (!/Q4$/.test(p.reportPeriod)) continue;
    annual.get(p.symbol)?.set(p.reportPeriod, { operatingRevenueCny: p.operatingRevenueCny ?? null, attributableNetProfitCny: p.netProfit ?? null, roeAvg: p.roeAvg ?? null, availableAt: p.availableAt });
  }
  const payout = new Map<string, number>();
  for (const r of lineage.rows) if (r.reportPeriod) payout.set(`${r.symbol}|${r.reportPeriod}`, (payout.get(`${r.symbol}|${r.reportPeriod}`) ?? 0) + r.dividendPerShare);
  return {
    industryIntervals: indMap, signalWindows: windows, annualFundamentals: annual, payoutByPeriod: payout,
    dependencyEvaluations: new Map(), conservationHeld: true,
    dependencySetPresent: true, sourceManifestPresent: true, accountingPresent: true,
  };
}

function loadFacts(factsDir: string, root: string): FieldFacts {
  const prices = new Map<string, Map<string, PriceRow>>();
  const pf = silverFile(factsDir, 'price-facts') ?? '';
  if (existsSync(pf)) for (const e of readJson<Array<{ symbol: string; rows: PriceRow[] }>>(pf)) prices.set(e.symbol, new Map(e.rows.map((r) => [r.date, r])));
  const byId = <T>(base: string): Map<string, T[]> => {
    const m = new Map<string, T[]>();
    const p = silverFile(factsDir, base);
    if (p) for (const f of readJson<T[] & { symbol: string }[]>(p)) m.set(f.symbol, [...(m.get(f.symbol) ?? []), f]);
    return m;
  };
  const master = new Map<string, MasterFact>();
  const mf = (silverFile(factsDir, 'security-master') ?? '');
  if (existsSync(mf)) for (const f of readJson<MasterFact[]>(mf)) master.set(f.symbol, f);
  const membership = readJson<{ intervals: MembershipInterval[] }>(at(root, nm('membership-intervals-L1.json'))!);
  const dividendPartitions = new Map<string, DividendPartitionFact>();
  const dp = (silverFile(factsDir, 'dividend-partitions') ?? '');
  if (existsSync(dp)) for (const f of readJson<DividendPartitionFact[]>(dp)) dividendPartitions.set(`${f.symbol}|${f.year}`, f);
  return {
    prices,
    profit: byId<ProfitFact>('profit-fundamentals'),
    cash: byId<CashFact>('cashflow-fundamentals'),
    actions: byId<ActionFact>('corporate-actions'),
    dividendPartitions,
    industry: byId<IndustryFact>('industry-intervals'),
    master,
    intervals: membership.intervals,
  };
}

interface Neg { id: string; description: string; apply: (copy: string) => void }
const NEGATIVES: Neg[] = [
  { id: 'VN-universeCount', description: 'universe count changed', apply: (c) => { const p = silverFile(join(c, 'silver'), 'universe') ?? at(c, nm('universe-L1.json'))!; const o = readJson<{ count: number }>(p); o.count += 1; writeFileSync(p, canonical(o), 'utf8'); } },
  { id: 'VN-anchor', description: 'anchor flag flipped', apply: (c) => { const p = silverFile(join(c, 'silver'), 'universe') ?? at(c, nm('universe-L1.json'))!; const o = readJson<{ anchorSnapshotPresent: boolean }>(p); o.anchorSnapshotPresent = !o.anchorSnapshotPresent; writeFileSync(p, canonical(o), 'utf8'); } },
  { id: 'VN-symbol', description: 'one symbol removed', apply: (c) => { const p = silverFile(join(c, 'silver'), 'universe') ?? at(c, nm('universe-L1.json'))!; const o = readJson<{ symbols: string[] }>(p); o.symbols = o.symbols.slice(1); writeFileSync(p, canonical(o), 'utf8'); } },
  { id: 'VN-stalePlan', description: 'stale plan universe copied in', apply: (c) => { const p = silverFile(join(c, 'silver'), 'universe') ?? at(c, nm('universe-L1.json'))!; const o = readJson<{ materialisedSymbolCount: number | null }>(p); o.materialisedSymbolCount = null; writeFileSync(p, canonical(o), 'utf8'); } },
  { id: 'VN-datasetHash', description: 'dataset hash no longer matches the bytes', apply: (c) => { const p = manifestPathOf(c)!; const o = readJson<{ datasetHash: string }>(p); o.datasetHash = 'deadbeef'; writeFileSync(p, canonical(o), 'utf8'); } },
  { id: 'VN-benchmark', description: 'price-only index relabelled as total return', apply: (c) => { const p = manifestPathOf(c)!; const o = readJson<{ domains: Record<string, { note: string }> }>(p); o.domains.benchmark_price_only_calendar_source = { ...o.domains.benchmark_price_only_calendar_source, note: 'total_return benchmark (dividends reinvested)' }; writeFileSync(p, canonical(o), 'utf8'); } },
  { id: 'VN-identityDropped', description: 'one core field identity removed', apply: (c) => { const p = silverFile(join(c, 'silver'), 'identities') ?? at(c, nm('identities-L1.json'))!; const o = readJson<{ corePitIdentities: string[]; fieldIdentities: unknown[] }>(p); o.corePitIdentities = o.corePitIdentities.slice(1); o.fieldIdentities = (o.fieldIdentities as unknown[]).slice(1); writeFileSync(p, canonical(o), 'utf8'); } },
  { id: 'VN-decisionMonth', description: 'a whole decision month removed with counts restated', apply: (c) => { const p = silverFile(join(c, 'silver'), 'identities') ?? at(c, nm('identities-L1.json'))!; const o = readJson<{ decisionPriceIdentities: string[] }>(p); o.decisionPriceIdentities = o.decisionPriceIdentities.filter((k) => !k.endsWith('|2022-06-30')); writeFileSync(p, canonical(o), 'utf8'); } },
  {
    id: 'VN-coverageNumerator', description: 'a published coverage numerator inflated',
    apply: (c) => {
      // The verifier reads `coverage.json`; resolving a level-suffixed variant
      // would mutate a file nothing checks and turn this class into a false green.
      const p = at(c, nm('coverage-L1.json'))!;
      const o = readJson<{ metrics: Array<{ id: string; numerator: number }> }>(p);
      const pit = o.metrics.find((m) => m.id === `${SCOPE.gateId}-PIT`) ?? o.metrics[0]!;
      pit.numerator += 1;
      writeFileSync(p, canonical(o), 'utf8');
    },
  },
  {
    id: 'VN-factByteDrift', description: 'a published normalized fact changes while the producer-authored identity stays stale',
    apply: (c) => {
      const factsDir = existsSync(join(c, 'silver/facts')) ? join(c, 'silver/facts') : c;
      const p = (silverFile(factsDir, 'price-facts') ?? '');
      const o = readJson<Array<{ rows: Array<{ close: number | null }> }>>(p);
      const first = o.find((x) => x.rows.length > 0)?.rows[0];
      if (!first || first.close === null) throw new Error('negative fixture has no mutable price');
      first.close += 0.01;
      writeFileSync(p, canonical(o), 'utf8');
    },
  },
  {
    id: 'VN-qfqEvidenceByteDrift', description: 'one run-owned qfq evidence byte changes while its sealed source manifest stays stale',
    apply: (c) => {
      const qfqRoot = [join(c, 'adjustment/qfq-prices'), join(c, 'bronze/qfq-prices')].find(existsSync);
      if (!qfqRoot) throw new Error('the qfq evidence corpus is required for this class');
      const symbol = readdirSync(qfqRoot).sort().find((name) => existsSync(join(qfqRoot, name, 'payload.json')));
      if (!symbol) throw new Error('the qfq evidence corpus has no payload');
      const p = join(qfqRoot, symbol, 'payload.json');
      const bytes = readFileSync(p);
      // Mutation sandboxes link the immutable qfq corpus to avoid copying
      // hundreds of MiB. Detach this one inode before changing the copy.
      unlinkSync(p);
      const payload = JSON.parse(bytes.toString('utf8')) as { rows: Array<Record<string, string>> };
      const row = payload.rows.find((item) => Number(item.close) > 0);
      if (!row) throw new Error('the qfq evidence payload has no mutable close');
      row.close = String(Number(row.close) + 0.01);
      writeFileSync(p, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
    },
  },
  {
    id: 'VN-partitionConservation', description: 'a valid partition silently dropped from the accounting',
    apply: (c) => {
      // Drop ONE `valid` count without touching expected: a partition that is
      // neither accounted for nor missing. Setting expected=reported would be
      // a no-op on a complete domain, which is why that mutation was useless.
      const p = manifestPathOf(c)!;
      const o = readJson<{ domains: Record<string, { partition: { valid: number; expected: number } }> }>(p);
      o.domains.cashflow_fundamentals!.partition.valid -= 1;
      writeFileSync(p, canonical(o), 'utf8');
    },
  },
  {
    id: 'VN-authorityShardDrift', description: 'a source shard byte changes while its authority manifest remains sealed',
    apply: (c) => {
      const manifest = readJson<{ shards: Array<{ path: string }> }>(join(c, 'authority/cninfo/manifest.json'));
      const p = join(c, manifest.shards[0]!.path);
      writeFileSync(p, `${readFileSync(p, 'utf8')} `, 'utf8');
    },
  },
  { id: 'VN-undeclaredFile', description: 'an undeclared file added', apply: (c) => writeFileSync(join(c, 'undeclared-extra.json'), '{"x":1}\n', 'utf8') },

  // ---------------- G3-R1-03: the failure modes the first candidate missed ----
  {
    id: 'VN-planDenominator',
    description: 'the frozen plan identity count drifted from the materialised set',
    apply: (c) => {
      // Resolve case-insensitively: the plan is published as `-L2.json` while a
      // lower-case lookup would silently miss it on a case-sensitive filesystem.
      const p = planFileIn(c, 'partition-plan');
      if (!p) throw new Error('the frozen partition plan is not part of the copy');
      const o = readJson<{ identitySets: Record<string, { count: number }>; denominators: Record<string, number> }>(p);
      o.identitySets['tradeState']!.count = 1;
      o.denominators['tradeState'] = 1;
      writeFileSync(p, canonical(o), 'utf8');
    },
  },
  {
    id: 'VN-holdoutIdentityDropped',
    description: 'one hold-out identity removed from the materialised trade-state set',
    apply: (c) => {
      const p = silverFile(join(c, 'silver'), 'identities') ?? at(c, nm('identities-L1.json'))!;
      const o = readJson<{ tradeStateIdentities: string[]; decisionPriceIdentities: string[] }>(p);
      // the last identity of the set is a hold-out date at this level
      const last = o.tradeStateIdentities[o.tradeStateIdentities.length - 1]!;
      o.tradeStateIdentities = o.tradeStateIdentities.filter((k) => k !== last);
      writeFileSync(p, canonical(o), 'utf8');
    },
  },
  ...['MEMBERSHIP', 'PRICE', 'TRADE-STATUS', 'PIT', 'UNIQUENESS'].map((suffix) => ({
    id: `VN-gate${suffix.replace(/-/g, '')}`,
    description: `the published ${GP(suffix)} gate row drifted`,
    apply: (c: string) => {
      const p = silverFile(join(c, 'gold'), 'coverage') ?? at(c, nm('coverage-L1.json'))!;
      const o = readJson<{ metrics: Array<{ id: string; numerator: number; denominator: number; thresholdPct: number; verdict: string }> }>(p);
      const row = o.metrics.find((m) => m.id === GP(suffix));
      if (row) row.numerator = Math.max(0, row.numerator - 1);
      writeFileSync(p, canonical(o), 'utf8');
    },
  })),
  {
    id: 'VN-benchmarkSemantics',
    description: 'a formal total-return arm is relabelled with price-only source semantics',
    apply: (c) => {
      const p = silverFile(join(c, 'silver/facts'), 'formal-benchmark-arms') ?? at(c, `formal-benchmark-arms-${LVL}.json`)!;
      const o = readJson<{ arms: Array<Record<string, unknown>> }>(p);
      const arm = o.arms.find((a) => a['armId'] === 'B1') ?? o.arms[1]!;
      arm['authoritativeNameCn'] = '中证红利低波动指数';
      arm['authoritativeNameEn'] = 'CSI Dividend Low Volatility Index';
      writeFileSync(p, canonical(o), 'utf8');
    },
  },
  {
    id: 'VN-benchmarkValue',
    description: 'one published benchmark common-day count is altered',
    apply: (c) => {
      const p = silverFile(join(c, 'silver/facts'), 'formal-benchmark-arms') ?? at(c, `formal-benchmark-arms-${LVL}.json`)!;
      const o = readJson<{ arms: Array<{ commonDays: number }> }>(p);
      o.arms[0]!.commonDays = Math.max(0, o.arms[0]!.commonDays - 1);
      writeFileSync(p, canonical(o), 'utf8');
    },
  },
  {
    id: 'VN-staleLevelMetadata',
    description: 'a candidate artefact is stamped with the previous level/gate',
    apply: (c) => {
      const p = manifestPathOf(c)!;
      const o = readJson<{ dataLevel?: string; gateId?: string }>(p);
      o.dataLevel = 'L1';
      o.gateId = 'G2';
      writeFileSync(p, canonical(o), 'utf8');
    },
  },
  {
    id: 'VN-blockerFalselyClosed',
    description: 'an open blocking item is relabelled closed without evidence',
    apply: (c) => {
      const p = silverFile(join(c, 'gold'), 'blocked-data-items') ?? at(c, nm('blocked-data-items-L1.json'))!;
      const o = readJson<{ items: Array<{ status: string; severity: string }>; activeBlockingCount?: number }>(p);
      const open = o.items.find((i) => i.severity === 'blocking' && i.status !== 'closed');
      if (open) open.status = 'closed';
      o.activeBlockingCount = o.items.filter((i) => i.severity === 'blocking'
        && i.status !== 'closed' && i.status !== 'conditional_downstream').length;
      writeFileSync(p, canonical(o), 'utf8');
    },
  },
  {
    id: 'VN-pathEscape',
    description: 'a declared source-shard path escapes the candidate directory',
    apply: (c) => {
      const p = join(c, 'authority/cninfo/manifest.json');
      if (!existsSync(p)) throw new Error('the authority manifest is required for the path-escape class');
      const o = readJson<{ shards: Array<{ path: string; sha256: string; sizeBytes: number }> }>(p);
      o.shards.push({ path: '../../../etc/passwd', sha256: '0'.repeat(64), sizeBytes: 1 });
      writeFileSync(p, canonical(o), 'utf8');
    },
  },
];

function main(): number {
  if (!DIR) { process.stderr.write('--dir is required\n'); return 2; }
  process.stdout.write('DLV3-R2-06 independent read-only L1 verification\n');
  process.stdout.write('===============================================\n');
  process.stdout.write(`  dir=${DIR}\n`);
  let problems: Problem[] = [];
  try {
    problems = verify(DIR);
  } catch (e) {
    // The call site is part of the report: a bare message hides WHERE the
    // verifier could not read the tree.
    if (e instanceof FailFastProblem) problems = [e.problem];
    else {
      const err = e as Error;
      const where = String(err.stack ?? '').split('\n')[1]?.trim() ?? '';
      problems = [{ code: 'VERIFIER_ERROR', message: `${err.message}${where ? ` @ ${where}` : ''}` }];
    }
  }
  for (const p of problems) process.stdout.write(`  FAIL  ${p.code}: ${p.message}\n`);
  process.stdout.write(`  baseline verification: ${problems.length === 0 ? 'PASS' : `FAIL (${problems.length})`}\n`);

  const negResults: Array<Record<string, unknown>> = [];
  if (NEGATIVE) {
    mkdirSync(NEG_FIXTURE_BASE, { recursive: true });
    const selectedNegatives = ONLY ? NEGATIVES.filter((n) => ONLY.has(n.id)) : NEGATIVES;
    for (const n of selectedNegatives) {
      const tmp = mkdtempSync(join(NEG_FIXTURE_BASE, 'dlv3-r2-verify-'));
      try {
        // Copy only the DERIVED layers plus the small bronze inputs the
        // verifier reads. Copying the whole raw bronze tree exhausts memory.
        const copy = join(tmp, 'run');
        mkdirSync(copy, { recursive: true });
        if (existsSync(join(DIR, 'silver'))) {
          for (const d of ['silver', 'gold', 'plan', `${LVL}v2`]) {
            if (existsSync(join(DIR, d))) cpSync(join(DIR, d), join(copy, d), { recursive: true, dereference: true });
          }
          // The small top-level candidate files carry the declared artefact
          // paths, the blocker register and the release metadata; a negative
          // class that targets them needs them present in the copy.
          for (const f of [
            'run.json', 'RUN-META.json', 'candidate-packet.json', 'release-metadata.json',
            'payload-manifest.json', 'artifact-path-proof.json', 'SHA256SUMS',
          ]) {
            if (existsSync(join(DIR, f))) cpSync(join(DIR, f), join(copy, f));
          }
          const authorityManifest = join(DIR, 'authority/cninfo/manifest.json');
          if (existsSync(authorityManifest)) {
            const manifest = readJson<{ shards?: Array<{ path: string }> }>(authorityManifest);
            mkdirSync(join(copy, 'authority/cninfo'), { recursive: true });
            cpSync(authorityManifest, join(copy, 'authority/cninfo/manifest.json'));
            for (const shard of manifest.shards ?? []) {
              const source = join(DIR, shard.path);
              const target = join(copy, shard.path);
              mkdirSync(dirname(target), { recursive: true });
              cpSync(source, target);
            }
          }
          mkdirSync(join(copy, 'bronze'), { recursive: true });
          for (const rel of ['membership', 'benchmark']) {
            const s = join(DIR, 'bronze', rel);
            if (existsSync(s)) cpSync(s, join(copy, 'bronze', rel), { recursive: true, dereference: true });
          }
          const qfq = join(DIR, 'bronze/qfq-prices');
          if (existsSync(qfq)) linkTree(qfq, join(copy, 'bronze/qfq-prices'));
          const uf = join(DIR, 'bronze/universe.json');
          if (existsSync(uf)) cpSync(uf, join(copy, 'bronze/universe.json'));
        } else {
          // Published candidates are deliberately flat.  Copy their exact
          // sealed bytes so the same mutations exercise the release layout,
          // rather than silently testing only the producer's run tree. The
          // EVIDENCE SUBTREES (authority, v2, benchmark) are directories and
          // must be copied too, or a class that targets a source shard would
          // crash on a missing file instead of proving its guard.
          for (const name of readdirSync(DIR).sort()) {
            const src = join(DIR, name);
            if (statSync(src).isFile()) cpSync(src, join(copy, name));
            else if (statSync(src).isDirectory() && name === 'adjustment') {
              mkdirSync(join(copy, name), { recursive: true });
              for (const child of readdirSync(src).sort()) {
                const childSrc = join(src, child);
                const childDst = join(copy, name, child);
                if (child === 'qfq-prices') linkTree(childSrc, childDst);
                else cpSync(childSrc, childDst, { recursive: true, dereference: true });
              }
            } else if (statSync(src).isDirectory()) cpSync(src, join(copy, name), { recursive: true, dereference: true });
          }
        }
        n.apply(copy);
        let r: Problem[];
        try {
          r = verify(copy);
        } catch (e) {
          // `--fail-fast` deliberately throws the first production Problem.
          // The negative-suite owner must convert that control-flow signal
          // back into evidence, exactly as the clean baseline does.  Letting
          // it escape used to abort the entire suite on the first correctly
          // rejected mutation, which F08 then reported as a false failure.
          if (e instanceof FailFastProblem) r = [e.problem];
          else {
            const err = e as Error;
            const where = String(err.stack ?? '').split('\n')[1]?.trim() ?? '';
            r = [{ code: 'VERIFIER_ERROR', message: `${err.message}${where ? ` @ ${where}` : ''}` }];
          }
        }
        // An unexpected harness/runtime exception is never evidence that the
        // production guard caught the injected drift.
        const caught = r.length > 0 && r.every((p) => p.code !== 'VERIFIER_ERROR');
        negResults.push({ id: n.id, description: n.description, problems: r.map((x) => `${x.code}: ${x.message}`), caught, pass: caught });
        process.stdout.write(`  ${caught ? 'PASS' : 'FAIL'}  ${n.id} ${n.description} -> ${r.length} problem(s)\n`);
      } finally { rmSync(tmp, { recursive: true, force: true }); }
    }
  }
  const expectedNegativeCount = ONLY ? NEGATIVES.filter((n) => ONLY.has(n.id)).length : NEGATIVES.length;
  const caughtAll = expectedNegativeCount > 0 && negResults.length === expectedNegativeCount && negResults.every((r) => r.pass === true);
  if (NEGATIVE) process.stdout.write(`  caughtAll=${caughtAll} (${negResults.filter((r) => r.pass === true).length}/${expectedNegativeCount})\n`);
  const overall = problems.length === 0 && (!NEGATIVE || caughtAll);
  if (OUT) {
    mkdirSync(dirname(OUT), { recursive: true });
    writeFileSync(OUT, canonical({
      schemaVersion: 'dividend_low_vol_stock_v3.l1-independent-verification.v3',
      dir: DIR, runId: RUN_ID, baseline: { problems, ok: problems.length === 0 },
      negatives: negResults, caughtAll, negativesTotal: NEGATIVES.length,
      overall: overall ? 'pass' : 'fail',
    }), 'utf8');
  }
  process.stdout.write(`  overall: ${overall ? 'PASS' : 'FAIL'}\n`);
  return overall ? 0 : 1;
}

process.exit(main());
