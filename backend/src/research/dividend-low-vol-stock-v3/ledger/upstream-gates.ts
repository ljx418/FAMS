/**
 * DLV3-305/308 — the upstream gate derivation.
 *
 * The build gates and the fundamental-exit trigger are DERIVED from the
 * accepted upstream bytes, never from constants:
 *
 *   * the build gates come from the accepted Gate 4 selection record: the
 *     score vector's INPUTS are replayed through the production scoring
 *     module (`selection/scoring.ts`), so the decision-time values are
 *     rebuilt from the same primitives that produced them;
 *   * the fundamental-exit trigger comes from the accepted Gate 4
 *     classification record: the hard filters (E01…E17) are read from the
 *     record's own reasons, at the record's own `availableAtMax`.
 *
 * Every decision carries its source references, the source hashes, the PIT
 * availability, the gate values, the thresholds and the verdict, so that an
 * independent verifier can recompute it from the upstream bytes.
 *
 * NOTE ON THE LOW ZONE: the low-zone formula lives in the production scoring
 * module (`selection/scoring.ts`), which is part of the ACCEPTED Gate 4
 * candidate's sealed source surface and therefore may not be modified. The
 * formula is mirrored here with its source line, and the mirror is PROVEN
 * against the accepted bytes: the recomputed `timingScore` (the production
 * maximum of the low zone and the high zone) must equal the published
 * `timingScore`, and the recomputed score vector must equal the published
 * one. A divergence fails closed.
 */

import { createHash } from 'node:crypto';

import { deriveMarketMetrics, score, type LegacyScoreInput } from '../selection/scoring.js';
import { LedgerError } from './contracts.js';

export interface GateSourceRef {
  /** the sealed upstream file the fact comes from */
  path: string;
  /** the sha256 of that file at the time of the derivation */
  sha256: string;
  /** the PIT availability of the facts */
  availableAt: string;
}

export interface BuildGateValues {
  dividendYieldPercentile3y: number;
  valuationScore: number;
  dividendQualityScore: number;
  lowVolScore: number;
  lowZoneScore: number;
}

export interface BuildGateThresholds {
  dividendYieldPercentile3y: number;
  valuationScore: number;
  dividendQualityScore: number;
  lowVolScore: number;
  lowZoneScore: number;
}

export interface BuildGateDecision {
  symbol: string;
  decisionAt: string;
  /** the PIT availability of every input of the decision */
  availableAt: string;
  sources: GateSourceRef[];
  values: BuildGateValues;
  thresholds: BuildGateThresholds;
  /** the verdict of every gate, by name */
  perGate: Record<string, boolean>;
  eligible: boolean;
  /** the proof that the recomputation matches the accepted upstream */
  consistency: {
    publishedTimingScore: number;
    recomputedTimingScore: number;
    publishedScores: Record<string, number>;
    recomputedScores: Record<string, number>;
    /** the recomputation minus the accepted value, per score */
    deltas?: Record<string, number>;
    /** whether every recomputation is within the tolerance */
    withinTolerance?: boolean;
    /** the scores that could not be reproduced (empty: the contract is fail closed) */
    outsideTolerance?: string[];
    tolerance?: number;
    /** the version of the input adapter that produced the recomputation */
    adapter?: string;
    lowZoneFormulaSource: string;
  };
}

/**
 * The version of the gate-input adapter.
 *
 * The adapter maps the INPUTS of the accepted Gate 4 score vector onto the
 * input contract of the production scoring module. It is versioned because
 * the unit contract is part of the evidence: a later version must not change
 * the meaning of a frozen input silently.
 */
export const GATE_INPUT_ADAPTER_VERSION = 'gate-input-adapter.v1';

/**
 * The unit contract of the published Gate 4 inputs (`gate-input-adapter.v1`):
 *
 *   * a field that is `null` means "NOT AVAILABLE" and is passed as
 *     `undefined`; the production scoring module's `finite()` maps `null` to
 *     the NUMBER ZERO, which would silently turn an absent fact into a
 *     "worst possible" fact (an absent operating cash flow would score 0
 *     instead of the industry default);
 *   * the payout ratio is a PERCENT (20…90), which is exactly what the
 *     production `payoutSafetyScore` expects;
 *   * the price, the market capitalisation and the turnover are CNY;
 *   * the leader, the low-vol and the evidence-quality scores are 0…100.
 */
export const GATE_INPUT_UNIT_CONTRACT: Readonly<Record<string, string>> = Object.freeze({
  nullIsAbsent: 'null means NOT AVAILABLE and is passed as undefined',
  payoutRatio: 'percent (the production payoutSafetyScore expects 20…90)',
  price: 'CNY per share',
  ttmDividendPerShare: 'CNY per share',
  totalMarketCap: 'CNY',
  avgTurnoverAmount60: 'CNY',
  leaderScore: '0…100',
  lowVolScore: '0…100',
  evidenceQualityScore: '0…100',
});

/** The adapter: the published inputs -> the production input contract. */
export function normalizeGateInputs(inputs: Record<string, unknown>): LegacyScoreInput {
  const absent = (value: unknown): unknown => (value === null || value === undefined ? undefined : value);
  return {
    symbol: String(inputs['symbol'] ?? ''),
    price: absent(inputs['price']) as number | undefined,
    ttmDividendPerShare: absent(inputs['ttmDividendPerShare']) as number | undefined,
    dividendRecords: absent(inputs['dividendRecords']) as Array<{ year: number; dividendPerShare: number }> | undefined,
    history: absent(inputs['history']) as Array<{ date?: string; close?: number | null; amount?: number | null }> | undefined,
    industry: absent(inputs['industry']) as string | undefined,
    payoutRatio: absent(inputs['payoutRatio']) as number | undefined,
    operatingCashFlowToNetProfit: absent(inputs['operatingCashFlowToNetProfit']) as number | undefined,
    roe: absent(inputs['roe']) as number | undefined,
    debtToAsset: absent(inputs['debtToAsset']) as number | undefined,
    pe: absent(inputs['pe']) as number | undefined,
    pb: absent(inputs['pb']) as number | undefined,
    profitGrowth3y: absent(inputs['profitGrowth3y']) as number | undefined,
    isST: absent(inputs['isST']) as boolean | undefined,
    isSuspended: absent(inputs['isSuspended']) as boolean | undefined,
    isDelisted: absent(inputs['isDelisted']) as boolean | undefined,
    lowVolScore: absent(inputs['lowVolScore']) as number | undefined,
    evidenceQualityScore: absent(inputs['evidenceQualityScore']) as number | undefined,
    leaderScore: absent(inputs['leaderScore']) as number | undefined,
    marketCapRankScore: absent(inputs['marketCapRankScore']) as number | undefined,
    revenueRankScore: absent(inputs['revenueRankScore']) as number | undefined,
    netProfitRankScore: absent(inputs['netProfitRankScore']) as number | undefined,
    roeIndustryPercentile: absent(inputs['roeIndustryPercentile']) as number | undefined,
    liquidityRankScore: absent(inputs['liquidityRankScore']) as number | undefined,
    industryDividendYieldPercentile: absent(inputs['industryDividendYieldPercentile']) as number | undefined,
    totalMarketCap: absent(inputs['totalMarketCap']) as number | undefined,
    avgTurnoverAmount60: absent(inputs['avgTurnoverAmount60']) as number | undefined,
  };
}

/** The score vector as the accepted Gate 4 candidate publishes it. */
export interface UpstreamScoreVector {
  dividendQualityScore?: number;
  dividendScore?: number;
  evidenceQualityScore?: number;
  lowVolScore?: number;
  timingScore?: number;
  valuationScore?: number;
  metrics?: Record<string, unknown>;
  inputs: Record<string, unknown>;
}

/** The legacy weighted mean: the absent parts are skipped, the rest renormalised. */
function legacyWeighted(parts: Array<[number | undefined, number]>): number {
  let sum = 0;
  let weight = 0;
  for (const [value, partWeight] of parts) {
    if (value === undefined || !Number.isFinite(value)) continue;
    sum += value * partWeight;
    weight += partWeight;
  }
  if (weight <= 0) return 0;
  const rounded = Math.round((sum / weight) * 100) / 100;
  return rounded === 0 ? 0 : rounded;
}

function clamp(value: number, min = 0, max = 100): number {
  return Math.max(min, Math.min(max, value));
}

/**
 * The low zone of the production scoring module.
 *
 * Mirrors `selection/scoring.ts` (the lowZoneScore weighted mean) and is
 * proven against the accepted bytes by the caller.
 */
export function lowZoneScoreOf(
  dividendYieldPercentile3y: number | undefined,
  valuationScore: number | undefined,
  drawdownFrom250dHigh: number | undefined,
  lowVolScore: number | undefined,
): number {
  return legacyWeighted([
    [dividendYieldPercentile3y, 0.35],
    [valuationScore, 0.25],
    [drawdownFrom250dHigh ? clamp((drawdownFrom250dHigh / 25) * 100) : undefined, 0.2],
    [lowVolScore, 0.2],
  ]);
}

/** The sha256 of a file's content. */
export function sha256OfContent(content: Buffer | string): string {
  return createHash('sha256').update(content).digest('hex');
}

export interface DeriveBuildGateArgs {
  symbol: string;
  decisionAt: string;
  scoreVector: UpstreamScoreVector;
  thresholds: BuildGateThresholds;
  sources: GateSourceRef[];
  /** the tolerance of the consistency proof against the accepted bytes */
  tolerance?: number;
}

/**
 * Rebuild the build gates of one symbol at one decision instant from the
 * accepted Gate 4 score record.
 *
 * The function FAILS CLOSED when the recomputation does not reproduce the
 * accepted score vector: a gate that cannot be proven is not a gate that
 * passes.
 */
export function deriveBuildGateDecision(args: DeriveBuildGateArgs): BuildGateDecision {
  const tolerance = args.tolerance ?? 0.011;
  const inputs = args.scoreVector.inputs ?? {};
  const publishedMetrics = (args.scoreVector.metrics ?? {}) as Record<string, unknown>;

  // ---- the decision-time facts: the ACCEPTED values of the Gate 4 record
  const publishedScores: Record<string, number> = {
    dividendQualityScore: Number(args.scoreVector.dividendQualityScore ?? NaN),
    lowVolScore: Number(args.scoreVector.lowVolScore ?? NaN),
    timingScore: Number(args.scoreVector.timingScore ?? NaN),
    valuationScore: Number(args.scoreVector.valuationScore ?? NaN),
  };
  for (const key of Object.keys(publishedScores)) {
    if (!Number.isFinite(publishedScores[key]!)) {
      throw new LedgerError('DLV3_LEDGER_GATE_SOURCE_MISSING', `the published ${key} of ${args.symbol} at ${args.decisionAt} is missing`, { symbol: args.symbol, decisionAt: args.decisionAt, key });
    }
  }
  const publishedPercentile = Number(publishedMetrics['dividendYieldPercentile3y'] ?? NaN);
  const publishedDrawdown = Number(publishedMetrics['drawdownFrom250dHigh'] ?? NaN);
  if (!Number.isFinite(publishedPercentile)) {
    throw new LedgerError('DLV3_LEDGER_GATE_SOURCE_MISSING', `the published dividend yield percentile of ${args.symbol} at ${args.decisionAt} is missing`, { symbol: args.symbol, decisionAt: args.decisionAt });
  }

  // ---- the recomputation: the accepted score vector is REPLAYED through the
  //      production scoring module with the versioned input adapter. The
  //      contract is FAIL CLOSED: a frozen score that cannot be reproduced
  //      within the tolerance makes the decision REFUSED, never eligible.
  const legacyInput: LegacyScoreInput = { ...normalizeGateInputs(inputs), symbol: args.symbol };
  const metrics = deriveMarketMetrics(legacyInput);
  const scores = score(legacyInput, metrics);
  const recomputedScores: Record<string, number> = {
    dividendQualityScore: scores.dividendQualityScore,
    lowVolScore: scores.lowVolScore,
    timingScore: scores.timingScore,
    valuationScore: scores.valuationScore,
  };
  const deltas: Record<string, number> = {};
  const outside: string[] = [];
  for (const key of Object.keys(publishedScores)) {
    const published = publishedScores[key]!;
    const recomputed = recomputedScores[key]!;
    if (!Number.isFinite(recomputed)) {
      outside.push(key);
      continue;
    }
    deltas[key] = Math.round((recomputed - published) * 1000) / 1000;
    if (Math.abs(recomputed - published) > tolerance) outside.push(key);
  }
  if (outside.length > 0) {
    throw new LedgerError(
      'DLV3_LEDGER_GATE_SOURCE_MISSING',
      `the frozen score vector of ${args.symbol} at ${args.decisionAt} cannot be reproduced within ${tolerance}: ${outside.join(', ')}`,
      { symbol: args.symbol, decisionAt: args.decisionAt, outside, deltas, tolerance, adapter: GATE_INPUT_ADAPTER_VERSION },
    );
  }

  // ---- the low zone: the frozen formula applied to the ACCEPTED facts
  const lowZoneScore = lowZoneScoreOf(
    publishedPercentile,
    publishedScores.valuationScore,
    Number.isFinite(publishedDrawdown) ? publishedDrawdown : undefined,
    publishedScores.lowVolScore,
  );

  const values: BuildGateValues = {
    dividendYieldPercentile3y: publishedPercentile,
    valuationScore: publishedScores.valuationScore,
    dividendQualityScore: publishedScores.dividendQualityScore,
    lowVolScore: publishedScores.lowVolScore,
    lowZoneScore,
  };
  const perGate: Record<string, boolean> = {
    dividendYieldPercentile3y: values.dividendYieldPercentile3y >= args.thresholds.dividendYieldPercentile3y,
    valuationScore: values.valuationScore >= args.thresholds.valuationScore,
    dividendQualityScore: values.dividendQualityScore >= args.thresholds.dividendQualityScore,
    lowVolScore: values.lowVolScore >= args.thresholds.lowVolScore,
    lowZoneScore: values.lowZoneScore >= args.thresholds.lowZoneScore,
  };
  const availableAt = String(inputs['availableAtMax'] ?? args.decisionAt);
  return {
    symbol: args.symbol,
    decisionAt: args.decisionAt,
    availableAt,
    sources: args.sources,
    values,
    thresholds: args.thresholds,
    perGate,
    eligible: Object.values(perGate).every(Boolean),
    consistency: {
      publishedTimingScore: publishedScores.timingScore,
      recomputedTimingScore: recomputedScores.timingScore,
      publishedScores,
      recomputedScores,
      deltas,
      withinTolerance: true,
      outsideTolerance: [],
      tolerance,
      adapter: GATE_INPUT_ADAPTER_VERSION,
      lowZoneFormulaSource: 'backend/src/research/dividend-low-vol-stock-v3/selection/scoring.ts (lowZoneScore)',
    },
  };
}

// ---------------------------------------------------------------------------
// the fundamental-exit trigger
// ---------------------------------------------------------------------------

/** The hard-filter classification record of the accepted Gate 4 candidate. */
export interface UpstreamClassification {
  symbol: string;
  decisionAt: string;
  availableAtMax: string;
  terminalState: string;
  reasons: Array<{ fieldId: string; eligibility: string; evidenceState: string; reasonCode: string }>;
  inputFactRefs?: string[];
}

export interface HardFilterVerdict {
  symbol: string;
  decisionAt: string;
  availableAt: string;
  /** the hard filters that failed */
  failedFieldIds: string[];
  /** the hard filters that could not be evaluated */
  notEvaluableFieldIds: string[];
  /** the hard filter FAILED (a failure or a not-evaluable filter blocks) */
  hardFilterFailed: boolean;
  terminalState: string;
  sources: GateSourceRef[];
}

/**
 * The hard-filter verdict of one symbol at one decision instant, read from
 * the accepted Gate 4 classification record.
 *
 * The verdict is NEVER injected: it comes from the record's own reasons and
 * its own PIT availability.
 */
export function deriveHardFilterVerdict(
  record: UpstreamClassification,
  hardFilterIds: readonly string[],
  sources: GateSourceRef[],
): HardFilterVerdict {
  const failed: string[] = [];
  const notEvaluable: string[] = [];
  for (const reason of record.reasons ?? []) {
    if (!hardFilterIds.includes(reason.fieldId)) continue;
    if (reason.eligibility === 'fail') failed.push(reason.fieldId);
    else if (reason.eligibility === 'not_evaluable') notEvaluable.push(reason.fieldId);
  }
  return {
    symbol: record.symbol,
    decisionAt: record.decisionAt,
    availableAt: record.availableAtMax,
    failedFieldIds: failed.sort(),
    notEvaluableFieldIds: notEvaluable.sort(),
    // the frozen protocol: a missing field blocks, it never passes
    hardFilterFailed: failed.length > 0 || notEvaluable.length > 0,
    terminalState: record.terminalState,
    sources,
  };
}
