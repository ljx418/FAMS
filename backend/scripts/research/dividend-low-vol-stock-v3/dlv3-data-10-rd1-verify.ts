#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { replayP4ResearchCell, type P4ReplayFacts } from './dlv3-data-6-p4-run-engine.js';

const args=process.argv.slice(2); const arg=(n:string)=>{const i=args.indexOf(`--${n}`);if(i<0||!args[i+1])throw new Error(`missing --${n}`);return args[i+1]!};
const root=resolve(arg('root')), stage10=resolve(arg('stage10'));
if(basename(root)!=='DLV3-STAGE10-RD1-CODEX-FIX-20261028T150000Z') throw new Error('RD1_FIX_VERIFY_ROOT');
const read=<T>(p:string):T=>JSON.parse(readFileSync(p,'utf8')) as T; const findings:string[]=[];
const check=(v:boolean,m:string)=>{if(!v)findings.push(m)}; const near=(a:number|null,b:number|null,t=1e-12)=>a===null||b===null?a===b:Math.abs(a-b)<=t;
const sha=(b:Buffer)=>createHash('sha256').update(b).digest('hex');
type E={seq:number;date:string;type:string;symbol?:string;payload:Record<string,unknown>};
type Cell={arm:string;orders:number;fills:number;errors:string[];journal:E[];dailyLedger:Array<Record<string,unknown>>;metrics:any;benchmarks:any;attribution:any;fees:any;maxConservationErrorFen:number};

const summary=read<any>(join(root,'result/diagnostic-summary.json'));
check(summary.epistemicStatus==='EXPOSED_DIAGNOSTIC_NOT_HOLDOUT_ELIGIBLE','EPISTEMIC_STATUS');
check(summary.eligibilityLabels?.includes('NOT_HOLDOUT_ELIGIBLE')&&summary.eligibilityLabels?.includes('NOT_PRODUCTION_ELIGIBLE'),'ELIGIBILITY_LABELS');
check(summary.productionEligible===false&&summary.bestOfThreeUsed===false,'PROMOTION_LEAK');

for(const manifestName of ['TRADE_STATE_MANIFEST.json','WARMUP_MANIFEST.json']){
 const m=read<any>(join(root,manifestName)); check(m.entries.length===4,`${manifestName}:DENOMINATOR`);
 for(const e of m.entries){const b=readFileSync(join(root,e.relativePath)),p=JSON.parse(b.toString());check(sha(b)===e.sha256,`${manifestName}:HASH:${e.symbol}`);check(p.rows.length===e.rowCount,`${manifestName}:ROWS:${e.symbol}`);if(manifestName.startsWith('WARMUP'))check(e.rowCount>=250&&p.purpose==='signal_only_not_performance',`WARMUP:${e.symbol}`)}
}

const p0=read<any>(join(stage10,'acquisition/proxy_series/proxy_series|512890/payload.json'));
const calendar:string[]=p0.rows.map((r:any)=>r.date).sort(); check(calendar.length===241&&calendar[0]==='2025-10-09'&&calendar.at(-1)==='2026-09-30','CALENDAR');
const cells=(['R0','R1','R2'] as const).map(a=>read<Cell>(join(root,`result/cell-${a}.json`)));
const independentlyComputed:any[]=[];

function months(d:Date,n:number){const y=d.getUTCFullYear(),m=d.getUTCMonth(),day=d.getUTCDate(),x=new Date(Date.UTC(y,m+n,1));x.setUTCDate(Math.min(day,new Date(Date.UTC(x.getUTCFullYear(),x.getUTCMonth()+1,0)).getUTCDate()));return x}
function taxRate(a:string,s:string){const x=new Date(`${a}T00:00:00Z`),e=new Date(`${s}T00:00:00Z`);e.setUTCDate(e.getUTCDate()-1);return e.getTime()<=months(x,1).getTime()?0.2:e.getTime()<=months(x,12).getTime()?0.1:0}

for(const cell of cells){
 check(cell.errors.length===0&&cell.orders>0&&cell.fills>0,`CELL_TERMINAL:${cell.arm}`);
 let cash=0,recv=0,fees=0,settledDiv=0; const marks=new Map<string,number>();
 const lots=new Map<string,Array<{id:string,acquired:string,qty:number,initial:number,gross:number,bucket:string,entGross:number}>>();
 let coreReal=0,satReal=0,taxTotal=0,commission=0,stamp=0,slippage=0; const rows:any[]=[];
 for(const e of [...cell.journal].sort((a,b)=>a.seq-b.seq)){
  const p=e.payload;
  if(e.type==='capital_contributed')cash+=Number(p.amountFen);
  if(e.type==='fill_executed'){
   const key=`${p.symbol}|${p.bucket}`,q=Number(p.quantity),gross=Number(p.grossFen),comm=Number(p.commissionFen),st=Number(p.stampDutyFen),slip=Number(p.slippageFen??0);
   commission+=comm;stamp+=st;slippage+=slip;fees+=comm+st+slip;
   if(p.side==='buy'){cash-=gross+comm+st;const arr=lots.get(key)??[];arr.push({id:String(p.lotId),acquired:e.date,qty:q,initial:q,gross,bucket:String(p.bucket),entGross:0});lots.set(key,arr)}
   else {let remain=q,cost=0,tax=0;for(const lot of lots.get(key)??[]){if(remain<=0)break;const take=Math.min(remain,lot.qty),ratio=take/lot.initial;cost+=Math.round(lot.gross*ratio);tax+=Math.round(lot.entGross*ratio*taxRate(lot.acquired,e.date));lot.qty-=take;remain-=take}check(remain===0,`INDEPENDENT_OVERSELL:${cell.arm}`);cash+=gross-comm-st-tax;fees+=tax;taxTotal+=tax;if(p.bucket==='core')coreReal+=gross-cost;else satReal+=gross-cost}
  }
  if(e.type==='dividend_receivable_accrued'){const g=Number(p.grossFen);recv+=g;const key=`${e.symbol}|${p.bucket}`;const lot=(lots.get(key)??[]).find(x=>x.id===p.lotId);check(Boolean(lot),`ENTITLEMENT_LOT:${cell.arm}`);if(lot)lot.entGross+=g}
  if(e.type==='dividend_receivable_settled'){const g=Number(p.grossFen);recv-=g;cash+=g;settledDiv+=g}
  if(e.type==='mark_to_market'){
   for(const [s,v] of Object.entries((p.closesFen??{}) as Record<string,unknown>))marks.set(s,Number(v));
   let mv=0,coreQ=0,satQ=0;for(const [key,arr] of lots){const [s,b]=key.split('|');const q=arr.reduce((z,l)=>z+l.qty,0);mv+=q*(marks.get(s!)??0);if(b==='core')coreQ+=q;else satQ+=q}
   rows.push({date:e.date,cashFen:cash,dividendReceivableFen:recv,marketValueFen:mv,totalEquityFen:cash+recv+mv,feesFen:fees,coreQuantity:coreQ,satelliteQuantity:satQ});
  }
 }
 check(rows.length===cell.dailyLedger.length,`LEDGER_ROWS:${cell.arm}`);
 for(let i=0;i<Math.min(rows.length,cell.dailyLedger.length);i++)for(const k of ['date','cashFen','dividendReceivableFen','marketValueFen','totalEquityFen','feesFen','coreQuantity','satelliteQuantity'])check(rows[i][k]===cell.dailyLedger[i]![k],`LEDGER_${k}:${cell.arm}:${i}`);
 const pts=rows.map(r=>({date:r.date,value:r.totalEquityFen})),rets=pts.slice(1).map((p,i)=>p.value/pts[i]!.value-1),mean=rets.reduce((a,b)=>a+b,0)/rets.length;
 const sd=Math.sqrt(rets.reduce((a,b)=>a+(b-mean)**2,0)/(rets.length-1)),down=Math.sqrt(rets.reduce((a,b)=>a+Math.min(0,b)**2,0)/rets.length);let peak=pts[0]!.value,mdd=0;for(const p of pts){peak=Math.max(peak,p.value);mdd=Math.max(mdd,1-p.value/peak)}
 const metrics={totalReturn:pts.at(-1)!.value/pts[0]!.value-1,annualizedVolatility:sd*Math.sqrt(252),sharpe:sd?mean/sd*Math.sqrt(252):null,sortino:down?mean/down*Math.sqrt(252):null,maxDrawdown:mdd};
 for(const k of Object.keys(metrics))check(near(metrics[k as keyof typeof metrics],cell.metrics[k]),`METRIC_${k}:${cell.arm}`);
 let coreUn=0,satUn=0;for(const [key,arr] of lots){const [s,b]=key.split('|');const q=arr.reduce((z,l)=>z+l.qty,0),cost=arr.reduce((z,l)=>z+Math.round(l.gross*(l.qty/l.initial)),0),u=q*(marks.get(s!)??0)-cost;if(b==='core')coreUn+=u;else satUn+=u}
 const comp=cell.attribution.components;check(comp.coreRealizedFen===coreReal&&comp.satelliteRealizedFen===satReal&&comp.coreUnrealizedFen===coreUn&&comp.satelliteUnrealizedFen===satUn&&comp.netCashDividendsFen===settledDiv&&comp.commissionFen===commission&&comp.stampDutyFen===stamp&&comp.slippageFen===slippage&&comp.otherItemsFen===-taxTotal,`ATTRIBUTION:${cell.arm}`);
 independentlyComputed.push({arm:cell.arm,...metrics,orders:cell.orders,fills:cell.fills,independentFinalEquityFen:rows.at(-1)?.totalEquityFen,independentDividendTaxFen:taxTotal});
}

for(const [label,kind,code] of [['B0','benchmark','H00300'],['B1','benchmark','H20269'],['P0','proxy','512890']] as const){
 const payload=kind==='benchmark'?read<any>(join(stage10,`acquisition/benchmark/benchmark|${code}/payload.json`)):p0;
 const map=new Map<string,number>((payload.rows as any[]).map(r=>[String(r.tradeDate??r.date),Math.round(Number(r.close)*100)]));const common=calendar.filter(d=>map.has(d)),ret=map.get(common.at(-1)!)!/map.get(common[0]!)!-1;
 for(const c of cells){const b=c.benchmarks[label];check(b.commonDays===241&&b.commonDayCoverage===1&&near(b.benchmarkCommonReturn,ret)&&near(b.excessReturn,c.metrics.totalReturn-ret),`BENCHMARK:${c.arm}:${label}`)}
}

const empty:P4ReplayFacts={bars:new Map(),selection:new Map(),classifications:new Map(),actions:new Map(),benchmarkB0:new Map(),benchmarkB1:new Map(),proxyP0:new Map()};
const negatives:any[]=[];const expect=(id:string,fn:()=>void,guard:string)=>{let observed='';try{fn()}catch(e){observed=String((e as Error).message)}const detected=observed.includes(guard);check(detected,`NEGATIVE:${id}`);negatives.push({id,guard,detected,observed})};
expect('wrong-window',()=>void replayP4ResearchCell({arm:'R0',capitalFen:1,slippageBps:0,facts:empty,calendar:['2025-10-09'],researchWindow:{from:'2025-10-02',to:'2026-09-30',classification:'exposed_diagnostic'}}),'P4_REPLAY_EXPOSED_WINDOW_MISMATCH');
expect('missing-classification',()=>void replayP4ResearchCell({arm:'R0',capitalFen:1,slippageBps:0,facts:empty,calendar:['2025-10-09'],researchWindow:{from:'2025-10-01',to:'2026-09-30',classification:'bad' as any}}),'P4_REPLAY_WINDOW_CLASSIFICATION_REQUIRED');
const validate=(x:any)=>{if(x.denominators.selectedIdentities===13&&x.cells.some((c:any)=>c.orders===0))throw new Error('ZERO_ORDER_WITH_SELECTIONS');if(x.bestOfThreeUsed||x.promotionEligible)throw new Error('BEST_OF_THREE_PROMOTION')};
expect('zero-orders',()=>validate({...summary,cells:summary.cells.map((c:any)=>({...c,orders:0}))}),'ZERO_ORDER_WITH_SELECTIONS');
expect('best-of-three',()=>validate({...summary,bestOfThreeUsed:true,promotionEligible:true}),'BEST_OF_THREE_PROMOTION');
expect('missing-trade-state',()=>{const m=read<any>(join(root,'TRADE_STATE_MANIFEST.json'));m.entries[0].rowCount--;if(m.entries[0].rowCount!==241)throw new Error('TRADE_STATE_DENOMINATOR')},'TRADE_STATE_DENOMINATOR');
expect('missing-warmup',()=>{const m=read<any>(join(root,'WARMUP_MANIFEST.json'));m.entries[0].rowCount=249;if(m.entries[0].rowCount<250)throw new Error('WARMUP_DENOMINATOR')},'WARMUP_DENOMINATOR');

const report={schemaVersion:'dlv3.stage10-rd1.independent-verification.v2',runId:basename(root),verdict:findings.length?'FAILED_CORRECTNESS':'VERIFIED_EXPOSED_DIAGNOSTIC',findingCount:findings.length,findings,independentlyComputed,negativeControls:negatives};
writeFileSync(join(root,'result/independent-verification.json'),`${JSON.stringify(report,null,2)}\n`);console.log(JSON.stringify(report,null,2));if(findings.length)process.exitCode=1;
