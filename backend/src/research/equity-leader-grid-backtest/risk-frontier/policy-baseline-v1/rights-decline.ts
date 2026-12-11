import { canonicalSha256, rationalFromDecimal, rationalMul, rationalToDecimalString } from '../daily-control-v2/contracts.js';
import type { ShareArmState } from '../daily-control-v2/contracts.js';
import { economicQtyOf, snapshotShareArmState } from '../daily-control-v2/state.js';
import { deriveDependencies } from './dependencies.js';
import { need } from './contracts.js';
import type { RightsCatalogEvent, BranchPolicy, Bindings } from './contracts.js';
export interface DeclineReceipt { inputSha256: string; eventId: string; symbol: string; recordDate: string; exDate: string; potentialExactRightsQty: string; quantityMeaning: 'UNEXERCISED_POTENTIAL_NOT_ALLOTMENT'; cashDebitFen: 0; sharesCredited: 0; compensationFen: 0; baseBeforeSha256: string; baseAfterSha256: string; }
export interface DeclineLedger { receipts: Map<string, DeclineReceipt>; }
const active = new WeakSet<DeclineLedger>();
export async function recordDecline(ledger: DeclineLedger, base: ShareArmState, event: RightsCatalogEvent, policy: BranchPolicy, binding: Bindings) {
 if (active.has(ledger)) return { status: 'ALREADY_RUNNING' as const, receipt: null };
 active.add(ledger);
 try {
  await Promise.resolve();
  const proof = deriveDependencies(event, policy, { orders: 'NONE', reference: 'UNAVAILABLE' }, binding);
  need(policy.intent === 'DECLINE' && proof.missing.length === 0, 'DECLINE_REQUIRED_FACTS');
  const inputSha256 = canonicalSha256({ event, policy, binding }); const old = ledger.receipts.get(event.eventId);
  if (old) { need(old.inputSha256 === inputSha256, 'DECLINE_INPUT_DRIFT'); return { status: 'ALREADY_RECORDED' as const, receipt: structuredClone(old) }; }
  const before = canonicalSha256(snapshotShareArmState(base)); const holding = base.holdings.get(event.symbol);
  const eligible = holding ? economicQtyOf(holding) : rationalFromDecimal('0');
  const potential = rationalMul(eligible, rationalFromDecimal(String(event.fields.ratio!.value)));
  const receipt: DeclineReceipt = { inputSha256, eventId: event.eventId, symbol: event.symbol, recordDate: String(event.fields.recordDate!.value), exDate: String(event.fields.exDate!.value), potentialExactRightsQty: rationalToDecimalString(potential), quantityMeaning: 'UNEXERCISED_POTENTIAL_NOT_ALLOTMENT', cashDebitFen: 0, sharesCredited: 0, compensationFen: 0, baseBeforeSha256: before, baseAfterSha256: canonicalSha256(snapshotShareArmState(base)) };
  need(receipt.baseAfterSha256 === before, 'DECLINE_BASE_CHANGED'); ledger.receipts.set(event.eventId, receipt);
  return { status: 'RECORDED' as const, receipt };
 } finally { active.delete(ledger); }
}
export function restoreDeclines(rows: [string, DeclineReceipt][], externalSha256: string): DeclineLedger {
 need(canonicalSha256(rows) === externalSha256 && new Set(rows.map(([key]) => key)).size === rows.length, 'DECLINE_RESTORE_BINDING');
 for (const [key,r] of rows) need(key === r.eventId && r.cashDebitFen === 0 && r.sharesCredited === 0 && r.compensationFen === 0 && r.baseBeforeSha256 === r.baseAfterSha256, 'DECLINE_RESTORE_ECONOMIC_EFFECT');
 return { receipts: new Map(structuredClone(rows)) };
}
