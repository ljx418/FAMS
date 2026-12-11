#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';

import {
  contentHash, enhanceCashflowRow, linkDividendReportPeriod, normalizeDividendLineage,
  STAGE7A1_CONTRACT_VERSION, type EastmoneyDividendRow, type ParentCorporateAction, type Stage7aCashflowRow,
} from '../../../src/research/dividend-low-vol-stock-v3/data/stage7a1-input-enhancement.js';
import type {
  ActionFact, CashFact, DividendPartitionFact, FieldFacts, IndustryFact, MasterFact, PriceRow, ProfitFact, ProtocolV2Facts,
} from '../../../src/research/dividend-low-vol-stock-v3/data/l1-field-evaluation.js';
import type { MembershipInterval } from '../../../src/research/dividend-low-vol-stock-v3/data/l1-identities.js';
import { allocate } from '../../../src/research/dividend-low-vol-stock-v3/selection/allocator.js';
import { classify, evaluateIdentity, factsVisibleAt } from '../../../src/research/dividend-low-vol-stock-v3/selection/eligibility.js';
import { rankEligible, buildScoreInput, scoreName } from '../../../src/research/dividend-low-vol-stock-v3/selection/snapshot.js';
import type { SelectionScoreVector } from '../../../src/research/dividend-low-vol-stock-v3/selection/contracts.js';

const args=process.argv.slice(2); const arg=(name:string):string=>{const i=args.indexOf(`--${name}`);if(i<0||!args[i+1])throw new Error(`missing --${name}`);return args[i+1]!;};
const root=resolve(arg('root')); const parent=resolve(arg('stage7a-root'));
if(!/^DLV3-STAGE7A1-[A-Za-z0-9-]+$/u.test(basename(root))) throw new Error(`STAGE7A1_OUTPUT_PATH_UNSAFE: ${root}`);
const readJson=<T>(path:string):T=>JSON.parse(readFileSync(path,'utf8')) as T;
const writeJson=(path:string,value:unknown):void=>writeFileSync(path,`${JSON.stringify(value,null,2)}\n`,'utf8');
const shaFile=(path:string):string=>createHash('sha256').update(readFileSync(path)).digest('hex');
const group=<T extends {symbol:string}>(rows:T[]):Map<string,T[]>=>{const out=new Map<string,T[]>();for(const row of rows)out.set(row.symbol,[...(out.get(row.symbol)??[]),row]);return out;};

type Envelope<T>={rows:T[]};
type ParentAction=ParentCorporateAction&{payDate:string|null;stockMarketDate:string|null;shareIncreasePerShare:number;plannedOnly:boolean;lineage:string[]};
const cashflow=readJson<Envelope<Stage7aCashflowRow>>(join(parent,'derived/fundamentals_cashflow.json'));
const parentActions=readJson<Envelope<ParentAction>>(join(parent,'derived/corporate-action-events.json'));
const profitRows=readJson<Envelope<any>>(join(parent,'derived/fundamentals_profit.json')).rows;
const industryRows=readJson<Envelope<any>>(join(parent,'derived/industry-intervals.json')).rows;
const masterRows=readJson<Envelope<any>>(join(parent,'derived/security-master.json')).rows;
const manifest=readJson<any>(join(parent,'manifest.json'));

const cashAddonRows=cashflow.rows.map(enhanceCashflowRow);
const cashAddon={schemaVersion:'dlv3.stage7a1.cashflow-semantics-addon.v1',contractVersion:STAGE7A1_CONTRACT_VERSION,
  semanticEvidence:{provider:'BaoStock',endpoint:'query_cash_flow_data',field:'CFOToNP',definition:'net cash flow from operating activities / net profit',canonicalUnit:'ratio_fraction',transformId:'identity'},
  parentSha256:shaFile(join(parent,'derived/fundamentals_cashflow.json')),rowCount:cashAddonRows.length,usableCount:cashAddonRows.filter(x=>x.usable).length,rows:cashAddonRows};
mkdirSync(join(root,'derived'),{recursive:true}); writeJson(join(root,'derived/cashflow-semantics-addon.json'),cashAddon);

const sourceRows=[] as ReturnType<typeof normalizeDividendLineage>[];
for(const file of readdirSync(join(root,'raw/dividend-lineage')).filter(x=>x.endsWith('.json')).sort()){
  const payload=readJson<Envelope<EastmoneyDividendRow>>(join(root,'raw/dividend-lineage',file));
  for(const row of payload.rows) sourceRows.push(normalizeDividendLineage(row));
}
sourceRows.sort((a,b)=>a.symbol.localeCompare(b.symbol)||a.reportPeriod.localeCompare(b.reportPeriod)||a.sourceIdentity.localeCompare(b.sourceIdentity));
const links=parentActions.rows.map(action=>linkDividendReportPeriod(action,sourceRows));
const linkAddon={schemaVersion:'dlv3.stage7a1.dividend-report-lineage-addon.v1',contractVersion:STAGE7A1_CONTRACT_VERSION,
  source:{provider:'eastmoney',reportName:'RPT_SHAREBONUS_DET',cutoff:'2024-09-30',partitionCount:508},
  parentSha256:shaFile(join(parent,'derived/corporate-action-events.json')),sourceRowCount:sourceRows.length,rowCount:links.length,
  counts:Object.fromEntries(['linked','unmatched','ambiguous','parent_conflict'].map(s=>[s,links.filter(x=>x.status===s).length])),sourceRows,rows:links};
writeJson(join(root,'derived/dividend-report-lineage-addon.json'),linkAddon);

let intervals:MembershipInterval[]=[];

const master=new Map<string,MasterFact>();
for(const row of masterRows){const prefix=String(row.symbol).startsWith('6')?'sh':'sz';master.set(row.symbol,{symbol:row.symbol,code:`${prefix}.${row.symbol}`,ipoDate:row.ipoDate,outDate:row.outDate,status:row.status,type:row.type});}
const profits:ProfitFact[]=profitRows.map((row:any)=>{const v=row.values;const np=v.netProfit?.usable?v.netProfit.value:null;const margin=v.npMargin?.usable?v.npMargin.value:null;return{symbol:row.symbol,reportPeriod:`${row.reportPeriod.slice(0,4)}Q4`,pubDate:row.availableAt,availableAt:row.availableAt,
  netProfit:np,epsTTM:v.epsTTM?.usable?v.epsTTM.value:null,roeAvg:v.roeAvg?.usable?v.roeAvg.value:null,npMargin:margin,
  operatingRevenueCny:typeof np==='number'&&typeof margin==='number'&&margin!==0?np/margin:null,
  totalShare:v.totalShare?.usable?v.totalShare.value:null,verifiedUnits:Object.entries(v).filter(([,x]:any)=>x.usable).map(([k])=>k)};});
const cashFacts:CashFact[]=cashAddonRows.map(row=>({symbol:row.symbol,reportPeriod:`${row.reportPeriod.slice(0,4)}Q4`,pubDate:row.availableAt,availableAt:row.availableAt,cfoToNetIncome:row.value,unit:row.canonicalUnit}));
const linkByEvent=new Map(links.map(x=>[x.eventKey,x]));
const actions:ActionFact[]=parentActions.rows.filter(x=>!x.conflict).map(row=>{const link=linkByEvent.get(row.eventKey)!;return{symbol:row.symbol,announceDate:row.announcementDate,recordDate:row.recordDate??'',payDate:row.payDate??'',dividendPerShare:row.cashDividendPerShare,currency:'CNY',availableAt:row.announcementDate,exDate:row.exDate,
  stockDividendPerShare:row.stockDividendPerShare,reserveToStockPerShare:row.reserveToStockPerShare,shareIncreasePerShare:row.shareIncreasePerShare,sourceYear:Number(row.announcementDate.slice(0,4)),
  reportPeriod:link.status==='linked'&&link.reportPeriod?`${link.reportPeriod.slice(0,4)}Q4`:null,reportPeriodAvailableAt:link.reportPeriodAvailableAt};});
const industries:IndustryFact[]=industryRows.map((row:any)=>({symbol:row.symbol,industry:row.industryName,industryCode:row.industryCode,updateDate:row.publishedAt}));
const v2Industries=new Map<string,any[]>();for(const row of industryRows){v2Industries.set(row.symbol,[...(v2Industries.get(row.symbol)??[]),{symbol:row.symbol,industryCode:row.industryCode,industryName:row.industryName,effectiveFrom:row.effectiveFrom,effectiveTo:row.effectiveTo,availableAt:row.publishedAt}]);}

const partitionMap=new Map<string,DividendPartitionFact>();
const actionDomain=manifest.domains.find((x:any)=>x.domain==='corporate_actions');
for(const p of actionDomain.partitions){const [,symbol,year]=p.partitionKey.split('|');partitionMap.set(`${symbol}|${year}`,{symbol,year:Number(year),state:p.state==='valid_empty'?'valid_empty':p.state==='valid'?'valid':p.state.startsWith('invalid')?'invalid':p.state==='missing'?'missing':'failed',inputFactRefs:[p.path]});}

const tradeStates=new Map<string,Map<string,{tradestatus:string|null;isST:string|null}>>();
for(const file of readdirSync(join(root,'raw/trade-state')).filter(x=>x.endsWith('.json')).sort()){
  const payload=readJson<Envelope<{date:string;tradestatus:string;isST:string}>>(join(root,'raw/trade-state',file));const symbol=file.slice(0,-5);tradeStates.set(symbol,new Map(payload.rows.map(x=>[x.date,{tradestatus:x.tradestatus||null,isST:x.isST||null}])));
}
const prices=new Map<string,Map<string,PriceRow>>();
for(const p of manifest.domains.find((x:any)=>x.domain==='raw_ohlc').partitions.filter((x:any)=>x.state==='valid')){
  const payload=readJson<Envelope<any>>(join(parent,p.path));const symbol=p.partitionKey.split('|')[1];const map=prices.get(symbol)??new Map<string,PriceRow>();
  for(const row of payload.rows){const state=tradeStates.get(symbol)?.get(row.date);map.set(row.date,{date:row.date,close:Number(row.close),amount:row.amount===''?null:Number(row.amount),tradestatus:state?.tradestatus??null,isST:state?.isST??null});}prices.set(symbol,map);
}

const b0=readJson<Envelope<{tradeDate:string}>>(join(parent,'payload/benchmark/benchmark|H00300/payload.json')).rows.map(x=>x.tradeDate).filter(x=>x>='2020-10-01'&&x<='2024-09-30').sort();
const monthEnds=[...new Set(b0.filter(x=>x>='2021-10-01').map(x=>x.slice(0,7)))].map(month=>b0.filter(x=>x.startsWith(month)).at(-1)!).filter(Boolean);
if(monthEnds.length!==36)throw new Error(`STAGE7A1_DECISION_MONTH_COUNT_MISMATCH: ${monthEnds.length}`);
const membershipSnapshots=manifest.domains.find((x:any)=>x.domain==='membership').partitions.map((p:any)=>{const payload=readJson<Envelope<{code:string;updateDate:string}>>(join(parent,p.path));const effectiveFrom=payload.rows.map(row=>row.updateDate).sort().at(-1)!;return{effectiveFrom,members:payload.rows.map(row=>row.code.slice(-6)).sort()};}).sort((a:any,b:any)=>a.effectiveFrom.localeCompare(b.effectiveFrom));
intervals=monthEnds.map(decisionAt=>{const snapshot=membershipSnapshots.filter((row:any)=>row.effectiveFrom<=decisionAt).at(-1);const members:string[]=snapshot?.members??[];if(members.length!==300||new Set(members).size!==300)throw new Error(`STAGE7A1_MEMBERSHIP_UNRESOLVABLE: ${decisionAt} ${members.length}/${new Set(members).size}`);return{effectiveFrom:decisionAt,effectiveTo:decisionAt,memberCount:members.length,members};});

const annualFundamentals=new Map<string,Map<string,{operatingRevenueCny:number|null;attributableNetProfitCny:number|null;roeAvg:number|null;availableAt:string}>>();
for(const p of profits){const map=annualFundamentals.get(p.symbol)??new Map();map.set(p.reportPeriod,{operatingRevenueCny:p.operatingRevenueCny??null,attributableNetProfitCny:p.netProfit,roeAvg:p.roeAvg,availableAt:p.availableAt});annualFundamentals.set(p.symbol,map);}
const signalWindows=new Map<string,{decisionAt:string;symbol:string;returns:number[]}>();
const actionsBySymbol=group(actions);
for(const decisionAt of monthEnds){const dates=b0.filter(x=>x<=decisionAt).slice(-251);if(dates.length!==251)continue;for(const members of intervals.filter(iv=>iv.effectiveFrom<=decisionAt&&(iv.effectiveTo===null||decisionAt<=iv.effectiveTo)).map(iv=>iv.members))for(const symbol of members){const map=prices.get(symbol);if(!map)continue;const rows=dates.map(d=>map.get(d));if(rows.some(r=>!r||r.close===null))continue;const returns:number[]=[];for(let i=1;i<dates.length;i++){const prev=rows[i-1]!.close!;const cur=rows[i]!.close!;const onDate=(actionsBySymbol.get(symbol)??[]).filter(a=>a.exDate===dates[i]&&a.availableAt<=dates[i]!);const cash=onDate.reduce((s,a)=>s+a.dividendPerShare,0);const share=1+onDate.reduce((s,a)=>s+(a.stockDividendPerShare??0)+(a.reserveToStockPerShare??0),0);const gross=(cur*share+cash)/prev;if(!(gross>0))continue;returns.push(Math.log(gross));}if(returns.length===250)signalWindows.set(`${symbol}|${decisionAt}`,{decisionAt,symbol,returns});}}
const v2:ProtocolV2Facts={industryIntervals:v2Industries,signalWindows,annualFundamentals,payoutByPeriod:new Map(),dependencyEvaluations:new Map(),conservationHeld:true,dependencySetPresent:true,sourceManifestPresent:true,accountingPresent:true};
for(const action of actions){if(!action.reportPeriod)continue;const key=`${action.symbol}|${action.reportPeriod}`;v2.payoutByPeriod.set(key,(v2.payoutByPeriod.get(key)??0)+action.dividendPerShare);}
const facts:FieldFacts={prices,profit:group(profits),cash:group(cashFacts),actions:actionsBySymbol,dividendPartitions:partitionMap,industry:group(industries),master,intervals,v2};

const classifications:any[]=[];const snapshots:any[]=[];
for(const decisionAt of monthEnds){const hit=intervals.filter(iv=>iv.effectiveFrom<=decisionAt&&(iv.effectiveTo===null||decisionAt<=iv.effectiveTo));if(hit.length!==1||hit[0]!.members.length!==300)throw new Error(`STAGE7A1_MEMBERSHIP_UNRESOLVABLE: ${decisionAt}`);const visible=factsVisibleAt(facts,decisionAt);const provisional:any[]=[];const scores=new Map<string,SelectionScoreVector>();
  for(const symbol of hit[0]!.members){const evaluations=evaluateIdentity(decisionAt,symbol,visible,new Map());const c=classify(decisionAt,symbol,evaluations);const record={decisionAt,symbol,terminalState:c.terminalState,reasons:c.reasons,selectionReason:null,evaluations};provisional.push(record);
    if(c.terminalState==='eligible_selected'){const input=buildScoreInput(visible,decisionAt,symbol,evaluations,undefined,undefined);scores.set(symbol,scoreName(input));}}
  const ranked=rankEligible(provisional.filter(x=>x.terminalState==='eligible_selected').map(x=>{const vector=scores.get(x.symbol)!;const iv=v2Industries.get(x.symbol)?.find(z=>z.effectiveFrom<=decisionAt&&(z.effectiveTo===null||decisionAt<z.effectiveTo)&&z.availableAt<=decisionAt);return{symbol:x.symbol,score:vector.evidenceAdjustedScoreV3Pit,industryCode:iv?.industryCode??null,industry:iv?.industryName??null};})).map(x=>({...x,decisionAt}));
  const allocation=allocate(ranked);const allocBy=new Map(allocation.rows.map(x=>[x.symbol,x]));for(const rec of provisional){const a=allocBy.get(rec.symbol);if(a){rec.terminalState=a.terminalState;rec.selectionReason=a.selectionReason;}classifications.push(rec);}snapshots.push({decisionAt,expectedIdentityCount:300,eligibleCount:ranked.length,selectedCount:allocation.selectedCount,cashWeight:allocation.cashWeight,selectedTargetWeightSum:allocation.selectedTargetWeightSum,industryWeights:allocation.industryWeights,allocations:allocation.rows.map(x=>({...x,decisionAt})),scores:ranked.map(x=>({symbol:x.symbol,rank:x.rank,score:x.score,scoreVector:scores.get(x.symbol)}))});
}
const identityRows=classifications.map(x=>`${x.decisionAt}|${x.symbol}`);if(identityRows.length!==10800||new Set(identityRows).size!==10800)throw new Error(`STAGE7A1_REPLAY_DENOMINATOR_MISMATCH: ${identityRows.length}/${new Set(identityRows).size}`);
const replay={schemaVersion:'dlv3.stage7a1.selection-replay.v1',contractVersion:STAGE7A1_CONTRACT_VERSION,decisionDateCount:monthEnds.length,expectedIdentityCount:10800,identityCount:identityRows.length,identitySha256:contentHash(identityRows),terminalCounts:Object.fromEntries(['data_insufficient','rule_failed','eligible_selected','eligible_not_selected_industry_cap','eligible_not_selected_capacity'].map(s=>[s,classifications.filter(x=>x.terminalState===s).length])),signalWindowCount:signalWindows.size,classificationRows:classifications,snapshots};
writeJson(join(root,'derived/full-selection-replay.json'),replay);
const manifestOut={schemaVersion:'dlv3.stage7a1.enhancement-manifest.v1',contractVersion:STAGE7A1_CONTRACT_VERSION,parent:{runId:'DLV3-STAGE7A-R1-CODEX-20261027T090841Z',treeDigest:'7854d56aabe2b857856ab6af21ed3fae820751dceacdff4440bab4c84f6a52df',payloadDigest:'dc6be80803496e21f9a8068271532c3f2d1f6011c441984d0eae1621735cdbf3'},files:['derived/cashflow-semantics-addon.json','derived/dividend-report-lineage-addon.json','derived/full-selection-replay.json'].map(relativePath=>({relativePath,sha256:shaFile(join(root,relativePath))})),counts:{cashflowRows:cashAddonRows.length,usableCashflowRows:cashAddonRows.filter(x=>x.usable).length,dividendSourceRows:sourceRows.length,dividendLinks:links.length,linked:links.filter(x=>x.status==='linked').length,replayIdentities:identityRows.length,decisionDates:monthEnds.length,signalWindows:signalWindows.size},holdoutReads:0,performanceRuns:0};
writeJson(join(root,'manifest.json'),manifestOut);writeJson(join(root,'STATUS.json'),{schemaVersion:'dlv3.stage7a1.status.v1',status:'DLV3_STAGE7A1_INPUT_CANDIDATE_AWAITING_CODEX',complete:true,holdoutReads:0,performanceRuns:0});
process.stdout.write(JSON.stringify({status:'candidate',...manifestOut.counts,terminalCounts:replay.terminalCounts})+'\n');
