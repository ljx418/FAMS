/** C4 decision mechanics over explicitly ideal QFQ price-proxy units. NOT investor shares. */
import { computeArc1Signal, computeArc1TargetPlan } from '../../../../services/investment-workflow/arc1C4SignalEngine.js';
import type { Arc1MarketSnapshot } from '../../../../services/investment-workflow/arc1C4SignalEngine.js';
import { ARC1_C4_CONFIG, verifyOriginalConfig, canonicalSha256 } from '../daily-control-v1/contracts.js';
import { toShareSignalConfig } from '../daily-control-v2/decision.js';
export const PROFILE='C4_QFQ_IDEAL_NEXT_CLOSE_DIAGNOSTIC_V1';
export const FEE=0.0005;
export const need=(v:unknown,s:string):void=>{if(!v)throw Error(s);};
export interface PriceData {calendar:string[];symbols:string[];groupOf:Record<string,string>;groupSeries:Record<string,(number|null)[]>;qfqClose:Record<string,(number|null)[]>;volume:Record<string,(number|null)[]>;benchmarkClose:(number|null)[];halts?:Record<string,boolean>;}
export interface Holding {symbol:string;units:number;signalCost:number;signalPeak:number;tier20Filled:boolean;tier35Filled:boolean;markPrice?:number;markDate?:string;}
export interface State {cash:number;holdings:Holding[];reportingPeak:number;localPeak:number;recoveryCounter:number;cooldownUntilIndex:number;}
export interface Intent {symbol:string;side:'buy'|'sell';units:number;targetWeight:number;decisionPrice:number;reason:string;full:boolean;decisionIndex:number;executionIndex:number;}
export interface Decision {decisionIndex:number;executionIndex:number;decisionDate:string;executionDate:string;regime:string;observed:number;selected:string[];targetExposure:number;totalTargetWeight:number;control:{recoveryCounter:number;localPeak:number;reportingPeak:number;cooldownUntilIndex:number;};intents:Intent[];targetRows:{symbol:string;weight:number;riskReason:string|null}[];}
export const initialState=():State=>({cash:100000,holdings:[],reportingPeak:100000,localPeak:100000,recoveryCounter:0,cooldownUntilIndex:-1});
export function price(data:PriceData,symbol:string,index:number):number {const v=data.qfqClose[symbol]?.[index];need(typeof v==='number'&&Number.isFinite(v)&&v>0,`PRICE_UNAVAILABLE:${symbol}@${data.calendar[index]}`);return v!;}
export const observedHalt=(data:PriceData,symbol:string,index:number):boolean=>data.halts?.[symbol+'|'+data.calendar[index]]===true;
export function holdingMark(data:PriceData,h:Holding,index:number):number {
 const quoted=data.qfqClose[h.symbol]?.[index];if(typeof quoted==='number'&&Number.isFinite(quoted)&&quoted>0){h.markPrice=quoted;h.markDate=data.calendar[index];return quoted;}
 need(observedHalt(data,h.symbol,index),'UNPROVEN_MISSING_MARK:'+h.symbol+'@'+data.calendar[index]);const at=data.calendar.indexOf(h.markDate??'');need(at>=0&&at<index&&h.markPrice===data.qfqClose[h.symbol][at]&&h.markPrice!>0,'LAST_VERIFIED_MARK_REQUIRED');for(let j=at+1;j<=index;j++)need(observedHalt(data,h.symbol,j),'UNPROVEN_MARK_GAP');return h.markPrice!;
}
export function equity(state:State,data:PriceData,index:number):number {const v=state.cash+state.holdings.reduce((sum,h)=>sum+h.units*holdingMark(data,h,index),0);need(Number.isFinite(v)&&v>0,'POSITIVE_WEALTH_REQUIRED');return v;}
function snapshot(data:PriceData,index:number):Arc1MarketSnapshot {
 const slice=(src:Record<string,(number|null)[]>)=>new Map(Object.entries(src).map(([s,a])=>[s,a.slice(0,index+1).map(x=>x===null?NaN:x)]));
 const groupOf=new Map(Object.entries(data.groupOf));const groupIds=Object.keys(data.groupSeries).sort();
 return {calendar:data.calendar.slice(0,index+1),symbols:[...data.symbols],benchmarkClose:data.benchmarkClose.slice(0,index+1).map(x=>x===null?NaN:x),groupOf,groupIds,groupSeries:slice(data.groupSeries),qfqClose:slice(data.qfqClose),volume:slice(data.volume),rawClose:new Map(),groupMembers:new Map(groupIds.map(g=>[g,data.symbols.filter(s=>data.groupOf[s]===g).sort()]))};
}
export function decide(data:PriceData,index:number,state:State,windowIndex:number):Decision {
 need(verifyOriginalConfig(ARC1_C4_CONFIG).ok,'ORIGINAL_C4_CONFIG_REQUIRED');need(index>=120&&index+1<data.calendar.length,'CONFIRMED_D_E_REQUIRED');
 const wealth=equity(state,data,index);const config=toShareSignalConfig(ARC1_C4_CONFIG);const market=snapshot(data,index);
 // No unavailable-signal fallback: the original pure engine's failure terminates the path.
 const signal=computeArc1Signal(market,index,config,new Set(state.holdings.map(h=>h.symbol)));
 state.recoveryCounter=signal.breadth60>=.60&&signal.regime!=='riskOff'?state.recoveryCounter+1:0;
 if(windowIndex===state.cooldownUntilIndex+1)state.localPeak=wealth;
 state.localPeak=Math.max(state.localPeak,wealth);
 if((state.localPeak-wealth)/state.localPeak>=ARC1_C4_CONFIG.portfolioExit&&windowIndex>state.cooldownUntilIndex)state.cooldownUntilIndex=windowIndex+20;
 const cooldownSourceIndex=index+(state.cooldownUntilIndex-windowIndex);
 const plan=computeArc1TargetPlan(signal,config,{equity:wealth,reportingPeak:state.reportingPeak,localPeak:state.localPeak,recoveryCounter:state.recoveryCounter,riskState:'PRICE_DIAGNOSTIC',rebuildCounter:0,cooldownUntilDate:state.cooldownUntilIndex>=0&&state.cooldownUntilIndex>=windowIndex?data.calendar[Math.min(cooldownSourceIndex,data.calendar.length-1)]:null,holdings:state.holdings.map(h=>({symbol:h.symbol,quantity:h.units,signalCost:h.signalCost,signalPeak:h.signalPeak,tier20Filled:h.tier20Filled,tier35Filled:h.tier35Filled}))},market,index);
 const intents:Intent[]=[];
 for(const row of plan.rows){
  const held=state.holdings.find(h=>h.symbol===row.symbol);if((data.qfqClose[row.symbol]?.[index]??null)===null&&held&&observedHalt(data,row.symbol,index)){holdingMark(data,held,index);continue;}const p=price(data,row.symbol,index);const current=state.holdings.find(h=>h.symbol===row.symbol)?.units??0;const tier=row.riskReason==='PROFIT_TIER_1'||row.riskReason==='PROFIT_TIER_2';const risk=row.riskReason!==null;
  let target=wealth*row.weight/p;if(tier)target=Math.min(target,current);
  const delta=target-current;const band=Math.abs(delta*p)>=wealth*ARC1_C4_CONFIG.tradeBand;
  if(delta<0&&(risk||target===0||band))intents.push({symbol:row.symbol,side:'sell',units:target===0?current:-delta,targetWeight:row.weight,decisionPrice:p,reason:row.riskReason??(target===0?'REBALANCE_EXIT':'REBALANCE_REDUCE'),full:target===0,decisionIndex:index,executionIndex:index+1});
  if(delta>0&&!risk&&band)intents.push({symbol:row.symbol,side:'buy',units:delta,targetWeight:row.weight,decisionPrice:p,reason:'REBALANCE_BUY',full:false,decisionIndex:index,executionIndex:index+1});
 }
 return {decisionIndex:index,executionIndex:index+1,decisionDate:data.calendar[index],executionDate:data.calendar[index+1],regime:signal.regime,observed:signal.observedUniverseCount,selected:signal.selectedSymbols,targetExposure:plan.targetExposure,totalTargetWeight:plan.totalTargetWeight,control:{recoveryCounter:state.recoveryCounter,localPeak:state.localPeak,reportingPeak:state.reportingPeak,cooldownUntilIndex:state.cooldownUntilIndex},intents,targetRows:plan.rows.map(r=>({symbol:r.symbol,weight:r.weight,riskReason:r.riskReason}))};
}
export interface Fill {symbol:string;side:'buy'|'sell';units:number;price:number;notional:number;fee:number;cashDelta:number;reason:string;decisionIndex:number;executionIndex:number;}
export function execute(state:State,data:PriceData,index:number,decision:Decision):Fill[] {
 need(decision.executionIndex===index&&decision.decisionIndex===index-1,'D_CLOSE_TO_E_CLOSE_ONLY');
 // Preflight the entire price set before a peer may transact. Caller commits a cloned day.
 for(const i of decision.intents){if((data.qfqClose[i.symbol]?.[index]??null)===null&&observedHalt(data,i.symbol,index))continue;price(data,i.symbol,index);}
 const ordered=[...decision.intents].sort((a,b)=>(a.side==='buy'?2:a.reason==='REBALANCE_REDUCE'?1:0)-(b.side==='buy'?2:b.reason==='REBALANCE_REDUCE'?1:0)||a.symbol.localeCompare(b.symbol));const fills:Fill[]=[];
 for(const i of ordered){if((data.qfqClose[i.symbol]?.[index]??null)===null&&observedHalt(data,i.symbol,index))continue;need(i.executionIndex===index&&i.decisionIndex===index-1&&i.units>0&&Number.isFinite(i.units),'INTENT_TIME_OR_UNITS');const p=price(data,i.symbol,index);const h=state.holdings.find(h=>h.symbol===i.symbol);let units=i.units;let notional:number;let fee:number;let delta:number;
  if(i.side==='sell'){
   need(h!==undefined&&units<=h.units,'SELL_WITHOUT_UNITS');notional=units*p;fee=notional*FEE;delta=notional-fee;state.cash+=delta;
   if(units===h!.units)state.holdings=state.holdings.filter(x=>x.symbol!==i.symbol);
   else {h!.units-=units;if(i.reason==='PROFIT_TIER_1')h!.tier20Filled=true;if(i.reason==='PROFIT_TIER_2')h!.tier35Filled=true;}
  }else{
   notional=units*p;const constrained=notional*(1+FEE)>state.cash;if(constrained){notional=state.cash/(1+FEE);units=notional/p;}if(units<=0)continue;
   fee=notional*FEE;delta=-(notional+fee);if(constrained)state.cash=0;else state.cash+=delta;
   if(h){h.signalCost=(h.units*h.signalCost+units*p)/(h.units+units);h.units+=units;}else state.holdings.push({symbol:i.symbol,units,signalCost:p,signalPeak:p,tier20Filled:false,tier35Filled:false});
  }
  need(state.cash>=0&&Number.isFinite(state.cash),'NO_BORROWING');fills.push({symbol:i.symbol,side:i.side,units,price:p,notional,fee,cashDelta:delta,reason:i.reason,decisionIndex:i.decisionIndex,executionIndex:index});
 }
 state.holdings.sort((a,b)=>a.symbol.localeCompare(b.symbol));return fills;
}
export interface Day {date:string;index:number;wealth:number;cash:number;benchmarkWealth:number;fills:Fill[];holdings:(Holding&{price:number|null;markPrice:number;markDate:string;stale:boolean;value:number;weight:number})[];cancelledIntents:Intent[];decisionUsed:Decision;nextDecision:Decision|null;fees:number;}
export function step(data:PriceData,index:number,original:State,pending:Decision,first:number,last:number,benchmarkBase:number):{state:State;day:Day} {
 const state=structuredClone(original);for(const h of state.holdings)holdingMark(data,h,index);const fills=execute(state,data,index,pending);const wealth=equity(state,data,index);state.reportingPeak=Math.max(state.reportingPeak,wealth);for(const h of state.holdings){const p=data.qfqClose[h.symbol]?.[index];if(typeof p==='number'&&Number.isFinite(p)&&p>0)h.signalPeak=Math.max(h.signalPeak,p);}
 const holdings=state.holdings.map(h=>({...h,price:data.qfqClose[h.symbol]?.[index]??null,markPrice:holdingMark(data,h,index),markDate:h.markDate!,stale:(data.qfqClose[h.symbol]?.[index]??null)===null,value:h.units*holdingMark(data,h,index),weight:h.units*holdingMark(data,h,index)/wealth}));
 const b=data.benchmarkClose[index];need(typeof b==='number'&&b>0&&Number.isFinite(b),'BENCHMARK_PRICE_REQUIRED');
 const cancelledIntents=pending.intents.filter(i=>(data.qfqClose[i.symbol]?.[index]??null)===null&&observedHalt(data,i.symbol,index));
 const nextDecision=index<last?decide(data,index,state,index-first):null;
 return {state,day:{date:data.calendar[index],index,wealth,cash:state.cash,benchmarkWealth:100000*b!/benchmarkBase,fills,holdings,cancelledIntents,decisionUsed:pending,nextDecision,fees:fills.reduce((n,f)=>n+f.fee,0)}};
}
export function metrics(days:readonly Day[],initialDate:string) {
 need(days.length>0,'NO_DAYS');const points=[{date:initialDate,wealth:100000},...days];let peak=100000;let peakDate=initialDate;let below=0;let maxDD=0;let maxDDDate=initialDate;const episodes:{peakDate:string;underwaterStart:string;endDate:string;tradingDays:number;calendarDays:number;censored:boolean}[]=[];let start:string|null=null;const drawdowns:number[]=[];const water:number[]=[];
 for(const d of days){if(d.wealth>=peak){if(start!==null)episodes.push({peakDate,underwaterStart:start,endDate:d.date,tradingDays:below,calendarDays:(Date.parse(d.date)-Date.parse(peakDate))/86400000,censored:false});peak=d.wealth;peakDate=d.date;below=0;start=null;}else{if(start===null)start=d.date;below++;}const dd=1-d.wealth/peak;if(dd>maxDD){maxDD=dd;maxDDDate=d.date;}drawdowns.push(dd);water.push(below);}
 if(start!==null)episodes.push({peakDate,underwaterStart:start,endDate:days.at(-1)!.date,tradingDays:below,calendarDays:(Date.parse(days.at(-1)!.date)-Date.parse(peakDate))/86400000,censored:true});
 const calendarDays=(Date.parse(days.at(-1)!.date)-Date.parse(initialDate))/86400000;const final=days.at(-1)!.wealth;const annual:{year:string;return:number;partial:boolean}[]=[];let prior=100000;for(const year of [...new Set(days.map(d=>d.date.slice(0,4)))]){const ds=days.filter(d=>d.date.startsWith(year));annual.push({year,return:ds.at(-1)!.wealth/prior-1,partial:year===initialDate.slice(0,4)||ds.at(-1)!.date.slice(5)<'12-28'});prior=ds.at(-1)!.wealth;}
 const rolling252=days.map((d,i)=>i+1>=252?d.wealth/points[i+1-252].wealth-1:null);
 let staleRun=0,maxStaleRun=0;for(const d of days){staleRun=(d.holdings??[]).some(h=>h.stale)?staleRun+1:0;maxStaleRun=Math.max(maxStaleRun,staleRun);}
 return {staleValuationSessions:days.filter(d=>(d.holdings??[]).some(h=>h.stale)).length,staleHoldingDays:days.reduce((n,d)=>n+(d.holdings??[]).filter(h=>h.stale).length,0),maxConsecutiveStaleSessions:maxStaleRun,cancelledOnObservedHalt:days.reduce((n,d)=>n+(d.cancelledIntents??[]).length,0),finalStaleHoldings:(days.at(-1)!.holdings??[]).filter(h=>h.stale).length,initialCapital:100000,initialDate,firstDate:days[0].date,lastDate:days.at(-1)!.date,sessions:days.length,finalWealth:final,totalReturn:final/100000-1,cagr:Math.pow(final/100000,365.2425/calendarDays)-1,calendarDays,maxDrawdown:maxDD,maxDrawdownDate:maxDDDate,maxUnderwaterTradingDays:Math.max(0,...episodes.map(e=>e.tradingDays)),maxUnderwaterCalendarDays:Math.max(0,...episodes.map(e=>e.calendarDays)),tailCensored:episodes.at(-1)?.censored??false,totalFees:days.reduce((n,d)=>n+d.fees,0),fillCount:days.reduce((n,d)=>n+d.fills.length,0),annual,episodes,drawdowns,underwaterSessions:water,rolling252,priceScreenPass:Math.pow(final/100000,365.2425/calendarDays)-1>=.05&&maxDD<=.20,configHash:canonicalSha256(ARC1_C4_CONFIG),profile:PROFILE,sourcePITQualified:false,executableBacktest:false};
}
