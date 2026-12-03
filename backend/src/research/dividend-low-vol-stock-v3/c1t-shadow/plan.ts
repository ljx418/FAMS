import { createHash } from 'node:crypto';
import { buildTechnicalState } from '../adaptive/state-machine.js';
import { C1T_ARM_ID, C1T_CAPS, C1T_RELEASE_IDENTITY, C1T_SELECTOR_IDENTITY, C1TShadowError, type C1TPlan, type C1TPlanInput } from './contracts.js';

const canonical = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(',')}}`;
  return JSON.stringify(value);
};
const hash = (value: unknown): string => createHash('sha256').update(canonical(value)).digest('hex');
const finiteWeight = (value: number): boolean => Number.isFinite(value) && value >= 0;

export function buildC1TReviewPlan(input: C1TPlanInput): C1TPlan {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(input.decisionAt)) throw new C1TShadowError('C1T_DECISION_DATE_INVALID', input.decisionAt);
  if (!input.releaseIdentity || !input.selectorIdentity) throw new C1TShadowError('C1T_IDENTITY_MISSING', 'release and selector identities are mandatory');
  if (input.releaseIdentity !== C1T_RELEASE_IDENTITY || input.selectorIdentity !== C1T_SELECTOR_IDENTITY) throw new C1TShadowError('C1T_IDENTITY_DRIFT', 'release or selector identity drifted');
  if (!input.marketCloseComplete) throw new C1TShadowError('C1T_MARKET_CLOSE_INCOMPLETE', input.decisionAt);
  const candidateSymbols = input.candidates.map((row) => row.symbol);
  if (new Set(candidateSymbols).size !== candidateSymbols.length) throw new C1TShadowError('C1T_DUPLICATE_CANDIDATE', 'candidate identities must be unique');
  if (input.candidates.some((row) => !/^\d{6}$/u.test(row.symbol) || !row.industryCode || !Number.isFinite(row.score) || !finiteWeight(row.proposedWeight))) throw new C1TShadowError('C1T_CANDIDATE_INVALID', 'candidate fields are invalid');
  if (new Set(input.positions.map((row) => row.symbol)).size !== input.positions.length || input.positions.some((row) => !row.reconciled || !finiteWeight(row.weight))) throw new C1TShadowError('C1T_RECONCILIATION', 'positions must be unique, finite and reconciled');
  const history = [...input.b1History].sort((a, b) => a.date.localeCompare(b.date));
  if (history.some((row, index) => !Number.isFinite(row.close) || row.close <= 0 || row.date >= input.decisionAt || (index > 0 && row.date === history[index - 1]!.date))) throw new C1TShadowError('C1T_TECHNICAL_LOOKAHEAD', 'B1 history must be unique, positive and strictly prior to decisionAt');
  const stateCalendar = [...history.map((row) => row.date), input.decisionAt];
  // buildTechnicalState locates an output date in its input calendar and then uses only rows
  // strictly before it. This same-close marker is therefore an index key, never an observed
  // decision-date value and never enters the causal window.
  const technicalInput = history.length ? [...history, { date: input.decisionAt, close: history.at(-1)!.close }] : history;
  const state = buildTechnicalState(technicalInput, stateCalendar, stateCalendar[0]).at(-1)!;
  let baseTotal = 0;
  const baseIndustries = new Map<string, number>();
  const targets: Array<{ symbol: string; industryCode: string; score: number; weight: number }> = [];
  for (const row of [...input.candidates].sort((a, b) => b.score - a.score || a.symbol.localeCompare(b.symbol))) {
    const used = baseIndustries.get(row.industryCode) ?? 0;
    const baseWeight = Math.max(0, Math.min(row.proposedWeight, C1T_CAPS.name, C1T_CAPS.industry - used, C1T_CAPS.totalEquity - baseTotal));
    const weight = baseWeight * state.multiplier;
    if (weight <= 1e-12) continue;
    targets.push({ symbol: row.symbol, industryCode: row.industryCode, score: row.score, weight });
    baseIndustries.set(row.industryCode, used + baseWeight);
    baseTotal += baseWeight;
  }
  const targetBySymbol = new Map(targets.map((row) => [row.symbol, row.weight]));
  const currentBySymbol = new Map(input.positions.map((row) => [row.symbol, row.weight]));
  const symbols = [...new Set([...targetBySymbol.keys(), ...currentBySymbol.keys()])].sort();
  const intents = symbols.map((symbol) => {
    const currentWeight = currentBySymbol.get(symbol) ?? 0;
    const targetWeight = targetBySymbol.get(symbol) ?? 0;
    return { symbol, action: targetWeight > currentWeight + 1e-12 ? 'review_buy' as const : targetWeight < currentWeight - 1e-12 ? 'review_sell' as const : 'hold' as const, currentWeight, targetWeight };
  });
  const body = {
    schemaVersion: 'dlv3.c1t-shadow-plan.v1' as const,
    arm: C1T_ARM_ID,
    decisionAt: input.decisionAt,
    releaseIdentity: input.releaseIdentity,
    selectorIdentity: input.selectorIdentity,
    technicalState: state.applied,
    technicalMultiplier: state.multiplier,
    targets,
    intents,
    cashWeight: 1 - baseTotal * state.multiplier,
    reason: targets.length ? 'TARGETS_AVAILABLE' as const : 'NO_ELIGIBLE_CANDIDATE' as const,
    canCreateOrder: false as const,
    brokerWriteAllowed: false as const,
    capitalAuthority: false as const,
    productionDatabaseAllowed: false as const,
  };
  return Object.freeze({ ...body, planHash: hash(body) });
}

export function assertC1TPlanBounds(plan: C1TPlan): void {
  const total = plan.targets.reduce((sum, row) => sum + row.weight, 0);
  if (total > C1T_CAPS.totalEquity + 1e-12 || plan.targets.some((row) => row.weight > C1T_CAPS.name + 1e-12)) throw new C1TShadowError('C1T_CAP_BREACH', 'name or total cap breached');
  for (const industry of new Set(plan.targets.map((row) => row.industryCode))) if (plan.targets.filter((row) => row.industryCode === industry).reduce((sum, row) => sum + row.weight, 0) > C1T_CAPS.industry + 1e-12) throw new C1TShadowError('C1T_CAP_BREACH', `industry ${industry} breached`);
  if (plan.canCreateOrder || plan.brokerWriteAllowed || plan.capitalAuthority || plan.productionDatabaseAllowed) throw new C1TShadowError('C1T_FORBIDDEN_CAPABILITY', 'readiness plan acquired a forbidden capability');
}
