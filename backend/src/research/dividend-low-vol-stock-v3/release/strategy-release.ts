import { createHash } from 'node:crypto';

import { canonicalJson, Stage7bError } from '../studies/contracts.js';

export const RELEASE_STATES = Object.freeze(['draft', 'frozen_research', 'research_accepted', 'shadow_active', 'paused', 'retired'] as const);
export type ReleaseState = typeof RELEASE_STATES[number];

export interface StrategyReleaseDefinition {
  strategyType: 'dividend_low_vol_stock_v3';
  version: string;
  protocolHash: string;
  researchContractHash: string;
  inputTreeDigest: string;
  bundle: Readonly<Record<string, unknown>>;
}

export interface StrategyRelease extends StrategyReleaseDefinition {
  auditHash: string;
}

export interface ReleaseTransition {
  releaseAuditHash: string;
  from: ReleaseState;
  to: ReleaseState;
  actor: string;
  reason: string;
  expectedPreviousEventHash: string | null;
  eventHash: string;
}

const ALLOWED: Readonly<Record<ReleaseState, readonly ReleaseState[]>> = Object.freeze({
  draft: ['frozen_research'],
  frozen_research: ['research_accepted', 'retired'],
  research_accepted: ['shadow_active', 'retired'],
  shadow_active: ['paused', 'retired'],
  paused: ['shadow_active', 'retired'],
  retired: [],
});

function sha(value: unknown): string { return createHash('sha256').update(canonicalJson(value)).digest('hex'); }

export function freezeStrategyRelease(definition: StrategyReleaseDefinition): StrategyRelease {
  const immutable = JSON.parse(canonicalJson(definition)) as StrategyReleaseDefinition;
  return Object.freeze({ ...immutable, auditHash: sha(immutable) });
}

export function assertReleaseUnchanged(release: StrategyRelease): void {
  const { auditHash, ...definition } = release;
  const observed = sha(definition);
  if (observed !== auditHash) throw new Stage7bError('STAGE7B_RELEASE_IMMUTABLE', 'the release definition changed after freezing', { expected: auditHash, observed });
}

export function transitionRelease(input: {
  release: StrategyRelease;
  current: ReleaseState;
  target: ReleaseState;
  actor: string;
  reason: string;
  expectedPreviousEventHash: string | null;
  observedPreviousEventHash: string | null;
}): ReleaseTransition {
  assertReleaseUnchanged(input.release);
  if (!ALLOWED[input.current].includes(input.target)) throw new Stage7bError('STAGE7B_TRANSITION_CONFLICT', `the transition ${input.current}->${input.target} is closed`);
  if (!input.actor.trim() || !input.reason.trim()) throw new Stage7bError('STAGE7B_TRANSITION_CONFLICT', 'actor and audit reason are mandatory');
  if (input.expectedPreviousEventHash !== input.observedPreviousEventHash) throw new Stage7bError('STAGE7B_TRANSITION_CONFLICT', 'the expected previous event hash is stale');
  const body = { releaseAuditHash: input.release.auditHash, from: input.current, to: input.target, actor: input.actor, reason: input.reason, expectedPreviousEventHash: input.expectedPreviousEventHash };
  return Object.freeze({ ...body, eventHash: sha(body) });
}

export function studyIdempotencyKey(input: {
  userId: string;
  releaseAuditHash: string;
  researchContractHash: string;
  inputSnapshotHash: string;
  asOf: string;
}): string {
  return sha({ ...input, type: 'dlv3_backtest_study' });
}

