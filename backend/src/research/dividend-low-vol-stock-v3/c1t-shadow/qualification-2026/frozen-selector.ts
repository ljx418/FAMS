import { allocate, type AllocatableCandidate } from '../../selection/allocator.js';
import { evaluateDividendBreakers } from '../../adaptive/breakers.js';
import { applyRiskBudgets } from '../../adaptive/targets.js';
import { factsVisibleAt } from '../../selection/eligibility.js';
import { rankEligible, buildScoreInput, scoreName, signalHistoryAt } from '../../selection/snapshot.js';
import { SIGNAL_HISTORY_SOURCE } from '../../selection/signal-history.js';
import { publishedScore } from '../../selection/ranking.js';
import type { FieldFacts } from '../../data/l1-field-evaluation.js';
import { C1T_CAPS, C1T_RELEASE_IDENTITY, C1T_SELECTOR_IDENTITY, type C1TPlanInput } from '../contracts.js';
import { buildC1TReviewPlan } from '../plan.js';
import { diagnoseDecision } from './decision-evaluation.js';
import { proveTechnicalWarmup } from './technical-warmup.js';

type BreakerInputs = Pick<Parameters<typeof evaluateDividendBreakers>[0], 'cashflows' | 'profits' | 'dividends'>;
type DecisionRow = Pick<ReturnType<typeof diagnoseDecision>['rows'][number], 'symbol' | 'evaluations'>;
type BreakerEvidence = ReturnType<typeof evaluateDividendBreakers>['evidence'][number];
export class MissingBreakerEvidence extends Error {
  constructor(readonly gaps: readonly BreakerEvidence[]) { super('C1T_SELECTOR_BREAKER_EVIDENCE_MISSING'); }
}

/** Consumes the ranking produced by the frozen selector, not an archived target. */
export function applyFrozenC1TCandidateRoute(decisionAt: string, ranked: readonly AllocatableCandidate[],
  fieldRows: readonly DecisionRow[], evidence: BreakerInputs) {
  const inputMembers = new Set(fieldRows.map(row => row.symbol));
  if (inputMembers.size !== fieldRows.length || new Set(ranked.map(row => row.symbol)).size !== ranked.length ||
      ranked.some((row, i) => !inputMembers.has(row.symbol) || !Number.isFinite(row.score) || row.rank !== i + 1)) {
    throw new Error('C1T_SELECTOR_RANK_IDENTITY');
  }
  const base = allocate(ranked);
  const bySymbol = new Map(ranked.map(row => [row.symbol, row]));
  const allocation = base.rows.filter(row => row.selected).map(row => ({
    symbol: row.symbol, industryCode: row.industryCode!, weight: row.targetWeight,
    // The continuation consumed the score published in the Gate 4 snapshot.
    score: publishedScore(bySymbol.get(row.symbol)!.score),
  }));
  if ([...evidence.cashflows, ...evidence.profits, ...evidence.dividends].some(row =>
    !inputMembers.has(row.symbol) || !row.availableAt || row.availableAt > decisionAt)) {
    throw new Error('C1T_SELECTOR_BREAKER_OUTSIDE_SCOPE');
  }
  const breakers = evaluateDividendBreakers({
    ...evidence, targets: [{ date: decisionAt, allocations: allocation }],
    decisionDates: [decisionAt], classifications: fieldRows.map(row => ({ ...row, decisionAt })),
    // Same as the archived continuation. Missing individual evidence is still
    // an admission failure below; a zero industry-applicability denominator is valid.
    enforceAggregateCoverage: false,
  });
  const gaps = breakers.evidence.filter(row => row.state === 'missing');
  if (gaps.length) throw new MissingBreakerEvidence(gaps);
  const u2 = applyRiskBudgets(breakers.targets)[0]!;
  const candidates = u2.allocations.map(row => ({
    symbol: row.symbol, industryCode: row.industryCode, score: row.score, proposedWeight: C1T_CAPS.name,
  }));
  return { allocation: base, breakers, u2, candidates };
}

/** Data admission remains external; this composes the actual frozen production rule primitives. */
export function replayFrozenC1TDecision(input: {
  decisionAt: string;
  expectedCount: number;
  membershipSha256: string;
  facts: FieldFacts;
  scoreWindowDates: readonly string[];
  signalSourceSha256: string;
  breakerInputs: BreakerInputs;
  b1Dates: readonly string[];
  history: C1TPlanInput['b1History'];
  positions: C1TPlanInput['positions'];
}) {
  const { decisionAt, facts } = input;
  const diagnosis = diagnoseDecision(decisionAt, input.expectedCount, input.membershipSha256, facts);
  if (!diagnosis.decisionUsableForScoring) throw new Error('C1T_SELECTOR_FIELDS_INSUFFICIENT');
  const technicalAnchor = proveTechnicalWarmup(decisionAt, input.b1Dates, input.history);
  if (!/^[a-f0-9]{64}$/u.test(input.signalSourceSha256) || input.scoreWindowDates.length !== 251 ||
      input.scoreWindowDates.at(-1) !== decisionAt ||
      input.scoreWindowDates.some((d, i) => i > 0 && input.scoreWindowDates[i - 1]! >= d)) {
    throw new Error('C1T_SELECTOR_SIGNAL_PIN_INVALID');
  }
  const visible = factsVisibleAt(facts, decisionAt);
  const eligible = diagnosis.rows.filter(row => row.terminalState === 'eligible_selected');
  const ranked = rankEligible(eligible.map(row => {
    const returns = visible.v2?.signalWindows.get(`${row.symbol}|${decisionAt}`)?.returns;
    const history = signalHistoryAt(visible, row.symbol, decisionAt, input.scoreWindowDates,
      visible.prices.get(row.symbol)?.get(decisionAt)?.close ?? undefined, input.signalSourceSha256);
    if (!history || !returns) throw new Error(`C1T_SELECTOR_SIGNAL_MISSING:${row.symbol}`);
    const scoreInput = buildScoreInput(visible, decisionAt, row.symbol, row.evaluations, history, {
      symbol: row.symbol, decisionAt, returns, dates: input.scoreWindowDates,
      source: SIGNAL_HISTORY_SOURCE, sourceSha256: input.signalSourceSha256,
    });
    return { symbol: row.symbol, score: scoreName(scoreInput).evidenceAdjustedScore,
      industryCode: scoreInput.industryCode, industry: scoreInput.industry };
  }));
  const route = applyFrozenC1TCandidateRoute(decisionAt, ranked, diagnosis.rows, input.breakerInputs);
  const plan = buildC1TReviewPlan({
    decisionAt, releaseIdentity: C1T_RELEASE_IDENTITY, selectorIdentity: C1T_SELECTOR_IDENTITY,
    marketCloseComplete: true, candidates: route.candidates, b1History: input.history, positions: input.positions,
  });
  return { diagnosis, technicalAnchor, ranked, ...route, plan };
}
