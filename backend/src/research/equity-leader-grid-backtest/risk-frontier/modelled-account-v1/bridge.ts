import { createHash } from 'node:crypto';
/** Model-account bridge. No strategy runner, provider, database, or real-history producer. */
import { canonicalSha256, createShareArmState, rational, rationalAdd, rationalFromDecimal, rationalMul, rationalSub, rationalToDecimalString, resolveApplicableLimit, resolveLimitFor, shareDatasetCanonicalObject } from '../daily-control-v2/contracts.js';
import type { ShareArmState, ShareDataset, Rational } from '../daily-control-v2/contracts.js';
import { economicQtyOf, integerQtyOf, refreshBuckets, reservedFenShare, settleT1Share, createReservationShare, releaseReservationShare, commitBuyFillShare, commitSellFillShare, buyCashCostFen, sellCashProceedsFen, feeFen, markToMarketShare, accountEquityFenShare } from '../daily-control-v2/state.js';
import { payShareTaxesShare, applyListingUnlocks, listingUnlocksForSession } from '../daily-control-v2/actions.js';
import { planModelEvent } from './plan.js';
import type { EventFacts, ModelInput } from './plan.js';
import { loadPolicy, need, selectProfile } from './policy.js';
import type { ModelPolicy } from './policy.js';

import { executeDueOrdersShare } from '../daily-control-v2/session.js';
import type { ShareOrderAttempt, ShareFillRecord, ShareOrderConversion } from '../daily-control-v2/session.js';
import type { ShareOrderIntent } from '../daily-control-v2/decision.js';

import { executeReferenceAware } from '../policy-baseline-v1/execution.js';
import type { RightsReference } from '../policy-baseline-v1/execution.js';
import { recordDecline, restoreDeclines } from '../policy-baseline-v1/rights-decline.js';
import type { DeclineLedger } from '../policy-baseline-v1/rights-decline.js';
import { validateEvent, validatePolicy } from '../policy-baseline-v1/contracts.js';
import type { RightsCatalogEvent, BranchPolicy, Bindings } from '../policy-baseline-v1/contracts.js';
export interface BoundRights { event:RightsCatalogEvent; policy:BranchPolicy; binding:Bindings; }

export interface DividendReference { eventId:string; symbol:string; exDate:string; referenceFen:number; role:'DIVIDEND_EX_REFERENCE'; sourceSha256:string; availableAt:string; classification:'SOURCE_REFERENCE'|'SYNTHETIC'; }
export interface OpenOrders { intents:readonly ShareOrderIntent[]; dividendReferences:readonly DividendReference[]; expectedReferenceHashes:Readonly<Record<string,string>>; rightsReferences?:readonly RightsReference[]; expectedRightsReferenceHashes?:Readonly<Record<string,string>>; }
const EMPTY_ORDERS:OpenOrders={intents:[],dividendReferences:[],expectedReferenceHashes:{}};
export interface BridgeBinding { sourceSha256: string; policySha256: string; calendarSha256: string; datasetSha256: string; eventsSha256: string; rightsSha256: string; zeroPruningProofSha256: string|null; origin: ModelInput['context']['kind']; profileId: string; }
export interface BoundEvent { facts: EventFacts; sourceSha256: string; }
type Plan = ReturnType<typeof planModelEvent>;
interface Entitlement { eventHash: string; quantity: number; basis: Rational; issued: boolean; }
interface CashClaim { eventId: string; netFen: number; payIndex: number | null; availableIndex: number | null; state: 'RECEIVABLE' | 'PENDING' | 'AVAILABLE'; plan: Plan; }
interface Receipt { inputHash: string; beforeHash: string; afterHash: string; detail: unknown; }
interface BridgeState { lastMarks:Map<string,number>; declines:DeclineLedger; base: ShareArmState; entitlements: Map<string, Entitlement>; cash: Map<string, CashClaim>; receipts: Map<string, Receipt>; journal: unknown[]; nextIndex: number; nextPhase: 'OPEN' | 'CLOSE'; }

/** Tagged encoding preserves exact integers, rationals and Map identity on restore. */
function encode(value: unknown): unknown {
 if (typeof value === 'bigint') return { $bridgeBigInt: value.toString() };
 if (value instanceof Map) return { $bridgeMap: [...value].sort(([a],[b])=>String(a).localeCompare(String(b))).map(([k,v])=>[k,encode(v)]) };
 if (Array.isArray(value)) return value.map(encode);
 if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,encode(v)]));
 return value;
}
function decode(value: unknown): unknown {
 if (Array.isArray(value)) return value.map(decode);
 if (value && typeof value === 'object') {
  const v=value as Record<string,unknown>;
  if ('$bridgeBigInt' in v) { need(Object.keys(v).length===1 && typeof v.$bridgeBigInt==='string' && /^-?(0|[1-9]\d*)$/.test(v.$bridgeBigInt),'RESTORE_BIGINT');return BigInt(v.$bridgeBigInt); }
  if ('$bridgeMap' in v) { need(Object.keys(v).length===1 && Array.isArray(v.$bridgeMap),'RESTORE_MAP');return new Map(v.$bridgeMap.map((p:unknown)=>{need(Array.isArray(p)&&p.length===2,'RESTORE_MAP_PAIR');return [p[0],decode(p[1])];})); }
  return Object.fromEntries(Object.entries(v).map(([k,x])=>[k,decode(x)]));
 }
 return value;
}
const digest=(value:unknown):string=>canonicalSha256(encode(value));
const hash=(s:string):boolean=>/^[a-f0-9]{64}$/.test(s);
function safe(n:number,label:string):void {need(Number.isSafeInteger(n)&&n>=0,'SAFE_NONNEGATIVE:'+label);}

/** A single explicit DIV reference delta. Ordinary orders still use the accepted executor. */
export function executeDividendOrder(state:ShareArmState,dataset:ShareDataset,index:number,intent:ShareOrderIntent,event:BoundEvent,reference:DividendReference,ceil:boolean):{attempts:ShareOrderAttempt[];fills:ShareFillRecord[];modelOrderConversion:unknown} {
 const date=dataset.calendar[index];const st=dataset.stStatus.get(intent.symbol)?.[index]??'UNKNOWN';
 const limit=resolveApplicableLimit(intent.symbol,date,st,dataset.priceLimitRules,dataset.sessionOverrides);need(limit.ok,'DATED_LIMIT_RULE_REQUIRED');
 const open=dataset.rawOpenFen.get(intent.symbol)?.[index]??null;const volume=dataset.rawVolume.get(intent.symbol)?.[index]??null;
 const reserved=state.reservations.get(intent.orderId)?.reservedFen??0;const reservedBefore=reservedFenShare(state);
 const bonus=rationalFromDecimal(event.facts.bonusRatio!);const reserve=rationalFromDecimal(event.facts.reserveRatio!);const hasShares=bonus.numerator>0n||reserve.numerator>0n;
 const factor=rationalAdd(rational(1),rationalAdd(bonus,reserve));const exact=rationalMul(rational(intent.requestedQty),factor);
 const modelled=Number((exact.numerator+(ceil?exact.denominator-1n:0n))/exact.denominator);safe(modelled,'converted order');
 const requested=hasShares?(intent.side==='buy'||!intent.fullLiquidationIntent?Math.floor(modelled/100)*100:modelled):intent.requestedQty;
 const h=state.holdings.get(intent.symbol);const tradable=h?integerQtyOf(h.tradableQty)??0:0;const economic=h?integerQtyOf(economicQtyOf(h))??0:0;
 const conversion:ShareOrderConversion|null=hasShares?{orderId:intent.orderId,symbol:intent.symbol,actionId:event.facts.eventId,factor:rationalToDecimalString(factor),originalRequestedQty:intent.requestedQty,exactConvertedQty:rationalToDecimalString(exact),quantizedQty:requested,tradableLimitQty:intent.side==='sell'?tradable:0,filledQty:0,expiredQty:0,reservationBeforeFen:reservedBefore,reservationAfterFen:reservedBefore}:null;
 let qty=0;let reason='TRADEABLE';
 if(intent.side==='sell') {
  if(!h)reason='NO_POSITION';else if(requested<=0)reason='MIN_LOT_NOT_SATISFIED';else if(tradable<=0||tradable<requested&&!hasShares)reason='T1_NOT_SETTLED';
  else {qty=Math.min(requested,tradable);if(qty%100!==0&&qty!==economic)qty=Math.floor(qty/100)*100;if(qty<=0)reason='MIN_LOT_NOT_SATISFIED';else if(qty<requested&&h.pendingListingQty.numerator<=0n){qty=0;reason='T1_NOT_SETTLED';}}
 } else if(requested<=0)reason='MIN_LOT_NOT_SATISFIED';
 if(reason==='TRADEABLE'&&(open===null||!Number.isFinite(open))){qty=0;reason='NO_MARKET';}
 if(reason==='TRADEABLE'&&(volume===null||volume<=0)){qty=0;reason='SUSPENDED';}
 if(reason==='TRADEABLE') {const v=resolveLimitFor(intent.side,open!,reference.referenceFen,limit.bandBps);if(v.verdict!=='not_at_limit'){qty=0;reason=v.reason??'PRICE_LIMIT_UNKNOWN';}}
 if(reason==='TRADEABLE'&&intent.side==='buy') {const available=reserved+Math.max(0,state.cashFen-reservedFenShare(state));let lots=Math.floor(available/open!/100);while(lots>0&&buyCashCostFen(open!,lots*100)>available)lots--;qty=Math.min(requested,lots*100);if(qty<=0)reason='INSUFFICIENT_CASH';}
 let realized='0';let released='0';const before=state.cashFen;
 if(reason==='TRADEABLE'&&qty>0){
  if(intent.side==='sell'){const r=commitSellFillShare(state,{symbol:intent.symbol,quantity:qty,referenceFen:open!,date,reasonCode:intent.reasonCode,orderId:intent.orderId});realized=rationalToDecimalString(r.realizedPnlFen);released=rationalToDecimalString(r.releasedBasisFen);}
  else {const qfq=dataset.qfqClose.get(intent.symbol)?.[index]??null;commitBuyFillShare(state,{symbol:intent.symbol,quantity:qty,referenceFen:open!,qfqClose:qfq!==null&&Number.isFinite(qfq)?qfq:null,date,orderId:intent.orderId});}
 } else qty=0;
 if(intent.side==='buy')releaseReservationShare(state,intent.orderId);
 const delta=qty===0?0:intent.side==='sell'?sellCashProceedsFen(open!,qty):-buyCashCostFen(open!,qty);need(state.cashFen-before===delta,'DIV_EXECUTION_CASH_CLOSURE');
 const finalConversion=conversion&&reason!=='NO_POSITION'?{...conversion,filledQty:qty,expiredQty:Math.max(0,requested-qty),reservationAfterFen:reservedFenShare(state)}:null;
 const attempt:ShareOrderAttempt={orderId:intent.orderId,symbol:intent.symbol,side:intent.side,requestedQty:intent.requestedQty,outcome:qty===0?'REJECTED':qty<requested?'PARTIAL_THEN_EXPIRED':'FILLED',reasonCode:reason,strategyReasonCode:intent.reasonCode,referenceOpenFen:open,prevCloseFen:reference.referenceFen,fillPriceFen:qty>0?open:null,filledQty:qty,feeFen:qty>0?feeFen(open!,qty):0,cashDeltaFen:delta,reservedFen:intent.side==='buy'?reserved:0,limitRuleId:limit.ruleId,limitBandBps:limit.bandBps,stStatus:st,conversion:finalConversion};
 const fills:ShareFillRecord[]=qty>0?[{orderId:intent.orderId,symbol:intent.symbol,side:intent.side,quantity:qty,referenceOpenFen:open!,fillPriceFen:open!,notionalFen:open!*qty,feeFen:feeFen(open!,qty),cashDeltaFen:delta,realizedPnlFen:realized,releasedBasisFen:released,strategyReasonCode:intent.reasonCode,date,sessionIndex:index}]:[];
 return {attempts:[attempt],fills,modelOrderConversion:hasShares?{orderId:intent.orderId,originalQty:intent.requestedQty,exactQty:rationalToDecimalString(exact),modelledIntegerQty:modelled,signedAdjustment:rationalToDecimalString(rationalSub(rational(modelled),exact)),finalLotQty:requested,classification:'MODEL_ASSUMPTION'}:null};
}

export class ModelAccountBridge {
 private state:BridgeState;
 private busy=false;
 private readonly policy:ModelPolicy;
 private readonly binding:BridgeBinding;
 private readonly calendar:readonly string[];
 private readonly events:readonly BoundEvent[];
 private readonly rights:readonly BoundRights[];
 private readonly openingHash:string;
 private readonly zeroProof:{symbol:string;recordDate:string;exDate:string;earliestPossibleExecutionDate:string}|null;
 constructor(binding:BridgeBinding, calendar:readonly string[], events:readonly BoundEvent[], rawPolicy:unknown, opening?:ShareArmState, rights:readonly BoundRights[]=[], zeroProofRaw:string|null=null) {
  this.openingHash=digest(opening??createShareArmState('C4'));
  this.binding=structuredClone(binding);this.policy=loadPolicy(rawPolicy,binding.policySha256);selectProfile(this.policy,binding.profileId);
  need(hash(binding.datasetSha256)&&hash(binding.eventsSha256)&&canonicalSha256(events)===binding.eventsSha256 && ['SOURCE_EVENT_WITH_MODELLED_ACCOUNT','SYNTHETIC_COMPONENT_FIXTURE'].includes(binding.origin),'BRIDGE_ORIGIN_EVENT_BINDING');
  need(hash(binding.sourceSha256)&&hash(binding.calendarSha256)&&canonicalSha256(calendar)===binding.calendarSha256,'BRIDGE_SOURCE_CALENDAR_BINDING');
  need(calendar.length>0 && calendar.every((d,i)=>/^\d{4}-\d{2}-\d{2}$/.test(d)&&(i===0||d>calendar[i-1])),'BRIDGE_CALENDAR');
  need(new Set(events.map(e=>e.facts.eventId)).size===events.length,'DUPLICATE_EVENT');
  for(const e of events) need(hash(e.sourceSha256)&&hash(e.facts.eventId),'EVENT_SOURCE_BINDING');
  need(canonicalSha256(rights)===binding.rightsSha256 && new Set(rights.map(r=>r.event.eventId)).size===rights.length,'RIGHTS_CATALOG_BINDING');
  for(const r of rights){validateEvent(r.event,r.binding);validatePolicy(r.policy,r.binding);need(r.policy.intent==='DECLINE','RIGHTS_DECLINE_ONLY');need(binding.origin==='SYNTHETIC_COMPONENT_FIXTURE'?r.policy.classification==='SYNTHETIC':r.policy.classification==='MODEL_ASSUMPTION','RIGHTS_POLICY_ORIGIN');}
  need((binding.zeroPruningProofSha256===null)===(zeroProofRaw===null),'ZERO_PROOF_REQUIRED');
  this.zeroProof=null;
  if(zeroProofRaw!==null){
   const sha=createHash('sha256').update(zeroProofRaw).digest('hex');need(sha===binding.zeroPruningProofSha256 && sha==='8771967095644299895dcd976ca1540aed5dd62cd8a27f21d35a524bf2d8578e','ACCEPTED_ZERO_PROOF_ONLY');
   const proof=JSON.parse(zeroProofRaw);need(proof.openingEmpty===true&&proof.noExternalOrCrossSymbolAcquisitionRequired===true&&proof.originalC4Unchanged===true&&proof.allPriorNecessarySignalConditionsFail===true&&proof.cashAmountSourceNewlyProven===false,'ZERO_PROOF_CONDITIONS');
   need(!opening||opening.holdings.size===0,'ZERO_PROOF_OPENING_NOT_EMPTY');
   need(events.filter(e=>e.facts.symbol===proof.symbol&&e.facts.recordDate===proof.recordDate&&e.facts.exDate===proof.exDate).length===1,'ZERO_PROOF_EXACT_EVENT');this.zeroProof={symbol:proof.symbol,recordDate:proof.recordDate,exDate:proof.exDate,earliestPossibleExecutionDate:proof.earliestPossibleExecutionDate};
  }
  this.calendar=structuredClone(calendar);this.events=structuredClone(events);this.rights=structuredClone(rights);
  need(!opening || opening.dividends.size===0 && opening.entitlements.size===0 && opening.shareTaxes.size===0,'OPENING_MUST_NOT_MIX_LEGACY_ACTION_LEDGERS');
  this.state={lastMarks:new Map(),declines:{receipts:new Map()},base:structuredClone(opening??createShareArmState('C4')),entitlements:new Map(),cash:new Map(),receipts:new Map(),journal:[],nextIndex:0,nextPhase:'OPEN'};
 }
 snapshot():unknown {return encode({openingHash:this.openingHash,binding:this.binding,eventsHash:digest(this.events),state:this.state});}
 snapshotHash():string {return canonicalSha256(this.snapshot());}
 baseSnapshot():ShareArmState {return structuredClone(this.state.base);}
 restore(snapshot:unknown,expectedHash:string):void {
  need(!this.busy && canonicalSha256(snapshot)===expectedHash,'RESTORE_HASH_OR_BUSY');
  const v=decode(snapshot) as {openingHash:string;binding:BridgeBinding;eventsHash:string;state:BridgeState};
  need(v.openingHash===this.openingHash,'RESTORE_OPENING_BINDING');
  need(digest(v.binding)===digest(this.binding)&&v.eventsHash===digest(this.events),'RESTORE_BINDING');
  need(v.state.base.holdings instanceof Map && v.state.receipts instanceof Map && v.state.cash instanceof Map && v.state.entitlements instanceof Map,'RESTORE_STATE_MAPS');
  need(v.state.declines?.receipts instanceof Map,'RESTORE_DECLINE_MAP');const rows=[...v.state.declines.receipts];restoreDeclines(rows,canonicalSha256(rows));safe(v.state.base.cashFen,'restored cash');safe(v.state.nextIndex,'restored index');need(v.state.nextIndex<=this.calendar.length&&['OPEN','CLOSE'].includes(v.state.nextPhase),'RESTORE_PHASE');need(v.state.base.reservations instanceof Map && v.state.base.shareTaxes instanceof Map && Array.isArray(v.state.journal),'RESTORE_STATE_COLLECTIONS');need(v.state.nextIndex>this.state.nextIndex || v.state.nextIndex===this.state.nextIndex && (this.state.nextPhase==='OPEN'||v.state.nextPhase==='CLOSE'),'RESTORE_CANNOT_REWIND_PHASE');
  for(const [key,receipt] of this.state.receipts)need(v.state.receipts.has(key)&&digest(v.state.receipts.get(key))===digest(receipt),'RESTORE_CANNOT_ERASE_OR_REWRITE_RECEIPT');
  this.state=structuredClone(v.state);
 }
 private async phase(index:number,phase:string,extra:unknown,apply:(draft:BridgeState)=>unknown|Promise<unknown>):Promise<Receipt> {
  need(!this.busy,'BRIDGE_ALREADY_RUNNING');need(Number.isInteger(index)&&index>=0&&index<this.calendar.length,'SESSION_INDEX');
  const key=`${index}:${phase}`;const inputHash=digest({binding:this.binding,events:this.events,index,phase,extra});
  const old=this.state.receipts.get(key);if(old){need(old.inputHash===inputHash,'PHASE_INPUT_DRIFT');return structuredClone(old);}
  need(index===this.state.nextIndex && phase===this.state.nextPhase,'PHASE_ORDER_REQUIRED');
  this.busy=true;
  try {
   // Yield while ownership is held: a concurrent caller cannot enter a second draft.
   await Promise.resolve();const draft=structuredClone(this.state);const beforeHash=digest(draft);const detail=await apply(draft);
   draft.nextPhase=phase==='OPEN'?'CLOSE':'OPEN';if(phase==='CLOSE')draft.nextIndex++;draft.base.sessionIndex=index;
   safe(draft.base.cashFen,'cash');need(reservedFenShare(draft.base)<=draft.base.cashFen,'RESERVATIONS_EXCEED_CASH');
   const receipt={inputHash,beforeHash,afterHash:digest(draft),detail};draft.receipts.set(key,receipt);this.state=draft;return structuredClone(receipt);
  } finally {this.busy=false;}
 }
 private record(s:BridgeState,index:number):unknown {
   const rows=[];
   for(const e of this.events.filter(e=>e.facts.recordDate===this.calendar[index])) {
    const h=s.base.holdings.get(e.facts.symbol);const qty=h?integerQtyOf(economicQtyOf(h)):0;need(qty!==null,'FRACTIONAL_RECORD_ENTITLEMENT');
    s.entitlements.set(e.facts.eventId,{eventHash:digest(e),quantity:qty,basis:structuredClone(h?.basisFen??rational(0)),issued:false});rows.push({eventId:e.facts.eventId,quantity:qty});
   }
   s.journal.push({phase:'RECORD_ENTITLEMENT_ONLY',index,rows});return rows;
 }
 private issue(s:BridgeState,index:number):unknown {
   const due=this.events.filter(e=>e.facts.exDate===this.calendar[index]);need(new Set(due.map(e=>e.facts.symbol)).size===due.length,'UNSUPPORTED_COMPOUND_EVENT');const rows=[];
   for(const e of due) {
    const entitlement=s.entitlements.get(e.facts.eventId);need(entitlement&&!entitlement.issued&&entitlement.eventHash===digest(e),'MISSING_OR_CHANGED_RECORD');
    if(this.zeroProof&&e.facts.symbol===this.zeroProof.symbol&&e.facts.recordDate===this.zeroProof.recordDate&&e.facts.exDate===this.zeroProof.exDate){need(entitlement.quantity===0&&!s.base.holdings.has(e.facts.symbol),'ZERO_PROOF_NONZERO_ACCOUNT');entitlement.issued=true;rows.push({eventId:e.facts.eventId,classification:'ZERO_ECONOMIC_DEPENDENCY_PRUNED',proofSha256:this.binding.zeroPruningProofSha256,sourceConflictRetained:e.facts.cashConflicted,sourceFactsNewlyQualified:false,otherCoverageWaived:false});continue;}
    const make=(basisFen:number):ModelInput=>({facts:e.facts,context:{kind:this.binding.origin,calendar:this.calendar,exSessionIndex:index,entitledQty:entitlement.quantity,cashFen:s.base.cashFen,ordinaryReservedFen:reservedFenShare(s.base),basisFen}});
    const probes=[0,1].map(b=>{const input=make(b);return planModelEvent(input,this.policy,this.binding.profileId,{inputSha256:canonicalSha256(input),policySha256:this.binding.policySha256});});
    const economic=(p:Plan)=>{const {basisBeforeFen,basisAfterFen,inputSha256,...rest}=p;return rest;};need(digest(economic(probes[0]))===digest(economic(probes[1])),'BASIS_PROJECTION_DEPENDENCE');const p=probes[0];
    let holding=s.base.holdings.get(e.facts.symbol);if(!holding&&p.newQty>0){holding={symbol:e.facts.symbol,tradableQty:rational(0),buyT1Qty:rational(0),pendingListingQty:rational(0),basisFen:rational(0),signalCost:0,firstEntryDate:e.facts.exDate,lastBuyDate:null,tier20Filled:false,tier35Filled:false,signalPeak:0,lots:[]};s.base.holdings.set(e.facts.symbol,holding);}const actualBasis=structuredClone(holding?.basisFen??rational(0));
    for(const [kind,qty] of [['BONUS',p.bonusQty],['RESERVE',p.reserveQty]] as const) if(qty>0) {
     need(holding,'ISSUANCE_WITHOUT_HOLDING');holding.lots.push({lotId:`model:${e.facts.eventId}:${kind}`,kind,qty:rational(qty),tradableQty:rational(0),basisFen:rational(0),acquiredDate:e.facts.exDate,listDate:e.facts.sourceListingDate,available:false});
    }
    if(holding){refreshBuckets(holding);need(digest(holding.basisFen)===digest(actualBasis),'BASIS_CHANGED_ON_ISSUANCE');}
    const taxId=`model-tax:${e.facts.eventId}`;need(!s.base.shareTaxes.has(taxId)&&!s.base.reservations.has(taxId),'MODEL_TAX_COLLISION');
    s.base.shareTaxes.set(taxId,{actionId:taxId,symbol:e.facts.symbol,classification:e.facts.sourceShareTax?'SOURCE_FACT':'MODEL_ASSUMPTION',amountFen:rational(p.shareCharge.totalFen),recognisedDate:e.facts.exDate,debitDate:p.shareCharge.debitDate,paidDate:null,state:'RECOGNISED'});
    createReservationShare(s.base,taxId,e.facts.symbol,0,p.shareCharge.totalFen,index);need(s.base.reservations.get(taxId)?.reservedFen===p.shareCharge.totalFen,'TAX_NOT_FULLY_RESERVED');
    s.cash.set(e.facts.eventId,{eventId:e.facts.eventId,netFen:p.dividend.netFen,payIndex:p.dividend.paySessionIndex,availableIndex:p.dividend.availableSessionIndex,state:'RECEIVABLE',plan:p});entitlement.issued=true;
    rows.push({eventId:e.facts.eventId,classification:'MODEL_ACCOUNT',actualBasis,projection:{classification:'PROJECTION_ONLY',probeHashes:probes.map(digest)},plan:p});
   }
   s.journal.push({phase:'EX_ISSUE_AND_RECOGNISE',index,rows});return rows;
 }
 private datasetBinding(dataset:ShareDataset):void {
  need(canonicalSha256(dataset.calendar)===this.binding.calendarSha256 && canonicalSha256(shareDatasetCanonicalObject(dataset))===this.binding.datasetSha256,'DATASET_BINDING_DRIFT');
  need(this.binding.origin==='SYNTHETIC_COMPONENT_FIXTURE' ? dataset.kind==='SYNTHETIC' : dataset.kind!=='SYNTHETIC','DATASET_ORIGIN_MISMATCH');
 }
 private preflightOrders(index:number,dataset:ShareDataset,orders:OpenOrders):Map<string,{event:BoundEvent;reference:DividendReference}> {
  const due=this.events.filter(e=>e.facts.exDate===this.calendar[index]);need(new Set(due.map(e=>e.facts.symbol)).size===due.length,'UNSUPPORTED_COMPOUND_EVENT');
  need(new Set(orders.intents.map(i=>i.orderId)).size===orders.intents.length,'DUPLICATE_ORDER_ID');
  for(const i of orders.intents){need(!i.orderId.startsWith('model-tax:'),'INTERNAL_RESERVATION_NAMESPACE');need(!this.zeroProof||i.symbol!==this.zeroProof.symbol||this.calendar[index]>=this.zeroProof.earliestPossibleExecutionDate,'ZERO_PROOF_EARLY_ORDER');need(index>0&&i.decisionSessionIndex===index-1&&i.executionSessionIndex===index,'NO_SAME_BAR');safe(i.requestedQty,'order quantity');}
  for(const a of dataset.shareActions.filter(a=>a.exDate===this.calendar[index])){
   const e=due.find(e=>e.facts.symbol===a.symbol&&e.facts.recordDate===a.recordDate);need(e&&a.actionId===e.facts.eventId&&a.sourceSha256===e.sourceSha256,'UNBOUND_DATASET_EX_EVENT');
   const sameDecimal=(x:string|null,y:string)=>x!==null&&rationalSub(rationalFromDecimal(x),rationalFromDecimal(y)).numerator===0n;
   need(sameDecimal(e.facts.cashGrossPerShareCny,a.cashGrossPerShareCny)&&sameDecimal(e.facts.bonusRatio,a.bonusRatio)&&sameDecimal(e.facts.reserveRatio,a.reserveRatio)&&e.facts.sourceListingDate===a.shareListingDate&&(e.facts.sourcePayDate===null||e.facts.sourcePayDate===a.payDate),'DATASET_EVENT_ECONOMIC_CONFLICT');
  }
  const needed=due.filter(e=>orders.intents.some(i=>i.symbol===e.facts.symbol));const refs=new Map<string,{event:BoundEvent;reference:DividendReference}>();
  need(canonicalSha256(needed.map(e=>e.facts.eventId).sort())===canonicalSha256(orders.dividendReferences.map(r=>r.eventId).sort())&&canonicalSha256(Object.keys(orders.expectedReferenceHashes).sort())===canonicalSha256(needed.map(e=>e.facts.eventId).sort()),'EXACT_DIV_REFERENCE_SET');
  for(const r of orders.dividendReferences){const event=needed.find(e=>e.facts.eventId===r.eventId);need(event&&event.facts.symbol===r.symbol&&r.exDate===this.calendar[index]&&!refs.has(r.symbol),'DIV_REFERENCE_IDENTITY');need(canonicalSha256(r)===orders.expectedReferenceHashes[r.eventId]&&hash(r.sourceSha256)&&r.role==='DIVIDEND_EX_REFERENCE'&&Number.isSafeInteger(r.referenceFen)&&r.referenceFen>0&&/^\d{4}-\d{2}-\d{2}$/.test(r.availableAt)&&r.availableAt<=this.calendar[index-1],'DIV_REFERENCE_REQUIRED');need(this.binding.origin==='SYNTHETIC_COMPONENT_FIXTURE'?r.classification==='SYNTHETIC':r.classification==='SOURCE_REFERENCE','DIV_REFERENCE_ORIGIN');refs.set(r.symbol,{event,reference:r});}
  return refs;
 }
 async open(index:number,dataset:ShareDataset,orders:OpenOrders=EMPTY_ORDERS):Promise<Receipt> {
  orders=structuredClone(orders);dataset=structuredClone(dataset);this.datasetBinding(dataset);
  return this.phase(index,'OPEN',{dataset:this.binding.datasetSha256,orders},s=>{
   const refs=this.preflightOrders(index,dataset,orders);const rightsRefs=orders.rightsReferences??[];const rightsHashes=orders.expectedRightsReferenceHashes??{};
   const dueRights=this.rights.filter(r=>r.event.fields.exDate?.value===this.calendar[index]);need(new Set(dueRights.map(r=>r.event.symbol)).size===dueRights.length,'UNSUPPORTED_COMPOUND_RIGHTS');
   need(!dueRights.some(r=>this.events.some(e=>e.facts.symbol===r.event.symbol&&e.facts.exDate===this.calendar[index])),'COINCIDENT_RIGHTS_DIVIDEND_UNRESOLVED');
   const neededRights=dueRights.filter(r=>orders.intents.some(i=>i.symbol===r.event.symbol));
   need(canonicalSha256(neededRights.map(r=>r.event.eventId).sort())===canonicalSha256(rightsRefs.map(r=>r.eventId).sort()),'EXACT_RIGHTS_REFERENCE_SET');
   for(const r of rightsRefs){need(neededRights.some(x=>x.event.eventId===r.eventId&&x.event.symbol===r.symbol),'RIGHTS_CATALOG_REFERENCE_IDENTITY');need(this.binding.origin==='SYNTHETIC_COMPONENT_FIXTURE'?r.evidence?.classification==='SYNTHETIC':['SOURCE_FACT','SOURCE_REFERENCE'].includes(r.evidence?.classification??''),'RIGHTS_REFERENCE_ORIGIN');}
   if(rightsRefs.length||Object.keys(rightsHashes).length)executeReferenceAware({dataset,state:s.base,sessionIndex:index,date:this.calendar[index],intents:[]},rightsRefs,rightsHashes);
   for(const r of dueRights)need(s.declines.receipts.has(r.event.eventId),'RIGHTS_RECORD_MISSING');
   settleT1Share(s.base,this.calendar[index]);
   for(const c of s.cash.values()) if(c.state==='PENDING'&&c.availableIndex===index){s.base.cashFen+=c.netFen;c.state='AVAILABLE';}
   const issues=this.issue(s,index);
   const unlocks=listingUnlocksForSession(s.base,dataset,this.calendar[index]);applyListingUnlocks(s.base,unlocks);
   for(const [id,tax] of s.base.shareTaxes) if(id.startsWith('model-tax:')&&tax.state==='RECOGNISED'&&tax.debitDate!==null&&tax.debitDate<=this.calendar[index])releaseReservationShare(s.base,id);
   const paid=payShareTaxesShare(s.base,dataset,this.calendar[index],s.base.cashFen-reservedFenShare(s.base));s.journal.push({phase:'CASH_LISTING_AND_TAX',index,paid});
   const view={...dataset,shareActions:dataset.shareActions.filter(a=>a.exDate!==this.calendar[index])};const attempts:ShareOrderAttempt[]=[];const fills:ShareFillRecord[]=[];const modelOrderConversions:unknown[]=[];
   const ordered=[...orders.intents].sort((a,b)=>(a.side==='buy'?2:a.reasonCode==='REBALANCE_REDUCE'?1:0)-(b.side==='buy'?2:b.reasonCode==='REBALANCE_REDUCE'?1:0)||a.symbol.localeCompare(b.symbol)||a.orderId.localeCompare(b.orderId));
   for(const intent of ordered){const bound=refs.get(intent.symbol);const result=bound?executeDividendOrder(s.base,view,index,intent,bound.event,bound.reference,selectProfile(this.policy,this.binding.profileId).fractionAllocation==='CEIL_COMPONENTS'):rightsRefs.some(r=>r.symbol===intent.symbol)?executeReferenceAware({dataset:view,state:s.base,sessionIndex:index,date:this.calendar[index],intents:[intent]},rightsRefs,rightsHashes):executeDueOrdersShare({dataset:view,state:s.base,sessionIndex:index,date:this.calendar[index],intents:[intent]});attempts.push(...result.attempts);fills.push(...result.fills);if('modelOrderConversion' in result)modelOrderConversions.push(result.modelOrderConversion);}
   const execution={attempts,fills,modelOrderConversions,sourceDatasetSha256:this.binding.datasetSha256,executionViewSha256:canonicalSha256(shareDatasetCanonicalObject(view)),referenceHashes:orders.expectedReferenceHashes,rightsReferenceHashes:rightsHashes,declineReceiptHashes:[...s.declines.receipts].map(([id,r])=>({eventId:id,sha256:canonicalSha256(r)}))};s.journal.push({phase:'MODEL_PREPROCESSED_EXECUTION',index,execution});return {issues,unlocks,paid,execution};
  });
 }
 async close(index:number,dataset:ShareDataset):Promise<Receipt> {
  dataset=structuredClone(dataset);this.datasetBinding(dataset);
  return this.phase(index,'CLOSE',this.binding.datasetSha256,async s=>{
   const mark=markToMarketShare(s.base,dataset.rawCloseFen,index,s.lastMarks);need(mark.positions.every(p=>p.economicQty===0||p.closeFen!==null&&Number.isSafeInteger(p.closeFen)&&p.closeFen>0&&(!p.stale||dataset.rawVolume.get(p.symbol)?.[index]===0)),'UNKNOWN_OR_INVALID_POSITION_MARK');for(const p of mark.positions)if(p.closeFen!==null)s.lastMarks.set(p.symbol,p.closeFen);
   const modelDividendAssetsFen=[...s.cash.values()].filter(c=>c.state!=='AVAILABLE').reduce((n,c)=>n+c.netFen,0);const equityFen=accountEquityFenShare(s.base,mark.marketValueFen)+modelDividendAssetsFen;safe(equityFen,'model equity');s.journal.push({phase:'MODEL_MARK',index,mark,modelDividendAssetsFen,equityFen});
   for(const r of this.rights.filter(r=>r.event.fields.recordDate?.value===this.calendar[index])) {const receipt=await recordDecline(s.declines,s.base,r.event,r.policy,r.binding);need(receipt.status==='RECORDED','DECLINE_PHASE_NOT_RECORDED');s.journal.push({phase:'RIGHTS_DECLINE',index,receipt});}
   const records=this.record(s,index);const pending=[];
   for(const c of s.cash.values()) if(c.state==='RECEIVABLE'&&c.payIndex===index){c.state='PENDING';pending.push(c.eventId);}
   s.journal.push({phase:'PAY_PENDING_NOT_SPENDABLE',index,pending});return {records,pending,mark,modelDividendAssetsFen,equityFen};
  });
 }
 modelClaims():unknown {return encode([...this.state.cash.values()]);}
}
