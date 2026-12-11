/**
 * DLV3-205 — the monthly snapshot.
 *
 * One snapshot per development decision date: the eligible set, the ranking,
 * the allocation, the cash, the classification counts and the explanation
 * trail of every expected identity.
 *
 * The snapshot is deterministic: the same upstream bytes always produce the
 * same snapshot, byte for byte.
 */

import type { FieldEvaluation, FieldFacts } from '../data/l1-field-evaluation.js';
import type {
  AllocationRow, MonthlySnapshot, RankedCandidate, SelectionClassification,
  SelectionScoreInput, SelectionScoreVector, TerminalState,
} from './contracts.js';
import { TERMINAL_STATES } from './contracts.js';
import { deriveMarketMetrics, score } from './scoring.js';
import { publishedScore, rankCandidates } from './ranking.js';
import { resolvePITIndustry, type PITIndustryDecision } from '../data/industry-accessor.js';
import {
  assertCanonicalSignalHistory, buildCanonicalSignalHistory, toScoreHistory,
  type CanonicalSignalHistory, type SignalHistoryExpectation,
} from './signal-history.js';
import { assertScoreInputApplicability, resolveApplicability } from './applicability.js';

export interface SnapshotInput {
  decisionAt: string;
  /** every expected identity of this date, with its classification */
  classifications: Array<{ symbol: string; classification: SelectionClassification; evaluations: FieldEvaluation[] }>;
  /** the score inputs of the eligible names */
  scoreInputs: Map<string, SelectionScoreInput>;
  /** the allocation rows of this date (decisionAt filled in by the caller) */
  allocations: AllocationRow[];
  /** the ranked candidates of this date */
  candidates: RankedCandidate[];
  /** the score vectors of the eligible names */
  scoreVectors: Map<string, SelectionScoreVector>;
  /** the cash weight */
  cashWeight: number;
  /** the industry weights */
  industryWeights: Record<string, number>;
  selectedTargetWeightSum: number;
}

/**
 * G4-R1-06 — the historical level-1 industry of a symbol at a decision instant.
 *
 * This is the SHARED accessor: the same effective-date AND availability rule
 * the evaluator's E08 peer set uses. An interval published after the decision
 * instant is not visible, and an ambiguous interval set resolves to nothing.
 */
export function industryAt(
  facts: FieldFacts,
  symbol: string,
  decisionAt: string,
): PITIndustryDecision | null {
  const intervals = facts.v2?.industryIntervals.get(symbol) ?? [];
  return resolvePITIndustry(intervals, symbol, decisionAt);
}

/** The trailing twelve months of cash dividends per share, visible at the decision instant. */
export function ttmDividendPerShareAt(facts: FieldFacts, symbol: string, decisionAt: string): number | undefined {
  const from = new Date(Date.parse(`${decisionAt}T00:00:00Z`) - 365 * 86_400_000).toISOString().slice(0, 10);
  const acts = (facts.actions.get(symbol) ?? []).filter((a) => a.availableAt <= decisionAt && a.announceDate > from && a.announceDate <= decisionAt);
  if (acts.length === 0) return undefined;
  return acts.reduce((sum, a) => sum + a.dividendPerShare, 0);
}

/** Every visible cash dividend record, by announcement year. */
export function dividendRecordsAt(facts: FieldFacts, symbol: string, decisionAt: string): Array<{ year: number; dividendPerShare: number }> {
  const byYear = new Map<number, number>();
  for (const a of facts.actions.get(symbol) ?? []) {
    if (a.availableAt > decisionAt) continue;
    byYear.set(a.sourceYear, (byYear.get(a.sourceYear) ?? 0) + a.dividendPerShare);
  }
  return [...byYear.entries()].map(([year, dividendPerShare]) => ({ year, dividendPerShare })).sort((a, b) => a.year - b.year);
}

/**
 * G4-R1-01 — the canonical signal history of a name at a decision instant.
 *
 * The series is the accepted Gate 3 E16 signal/total-return window; the path
 * is anchored at the raw close so every ratio keeps its contractual meaning.
 * The raw close itself stays an EXECUTION / REFERENCE price and is never the
 * scored history.
 */
export function signalHistoryAt(
  facts: FieldFacts,
  symbol: string,
  decisionAt: string,
  windowDates: readonly string[],
  anchorPrice: number | undefined,
  sourceSha256: string | null,
): CanonicalSignalHistory | undefined {
  const returns = facts.v2?.signalWindows.get(`${symbol}|${decisionAt}`)?.returns;
  return buildCanonicalSignalHistory({
    symbol,
    decisionAt,
    returns,
    windowDates,
    anchorPrice,
    sourceSha256,
  });
}

/** Build the score input of one name from its PIT facts and its field verdicts. */
export function buildScoreInput(
  facts: FieldFacts,
  decisionAt: string,
  symbol: string,
  evaluations: readonly FieldEvaluation[],
  signalHistory: CanonicalSignalHistory | undefined,
  signalExpectation: SignalHistoryExpectation | undefined,
): SelectionScoreInput {
  const valueOf = (fieldId: string): number | undefined => {
    const e = evaluations.find((x) => x.identity.fieldId === fieldId);
    if (!e || e.evidenceState !== 'verified') return undefined;
    return typeof e.value === 'number' ? e.value : undefined;
  };
  // G4-R1-02: the applicability decides whether a numeric value may reach the
  // score. A verified but NOT APPLICABLE field (the financial-sector E13
  // exemption) contributes no number; the score then uses the frozen neutral
  // fallback for that industry.
  const applicability = resolveApplicability(evaluations);
  // A field that is not APPLICABLE contributes no number: the score then uses
  // its own frozen fallback (for the financial sector the neutral 70).
  const scored = (field: keyof typeof applicability, raw: number | undefined): number | undefined => (
    applicability[field] === 'applicable' ? raw : undefined
  );
  const industry = industryAt(facts, symbol, decisionAt);
  const row = facts.prices.get(symbol)?.get(decisionAt);
  const master = facts.master.get(symbol);
  const delisted = !!master?.outDate && master.outDate <= decisionAt;
  const listingAgeDays = master?.ipoDate
    ? Math.round((Date.parse(`${decisionAt}T00:00:00Z`) - Date.parse(`${master.ipoDate}T00:00:00Z`)) / 86_400_000)
    : undefined;
  const availableAtMax = evaluations
    .map((e) => e.availableAtMax)
    .filter((x): x is string => typeof x === 'string')
    .sort()
    .at(-1) ?? null;

  // G4-R1-01: the scored history is the canonical signal path. The validator
  // re-derives it from the tagged series, so a raw-close history or an added
  // explicit action is rejected here.
  if (signalHistory) {
    if (!signalExpectation) throw new Error(`SIGNAL_HISTORY_EXPECTATION_MISSING: ${symbol}@${decisionAt}`);
    assertCanonicalSignalHistory(signalHistory, signalExpectation);
  }

  const input: SelectionScoreInput = {
    symbol,
    decisionAt,
    industry: industry?.industryName ?? null,
    industryCode: industry?.industryCode ?? null,
    leaderScore: scored('leaderScore', valueOf('E08')),
    lowVolScore: scored('lowVolScore', valueOf('E16')),
    evidenceQualityScore: scored('evidenceQualityScore', valueOf('E17')),
    payoutRatio: (() => { const v = scored('payoutRatio', valueOf('E11')); return v === undefined ? undefined : v * 100; })(),
    operatingCashFlowToNetProfit: scored('operatingCashFlowToNetProfit', valueOf('E13')),
    totalMarketCap: scored('totalMarketCap', valueOf('E10')),
    avgTurnoverAmount60: scored('avgTurnoverAmount60', valueOf('E09')),
    // the raw close stays the EXECUTION / REFERENCE price: the dividend yield
    // is contractual against it, and the signal path is anchored at it.
    price: row?.close ?? undefined,
    ttmDividendPerShare: ttmDividendPerShareAt(facts, symbol, decisionAt),
    dividendRecords: dividendRecordsAt(facts, symbol, decisionAt),
    history: signalHistory ? toScoreHistory(signalHistory) : [],
    signalHistoryBasis: signalHistory?.basis ?? null,
    signalHistoryDigest: signalHistory?.windowDigest ?? null,
    signalHistorySource: signalHistory?.source ?? null,
    signalHistorySourceSha256: signalHistory?.sourceSha256 ?? null,
    applicability,
    isST: row?.isST === '1',
    isSuspended: row?.tradestatus === '0',
    isDelisted: delisted,
    listingAgeDays,
    evidenceRefs: [...new Set(evaluations.flatMap((e) => e.inputFactRefs))].sort(),
    availableAtMax,
  };
  // The guard runs on the FINISHED input: no not-applicable value may reach the
  // score, whoever introduced it.
  assertScoreInputApplicability(input as unknown as Record<string, unknown>, applicability as never);
  return input;
}

/** Score one name with the v3 PIT inputs. */
export function scoreName(input: SelectionScoreInput): SelectionScoreVector {
  const legacyInput = {
    symbol: input.symbol,
    price: input.price ?? undefined,
    ttmDividendPerShare: input.ttmDividendPerShare ?? undefined,
    dividendRecords: input.dividendRecords,
    history: input.history,
    industry: input.industry,
    payoutRatio: input.payoutRatio ?? undefined,
    operatingCashFlowToNetProfit: input.operatingCashFlowToNetProfit ?? undefined,
    totalMarketCap: input.totalMarketCap ?? undefined,
    avgTurnoverAmount60: input.avgTurnoverAmount60 ?? undefined,
    leaderScore: input.leaderScore,
    lowVolScore: input.lowVolScore,
    evidenceQualityScore: input.evidenceQualityScore,
    isST: input.isST,
    isSuspended: input.isSuspended,
    isDelisted: input.isDelisted,
    evidenceRefs: input.evidenceRefs,
  };
  const metrics = deriveMarketMetrics(legacyInput);
  const scores = score(legacyInput, metrics);
  const vector: SelectionScoreVector = {
    evidenceAdjustedScore: scores.evidenceAdjustedScore,
    evidenceAdjustedScoreV3Pit: publishedScore(scores.evidenceAdjustedScore),
    dividendScore: scores.dividendScore,
    leaderScore: scores.leaderScore,
    dividendQualityScore: scores.dividendQualityScore,
    lowVolScore: scores.lowVolScore,
    valuationScore: scores.valuationScore,
    timingScore: scores.timingScore,
    riskScore: scores.riskScore,
    financialRiskScore: scores.financialRiskScore,
    evidenceQualityScore: scores.evidenceQualityScore,
    totalResearchScore: scores.totalResearchScore,
    metrics: { ...metrics } as Record<string, number | undefined>,
    inputs: {
      industry: input.industry,
      industryCode: input.industryCode,
      leaderScore: input.leaderScore,
      lowVolScore: input.lowVolScore,
      evidenceQualityScore: input.evidenceQualityScore,
      payoutRatio: input.payoutRatio,
      operatingCashFlowToNetProfit: input.operatingCashFlowToNetProfit,
      totalMarketCap: input.totalMarketCap,
      avgTurnoverAmount60: input.avgTurnoverAmount60,
      price: input.price,
      ttmDividendPerShare: input.ttmDividendPerShare,
      dividendRecords: input.dividendRecords.map((record) => ({ ...record })),
      history: input.history.map((h) => ({ date: h.date, close: h.close ?? 0 })),
      signalHistoryBasis: input.signalHistoryBasis,
      signalHistoryDigest: input.signalHistoryDigest,
      signalHistorySource: input.signalHistorySource,
      signalHistorySourceSha256: input.signalHistorySourceSha256,
      applicability: input.applicability as Record<string, string>,
      isST: input.isST,
      isSuspended: input.isSuspended,
      isDelisted: input.isDelisted,
      listingAgeDays: input.listingAgeDays,
      evidenceRefs: [...input.evidenceRefs],
      availableAtMax: input.availableAtMax,
    },
  };
  return vector;
}

/** Assemble one monthly snapshot. */
export function buildSnapshot(input: SnapshotInput): MonthlySnapshot {
  // The classifications ALREADY carry the final terminal state (the allocator
  // assigned the three eligible states), so counting the allocations again
  // would double count every selected name.
  const counts = Object.fromEntries(TERMINAL_STATES.map((s) => [s, 0])) as Record<TerminalState, number>;
  for (const c of input.classifications) counts[c.classification.terminalState] += 1;
  return {
    decisionAt: input.decisionAt,
    expectedIdentityCount: input.classifications.length,
    eligibleCount: input.candidates.length,
    selectedCount: input.allocations.filter((r) => r.selected).length,
    selectedSymbols: input.allocations.filter((r) => r.selected).map((r) => r.symbol),
    cashWeight: input.cashWeight,
    selectedTargetWeightSum: input.selectedTargetWeightSum,
    industryWeights: input.industryWeights,
    classificationCounts: counts,
    allocations: input.allocations.map((r) => ({ ...r, decisionAt: input.decisionAt })),
    candidates: input.candidates,
    scores: input.candidates.map((c) => ({
      symbol: c.symbol,
      score: publishedScore(c.score),
      scoreVector: input.scoreVectors.get(c.symbol)!,
    })),
    actualWeightStatus: 'not_applicable_before_ledger',
  };
}

/** Rank the eligible names of one date. */
export function rankEligible(
  eligible: Array<{ symbol: string; score: number; industryCode: string | null; industry: string | null }>,
): RankedCandidate[] {
  return rankCandidates(eligible).map((c, i) => ({
    rank: i + 1,
    symbol: c.symbol,
    decisionAt: '',
    industryCode: c.industryCode,
    industry: c.industry,
    score: c.score,
  }));
}
