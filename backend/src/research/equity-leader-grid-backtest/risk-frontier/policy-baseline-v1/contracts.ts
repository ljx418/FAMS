import { canonicalSha256 } from '../daily-control-v2/contracts.js';
export const POLICY_VERSION = 'leader.policy-baseline.v1' as const;
export type EvidenceClass = 'SOURCE_FACT' | 'SOURCE_REFERENCE' | 'MODEL_ASSUMPTION' | 'SYNTHETIC';
export interface Evidence { classification: EvidenceClass; sha256: string; locator: string; role: string; availableAt: string | null; }
export interface Fact { value: string | number | null; evidence: Evidence | null; }
export type RightsField = 'recordDate' | 'exDate' | 'ratio' | 'subscriptionPriceCny' | 'paymentStart' | 'paymentEnd' | 'allotmentDate' | 'listingDate' | 'exReferenceFen' | 'actualIssuedRatio';
export interface RightsCatalogEvent { eventId: string; symbol: string; type: 'RIGHTS'; sourceManifestSha256: string; fields: Partial<Record<RightsField, Fact>>; }
export interface BranchPolicy { version: typeof POLICY_VERSION; policyId: string; intent: 'DECLINE' | 'SUBSCRIBE'; classification: 'SYNTHETIC' | 'MODEL_ASSUMPTION'; evidence: Evidence; }
export interface Bindings { policySha256: string; sourceManifestSha256: string; }
export interface DependencyContext { orders: 'NONE' | 'PLANNED' | 'UNKNOWN'; reference: 'INDEPENDENT' | 'DERIVE_FROM_TERMS' | 'UNAVAILABLE'; }
export interface DependencyResult { eventId: string; required: RightsField[]; pruned: RightsField[]; missing: RightsField[]; fundingAndShares: string; rawMark: string; executionReference: string; signal: string; inputSha256: string; executionAuthorized: false; historicalQualified: false; }
export function need(v: unknown, reason: string): asserts v { if (!v) throw new Error(reason); }
export function iso(v: unknown): v is string { return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v; }
export function evidenceOK(e: Evidence | null | undefined): e is Evidence { return !!e && ['SOURCE_FACT', 'SOURCE_REFERENCE', 'MODEL_ASSUMPTION', 'SYNTHETIC'].includes(e.classification) && /^[a-f0-9]{64}$/.test(e.sha256) && typeof e.locator === 'string' && e.locator.length > 0 && typeof e.role === 'string' && e.role.length > 0; }
export function validatePolicy(policy: BranchPolicy, binding: Bindings): void {
 need(policy && policy.version === POLICY_VERSION && typeof policy.policyId === 'string' && policy.policyId.length > 0 && ['DECLINE', 'SUBSCRIBE'].includes(policy.intent)
   && ['SYNTHETIC', 'MODEL_ASSUMPTION'].includes(policy.classification) && evidenceOK(policy.evidence), 'POLICY_REQUIRED');
 need(/^[a-f0-9]{64}$/.test(binding.policySha256) && canonicalSha256(policy) === binding.policySha256 && /^[a-f0-9]{64}$/.test(binding.sourceManifestSha256), 'EXTERNAL_POLICY_BINDING');
}
export function validateEvent(event: RightsCatalogEvent, binding: Bindings): void {
 need(event && event.type === 'RIGHTS' && typeof event.eventId === 'string' && event.eventId.length > 0 && /^[0-9]{6}$/.test(event.symbol) && event.sourceManifestSha256 === binding.sourceManifestSha256, 'EXTERNAL_EVENT_BINDING');
 need(iso(event.fields.recordDate?.value) && iso(event.fields.exDate?.value) && event.fields.recordDate.value < event.fields.exDate.value
   && evidenceOK(event.fields.recordDate.evidence) && evidenceOK(event.fields.exDate.evidence), 'RIGHTS_DATES_REQUIRED');
}
