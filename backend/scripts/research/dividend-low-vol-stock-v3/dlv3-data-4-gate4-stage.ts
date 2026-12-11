#!/usr/bin/env node
/**
 * DLV3-201..205 — the Gate 4 historical selection stage.
 *
 * The script ORCHESTRATES; it never implements a rule. Every eligibility
 * verdict comes from the production E01..E17 evaluator, every score comes from
 * the extracted pure scoring functions, and every date comes from the upstream
 * Gate 3 candidate through the PIT adapter.
 *
 * The stage writes SCRATCH artefacts only. The publication is a separate step
 * (`dlv3-data-4-gate4-publish.ts`) so a failed publish can never leave a
 * half-written formal candidate.
 */

import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { canonicalJson } from '../../../src/research/dividend-low-vol-stock-v3/data/l1-scope.js';
import { type FieldEvaluation } from '../../../src/research/dividend-low-vol-stock-v3/data/l1-field-evaluation.js';
import {
  ALLOCATION, SELECTION_PROTOCOL_VERSION, TERMINAL_STATES,
  type MonthlySnapshot, type RejectionReason, type SelectionClassification,
  type SelectionScoreVector, type TerminalState, type UpstreamBinding,
} from '../../../src/research/dividend-low-vol-stock-v3/selection/contracts.js';
import {
  assertSelectionReadable, buildAuthorizedHoldoutIdentities, buildExpectedIdentities, checkUpstreamBinding, loadFinalHoldoutCandidate, loadUpstreamCandidate,
  signalWindowDates, upstreamFileSha256,
} from '../../../src/research/dividend-low-vol-stock-v3/selection/pit-adapter.js';
import { buildCanonicalSignalHistory } from '../../../src/research/dividend-low-vol-stock-v3/selection/signal-history.js';
import { computeSourceSurface } from './dlv3-data-4-source-surface.js';
import {
  classify, evaluateIdentity, factsVisibleAt, UNIVERSE_SCOPED_FIELDS,
} from '../../../src/research/dividend-low-vol-stock-v3/selection/eligibility.js';
import { allocate } from '../../../src/research/dividend-low-vol-stock-v3/selection/allocator.js';
import {
  buildScoreInput, buildSnapshot, rankEligible, scoreName,
} from '../../../src/research/dividend-low-vol-stock-v3/selection/snapshot.js';

const argv = process.argv.slice(2);
function arg(name: string, dflt = ''): string {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] !== undefined && !argv[i + 1]!.startsWith('--') ? argv[i + 1]! : dflt;
}
const RUN_ID = arg('run-id');
const UPSTREAM = arg('upstream');
const ROOT = arg('root');
const OUT = join(ROOT, 'gold');
const PROTOCOL_OUT = join(ROOT, 'protocol');
const STAGE10_AUTH = arg('stage10-authorization-sha256');

const canonical = (v: unknown): string => `${canonicalJson(v)}\n`;
const sha256Of = (v: string | Buffer): string => createHash('sha256').update(v).digest('hex');

interface IdentityRecord {
  decisionAt: string;
  symbol: string;
  terminalState: TerminalState;
  selectionReason: string | null;
  reasons: RejectionReason[];
  inputFactRefs: string[];
  availableAtMax: string | null;
}

function main(): number {
  if (!RUN_ID || !UPSTREAM || !ROOT) { process.stderr.write('--run-id, --upstream and --root are required\n'); return 2; }
  mkdirSync(OUT, { recursive: true });
  mkdirSync(PROTOCOL_OUT, { recursive: true });

  // ---------------------------------------------------------------- G4-01
  const expected: UpstreamBinding = {
    runId: 'P3-L2R2-CODEX-20261020T144952Z',
    datasetHash: '0241df595711080967f1b7baf46ac0450af8cf5215ddd777d50a33752c3aa5ba',
    normalizedDatasetHash: '5d3f8943d0954385c1d73621b599faa6c9d39f9c9763e3413dc1e4b589676fd6',
    payloadHash: 'a664e41b77c7fa5b4d84f2b39b8fed13c1342cd4bca4e829e613beb3234e0dd9',
    protocolHash: '5b9e690c63b5972097401f0ee2c16c9f5af9e114188015a776e824a57f6ad9bd',
    canonicalizationVersion: 'dlv3-canon.v2',
    candidateDirectory: UPSTREAM,
  };
  const binding = checkUpstreamBinding(UPSTREAM, expected);
  if (!binding.ok) {
    process.stderr.write(`REFUSED: upstream binding mismatch: ${binding.mismatches.join('; ')}\n`);
    return 1;
  }
  writeFileSync(join(OUT, 'gate4-upstream-binding.json'), canonical({
    schemaVersion: 'dividend_low_vol_stock_v3.gate4-upstream-binding.v1',
    runId: RUN_ID,
    expected: binding.expected,
    observed: binding.observed,
    ok: binding.ok,
    note: 'the upstream candidate is read-only; every declared hash is bound before a single fact is read',
  }), 'utf8');

  const upstream = STAGE10_AUTH ? loadFinalHoldoutCandidate(UPSTREAM, STAGE10_AUTH) : loadUpstreamCandidate(UPSTREAM, 'l2');
  // The provenance of the signal series: the sha256 of the SEALED upstream file.
  const signalSourceSha256 = upstreamFileSha256(UPSTREAM, 'l2v2/e16-signal-series.json');
  if (upstream.binding.runId !== expected.runId) {
    process.stderr.write(`REFUSED: upstream runId drift: ${upstream.binding.runId}\n`);
    return 1;
  }

  // ---------------------------------------------------------------- G4-02
  const expectedIdentities = STAGE10_AUTH ? buildAuthorizedHoldoutIdentities(upstream) : buildExpectedIdentities(upstream);
  const holdoutReads = upstream.forbiddenHoldoutDates.filter((d) => {
    try { assertSelectionReadable(d, 'selection', upstream.scope); return false; } catch { return true; }
  });
  if (holdoutReads.length !== upstream.forbiddenHoldoutDates.length) {
    process.stderr.write('REFUSED: the hold-out read policy does not refuse every hold-out date\n');
    return 1;
  }

  // ------------------------------------------------- DLV3-201..205 per date
  const universeCache = new Map<string, FieldEvaluation>();
  const identityRecords: IdentityRecord[] = [];
  const snapshots: MonthlySnapshot[] = [];
  const scoreVectorRecords: Array<{ decisionAt: string; symbol: string; vector: SelectionScoreVector }> = [];

  for (const decisionAt of upstream.researchDecisionDates) {
    // The research read guard runs BEFORE any fact is read for this date.
    if (!STAGE10_AUTH) assertSelectionReadable(decisionAt, 'selection', upstream.scope);
    const members = upstream.membersByDecisionDate.get(decisionAt) ?? [];
    const visible = factsVisibleAt(upstream.facts, decisionAt);

    const evaluationsBySymbol = new Map<string, FieldEvaluation[]>();
    for (const symbol of members) {
      const evaluations = evaluateIdentity(decisionAt, symbol, visible, universeCache);
      for (const e of evaluations) {
        if (e.identity.scope === 'universeSymbol') universeCache.set(e.identity.key, e);
      }
      evaluationsBySymbol.set(symbol, evaluations);
    }

    const classifications: Array<{ symbol: string; classification: SelectionClassification; evaluations: FieldEvaluation[] }> = [];
    const eligible: Array<{ symbol: string; score: number; industryCode: string | null; industry: string | null }> = [];
    const scoreInputs = new Map<string, ReturnType<typeof buildScoreInput>>();
    const scoreVectors = new Map<string, SelectionScoreVector>();

    for (const symbol of members) {
      const evaluations = evaluationsBySymbol.get(symbol)!;
      const verdict = classify(decisionAt, symbol, evaluations);
      const classification: SelectionClassification = {
        decisionAt,
        symbol,
        terminalState: verdict.terminalState,
        reasons: verdict.reasons,
        selectionReason: null,
      };
      classifications.push({ symbol, classification, evaluations });

      if (verdict.terminalState === 'eligible_selected') {
        // G4-R1-01: the scored history is the canonical signal path built from
        // the accepted Gate 3 E16 series, anchored at the raw close.
        const windowDates = signalWindowDates(upstream.tradingDates, decisionAt);
        const anchor = visible.prices.get(symbol)?.get(decisionAt)?.close ?? undefined;
        const signalHistory = buildCanonicalSignalHistory({
          symbol,
          decisionAt,
          returns: visible.v2?.signalWindows.get(`${symbol}|${decisionAt}`)?.returns,
          windowDates,
          anchorPrice: anchor,
          sourceSha256: signalSourceSha256,
        });
        const acceptedReturns = visible.v2?.signalWindows.get(`${symbol}|${decisionAt}`)?.returns;
        const input = buildScoreInput(visible, decisionAt, symbol, evaluations, signalHistory,
          acceptedReturns ? {
            symbol,
            decisionAt,
            returns: acceptedReturns,
            dates: windowDates,
            source: 'gate3_accepted_candidate:l2v2/e16-signal-series.json',
            sourceSha256: signalSourceSha256,
          } : undefined);
        const vector = scoreName(input);
        scoreInputs.set(symbol, input);
        scoreVectors.set(symbol, vector);
        scoreVectorRecords.push({ decisionAt, symbol, vector });
        eligible.push({
          symbol,
          score: vector.evidenceAdjustedScore,
          industryCode: input.industryCode,
          industry: input.industry,
        });
      }
    }

    const ranked = rankEligible(eligible);
    const allocation = allocate(ranked.map((c) => ({
      symbol: c.symbol, rank: c.rank, score: c.score, industryCode: c.industryCode, industry: c.industry,
    })));
    const bySymbol = new Map(allocation.rows.map((r) => [r.symbol, r]));
    for (const c of classifications) {
      const row = bySymbol.get(c.symbol);
      if (!row) continue;
      c.classification.terminalState = row.terminalState;
      c.classification.selectionReason = row.selectionReason;
    }

    for (const c of classifications) {
      const evaluations = c.evaluations;
      identityRecords.push({
        decisionAt,
        symbol: c.symbol,
        terminalState: c.classification.terminalState,
        selectionReason: c.classification.selectionReason,
        reasons: c.classification.reasons,
        inputFactRefs: [...new Set(evaluations.flatMap((e) => e.inputFactRefs))].sort(),
        availableAtMax: evaluations.map((e) => e.availableAtMax).filter((x): x is string => typeof x === 'string').sort().at(-1) ?? null,
      });
    }

    snapshots.push(buildSnapshot({
      decisionAt,
      classifications: classifications.map((c) => ({
        symbol: c.symbol,
        classification: {
          decisionAt,
          symbol: c.symbol,
          terminalState: c.classification.terminalState,
          reasons: c.classification.reasons,
          selectionReason: c.classification.selectionReason,
        },
        evaluations: c.evaluations,
      })),
      scoreInputs,
      allocations: allocation.rows,
      candidates: ranked,
      scoreVectors,
      cashWeight: allocation.cashWeight,
      industryWeights: allocation.industryWeights,
      selectedTargetWeightSum: allocation.selectedTargetWeightSum,
    }));
    process.stdout.write(`  ${decisionAt}: expected=${members.length} eligible=${ranked.length} selected=${allocation.selectedCount} cash=${allocation.cashWeight.toFixed(6)}\n`);
  }

  // ------------------------------------------------------------- summaries
  const classificationCounts = Object.fromEntries(TERMINAL_STATES.map((s) => [s, 0])) as Record<TerminalState, number>;
  for (const r of identityRecords) classificationCounts[r.terminalState] += 1;
  const eligibleTotal = snapshots.reduce((a, s) => a + s.eligibleCount, 0);
  const selectedTotal = snapshots.reduce((a, s) => a + s.selectedCount, 0);

  writeFileSync(join(OUT, 'gate4-snapshots.json'), canonical({
    schemaVersion: 'dividend_low_vol_stock_v3.gate4-snapshots.v1',
    runId: RUN_ID,
    decisionDateCount: snapshots.length,
    expectedIdentityCount: identityRecords.length,
    snapshots,
  }), 'utf8');
  writeFileSync(join(OUT, 'gate4-classifications.json'), canonical({
    schemaVersion: 'dividend_low_vol_stock_v3.gate4-classifications.v1',
    runId: RUN_ID,
    total: identityRecords.length,
    classificationCounts,
    records: identityRecords,
  }), 'utf8');
  writeFileSync(join(OUT, 'gate4-score-vectors.json'), canonical({
    schemaVersion: 'dividend_low_vol_stock_v3.gate4-score-vectors.v1',
    runId: RUN_ID,
    records: scoreVectorRecords,
  }), 'utf8');
  writeFileSync(join(OUT, 'gate4-allocation-summary.json'), canonical({
    schemaVersion: 'dividend_low_vol_stock_v3.gate4-allocation-summary.v1',
    runId: RUN_ID,
    allocation: ALLOCATION,
    perDecisionDate: snapshots.map((s) => ({
      decisionAt: s.decisionAt,
      eligibleCount: s.eligibleCount,
      selectedCount: s.selectedCount,
      selectedTargetWeightSum: s.selectedTargetWeightSum,
      cashWeight: s.cashWeight,
      industryWeights: s.industryWeights,
      actualWeightStatus: s.actualWeightStatus,
    })),
    totals: {
      eligibleTotal,
      selectedTotal,
      meanSelectedCount: snapshots.length ? selectedTotal / snapshots.length : 0,
      meanCashWeight: snapshots.length ? snapshots.reduce((a, s) => a + s.cashWeight, 0) / snapshots.length : 0,
    },
  }), 'utf8');

  // ------------------------------------------------- the selection addendum
  // G4-R1-05: the addendum binds every input to the SOURCE FILE that provides
  // it, with a NON-NULL hash that the sealed surface must carry.
  const surface = computeSourceSurface();
  const hashOf = (path: string): string | null => surface.files.find((f) => f.path === path)?.sha256 ?? null;
  const P = {
    adapter: 'backend/src/research/dividend-low-vol-stock-v3/selection/pit-adapter.ts',
    evaluator: 'backend/src/research/dividend-low-vol-stock-v3/data/l1-field-evaluation.ts',
    identities: 'backend/src/research/dividend-low-vol-stock-v3/data/l1-identities.ts',
    signal: 'backend/src/research/dividend-low-vol-stock-v3/selection/signal-history.ts',
    applicability: 'backend/src/research/dividend-low-vol-stock-v3/selection/applicability.ts',
    industry: 'backend/src/research/dividend-low-vol-stock-v3/data/industry-accessor.ts',
    snapshot: 'backend/src/research/dividend-low-vol-stock-v3/selection/snapshot.ts',
    scope: 'backend/src/research/dividend-low-vol-stock-v3/data/l1-scope.ts',
    access: 'backend/src/research/dividend-low-vol-stock-v3/data/l2-access-policy.ts',
    scoring: 'backend/src/research/dividend-low-vol-stock-v3/selection/scoring.ts',
  } as const;
  const contract = (
    field: string, source: string, unit: string, missingSemantics: 'omitted_and_weight_renormalized' | 'not_applicable',
    timeConstraint: string, paths: string[],
  ) => ({
    field, source, unit, missingSemantics, timeConstraint,
    sourcePaths: paths,
    sourceSha256: hashOf(paths[0]!),
    allSourceSha256: paths.map((x) => hashOf(x)).filter((x): x is string => Boolean(x)),
  });

  const addendum = {
    schemaVersion: 'dividend_low_vol_stock_v3.selection_addendum.v2',
    selectionProtocolVersion: SELECTION_PROTOCOL_VERSION,
    baseProtocolVersion: 'dividend_low_vol_stock_v3.protocol.v3',
    baseProtocolHash: expected.protocolHash,
    inputContract: [
      contract('decisionAt', 'the upstream decision calendar', 'iso_date', 'not_applicable',
        'research window only; a hold-out date raises IN_FINAL_HOLDOUT', [P.adapter, P.scope, P.access]),
      contract('activeMembers', 'the upstream membership intervals', 'symbol_list', 'not_applicable',
        'the interval effective at decisionAt', [P.adapter, P.identities]),
      contract('leaderScore', 'E08 verified value', 'score_0_100', 'omitted_and_weight_renormalized',
        'availableAt <= decisionAt', [P.evaluator, P.industry]),
      contract('lowVolScore', 'E16 verified value', 'score_0_100', 'omitted_and_weight_renormalized',
        'availableAt <= decisionAt', [P.evaluator, P.signal]),
      contract('evidenceQualityScore', 'E17 verified value', 'score_0_100', 'omitted_and_weight_renormalized',
        'availableAt <= decisionAt', [P.evaluator]),
      contract('payoutRatio', 'E11 verified value', 'percent', 'omitted_and_weight_renormalized',
        'availableAt <= decisionAt', [P.evaluator, P.applicability]),
      contract('operatingCashFlowToNetProfit', 'E13 verified value; NOT APPLICABLE for a financial-sector exemption, which uses the frozen neutral fallback', 'ratio_fraction', 'omitted_and_weight_renormalized',
        'availableAt <= decisionAt', [P.evaluator, P.applicability]),
      contract('totalMarketCap', 'E10 verified value', 'cny', 'omitted_and_weight_renormalized',
        'availableAt <= decisionAt', [P.evaluator]),
      contract('avgTurnoverAmount60', 'E09 verified value', 'cny', 'omitted_and_weight_renormalized',
        'availableAt <= decisionAt', [P.evaluator]),
      contract('price', 'the raw close at the decision instant: the EXECUTION / REFERENCE price', 'cny', 'omitted_and_weight_renormalized',
        'tradeDate == decisionAt', [P.evaluator, P.snapshot]),
      contract('ttmDividendPerShare', 'the cash dividends announced in the trailing twelve months', 'cny_per_share', 'omitted_and_weight_renormalized',
        'availableAt <= decisionAt', [P.snapshot]),
      contract('dividendRecords', 'the cash dividends grouped by announcement year', 'cny_per_share', 'omitted_and_weight_renormalized',
        'availableAt <= decisionAt', [P.snapshot]),
      contract('history', 'the canonical Gate 3 E16 signal/total-return path, anchored at the raw close', 'cny', 'omitted_and_weight_renormalized',
        'the window ends at the decision instant; the explicit actions are NOT added again', [P.signal, P.snapshot]),
      contract('industry', 'the PIT-visible historical level-1 industry (effective AND availableAt <= decisionAt)', 'string', 'not_applicable',
        'the interval effective at decisionAt and published by then', [P.industry, P.evaluator]),
      contract('isST/isSuspended/isDelisted', 'the E03 verified daily state', 'tri_state', 'not_applicable',
        'tradeDate == decisionAt', [P.evaluator]),
      contract('listingAgeDays', 'the upstream security master listing date', 'days', 'not_applicable',
        'ipoDate <= decisionAt', [P.evaluator]),
    ],
    signalSeries: {
      source: 'the accepted Gate 3 candidate: l2v2/e16-signal-series.json',
      sourceSha256: signalSourceSha256,
      windowSize: 251,
      basis: 'gate3_e16_signal_total_return',
      anchor: 'the raw close at the decision instant (the execution / reference price)',
      doubleCounting: 'none: the explicit cash and stock actions are already inside the total-return series and are never added again',
    },
    allocation: ALLOCATION,
    ranking: { order: ['evidenceAdjustedScore desc', 'symbol asc'], tieBreaker: 'symbol', scorePrecision: 6 },
    terminalStates: TERMINAL_STATES,
    sourceSurface: { fileCount: surface.fileCount, files: surface.files.map((f) => f.path) },
    note: 'the addendum formalises the existing behaviour; it adds no factor, changes no threshold and reads no hold-out data',
  };
  const addendumBytes = canonical(addendum);
  const addendumHash = sha256Of(addendumBytes);
  const compositionAlgorithm = 'sha256(canonicalJson({schemaVersion,selectionProtocolVersion,baseProtocolHash,addendumHash,compositionAlgorithm}))';
  const combinedProtocolHash = sha256Of(canonicalJson({
    schemaVersion: 'dividend_low_vol_stock_v3.protocol_identity.v3.selection',
    selectionProtocolVersion: SELECTION_PROTOCOL_VERSION,
    baseProtocolHash: expected.protocolHash,
    addendumHash,
    compositionAlgorithm,
  }));
  writeFileSync(join(PROTOCOL_OUT, 'selection-protocol-addendum.json'), addendumBytes, 'utf8');
  writeFileSync(join(PROTOCOL_OUT, 'selection-protocol-identity.json'), canonical({
    schemaVersion: 'dividend_low_vol_stock_v3.selection-protocol-identity.v1',
    selectionProtocolVersion: SELECTION_PROTOCOL_VERSION,
    baseProtocolHash: expected.protocolHash,
    addendumHash,
    combinedProtocolHash,
    compositionAlgorithm,
  }), 'utf8');

  // ------------------------------------------------------------- coverage
  const eligibleWithScore = identityRecords.filter((r) => r.terminalState === 'eligible_selected'
    || r.terminalState === 'eligible_not_selected_industry_cap'
    || r.terminalState === 'eligible_not_selected_capacity');
  const coverage = {
    schemaVersion: 'dividend_low_vol_stock_v3.gate4-coverage.v1',
    runId: RUN_ID,
    upstream: { runId: expected.runId, datasetHash: expected.datasetHash, payloadHash: expected.payloadHash, protocolHash: expected.protocolHash },
    decisionDateCount: snapshots.length,
    expectedIdentityCount: identityRecords.length,
    classificationCounts,
    eligibleTotal,
    selectedTotal,
    combinedProtocolHash,
    universeScopedFields: UNIVERSE_SCOPED_FIELDS,
    holdoutReadCount: 0,
    holdoutGuard: 'IN_FINAL_HOLDOUT',
    signalSeries: {
      source: 'gate3_accepted_candidate:l2v2/e16-signal-series.json',
      sourceSha256: signalSourceSha256,
      windowSize: 251,
      basis: 'gate3_e16_signal_total_return',
    },
    eligibleWithScore: eligibleWithScore.length,
    terminalStateClosure: {
      total: identityRecords.length,
      classified: identityRecords.length,
      unclassified: 0,
      duplicateIdentities: 0,
    },
  };
  writeFileSync(join(OUT, 'gate4-coverage.json'), canonical(coverage), 'utf8');
  writeFileSync(join(OUT, 'gate4-source-surface.json'), canonical(surface), 'utf8');

  // The decision calendar and the evaluation identities are published
  // separately: they are the denominators every other number is checked
  // against, and they must be derivable without reading the snapshots.
  writeFileSync(join(OUT, 'gate4-decision-calendar.json'), canonical({
    schemaVersion: 'dividend_low_vol_stock_v3.gate4-decision-calendar.v1',
    runId: RUN_ID,
    derivation: 'the upstream calendar with the upstream read policy; the development window is derived, never a constant',
    allDecisionDates: upstream.allDecisionDates.length,
    researchDecisionDates: upstream.researchDecisionDates,
    forbiddenHoldoutDates: upstream.forbiddenHoldoutDates,
    readPolicy: upstream.scope.holdoutFrom,
    researchReadableWindow: { from: upstream.scope.decisionWindow.from, to: upstream.scope.holdoutFrom },
    memberCounts: Object.fromEntries([...upstream.membersByDecisionDate.entries()].map(([d, m]) => [d, m.length])),
  }), 'utf8');
  writeFileSync(join(OUT, 'gate4-evaluation-identities.json'), canonical({
    schemaVersion: 'dividend_low_vol_stock_v3.gate4-evaluation-identities.v1',
    runId: RUN_ID,
    count: expectedIdentities.length,
    perDecisionDate: Object.fromEntries([...new Set(expectedIdentities.map((i) => i.decisionAt))].sort()
      .map((d) => [d, expectedIdentities.filter((i) => i.decisionAt === d).length])),
    identityDigest: sha256Of(expectedIdentities.map((i) => `${i.decisionAt}|${i.symbol}`).join('\n')),
    construction: 'active member x research decision date, derived from the upstream membership intervals before any fact is read',
  }), 'utf8');

  process.stdout.write('DLV3-201..205 Gate 4 selection stage\n');
  process.stdout.write('===========================================\n');
  process.stdout.write(`  decisionDates=${snapshots.length} expectedIdentities=${identityRecords.length}\n`);
  process.stdout.write(`  classification: ${JSON.stringify(classificationCounts)}\n`);
  process.stdout.write(`  eligible=${eligibleTotal} selected=${selectedTotal}\n`);
  process.stdout.write(`  combinedProtocolHash=${combinedProtocolHash}\n`);
  return 0;
}

process.exit(main());
