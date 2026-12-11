/** Real source fields + explicitly synthetic investor/policy; never historical performance. */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createShareArmState, canonicalSha256, rationalFromDecimal, rationalMul, rationalIsInteger } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v2/contracts.js';
import { commitBuyFillShare, settleT1Share } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v2/state.js';
import { createRightsAdapter, applyRightsCommand, snapshotRights, rightsStateHash, restoreRights, combinedFreeCashFen, combinedEconomicQty, combinedTradableQty, markCombined } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/rights-lifecycle-v1/state.js';
import { auditRights } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/rights-lifecycle-v1/independent-audit.js';
import type { AdapterCommand, Evidence, RightsEvent, RightsPolicy, RightsAdapterState, RightsCommandKind, RightsCommand } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/rights-lifecycle-v1/contracts.js';

if (process.env.FAMS_RESEARCH_SANDBOX !== 'offline-v1') throw new Error('OFFLINE_SANDBOX_REQUIRED');
const checks: { name: string; passed: boolean }[] = [];
function check(name: string, condition: unknown): void { checks.push({ name, passed: !!condition }); if (!condition) throw new Error(name); }
function read<T>(p: string): T { return JSON.parse(fs.readFileSync(p, 'utf8')) as T; }
function hash(p: string): string { return createHash('sha256').update(fs.readFileSync(p)).digest('hex'); }
const inputFile = '/work/input/manifest.json';
check('frozen input identity', hash(inputFile) === '124bf52540815fffb9d3542b6aff84c6189f426b2234a46d4f4467c46e876316');
const inputs = read<{ cachedInputs: { relativePath: string; sha256: string }[] }>(inputFile);
const sourceFile = '/work/input/cache/evidence/samples/P003/qualification.json';
check('actual cached source identity', hash(sourceFile) === inputs.cachedInputs.find((e) => e.relativePath === 'evidence/samples/P003/qualification.json')?.sha256);
const rawRecord = read<{ records: { rawSha256: string; events: { kind: string; symbol: string; ratioPerShare: string; priceRaw: string; recordDate: string; exDate: string; paymentStart: string | null; paymentEnd: string; listingDate: string; originalRow: string[] }[] }[] }>(sourceFile).records[0];
const realRow = rawRecord.events.find((e) => e.kind === 'RIGHTS' && e.symbol === '600030');
check('real nonzero rights row exists; never replaced by no event', !!realRow && rationalFromDecimal(realRow.ratioPerShare).numerator > 0n);
if (!realRow) throw new Error('REAL_ROW_REQUIRED');
const sourceEvidence: Evidence = { classification: 'SOURCE_FACT', sha256: rawRecord.rawSha256, locator: 'P003/table:rights/originalRow', quote: JSON.stringify(realRow.originalRow) };
const synthetic: Evidence = { classification: 'SYNTHETIC', sha256: canonicalSha256({ fixture: 'rights-v1-explicit-synthetic-policy' }), locator: 'fixture/specification', quote: 'SYNTHETIC investor, allocation date, policy, notices and raw marks. Not observed investor activity.' };
const partialRealEvent: RightsEvent = {
  actionId: 'real-fields-600030', symbol: realRow.symbol, ratio: realRow.ratioPerShare, subscriptionPriceCny: null,
  recordDate: realRow.recordDate, exDate: realRow.exDate, paymentStart: realRow.paymentStart,
  paymentEnd: realRow.paymentEnd, allotmentDate: null, listingDate: realRow.listingDate,
  status: 'UNKNOWN', evidence: [sourceEvidence],
};
const fixtureEvent: RightsEvent = { ...partialRealEvent, actionId: 'synthetic-investor-with-real-rights-fields', status: 'IMPLEMENTED',
  subscriptionPriceCny: realRow.priceRaw, paymentStart: realRow.paymentStart ?? realRow.originalRow[5].slice(0, 10),
  allotmentDate: realRow.paymentEnd, evidence: [sourceEvidence, synthetic] };
const exact = rationalMul(rationalFromDecimal('1000'), rationalFromDecimal(fixtureEvent.ratio!)); check('fixture entitlement exact integer', rationalIsInteger(exact));
const requested = Number(exact.numerator);
const policy: RightsPolicy = { policyId: 'SYNTHETIC_ONLY_NO_REAL_STRATEGY_POLICY', classification: 'SYNTHETIC', intent: 'SUBSCRIBE', requestedQty: requested,
  paymentDate: fixtureEvent.paymentStart!, insufficientFunds: 'BLOCK', subscriptionFeeFen: 0, fractionalPolicy: 'BLOCK_UNLESS_INTEGER', valuation: 'PAID_COST_UNTIL_ALLOTMENT_RAW_PRICE_AFTER' };
const beforeRecord = new Date(fixtureEvent.recordDate!); beforeRecord.setUTCDate(beforeRecord.getUTCDate() - 1); const purchaseDate = beforeRecord.toISOString().slice(0, 10);
const initialHashes = new WeakMap<RightsAdapterState, string>();
function make(withExistingReservation = false): RightsAdapterState {
  const base = createShareArmState('SYNTHETIC_RIGHTS_INTEGRATION');
  commitBuyFillShare(base, { symbol: realRow!.symbol, quantity: 1000, referenceFen: 2000, qfqClose: 20, date: purchaseDate, orderId: 'synthetic-seed-purchase' });
  settleT1Share(base, fixtureEvent.recordDate!);
  base.dividends.set('synthetic-existing-dividend', { actionId: 'synthetic-existing-dividend', symbol: realRow!.symbol, entitledQty: 1000, grossFen: 1000, taxFen: 200, netFen: 800,
    recordDate: purchaseDate, exDate: fixtureEvent.recordDate!, payDate: fixtureEvent.listingDate!, paySessionDate: null, state: 'RECEIVABLE' });
  if (withExistingReservation) base.reservations.set('existing-base-order', { orderId: 'existing-base-order', symbol: realRow!.symbol, requestedQty: 100, reservedFen: 1000, createdAtSessionIndex: base.sessionIndex });
  const adapter = createRightsAdapter(base); initialHashes.set(adapter, canonicalSha256(adapter.initialBase)); return adapter;
}
function command(kind: RightsCommandKind, id: string, date: string, extras: Partial<RightsCommand> = {}): RightsCommand {
  return { commandId: id, kind, date, event: fixtureEvent, policy, ...extras };
}
function apply(state: RightsAdapterState, c: AdapterCommand): void { const r = applyRightsCommand(state, c); check(c.commandId + ' applied', r.status === 'APPLIED'); }
function refused(name: string, state: RightsAdapterState, c: AdapterCommand, status: 'POLICY_REQUIRED' | 'BLOCKED_REQUIRED_FACT' = 'BLOCKED_REQUIRED_FACT'): void {
  const before = rightsStateHash(state); const r = applyRightsCommand(state, c); check(name, r.status === status && rightsStateHash(state) === before);
}
function bindings(event: RightsEvent = fixtureEvent, explicitPolicy: RightsPolicy = policy) {
  return { eventSha256s: [canonicalSha256(event)], policySha256s: [canonicalSha256(explicitPolicy)], evidenceSha256s: [sourceEvidence, synthetic].map(canonicalSha256) };
}
function audit(state: RightsAdapterState, event: RightsEvent = fixtureEvent, explicitPolicy: RightsPolicy = policy): ReturnType<typeof auditRights> { return auditRights(snapshotRights(state), initialHashes.get(state)!, bindings(event, explicitPolicy)); }
const state = make(); const actualBase = state.base;
// Persist caller-side identities BEFORE the journal under audit is produced.
fs.writeFileSync('/work/rights-audit-inputs.json', JSON.stringify({
  initialBaseSha256: initialHashes.get(state), event: fixtureEvent, policy,
  evidence: [sourceEvidence, synthetic], bindings: bindings(),
  classification: 'REAL_SOURCE_FIELDS_WITH_EXPLICIT_SYNTHETIC_ENGINEERING_COMPLETION_NOT_HISTORY',
}, null, 2) + '\n');
refused('missing policy is zero-write POLICY_REQUIRED', state, { ...command('RECORD', 'missing-policy', fixtureEvent.recordDate!), policy: null }, 'POLICY_REQUIRED');
refused('partial real event cannot pass as complete', state, { ...command('RECORD', 'partial-real', fixtureEvent.recordDate!), event: partialRealEvent });
apply(state, command('RECORD', 'record', fixtureEvent.recordDate!));
check('entitlement is not a new asset or new holding', combinedEconomicQty(state, fixtureEvent.symbol) === 1000 && state.entries.get(fixtureEvent.actionId)?.paidPrincipalFen === 0);
refused('source payload drift not overwritten', state, { ...command('RESERVE', 'changed-event', policy.paymentDate), event: { ...fixtureEvent, ratio: '0.2' } });
apply(state, command('RESERVE', 'reserve', policy.paymentDate));
const reserve = state.entries.get(fixtureEvent.actionId)!.reservedFen;
refused('rights first blocks ordinary over-reservation', state, { commandId: 'ordinary-over', kind: 'ORDINARY_RESERVE', date: policy.paymentDate, orderId: 'over', symbol: fixtureEvent.symbol, quantity: 100, amountFen: combinedFreeCashFen(state) + 1 });
apply(state, { commandId: 'ordinary-safe', kind: 'ORDINARY_RESERVE', date: policy.paymentDate, orderId: 'safe', symbol: fixtureEvent.symbol, quantity: 100, amountFen: 10000 });
apply(state, command('PAY', 'pay', policy.paymentDate));
check('same accepted base cash is debited exactly once', actualBase === state.base && state.base.cashFen === (state.initialBase as { cashFen: number }).cashFen - reserve);
const afterPay = rightsStateHash(state); check('repeated pay is reused', applyRightsCommand(state, command('PAY', 'pay', policy.paymentDate)).status === 'ALREADY_RECORDED' && rightsStateHash(state) === afterPay);
refused('same command id different payload rejected', state, command('PAY', 'pay', policy.paymentDate, { quantity: 1 }));
refused('allocation without evidence writes nothing', state, command('ALLOT', 'allot-unproven', fixtureEvent.allotmentDate!, { quantity: requested }));
const exactPrice = rationalMul(rationalFromDecimal(realRow.priceRaw), rationalFromDecimal('100')); check('fixture raw mark converted without float rounding', rationalIsInteger(exactPrice));
const prices = new Map([[fixtureEvent.symbol, { closeFen: Number(exactPrice.numerator), evidence: synthetic }]]);
const beforeAllot = markCombined(state, prices);
check('paid subscription is represented at declared cost', beforeAllot.paidSubscriptionAssetFen === requested * prices.get(fixtureEvent.symbol)!.closeFen && beforeAllot.dividendAssetFen === 800);
apply(state, command('ALLOT', 'allot', fixtureEvent.allotmentDate!, { quantity: requested, fact: synthetic }));
check('subscription quantity need not be ordinary 100-share lot', requested % 100 !== 0 && state.entries.get(fixtureEvent.actionId)!.allottedQty === requested);
check('allotment replaces cost asset, never double counts', markCombined(state, prices).combinedEquityFen === beforeAllot.combinedEquityFen && markCombined(state, prices).paidSubscriptionAssetFen === 0);
settleT1Share(state.base, fixtureEvent.allotmentDate!);
check('ordinary T+1 does not unlock rights', combinedTradableQty(state, fixtureEvent.symbol) === 1000);
refused('unlisted rights cannot sell', state, command('SELL', 'sell-unlisted', fixtureEvent.allotmentDate!, { quantity: requested, rawPriceFen: 1500, fact: synthetic }));
const beforeList = markCombined(state, prices).combinedEquityFen;
apply(state, command('LIST', 'list', fixtureEvent.listingDate!));
check('listing changes availability not total assets', markCombined(state, prices).combinedEquityFen === beforeList && combinedTradableQty(state, fixtureEvent.symbol) === 1000 + requested);
const snap = snapshotRights(state); const persisted = '/work/rights-before-sales.json'; fs.writeFileSync(persisted, JSON.stringify(snap));
const restored = restoreRights(read<typeof snap>(persisted), canonicalSha256(snap));
check('restore keeps idempotent pay receipt', applyRightsCommand(restored, command('PAY', 'pay', policy.paymentDate)).status === 'ALREADY_RECORDED');
apply(state, command('SELL', 'sell-lot', fixtureEvent.listingDate!, { quantity: 100, rawPriceFen: 1500, fact: synthetic }));
apply(state, command('SELL', 'sell-remaining-odd-lot', fixtureEvent.listingDate!, { quantity: requested - 100, rawPriceFen: 1500, fact: synthetic }));
check('sold rights do not remain in economic quantity', combinedEconomicQty(state, fixtureEvent.symbol) === 1000);
const positiveAudit = audit(state); check('independent journal reconstructs combined cash shares basis', positiveAudit.ok);
for (const mode of ['cash', 'quantity', 'fee', 'date'] as const) {
  const changed = structuredClone(snapshotRights(state));
  if (mode === 'cash') changed.base = { ...changed.base, cashFen: changed.base.cashFen + 1 };
  if (mode === 'quantity') changed.entries[0][1].soldQty++;
  if (mode === 'fee') changed.journal.find((e) => e.command.kind === 'PAY')!.cashAfterFen++;
  if (mode === 'date') {
    const row = changed.journal.find((e) => e.command.kind === 'LIST')!; row.command.date = fixtureEvent.allotmentDate!; row.payloadSha256 = canonicalSha256(row.command);
  }
  check('independent audit rejects tampered ' + mode, !auditRights(changed, initialHashes.get(state)!, bindings()).ok);
}
const ordinaryFirst = make(); apply(ordinaryFirst, { commandId: 'ordinary-first', kind: 'ORDINARY_RESERVE', date: fixtureEvent.recordDate!, orderId: 'first', symbol: fixtureEvent.symbol, quantity: 100, amountFen: ordinaryFirst.base.cashFen });
apply(ordinaryFirst, command('RECORD', 'record-first-case', fixtureEvent.recordDate!)); refused('ordinary first blocks rights double spending', ordinaryFirst, command('RESERVE', 'rights-over', policy.paymentDate));
const refund = make(); apply(refund, command('RECORD', 'refund-record', fixtureEvent.recordDate!)); apply(refund, command('RESERVE', 'refund-reserve', policy.paymentDate)); apply(refund, command('PAY', 'refund-pay', policy.paymentDate));
apply(refund, command('CANCEL', 'cancel-paid', policy.paymentDate, { fact: synthetic }));
check('cancellation does not invent a refund', refund.base.cashFen < (refund.initialBase as { cashFen: number }).cashFen && markCombined(refund, prices).paidSubscriptionAssetFen > 0);
refused('refund cannot exceed paid principal', refund, command('REFUND', 'refund-over', policy.paymentDate, { refundPrincipalFen: reserve + 1, refundFeeFen: 0, fact: synthetic }));
apply(refund, command('REFUND', 'refund-fact', policy.paymentDate, { refundPrincipalFen: reserve, refundFeeFen: 0, fact: synthetic })); check('actual refund posts once and conserves funds', refund.base.cashFen === (refund.initialBase as { cashFen: number }).cashFen && audit(refund).ok);
const decline = make(); const declinePolicy = { ...policy, intent: 'DECLINE' as const, requestedQty: 0 };
apply(decline, command('RECORD', 'decline-record', fixtureEvent.recordDate!, { policy: declinePolicy })); apply(decline, command('DECLINE', 'decline', fixtureEvent.recordDate!, { policy: declinePolicy })); check('explicit decline creates no money or rights shares', audit(decline, fixtureEvent, declinePolicy).ok && decline.base.cashFen === (decline.initialBase as { cashFen: number }).cashFen);
const fractional = make(); refused('unknown fractional allocation not rounded', fractional, command('RECORD', 'fractional', fixtureEvent.recordDate!, { event: { ...fixtureEvent, ratio: '0.1505' } }));
const provenFraction = make(); const fractionalPolicy: RightsPolicy = { ...policy, fractionalPolicy: 'PROVEN_ALLOCATION', fractionalAllocation: { integerEntitlement: requested, unallocatedExact: '1/2', disposition: 'SYNTHETIC_PROVEN_HALF_SHARE_NOT_ALLOCATED_NO_CASH', evidence: synthetic } };
apply(provenFraction, command('RECORD', 'proven-fractional-record', fixtureEvent.recordDate!, { event: { ...fixtureEvent, ratio: '0.1505', evidence: [synthetic] }, policy: fractionalPolicy }));
check('explicit fractional disposition retained and independently reconstructed', audit(provenFraction, { ...fixtureEvent, ratio: '0.1505', evidence: [synthetic] }, fractionalPolicy).ok && provenFraction.entries.get(fixtureEvent.actionId)?.policy.fractionalAllocation?.unallocatedExact === '1/2');
const pricePrecision = make(); refused('sub-cent subscription price not silently rounded', pricePrecision, command('RECORD', 'precision', fixtureEvent.recordDate!, { event: { ...fixtureEvent, subscriptionPriceCny: '14.431' } }));
const expire = make(); apply(expire, command('RECORD', 'expiry-record', fixtureEvent.recordDate!)); apply(expire, command('RESERVE', 'expiry-reserve', policy.paymentDate));
const expiryDate = new Date(fixtureEvent.paymentEnd!); expiryDate.setUTCDate(expiryDate.getUTCDate() + 1);
apply(expire, command('EXPIRE', 'expiry', expiryDate.toISOString().slice(0, 10))); check('expiry releases reservation without inventing money', audit(expire).ok && combinedFreeCashFen(expire) === expire.base.cashFen);
const cancelUnpaid = make(); apply(cancelUnpaid, command('RECORD', 'cancel-unpaid-record', fixtureEvent.recordDate!)); apply(cancelUnpaid, command('RESERVE', 'cancel-unpaid-reserve', policy.paymentDate));
apply(cancelUnpaid, command('CANCEL', 'cancel-unpaid', policy.paymentDate, { fact: synthetic })); check('prepayment cancellation releases only reservation', audit(cancelUnpaid).ok && cancelUnpaid.base.cashFen === (cancelUnpaid.initialBase as { cashFen: number }).cashFen);
let missingReferenceRejected = false;
try { markCombined(state, new Map()); } catch { missingReferenceRejected = true; }
check('missing raw reference never becomes a zero mark', missingReferenceRejected);
check('legacy controller is not declared wired', state.legacyControllerWired === false);
// F2: shares can be fully sold while the unallotted paid claim remains refundable.
const partial = make(); apply(partial, command('RECORD', 'partial-record', fixtureEvent.recordDate!)); apply(partial, command('RESERVE', 'partial-reserve', policy.paymentDate)); apply(partial, command('PAY', 'partial-pay', policy.paymentDate));
apply(partial, command('ALLOT', 'partial-allot', fixtureEvent.allotmentDate!, { quantity: 100, fact: synthetic })); apply(partial, command('LIST', 'partial-list', fixtureEvent.listingDate!));
apply(partial, command('SELL', 'partial-sold', fixtureEvent.listingDate!, { quantity: 100, rawPriceFen: 1500, fact: synthetic }));
const unallottedRefund = (requested - 100) * Number(exactPrice.numerator); const beforePartialRefund = markCombined(partial, prices).combinedEquityFen;
refused('sold partial allotment cannot over-refund', partial, command('REFUND', 'partial-over-refund', fixtureEvent.listingDate!, { refundPrincipalFen: unallottedRefund + 1, refundFeeFen: 0, fact: synthetic }));
const partialRefundCommand = command('REFUND', 'partial-refund', fixtureEvent.listingDate!, { refundPrincipalFen: unallottedRefund, refundFeeFen: 0, fact: synthetic }); apply(partial, partialRefundCommand);
check('sold partial allotment refund releases claim without changing equity', audit(partial).ok && markCombined(partial, prices).paidSubscriptionAssetFen === 0 && markCombined(partial, prices).combinedEquityFen === beforePartialRefund);
const partialHash = rightsStateHash(partial); check('partial sold refund duplicate is idempotent', applyRightsCommand(partial, partialRefundCommand).status === 'ALREADY_RECORDED' && rightsStateHash(partial) === partialHash);
refused('partial refund changed payload is zero write', partial, { ...partialRefundCommand, refundPrincipalFen: unallottedRefund - 1 });
// F3: re-sign the entire journal/entries/receipts; frozen external inputs still win.
function resign(snapshot: ReturnType<typeof snapshotRights>): void {
  for (const row of snapshot.journal) row.payloadSha256 = canonicalSha256(row.command);
  snapshot.receipts = snapshot.journal.map((row) => [row.command.commandId, row.payloadSha256] as [string, string]).sort(([a], [b]) => a.localeCompare(b));
  for (const [, entry] of snapshot.entries) { entry.eventSha256 = canonicalSha256(entry.event); entry.policySha256 = canonicalSha256(entry.policy); }
}
const recordOnly = make(); apply(recordOnly, command('RECORD', 'record-only', fixtureEvent.recordDate!));
for (const field of ['classification', 'valuation', 'insufficientFunds', 'fractionalPolicy'] as const) {
  const changed = structuredClone(snapshotRights(recordOnly));
  for (const row of changed.journal) if ('policy' in row.command && row.command.policy) delete (row.command.policy as unknown as Record<string, unknown>)[field];
  for (const [, entry] of changed.entries) delete (entry.policy as unknown as Record<string, unknown>)[field]; resign(changed);
  check('self-signed incomplete policy cannot replace frozen ' + field, !auditRights(changed, initialHashes.get(recordOnly)!, bindings()).ok);
  const invalidPolicy = changed.entries[0][1].policy;
  check('audit independently validates policy field ' + field, !auditRights(changed, initialHashes.get(recordOnly)!, bindings(fixtureEvent, invalidPolicy)).ok);
}
const evidenceChanged = structuredClone(snapshotRights(state)); const allotRow = evidenceChanged.journal.find((r) => r.command.kind === 'ALLOT')!;
if ('fact' in allotRow.command) allotRow.command.fact = { ...synthetic, quote: 'SELF-SIGNED SUBSTITUTE' }; resign(evidenceChanged);
check('audit rejects re-signed substituted fact against external identities', !auditRights(evidenceChanged, initialHashes.get(state)!, bindings()).ok);
const invalidEvidence = structuredClone(snapshotRights(state)); const badRow = invalidEvidence.journal.find((r) => r.command.kind === 'ALLOT')!;
const emptyFact = { ...synthetic, quote: '' }; if ('fact' in badRow.command) badRow.command.fact = emptyFact; resign(invalidEvidence);
check('audit rejects missing evidence shape even when external hash includes it', !auditRights(invalidEvidence, initialHashes.get(state)!, { ...bindings(), evidenceSha256s: [...bindings().evidenceSha256s, canonicalSha256(emptyFact)] }).ok);
const badFractionEvent = { ...fixtureEvent, ratio: '0.1495', evidence: [synthetic] }; const badFractionPolicy: RightsPolicy = { ...fractionalPolicy, fractionalAllocation: { ...fractionalPolicy.fractionalAllocation!, unallocatedExact: '-1/2' } };
const badFractionSnapshot = structuredClone(snapshotRights(provenFraction));
for (const row of badFractionSnapshot.journal) if ('event' in row.command) { row.command.event = badFractionEvent; row.command.policy = badFractionPolicy; }
for (const [, entry] of badFractionSnapshot.entries) { entry.event = badFractionEvent; entry.policy = badFractionPolicy; entry.entitlementExact = '149.5'; } resign(badFractionSnapshot);
check('audit rejects self-consistent negative fractional remainder', !auditRights(badFractionSnapshot, initialHashes.get(provenFraction)!, bindings(badFractionEvent, badFractionPolicy)).ok);
// F4: original reservations retain their entire identity, not only the cash amount.
const priorReservation = make(true); apply(priorReservation, command('RECORD', 'prior-reservation-record', fixtureEvent.recordDate!));
check('untouched full original reservation audits', audit(priorReservation).ok);
for (const field of ['symbol', 'requestedQty', 'createdAtSessionIndex'] as const) {
  const changed = structuredClone(snapshotRights(priorReservation)); const reservation = changed.base.reservations[0] as unknown as Record<string, unknown>;
  reservation[field] = field === 'symbol' ? '000002' : Number(reservation[field]) + 1;
  check('audit rejects original reservation non-money drift ' + field, !auditRights(changed, initialHashes.get(priorReservation)!, bindings()).ok);
}
const result = { scopeId: 'LEADER_ACTION_FIELDS_RIGHTS_20261116', status: 'PASSED_TARGETED_ACCOUNTING_COMPONENTS', checks,
  passed: checks.length, failed: 0, realSource: { symbol: realRow.symbol, ratio: realRow.ratioPerShare, sourceRawSha256: rawRecord.rawSha256, originalRow: realRow.originalRow },
  realEvent: partialRealEvent, syntheticCompletion: { fieldProvenance: { status: 'SYNTHETIC_IMPLEMENTATION', subscriptionPriceUnit: 'SYNTHETIC_PER_SHARE_FOR_ENGINEERING_UNTIL_PDF_JOIN', allotmentDate: 'SYNTHETIC_PAYMENT_END_FOR_ENGINEERING' }, investorHolding: 'SYNTHETIC_1000_SHARES', policy },
  independentAudit: positiveAudit, finalSnapshot: snapshotRights(state), realRightsStrategyPolicyReady: false, legacyControllerWired: false, economicReady: false, newEconomicRuns: 0, networkRequests: 0, productionAccess: false };
fs.writeFileSync('/work/rights-controls.json', JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify({ status: result.status, passed: checks.length, failed: 0, newEconomicRuns: 0, realRightsStrategyPolicyReady: false }));
