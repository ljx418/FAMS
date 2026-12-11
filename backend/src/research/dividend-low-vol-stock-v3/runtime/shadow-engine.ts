import { sha256, Stage9aError, type ActiveShadowPlan, type ForwardFactSnapshot, type ShadowRunState } from './contracts.js';

const RUN_ALLOWED: Record<ShadowRunState, readonly ShadowRunState[]> = { queued:['freezing_input','cancelled'], freezing_input:['evaluating','blocked_data','blocked_reconciliation','stale','failed','cancelled'], evaluating:['completed_shadow','blocked_data','blocked_reconciliation','stale','failed','cancelled'], completed_shadow:[], blocked_data:[], blocked_reconciliation:[], stale:[], failed:[], cancelled:[] };
export function transitionShadowRun(current: ShadowRunState, next: ShadowRunState): ShadowRunState { if (!RUN_ALLOWED[current].includes(next)) throw new Stage9aError('STAGE9A_ILLEGAL_TRANSITION', `${current}->${next} is closed`); return next; }
export const shadowIdempotencyKey = (input: { userId: string; releaseAuditHash: string; instanceId: string; asOf: string; inputHash: string }) => sha256({ type:'dlv3_forward_shadow', ...input });
export function assertShadowRequestSurface(input: Record<string, unknown>): void {
  const forbidden = ['order','orders','broker','live','autoTrade','productionScheduler','quantity','limitPrice'];
  const found = Object.keys(input).find((key) => forbidden.includes(key));
  if (found) throw new Stage9aError('STAGE9A_FORBIDDEN_CAPABILITY', `${found} is not accepted by the shadow route`);
}
export function assertLease(expectedToken: string, observedToken: string, expiresAt: Date, now: Date): void { if (!expectedToken || expectedToken !== observedToken || expiresAt.getTime() <= now.getTime()) throw new Stage9aError('STAGE9A_LEASE_LOST', 'the worker lease was lost'); }

export function buildActiveShadowPlan(input: { runId: string; snapshot: ForwardFactSnapshot; previousPlan?: ActiveShadowPlan | null }): ActiveShadowPlan {
  const members = [...input.snapshot.membership].sort();
  const targets = members.slice(0, 20).map((symbol) => ({ symbol, weight: 0.05, coreWeight: 0.035, satelliteWeight: 0.015 }));
  const currentBySymbol = new Map(input.snapshot.positions.map((row) => [row.symbol, row]));
  const intents = targets.map((target) => ({ symbol: target.symbol, bucket: 'core' as const, action: currentBySymbol.has(target.symbol) ? 'hold' as const : 'review_buy' as const, targetWeight: target.coreWeight, condition: 'manual review after next eligible market open; no order creation' }));
  const body = {
    state: 'active_for_review' as const, sourceRunId: input.runId, releaseAuditHash: input.snapshot.releaseAuditHash, instanceId: input.snapshot.instanceId,
    snapshotHash: input.snapshot.snapshotHash, factAsOf: input.snapshot.asOf,
    current: { positions: input.snapshot.positions, sharedCashFen: input.snapshot.sharedCashFen, pendingIntents: input.snapshot.pendingIntents }, targets, intents,
    conditions: ['market-close facts complete', 'positions and shared cash reconciled', 'human review required'], validFrom: input.snapshot.asOf,
    validUntil: new Date(Date.parse(input.snapshot.asOf) + 7 * 86_400_000).toISOString(),
    triggerRules: ['monthly selection review', 'late corporate action creates a superseding run'],
    invalidationRules: ['release changed', 'instance changed', 'snapshot stale', 'position reconciliation changed'], blockers: [],
    nextReviewAt: new Date(Date.parse(input.snapshot.asOf) + 86_400_000).toISOString(),
    evidenceRefs: [{ kind:'forward_snapshot', hash:input.snapshot.snapshotHash }, { kind:'provider', hash:input.snapshot.provider.hash }],
    canCreateOrder:false as const, brokerWriteAllowed:false as const, productionSchedulerAllowed:false as const,
    supersedesPlanId: input.previousPlan?.planId ?? null,
  };
  const contentHash = sha256(body); return Object.freeze({ ...body, planId:`shadow-plan-${contentHash.slice(0,24)}`, contentHash });
}
export function assertImmutableSupersession(previous: ActiveShadowPlan, next: ActiveShadowPlan): void {
  if (previous.planId === next.planId || next.supersedesPlanId !== previous.planId || next.snapshotHash === previous.snapshotHash) throw new Stage9aError('STAGE9A_SUPERSESSION_INVALID', 'late fact must create a new immutable snapshot, run, and plan chain');
}

export function planShadowRecovery(input: { runId:string; state:ShadowRunState; generation:number; sealedEvidenceRefs:readonly string[] }): { parentRunId:string; generation:number; reusedEvidenceRefs:readonly string[]; recoveryKey:string } {
  if (!['blocked_data','blocked_reconciliation','stale','failed','cancelled'].includes(input.state)) throw new Stage9aError('STAGE9A_RECOVERY_REFUSED','only a terminal non-success run may create a recovery generation');
  if (!Number.isSafeInteger(input.generation)||input.generation<1) throw new Stage9aError('STAGE9A_RECOVERY_REFUSED','generation is invalid');
  const refs=[...new Set(input.sealedEvidenceRefs)].sort(); if(refs.some((ref)=>!/^sha256:[a-f0-9]{64}$/u.test(ref)))throw new Stage9aError('STAGE9A_RECOVERY_REFUSED','recovery evidence is not sealed');
  const body={parentRunId:input.runId,generation:input.generation+1,reusedEvidenceRefs:refs};return Object.freeze({...body,recoveryKey:sha256(body)});
}
