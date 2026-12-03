import { createHash } from 'node:crypto';

import { allocate, type AllocationPolicy } from '../selection/allocator.js';
import { publishedScore } from '../selection/ranking.js';
import { rankEligible } from '../selection/snapshot.js';
import { deriveMarketMetrics, score, type LegacyScoreInput } from '../selection/scoring.js';
import { Stage7bError, type StudyArm } from './contracts.js';
import type { ResearchReplayClassificationRow, ResearchReplaySelectionRow } from './replay-contracts.js';

export interface ReplayEvaluation {
  identity: { fieldId: string };
  availableAtMax: string | null;
  value: unknown;
  eligibility: 'pass' | 'fail' | 'not_evaluable';
  evidenceState: string;
  reasonCode: string;
}

export interface ReplayClassification {
  decisionAt: string;
  symbol: string;
  terminalState: string;
  reasons: Array<Record<string, unknown>>;
  evaluations: ReplayEvaluation[];
}

export interface ReplaySnapshot {
  decisionAt: string;
  scores: Array<{ symbol: string; scoreVector: Record<string, unknown> }>;
}

export interface CounterfactualSelectionInput {
  arm: StudyArm;
  ttmDividendYieldPct: number;
  average3yDividendYieldPct: number;
  classifications: readonly ReplayClassification[];
  snapshots: readonly ReplaySnapshot[];
  industryAt: (symbol: string, decisionAt: string) => { industryCode: string | null; industryName: string | null };
  excludedSymbols?: ReadonlySet<string>;
  excludedIndustries?: ReadonlySet<string>;
  unavailableIdentities?: ReadonlySet<string>;
  availabilityDelayDays?: number;
  tradingCalendar?: readonly string[];
  excludeIdentity?: (record: ReplayClassification, industry: { industryCode: string | null; industryName: string | null }) => boolean;
  scoreInputAt?: (record: ReplayClassification, industry: { industryCode: string | null; industryName: string | null }) => Pick<LegacyScoreInput, 'price' | 'ttmDividendPerShare' | 'dividendRecords' | 'history' | 'isST' | 'isSuspended' | 'isDelisted'>;
  /** Stage 11 research-only allocation policy. Omitting it preserves the accepted allocator. */
  allocationPolicy?: Readonly<AllocationPolicy>;
}

export interface CounterfactualSelection {
  selection: Map<string, ResearchReplaySelectionRow[]>;
  classifications: Map<string, ResearchReplayClassificationRow>;
  selectedIdentityCount: number;
  contentIdentity: string;
}

const numberOf = (evaluations: readonly ReplayEvaluation[], fieldId: string): number | undefined => {
  const value = evaluations.find((row) => row.identity.fieldId === fieldId)?.value;
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
};

function scoreVectorOf(
  record: ReplayClassification,
  exact: Record<string, unknown> | undefined,
  industry: { industryCode: string | null; industryName: string | null },
  factual: Pick<LegacyScoreInput, 'price' | 'ttmDividendPerShare' | 'dividendRecords' | 'history' | 'isST' | 'isSuspended' | 'isDelisted'> | undefined,
): Record<string, unknown> {
  const e06 = numberOf(record.evaluations, 'E06');
  const price = factual?.price ?? 100;
  const ttmDividendPerShare = factual?.ttmDividendPerShare ?? (e06 === undefined ? undefined : e06 * Number(price));
  const dividendRecords = factual?.dividendRecords ?? [];
  const financialExempt = record.evaluations.find((row) => row.identity.fieldId === 'E13')?.reasonCode === 'OCF_TO_NET_INCOME_FINANCIAL_EXEMPT';
  const input: LegacyScoreInput = {
    symbol: record.symbol,
    price,
    ttmDividendPerShare,
    dividendRecords,
    history: factual?.history ?? [],
    industry: industry.industryName,
    payoutRatio: numberOf(record.evaluations, 'E11') === undefined ? undefined : numberOf(record.evaluations, 'E11')! * 100,
    operatingCashFlowToNetProfit: financialExempt ? undefined : numberOf(record.evaluations, 'E13'),
    totalMarketCap: numberOf(record.evaluations, 'E10'),
    avgTurnoverAmount60: numberOf(record.evaluations, 'E09'),
    leaderScore: numberOf(record.evaluations, 'E08'),
    lowVolScore: numberOf(record.evaluations, 'E16'),
    evidenceQualityScore: numberOf(record.evaluations, 'E17'),
    evidenceRefs: record.evaluations.flatMap((row) => row.availableAtMax ? [`${row.identity.fieldId}|${row.availableAtMax}`] : []),
    isST: factual?.isST,
    isSuspended: factual?.isSuspended,
    isDelisted: factual?.isDelisted,
  };
  const metrics = deriveMarketMetrics(input);
  const values = score(input, metrics);
  const derived = { ...values, evidenceAdjustedScoreV3Pit: publishedScore(values.evidenceAdjustedScore), metrics };
  if (exact && Math.abs(Number(exact['evidenceAdjustedScoreV3Pit']) - derived.evidenceAdjustedScoreV3Pit) > 0.01) {
    throw new Stage7bError('STAGE7B_INPUT_IDENTITY_MISMATCH', 'the reconstructed score does not reproduce the accepted exact vector', { decisionAt: record.decisionAt, symbol: record.symbol, expected: exact['evidenceAdjustedScoreV3Pit'], observed: derived.evidenceAdjustedScoreV3Pit });
  }
  return exact ?? derived;
}

function delayedPastDecision(availableAt: string | null, decisionAt: string, days: number, calendar: readonly string[]): boolean {
  if (!availableAt || days <= 0) return false;
  const firstVisibleIndex = calendar.findIndex((date) => date >= availableAt);
  if (firstVisibleIndex < 0) return true;
  return (calendar[firstVisibleIndex + days] ?? '9999-12-31') > decisionAt;
}

export function buildCounterfactualSelection(input: CounterfactualSelectionInput): CounterfactualSelection {
  const exactScores = new Map<string, Record<string, unknown>>();
  for (const snapshot of input.snapshots) for (const entry of snapshot.scores) exactScores.set(`${snapshot.decisionAt}|${entry.symbol}`, entry.scoreVector);
  const byDate = new Map<string, ReplayClassification[]>();
  for (const record of input.classifications) byDate.set(record.decisionAt, [...(byDate.get(record.decisionAt) ?? []), record]);
  const selection = new Map<string, ResearchReplaySelectionRow[]>();
  const classifications = new Map<string, ResearchReplayClassificationRow>();
  let selectedIdentityCount = 0;
  const identityParts: string[] = [];
  for (const [decisionAt, records] of [...byDate].sort(([a], [b]) => a.localeCompare(b))) {
    const eligible: Array<{ symbol: string; score: number; industryCode: string | null; industry: string | null; vector: Record<string, unknown> }> = [];
    for (const record of records.sort((a, b) => a.symbol.localeCompare(b.symbol))) {
      const key = `${decisionAt}|${record.symbol}`;
      const industry = input.industryAt(record.symbol, decisionAt);
      const excluded = input.excludedSymbols?.has(record.symbol)
        || (industry.industryCode !== null && input.excludedIndustries?.has(industry.industryCode))
        || (input.excludeIdentity?.(record, industry) ?? false);
      const missingByMutation = input.unavailableIdentities?.has(key) ?? false;
      const baseInsufficient = record.evaluations.some((row) => row.evidenceState !== 'verified'
        || (row.eligibility === 'not_evaluable' && row.reasonCode !== 'OCF_TO_NET_INCOME_FINANCIAL_EXEMPT'));
      const delayed = record.evaluations.some((row) => ['E05', 'E06', 'E07', 'E11', 'E12', 'E13'].includes(row.identity.fieldId)
        && delayedPastDecision(row.availableAtMax, decisionAt, input.availabilityDelayDays ?? 0, input.tradingCalendar ?? []));
      const otherFailure = record.evaluations.some((row) => row.eligibility === 'fail' && !['E06', 'E07'].includes(row.identity.fieldId));
      const e06 = numberOf(record.evaluations, 'E06');
      const e07 = numberOf(record.evaluations, 'E07');
      const thresholdFailure = e06 === undefined || e07 === undefined
        || e06 < input.ttmDividendYieldPct / 100 || e07 < input.average3yDividendYieldPct / 100;
      const terminalState = missingByMutation || delayed || baseInsufficient ? 'data_insufficient'
        : excluded || otherFailure || thresholdFailure ? 'rule_failed' : 'eligible_selected';
      const reasons = record.evaluations.map((row) => ({
        fieldId: row.identity.fieldId,
        eligibility: row.identity.fieldId === 'E06' ? (e06 !== undefined && e06 >= input.ttmDividendYieldPct / 100 ? 'pass' : 'fail')
          : row.identity.fieldId === 'E07' ? (e07 !== undefined && e07 >= input.average3yDividendYieldPct / 100 ? 'pass' : 'fail') : row.eligibility,
        evidenceState: missingByMutation || delayed ? 'missing' : row.evidenceState,
        reasonCode: missingByMutation ? 'STAGE7B_MASKED_REQUIRED_FACT' : delayed ? 'STAGE7B_DELAYED_BEYOND_DECISION' : row.reasonCode,
      }));
      classifications.set(key, { decisionAt, symbol: record.symbol, terminalState, availableAtMax: record.evaluations.map((row) => row.availableAtMax).filter((value): value is string => value !== null).sort().at(-1) ?? '', reasons });
      if (terminalState !== 'eligible_selected') continue;
      const vector = scoreVectorOf(record, exactScores.get(key), industry, input.scoreInputAt?.(record, industry));
      const scoreValue = Number(vector['evidenceAdjustedScoreV3Pit'] ?? vector['evidenceAdjustedScore']);
      if (!Number.isFinite(scoreValue)) throw new Stage7bError('STAGE7B_STATISTIC_NOT_COMPUTABLE', 'eligible replay identity has no finite score', { key });
      eligible.push({ symbol: record.symbol, score: scoreValue, industryCode: industry.industryCode, industry: industry.industryName, vector });
    }
    const ranked = rankEligible(eligible.map(({ symbol, score: scoreValue, industryCode, industry }) => ({ symbol, score: scoreValue, industryCode, industry })));
    const vectors = new Map(eligible.map((row) => [row.symbol, row.vector]));
    const allocated = allocate(ranked, input.allocationPolicy);
    const rows: ResearchReplaySelectionRow[] = allocated.rows.filter((row) => row.selected).map((row) => ({
      decisionAt,
      symbol: row.symbol,
      targetWeight: row.targetWeight,
      rank: row.rank ?? 0,
      industryCode: row.industryCode ?? '',
      scoreVector: vectors.get(row.symbol) ?? {},
    }));
    selection.set(decisionAt, rows);
    selectedIdentityCount += rows.length;
    identityParts.push(...rows.map((row) => `${decisionAt}|${row.symbol}|${row.rank}|${row.targetWeight}`));
  }
  if (classifications.size !== input.classifications.length) {
    throw new Stage7bError('STAGE7B_DENOMINATOR_MISMATCH', 'counterfactual selection did not conserve the replay identity denominator', { expected: input.classifications.length, actual: classifications.size });
  }
  return {
    selection,
    classifications,
    selectedIdentityCount,
    contentIdentity: createHash('sha256').update(identityParts.join('\n')).digest('hex'),
  };
}

