/** Pure ex-open accounting plan. It never edits a REAL_PROJECTION or calls a strategy. */
import { canonicalSha256, rational, rationalFromDecimal, rationalMul, rationalSub, rationalToDecimalString } from '../daily-control-v2/contracts.js';
import type { Rational } from '../daily-control-v2/contracts.js';
import { cashDividendAmounts } from '../daily-control-v2/state.js';
import { freezeTree, loadPolicy, need, selectProfile } from './policy.js';

export interface EventFacts {
 eventId: string; symbol: string; recordDate: string; exDate: string;
 cashGrossPerShareCny: string | null; bonusRatio: string | null; reserveRatio: string | null;
 cashConflicted: boolean; sourcePayDate: string | null; sourceListingDate: string | null;
 sourceShareTax: { totalFen: number; recognitionDate: string; debitDate: string } | null;
 sourceAllocation: { bonusQty: number; reserveQty: number } | null;
}
export interface ModelContext {
 kind: 'SOURCE_EVENT_WITH_MODELLED_ACCOUNT' | 'SYNTHETIC_COMPONENT_FIXTURE';
 calendar: readonly string[]; exSessionIndex: number; entitledQty: number;
 cashFen: number; ordinaryReservedFen: number; basisFen: number;
}
export interface ModelInput { facts: EventFacts; context: ModelContext; }
export interface ExternalBinding { inputSha256: string; policySha256: string; }
const iso = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v;
function integer(n: unknown, label: string): asserts n is number { need(Number.isSafeInteger(n) && Number(n) >= 0, `SAFE_NONNEGATIVE_INTEGER:${label}`); }
function toNumber(n: bigint): number { need(n >= 0n && n <= BigInt(Number.MAX_SAFE_INTEGER), 'INTEGER_OVERFLOW'); return Number(n); }
function decimal(v: string | null, label: string): Rational {
 need(typeof v === 'string' && v.length <= 128, `SOURCE_DECIMAL_REQUIRED:${label}`);
 const r = rationalFromDecimal(v); need(r.numerator >= 0n, `NEGATIVE_SOURCE_VALUE:${label}`); return r;
}
function allocation(r: Rational, ceil: boolean): number { return toNumber((r.numerator + (ceil ? r.denominator - 1n : 0n)) / r.denominator); }
function exactObject(v: unknown, keys: string[], label: string): void {
 need(!!v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).sort().join('|') === [...keys].sort().join('|'), `EXACT_SCHEMA:${label}`);
}
export function planModelEvent(input: ModelInput, rawPolicy: unknown, profileId: string, binding: ExternalBinding) {
 need(binding.inputSha256 === canonicalSha256(input), 'EXTERNAL_INPUT_HASH_MISMATCH');
 const policy = loadPolicy(rawPolicy, binding.policySha256); const profile = selectProfile(policy, profileId);
 exactObject(input, ['facts', 'context'], 'input'); const { facts: f, context: c } = input;
 exactObject(f, ['eventId','symbol','recordDate','exDate','cashGrossPerShareCny','bonusRatio','reserveRatio','cashConflicted','sourcePayDate','sourceListingDate','sourceShareTax','sourceAllocation'], 'facts');
 exactObject(c, ['kind','calendar','exSessionIndex','entitledQty','cashFen','ordinaryReservedFen','basisFen'], 'context');
 need(/^[a-f0-9]{64}$/.test(f.eventId) && /^[0-9]{6}$/.test(f.symbol) && iso(f.recordDate) && iso(f.exDate) && f.recordDate < f.exDate, 'EVENT_IDENTITY_DATES');
 need(['SOURCE_EVENT_WITH_MODELLED_ACCOUNT','SYNTHETIC_COMPONENT_FIXTURE'].includes(c.kind), 'ORIGIN_REQUIRED_NO_REAL_AS_SYNTHETIC');
 need(Array.isArray(c.calendar) && c.calendar.length > 0 && c.calendar.length <= 10000 && c.calendar.every((d,i) => iso(d) && (i === 0 || d > c.calendar[i-1])), 'CONFIRMED_CALENDAR_REQUIRED');
 integer(c.exSessionIndex,'session'); need(c.calendar[c.exSessionIndex] === f.exDate && c.calendar.includes(f.recordDate), 'EVENT_CALENDAR_BINDING');
 for (const [k,v] of Object.entries({entitled:c.entitledQty,cash:c.cashFen,reserved:c.ordinaryReservedFen,basis:c.basisFen})) integer(v,k);
 need(c.ordinaryReservedFen <= c.cashFen && typeof f.cashConflicted === 'boolean' && !f.cashConflicted, 'CASH_CONFLICT_OR_RESERVATION');
 const gross = decimal(f.cashGrossPerShareCny,'gross'); const bonus = decimal(f.bonusRatio,'bonus'); const reserve = decimal(f.reserveRatio,'reserve');
 const exactBonus = rationalMul(rational(c.entitledQty), bonus); const exactReserve = rationalMul(rational(c.entitledQty), reserve);
 const hasShareRatio = bonus.numerator > 0n || reserve.numerator > 0n;
 need(!hasShareRatio || (iso(f.sourceListingDate) && f.sourceListingDate >= f.exDate), 'SOURCE_LISTING_DATE_REQUIRED');
 need(f.sourceListingDate === null || iso(f.sourceListingDate), 'INVALID_LISTING_DATE');
 const ceil = profile.fractionAllocation === 'CEIL_COMPONENTS';
 let bonusQty = allocation(exactBonus,ceil); let reserveQty = allocation(exactReserve,ceil);
 if (f.sourceAllocation !== null) {
  exactObject(f.sourceAllocation,['bonusQty','reserveQty'],'source-allocation'); integer(f.sourceAllocation.bonusQty,'source-bonus'); integer(f.sourceAllocation.reserveQty,'source-reserve');
  need(f.sourceAllocation.bonusQty >= allocation(exactBonus,false) && f.sourceAllocation.bonusQty <= allocation(exactBonus,true)
   && f.sourceAllocation.reserveQty >= allocation(exactReserve,false) && f.sourceAllocation.reserveQty <= allocation(exactReserve,true), 'SOURCE_ALLOCATION_OUTSIDE_ENTITLEMENT_NEIGHBOURS');
  bonusQty=f.sourceAllocation.bonusQty; reserveQty=f.sourceAllocation.reserveQty;
 }
 const newQty=toNumber(BigInt(bonusQty)+BigInt(reserveQty));
 const adjustmentBonus=rationalSub(rational(bonusQty),exactBonus); const adjustmentReserve=rationalSub(rational(reserveQty),exactReserve);
 let shareChargeFen=toNumber(20n * (profile.unknownShareCharge === 'BONUS_ONLY_20_FEN' ? BigInt(bonusQty) : BigInt(newQty)));
 let taxDebitDate=f.exDate;
 if (f.sourceShareTax !== null) {
  exactObject(f.sourceShareTax,['totalFen','recognitionDate','debitDate'],'source-tax'); integer(f.sourceShareTax.totalFen,'source-tax');
  need(f.sourceShareTax.recognitionDate === f.exDate && iso(f.sourceShareTax.debitDate) && f.sourceShareTax.debitDate >= f.exDate, 'SOURCE_TAX_DATE_REQUIRED');
  need(c.entitledQty !== 0 || f.sourceShareTax.totalFen === 0, 'NONZERO_TAX_ON_ZERO_ENTITLEMENT');
  shareChargeFen=f.sourceShareTax.totalFen; taxDebitDate=f.sourceShareTax.debitDate;
 }
 const immediateTaxDebitFen=taxDebitDate === f.exDate ? shareChargeFen : 0;
 need(c.cashFen-c.ordinaryReservedFen >= shareChargeFen, 'INSUFFICIENT_UNRESERVED_CASH_FOR_SHARE_CHARGE');
 const dividend=cashDividendAmounts(rationalToDecimalString(gross),c.entitledQty);
 for (const [k,v] of Object.entries(dividend)) integer(v,'cash-dividend-'+k);
 need(dividend.grossFen === dividend.netFen+dividend.taxFen, 'CASH_DIVIDEND_CONSERVATION');
 need(f.sourcePayDate === null || (iso(f.sourcePayDate) && f.sourcePayDate >= f.exDate), 'SOURCE_PAY_DATE_INVALID');
 const hasCashEntitlement=dividend.grossFen > 0;
 const targetPayIndex=!hasCashEntitlement ? -1 : f.sourcePayDate === null ? c.exSessionIndex+profile.unknownPayLagSessions : c.calendar.findIndex(d => d >= f.sourcePayDate!);
 const paySessionIndex=targetPayIndex < 0 || targetPayIndex >= c.calendar.length ? null : targetPayIndex;
 const availableTarget=!hasCashEntitlement || targetPayIndex < 0 ? null : targetPayIndex+1;
 const availableSessionIndex=availableTarget === null || availableTarget >= c.calendar.length ? null : availableTarget;
 const availableRemainingSessions=availableTarget !== null && availableTarget >= c.calendar.length ? availableTarget-(c.calendar.length-1) : null;
 const payRemainingSessions=hasCashEntitlement && f.sourcePayDate === null && paySessionIndex === null ? targetPayIndex-(c.calendar.length-1) : null;
 return freezeTree({
  version:policy.version, kind:'MODEL_ACCOUNT_EVENT_PLAN' as const, profileId:profile.id,
  eventId:f.eventId, symbol:f.symbol, inputSha256:binding.inputSha256, policySha256:binding.policySha256,
  origin:c.kind, sourceFactsPreserved:structuredClone(f), basisBeforeFen:c.basisFen, basisAfterFen:c.basisFen,
  exactBonusQty:rationalToDecimalString(exactBonus), exactReserveQty:rationalToDecimalString(exactReserve), bonusQty,reserveQty,newQty,
  allocationClassification:f.sourceAllocation === null ? 'MODEL_ASSUMPTION' : 'BOUND_SOURCE_INPUT',
  allocationAdjustment:{bonus:rationalToDecimalString(adjustmentBonus),reserve:rationalToDecimalString(adjustmentReserve),meaning:'ALLOCATED_MINUS_EXACT_ENTITLEMENT_NOT_CASH_OR_PROFIT'},
  shareCharge:{totalFen:shareChargeFen,recognitionDate:f.exDate,debitDate:taxDebitDate,classification:f.sourceShareTax === null ? 'MODEL_ASSUMPTION' : 'BOUND_SOURCE_INPUT',
   interpretation:f.sourceShareTax === null ? '20_FEN_HYPOTHETICAL_CHARGE_NOT_LEGAL_TAX_OR_MAXIMUM' : 'SOURCE_OVERRIDE_NOT_GENERAL_TAX_POLICY'},
  cashAtExOpen:{cashFen:c.cashFen-immediateTaxDebitFen,ordinaryReservedFen:c.ordinaryReservedFen,taxReservedFen:shareChargeFen-immediateTaxDebitFen,
   freeCashFen:c.cashFen-c.ordinaryReservedFen-shareChargeFen,futureDividendNotSpendable:true},
  dividend:{...dividend,taxClassification:'INHERITED_20PCT_DIAGNOSTIC_NOT_ACTUAL_WITHHOLDING',sourcePayDate:f.sourcePayDate,
   timingClassification:!hasCashEntitlement ? 'NO_CASH_ENTITLEMENT' : f.sourcePayDate === null ? 'MODEL_ASSUMPTION' : 'SOURCE_DATE_WITH_MODEL_NEXT_OPEN_AVAILABILITY',paySessionIndex,
   paySessionDate:paySessionIndex === null ? null : c.calendar[paySessionIndex],availableSessionIndex,
   availableSessionDate:availableSessionIndex === null ? null : c.calendar[availableSessionIndex],pendingBeyondWindow:hasCashEntitlement && availableSessionIndex === null,payRemainingSessions,availableRemainingSessions,
   distanceBasis:hasCashEntitlement && targetPayIndex < 0 ? 'SOURCE_PAY_DATE_BEYOND_CONFIRMED_CALENDAR_DISTANCE_UNPROVEN' : 'CONFIRMED_INDEX_OR_SYMBOLIC_MODEL_SESSION_DISTANCE'},
  sourceFactsNewlyQualified:false,legacyBookingAllowed:false,fullHistoryAuthorized:false,performanceComputed:false,strictReturnBoundsClaimed:false,
 });
}
