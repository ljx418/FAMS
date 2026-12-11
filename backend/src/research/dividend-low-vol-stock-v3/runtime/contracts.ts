import { createHash } from 'node:crypto';

export const SHADOW_RUN_STATES = ['queued', 'freezing_input', 'evaluating', 'completed_shadow', 'blocked_data', 'blocked_reconciliation', 'stale', 'failed', 'cancelled'] as const;
export type ShadowRunState = typeof SHADOW_RUN_STATES[number];
export const PLAN_STATES = ['draft', 'active_for_review', 'superseded', 'expired', 'blocked', 'completed_shadow'] as const;
export type ShadowPlanState = typeof PLAN_STATES[number];

export class Stage9aError extends Error {
  constructor(public readonly code: string, message: string, public readonly details: Record<string, unknown> = {}) { super(`${code}: ${message}`); }
}

export const canonicalJson = (value: unknown): string => JSON.stringify(sort(value));
function sort(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sort);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, sort(item)]));
  return value;
}
export const sha256 = (value: unknown): string => createHash('sha256').update(typeof value === 'string' ? value : canonicalJson(value)).digest('hex');

export interface Clock { now(): Date }
export interface ForwardPosition { symbol: string; coreQuantity: number; satelliteQuantity: number; reconciled: boolean; sourceHash: string }
export interface ForwardFactSnapshotInput {
  releaseAuditHash: string; instanceId: string; asOf: string; marketCloseComplete: boolean;
  membership: readonly string[]; pitFinancial: readonly { symbol: string; availableAt: string; hash: string }[];
  dividends: readonly { symbol: string; exDate: string; hash: string }[]; industries: readonly { symbol: string; availableAt: string; hash: string }[];
  rawMarket: readonly { symbol: string; date: string; open: number; high: number; low: number; close: number; limitState: string; hash: string }[];
  positions: readonly ForwardPosition[]; sharedCashFen: number; pendingIntents: readonly { intentId: string; symbol: string; hash: string }[];
  corporateActions: readonly { symbol: string; availableAt: string; hash: string }[];
  provider: { id: string; authority: string; capturedAt: string; hash: string }; freshnessSeconds: number;
}
export interface ForwardFactSnapshot extends ForwardFactSnapshotInput { snapshotHash: string; frozenAt: string }

export interface ShadowIntent { symbol: string; bucket: 'core' | 'satellite'; action: 'review_buy' | 'review_sell' | 'hold'; targetWeight: number; condition: string }
export interface ActiveShadowPlan {
  planId: string; state: ShadowPlanState; sourceRunId: string; releaseAuditHash: string; instanceId: string; snapshotHash: string; factAsOf: string;
  current: { positions: readonly ForwardPosition[]; sharedCashFen: number; pendingIntents: readonly { intentId: string; symbol: string; hash: string }[] };
  targets: readonly { symbol: string; weight: number; coreWeight: number; satelliteWeight: number }[]; intents: readonly ShadowIntent[];
  conditions: readonly string[]; validFrom: string; validUntil: string; triggerRules: readonly string[]; invalidationRules: readonly string[];
  blockers: readonly string[]; nextReviewAt: string; evidenceRefs: readonly { kind: string; hash: string }[];
  canCreateOrder: false; brokerWriteAllowed: false; productionSchedulerAllowed: false;
  supersedesPlanId: string | null; contentHash: string;
}
