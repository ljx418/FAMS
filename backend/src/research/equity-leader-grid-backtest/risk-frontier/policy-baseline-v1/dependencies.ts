import { canonicalSha256, rationalFromDecimal } from '../daily-control-v2/contracts.js';
import { need, validateEvent, validatePolicy, evidenceOK, iso } from './contracts.js';
import type { RightsCatalogEvent, BranchPolicy, Bindings, DependencyContext, DependencyResult, RightsField } from './contracts.js';
const all: RightsField[] = ['recordDate', 'exDate', 'ratio', 'subscriptionPriceCny', 'paymentStart', 'paymentEnd', 'allotmentDate', 'listingDate', 'exReferenceFen', 'actualIssuedRatio'];
export function deriveDependencies(event: RightsCatalogEvent, policy: BranchPolicy, context: DependencyContext, binding: Bindings): DependencyResult {
 validatePolicy(policy, binding); validateEvent(event, binding);
 need(['NONE', 'PLANNED', 'UNKNOWN'].includes(context.orders) && ['INDEPENDENT', 'DERIVE_FROM_TERMS', 'UNAVAILABLE'].includes(context.reference), 'EXPLICIT_EXECUTION_CONTEXT_REQUIRED');
 const required = new Set<RightsField>(['recordDate', 'exDate', 'ratio']);
 if (policy.intent === 'SUBSCRIBE') for (const f of ['subscriptionPriceCny', 'paymentStart', 'paymentEnd', 'allotmentDate', 'listingDate'] as const) required.add(f);
 if (context.orders !== 'NONE') {
  required.add('exReferenceFen');
  if (context.reference === 'DERIVE_FROM_TERMS') { required.add('subscriptionPriceCny'); required.add('actualIssuedRatio'); }
 }
 const missing = [...required].filter(k => {
  const f = event.fields[k]; if (!f || f.value === null || !evidenceOK(f.evidence)) return true;
  if (k === 'ratio' || k === 'subscriptionPriceCny' || k === 'actualIssuedRatio') { try { return rationalFromDecimal(String(f.value)).numerator <= 0n; } catch { return true; } }
  if (k === 'exReferenceFen') return !Number.isSafeInteger(f.value) || Number(f.value) <= 0 || f.evidence.role !== 'RIGHTS_EX_REFERENCE';
  return !iso(f.value);
 });
 return { eventId: event.eventId, required: [...required], pruned: all.filter(f => !required.has(f)), missing,
  fundingAndShares: policy.intent === 'DECLINE' ? 'NO_SUBSCRIPTION_DEBIT_NO_ALLOTMENT_NO_COMPENSATION' : 'FULL_LIFECYCLE_FACTS_REQUIRED',
  rawMark: 'EX_DATE_RAW_PRICE_EFFECT_REMAINS_UNCHANGED', executionReference: context.orders === 'NONE' ? 'NOT_USED_IN_THIS_FIXED_CONTEXT_NOT_A_HISTORY_WAIVER' : 'QUALIFIED_EX_REFERENCE_REQUIRED_NO_PREVIOUS_CLOSE_FALLBACK',
  signal: 'ORIGINAL_C4_QFQ_SIGNAL_UNCHANGED_NOT_PIT_QUALIFICATION', inputSha256: canonicalSha256({ event, policy, context, binding }), executionAuthorized: false, historicalQualified: false };
}
