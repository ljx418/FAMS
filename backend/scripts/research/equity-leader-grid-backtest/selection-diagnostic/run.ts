/** Fixed six-cell retrospective score diagnostic; no portfolio or economic engine. */
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync, copyFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createGzip } from 'node:zlib';
import { once } from 'node:events';
import { pipeline } from 'node:stream/promises';

export const STAGE = 'LEADER-FIVE-YEAR-SELECTION-DIAGNOSTIC-20261116';
export const SPEC_SHA = '1afd1ae0f08a41577d426822a195c292cdfe0ecd6553b674f9032a09882b556e';
type Obj = Record<string, any>;
export const canonical = (x: any): string => JSON.stringify(x, (_key, value) => {
  if (value && typeof value === 'object' && !Array.isArray(value)) return Object.fromEntries(Object.keys(value).sort().map(k => [k, value[k]]));
  return value;
});
export const digest = (x: Buffer | string): string => createHash('sha256').update(x).digest('hex');
const must = (x: any, reason: string): void => { if (!x) throw Error(reason); };
const finite = (x: any): x is number => typeof x === 'number' && Number.isFinite(x);
export const mean = (xs: number[]): number | null => xs.length ? xs.reduce((a,b) => a+b,0)/xs.length : null;
const median = (xs: number[]): number | null => {
  if (!xs.length) return null;
  const a=[...xs].sort((a,b)=>a-b), m=Math.floor(a.length/2);
  return a.length%2 ? a[m]! : (a[m-1]!+a[m]!)/2;
};
export function averageRanks(xs: number[]): number[] {
  const order=xs.map((v,i)=>({v,i})).sort((a,b)=>a.v-b.v||a.i-b.i), ranks=new Array(xs.length);
  for(let i=0;i<order.length;) {
    let j=i+1; while(j<order.length&&order[j]!.v===order[i]!.v) j++;
    for(let k=i;k<j;k++) ranks[order[k]!.i]=(i+1+j)/2;
    i=j;
  }
  return ranks;
}
export function spearman(a: number[], b: number[]): {value:number|null;reason:string|null} {
  must(a.length===b.length,'unequal_pairs');
  if(a.length<5) return {value:null,reason:'FEWER_THAN_FIVE_PAIRS'};
  const x=averageRanks(a), y=averageRanks(b), mx=mean(x)!, my=mean(y)!;
  let xx=0,yy=0,xy=0;
  for(let i=0;i<x.length;i++){const dx=x[i]!-mx,dy=y[i]!-my;xx+=dx*dx;yy+=dy*dy;xy+=dx*dy;}
  return xx===0||yy===0 ? {value:null,reason:'ZERO_RANK_VARIANCE'} : {value:xy/Math.sqrt(xx*yy),reason:null};
}
export function work(value: string): string {
  const p=resolve(value); must(p.startsWith('/work/')&&p!=='/work','outside_work');
  for(let x=p;;x=dirname(x)){must(!existsSync(x)||!lstatSync(x).isSymbolicLink(),'symlink_ancestor');if(x===dirname(x))break;}
  return p;
}
function files(root:string):string[]{
  const result:string[]=[];
  for(const name of readdirSync(root)){
    const p=join(root,name),st=lstatSync(p);must(!st.isSymbolicLink(),'descendant_symlink');
    if(st.isDirectory())result.push(...files(p).map(x=>name+'/'+x));else{must(st.isFile(),'non_regular_input');result.push(name);}
  }
  return result.sort();
}
export function readInput(root:string): {spec:Obj;data:Obj} {
  work(root);files(root);
  must(canonical(readdirSync(root).sort())===canonical(['accepted-sources','daily-input.json','spec.json']),'input_root_set');
  const b=readFileSync(join(root,'spec.json'));must(digest(b)===SPEC_SHA,'fixed_spec_changed');const spec=JSON.parse(b.toString());
  const raw=readFileSync(join(root,spec.primary.relativePath));must(raw.length===spec.primary.bytes&&digest(raw)===spec.primary.sha256,'primary_changed');
  must(canonical(readdirSync(join(root,'accepted-sources')).sort())===canonical(spec.acceptedSourceClosure.map((x:Obj)=>x.name).sort()),'source_exact_set');
  for(const f of spec.acceptedSourceClosure){const b=readFileSync(join(root,'accepted-sources',f.name));must(b.length===f.bytes&&digest(b)===f.sha256,'accepted_source_changed:'+f.name);}
  const data=JSON.parse(raw.toString());
  must(data.symbols.length===100&&new Set(data.symbols).size===100,'mother_count');
  must(data.calendar.length===5099&&new Set(data.calendar).size===5099,'calendar_count');
  must(canonical([...data.calendar].sort())===canonical(data.calendar),'calendar_order');
  must(Object.keys(data.groupSeries).length===13,'group_count');
  for(const s of data.symbols)must(typeof data.groupOf[s]==='string'&&data.qfqClose[s].length===5099&&data.volume[s].length===5099,'series_shape');
  return {spec,data};
}
export function snapshot(data:Obj,index:number,fullPrefix=false):any {
  const start=fullPrefix?0:index-120;
  const series=(map:Obj)=>new Map(Object.keys(map).map(k=>[k,map[k].slice(start,index+1).map((v:any)=>v===null?NaN:v)]));
  return {calendar:data.calendar.slice(start,index+2),benchmarkClose:data.benchmarkClose.slice(start,index+1).map((v:any)=>v===null?NaN:v),symbols:[...data.symbols],groupIds:Object.keys(data.groupSeries).sort(),groupOf:new Map(Object.entries(data.groupOf)),qfqClose:series(data.qfqClose),volume:series(data.volume),rawClose:new Map(),groupSeries:series(data.groupSeries),groupMembers:new Map()};
}
export function project(signal:Obj):Obj {
  return Object.fromEntries(['decisionDate','observedUniverseCount','unavailableSymbolCount','breadth20','breadth60','regime','benchmark','groupRanks','stockRanks'].map(k=>[k,signal[k]]));
}
export async function originalApi(root:string,out:string):Promise<Obj> {
  const base=join(out,'runtime/backend');
  const paths=[['engine.ts','src/services/investment-workflow/arc1C4SignalEngine.ts'],['common.ts','scripts/research/equity-leader-grid-backtest/daily-inputs/common.ts']];
  for(const [name,rel] of paths){const to=join(base,rel!);mkdirSync(dirname(to),{recursive:true});copyFileSync(join(root,'accepted-sources',name!),to);}
  writeFileSync(join(base,'package.json'),'{"type":"module"}\n',{flag:'wx'});
  const engine=await import(pathToFileURL(join(base,paths[0]![1]!)).href);
  const helper=await import(pathToFileURL(join(base,paths[1]![1]!)).href);
  return {engine,helper};
}
export function label(data:Obj,index:number,symbol:string,h:number,last:number):Obj {
  const end=index+h;
  if(end>last)return {status:'TAIL_OUTSIDE_WINDOW',endDate:null,value:null,zeroVolumeEndpointCount:null};
  const a=data.qfqClose[symbol]?.[index], b=data.qfqClose[symbol]?.[end];
  if(!finite(a)||a<=0||!finite(b)||b<=0)return {status:'PRICE_ENDPOINT_UNAVAILABLE',endDate:data.calendar[end],value:null,zeroVolumeEndpointCount:null};
  return {status:'AVAILABLE',endDate:data.calendar[end],value:b/a-1,zeroVolumeEndpointCount:Number(data.volume[symbol]?.[index]===0)+Number(data.volume[symbol]?.[end]===0)};
}
export function dayRecord(data:Obj,index:number,last:number,config:Obj,engine:Obj):Obj {
  let sig:Obj;
  try{sig=project(engine.computeArc1Signal(snapshot(data,index),120,config));}
  catch(error:any){return {configId:config.id,decisionDate:data.calendar[index],sourceIndex:index,status:'UNAVAILABLE',reason:error.reason??String(error),observedUniverseCount:0,unavailableSymbols:data.symbols.map((symbol:string)=>({symbol,reason:'WHOLE_SIGNAL_UNAVAILABLE'})),breadth20:null,breadth60:null,regime:null,benchmark:null,groupRanks:[],stocks:[],dailyMetrics:[5,20,60].map(h=>dailyMetric([],h,index+h>last))};}
  const n=sig.stockRanks.length,k=Math.max(1,Math.floor(n/5)),observed=new Set(sig.stockRanks.map((s:Obj)=>s.symbol));
  const stocks=sig.stockRanks.map((s:Obj,position:number)=>{
    must(Object.values(s).every(v=>typeof v!=='number'||finite(v)),'nonfinite_original_score');
    return {...s,rank:position+1,cohort:position<k?'top':position>=n-k?'bottom':'middle',labels:Object.fromEntries([5,20,60].map(h=>[h,label(data,index,s.symbol,h,last)]))};
  });
  const dailyMetrics=[5,20,60].map(h=>dailyMetric(stocks,h,index+h>last));
  return {configId:config.id,decisionDate:data.calendar[index],sourceIndex:index,status:'AVAILABLE',reason:null,observedUniverseCount:n,unavailableSymbols:data.symbols.filter((s:string)=>!observed.has(s)).map((symbol:string)=>({symbol,reason:'ORIGINAL_ENGINE_NOT_OBSERVABLE_INPUT_WINDOW'})),breadth20:sig.breadth20,breadth60:sig.breadth60,regime:sig.regime,benchmark:sig.benchmark,groupRanks:sig.groupRanks,stocks,dailyMetrics};
}
export function dailyMetric(stocks:Obj[],h:number,tail:boolean):Obj {
  const available=stocks.filter(s=>s.labels[h].status==='AVAILABLE');
  const top=stocks.filter(s=>s.cohort==='top'), bottom=stocks.filter(s=>s.cohort==='bottom');
  const topValues=top.filter(s=>s.labels[h].status==='AVAILABLE').map(s=>s.labels[h].value);
  const bottomValues=bottom.filter(s=>s.labels[h].status==='AVAILABLE').map(s=>s.labels[h].value);
  const topMean=mean(topValues),bottomMean=mean(bottomValues),poolMean=mean(available.map(s=>s.labels[h].value));
  const ic=spearman(available.map(s=>s.score),available.map(s=>s.labels[h].value));
  return {horizon:h,tail,observableCount:stocks.length,labelAvailableCount:available.length,labelMissingCount:tail?0:stocks.length-available.length,topAssignedCount:top.length,topAvailableCount:topValues.length,bottomAssignedCount:bottom.length,bottomAvailableCount:bottomValues.length,spearmanIc:ic.value,icReason:tail?'TAIL_OUTSIDE_WINDOW':ic.reason,topMean,bottomMean,poolMean,topMinusBottom:topMean===null||bottomMean===null?null:topMean-bottomMean,topMinusPool:topMean===null||poolMean===null?null:topMean-poolMean,zeroVolumeEndpointLabels:available.filter(s=>s.labels[h].zeroVolumeEndpointCount>0).length};
}
export function summarize(rows:Obj[],h:number,year:number|null):Obj {
  const scope=rows.filter(r=>year===null||Number(r.decisionDate.slice(0,4))===year);
  const ds=scope.flatMap(r=>r.dailyMetrics.filter((d:Obj)=>d.horizon===h));
  const summary=(key:string)=>{const xs=ds.map(d=>d[key]).filter(finite);return {mean:mean(xs),median:median(xs),positiveFraction:xs.length?xs.filter(x=>x>0).length/xs.length:null,validDates:xs.length,invalidDates:scope.length-xs.length};};
  const nonTail=ds.filter(d=>!d.tail),den=nonTail.reduce((a,d)=>a+d.observableCount,0),num=nonTail.reduce((a,d)=>a+d.labelAvailableCount,0);
  return {horizon:h,decisionYear:year,partialYear:year!==null&&[2021,2026].includes(year),decisionDates:scope.length,signalAvailableDates:scope.filter(r=>r.status==='AVAILABLE').length,tailDates:ds.filter(d=>d.tail).length,nonTailObservablePairs:den,availableNonTailPairs:num,labelCoverage:den?num/den:0,meanSpearmanIc:summary('spearmanIc').mean,meanTopMinusPool:summary('topMinusPool').mean,statistics:Object.fromEntries(['spearmanIc','topMean','bottomMean','poolMean','topMinusBottom','topMinusPool'].map(k=>[k,summary(k)])),zeroVolumeEndpointLabels:ds.reduce((a,d)=>a+d.zeroVolumeEndpointLabels,0)};
}
export function governance(metrics:Obj[],coverage:Obj,mode:string):Obj {
  if(mode==='minimal')return {status:'MINIMAL_ENGINEERING_ONLY',economicQualification:false,reason:'THREE_DATES_NOT_FULL_RESEARCH'};
  const subject='c4-overheat-only-stock-ablation',whole=metrics.filter(x=>x.configId===subject&&x.decisionYear===null);
  const sufficient=coverage.configs.every((c:Obj)=>c.signalDateCoverage>=0.95)&&metrics.filter(x=>x.decisionYear===null).every(x=>x.labelCoverage>=0.95);
  const positive=(r:Obj)=>finite(r.meanSpearmanIc)&&finite(r.meanTopMinusPool)&&r.meanSpearmanIc>0&&r.meanTopMinusPool>0;
  const negative=(r:Obj)=>finite(r.meanSpearmanIc)&&finite(r.meanTopMinusPool)&&r.meanSpearmanIc<=0&&r.meanTopMinusPool<=0;
  const yearCounts=whole.map(r=>({horizon:r.horizon,positiveCompleteYears:metrics.filter(x=>x.configId===subject&&x.horizon===r.horizon&&[2022,2023,2024,2025].includes(x.decisionYear)&&positive(x)).length,nonpositiveCompleteYears:metrics.filter(x=>x.configId===subject&&x.horizon===r.horizon&&[2022,2023,2024,2025].includes(x.decisionYear)&&negative(x)).length}));
  let status='INSUFFICIENT_EVIDENCE';
  if(sufficient&&whole.length===3&&whole.every(positive)&&yearCounts.every(x=>x.positiveCompleteYears>=3))status='CONTINUE_FORMAL_VALIDATION';
  else if(sufficient&&whole.length===3&&whole.every(negative)&&yearCounts.every(x=>x.nonpositiveCompleteYears>=3))status='STOP_ADDITIONAL_INVESTMENT_ON_THIS_SAMPLE';
  return {status,subject,coverageSufficient:sufficient,completeYearCounts:yearCounts,economicQualification:false,annualFivePercentTwentyPercentGateAssessed:false,reason:!sufficient?'COVERAGE_BELOW_PREREGISTERED_THRESHOLD':status==='INSUFFICIENT_EVIDENCE'?'SIGN_OR_YEAR_STABILITY_RULE_NOT_MET':'PREREGISTERED_DESCRIPTIVE_RULE_ONLY'};
}
function comparison(a:Obj,b:Obj):Obj {
  const left=new Map(a.stocks.map((s:Obj)=>[s.symbol,s])),right=new Map(b.stocks.map((s:Obj)=>[s.symbol,s]));
  const common=[...left.keys()].filter(s=>right.has(s)).sort() as string[];
  const lt=new Set(a.stocks.filter((s:Obj)=>s.cohort==='top').map((s:Obj)=>s.symbol)),rt=new Set(b.stocks.filter((s:Obj)=>s.cohort==='top').map((s:Obj)=>s.symbol));
  const intersection=[...lt].filter(s=>rt.has(s)).length,union=new Set([...lt,...rt]).size;
  return {decisionDate:a.decisionDate,commonObservableCount:common.length,scoreRankCorrelation:spearman(common.map(s=>(left.get(s) as Obj).score),common.map(s=>(right.get(s) as Obj).score)),topOverlapCount:intersection,topUnionCount:union,topJaccard:union?intersection/union:null,rankChangedCount:common.filter(s=>(left.get(s) as Obj).rank!==(right.get(s) as Obj).rank).length};
}
function jsonFile(out:string,name:string,x:any):void{writeFileSync(join(out,name),canonical(x)+'\n',{flag:'wx'});}
async function writeLine(stream:any,value:any):Promise<void>{if(!stream.write(canonical(value)+'\n'))await once(stream,'drain');}
export async function main(argv:string[]):Promise<void> {
  must(process.env.FAMS_RESEARCH_SANDBOX==='offline-v1','sandbox_required');
  must(argv.length===6&&argv[0]==='--input'&&argv[2]==='--out'&&argv[4]==='--mode','arguments');
  const root=work(argv[1]!),out=work(argv[3]!),mode=argv[5]!;must(mode==='minimal'||mode==='full','fixed_modes_only');
  must(root!==out&&!out.startsWith(root+sep)&&!root.startsWith(out+sep),'input_output_overlap');
  let owned=false;
  try{
    mkdirSync(out);owned=true;jsonFile(out,'owner.json',{stageId:STAGE,pid:process.pid,attempt:'CODEX_C0_CONTINUATION'});
    const {spec,data}=readInput(root),{engine,helper}=await originalApi(root,out);
    const configs=helper.resolveEngineConfigs(new Map(data.configs.map((c:Obj)=>[c.id,c])));
    for(const c of data.configs)must(engine.arc1ConfigHash(c)===spec.originalConfigHashes[c.id],'original_config_hash');
    for(const c of configs)must(engine.arc1ConfigHash(c)===spec.projectedConfigHashes[c.id],'projected_config_hash');
    const indices=data.calendar.map((d:string,i:number)=>({d,i})).filter(({d}:{d:string})=>d>=spec.targetWindow.start&&d<=spec.targetWindow.end).map(({i}:{i:number})=>i);
    must(indices.length===1212,'target_calendar_count');const last=indices.at(-1)!;
    const selected=mode==='full'?indices:spec.minimalDates.map((d:string)=>{const i=data.calendar.indexOf(d);must(indices.includes(i),'minimal_date_outside');return i;});
    const gzip=createGzip({level:6}), dest=createWriteStream(join(out,'daily.jsonl.gz'),{flags:'wx'});const writing=pipeline(gzip,dest);
    const cg=createGzip({level:6}),cd=createWriteStream(join(out,'comparison.jsonl.gz'),{flags:'wx'});const comparing=pipeline(cg,cd);
    const dailyByConfig=new Map(configs.map((c:Obj)=>[c.id,[] as Obj[]]));
    const regimeCounts:Obj={}; let scoredRows=0;
    for(let n=0;n<selected.length;n++){
      const index=selected[n]!,pair:Obj[]=[];
      for(const c of configs){
        const row=dayRecord(data,index,last,c,engine);await writeLine(gzip,row);pair.push(row);scoredRows+=row.stocks.length;
        const compactRow={configId:row.configId,decisionDate:row.decisionDate,status:row.status,observedUniverseCount:row.observedUniverseCount,unavailableSymbols:row.unavailableSymbols,dailyMetrics:row.dailyMetrics};
        (dailyByConfig.get(c.id) as Obj[]).push(compactRow);
        regimeCounts[row.regime??'UNAVAILABLE']=(regimeCounts[row.regime??'UNAVAILABLE']??0)+1;
      }
      await writeLine(cg,comparison(pair[0]!,pair[1]!));
      if(n%100===0)console.log(canonical({stageId:STAGE,mode,completedDates:n+1,totalDates:selected.length}));
    }
    gzip.end();cg.end();await writing;await comparing;
    const metrics:Obj[]=[];
    for(const c of configs)for(const h of spec.horizons)for(const year of [null,2021,2022,2023,2024,2025,2026])metrics.push({configId:c.id,...summarize(dailyByConfig.get(c.id) as Obj[],h,year)});
    const coverage={stageId:STAGE,mode,fullWindow:mode==='full',motherCount:100,expectedTargetSessions:1212,processedDecisionSessions:selected.length,expectedMotherDatePairsPerConfig:100*selected.length,scoredRows,regimeCounts,configs:configs.map((c:Obj)=>{
      const rs=dailyByConfig.get(c.id) as Obj[];return {configId:c.id,signalAvailableDates:rs.filter(r=>r.status==='AVAILABLE').length,signalUnavailableDates:rs.filter(r=>r.status!=='AVAILABLE').map(r=>r.decisionDate),signalDateCoverage:rs.filter(r=>r.status==='AVAILABLE').length/selected.length,observableStockDatePairs:rs.reduce((s,r)=>s+r.observedUniverseCount,0),missingStockDatePairs:rs.reduce((s,r)=>s+100-r.observedUniverseCount,0),missingSymbolsByDate:rs.filter(r=>r.unavailableSymbols.length).map(r=>({decisionDate:r.decisionDate,missing:r.unavailableSymbols}))};}),sourceFlags:{profile:data.profile,economicReady:data.economicReady,historicalPIT:data.historicalPIT,listingDerivedNotPIT:data.listingDerivedNotPIT,derivationPolicyId:data.derivationPolicyId,volumeUnit:'INHERITED_UNKNOWN_NOT_INFERRED',listingDateProof:'NOT_PROVEN_FROM_FIRST_PRICE'}};
    const [a,b]=data.configs;const diff=Object.keys({...a,...b}).sort().filter(k=>canonical(a[k])!==canonical(b[k])).map(key=>({key,r15Present:Object.hasOwn(a,key),c4Present:Object.hasOwn(b,key),r15:a[key]??null,c4:b[key]??null}));
    jsonFile(out,'metrics.json',{stageId:STAGE,mode,unit:'fraction',aggregation:'EQUAL_AVAILABLE_DATES_OVERLAPPING_LABELS_NOT_INDEPENDENT',rows:metrics});
    jsonFile(out,'coverage.json',coverage);
    jsonFile(out,'config-diff.json',{fullConfigs:data.configs,fullConfigHashes:spec.originalConfigHashes,projectedConfigHashes:spec.projectedConfigHashes,differences:diff,notACompleteStrategyComparison:true});
    jsonFile(out,'decision.json',{stageId:STAGE,mode,...governance(metrics,coverage,mode),realEconomicProducer:0,newEconomicActivated:0,oldEconomicConsumed:10,newDiagnosticOverallUnits:mode==='full'?6:0});
    jsonFile(out,'limitations.json',{stageId:STAGE,retrospectiveFixedPool:true,historicalPit:false,outOfSample:false,fullMarket:false,realTotalReturn:false,portfolioNav:false,afterCostReturn:false,actualDrawdown:false,ordersCreated:0,networkRequests:0,productionAccess:false,overlappingLabels:true,zeroVolumeDoesNotProveTradeability:true,originalActionAdmissionUnchanged:true});
    const outputFiles=files(out).filter(f=>f!=='owner.json');
    jsonFile(out,'manifest.json',{stageId:STAGE,schemaVersion:'leader.selection-diagnostic.result.v1',inputSpecSha256:SPEC_SHA,mode,files:Object.fromEntries(outputFiles.map(f=>[f,digest(readFileSync(join(out,f)))]))});
    jsonFile(out,'terminal.json',{stageId:STAGE,status:'DIAGNOSTIC_COMPLETE',exitCode:0,mode});
    console.log(canonical({status:'DIAGNOSTIC_COMPLETE',mode,dates:selected.length,scoredRows,decision:governance(metrics,coverage,mode).status}));
  }catch(error:any){if(owned&&!existsSync(join(out,'terminal.json')))jsonFile(out,'terminal.json',{stageId:STAGE,status:'FAILED',exitCode:1,reason:String(error)});throw error;}
}
if(process.argv[1]?.endsWith('/run.ts')||process.argv[1]?.endsWith('/run.mts'))main(process.argv.slice(2)).catch(e=>{console.error(String(e));process.exitCode=1;});
