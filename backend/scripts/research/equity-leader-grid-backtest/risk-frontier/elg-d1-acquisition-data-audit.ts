/** Read-only, streaming audit of all captured units before correcting classification. */
import {readFileSync,lstatSync} from 'node:fs';
import {join} from 'node:path';
import {phase31cCanonicalJson as canonical,phase31cSha256 as sha} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/contracts.js';
import {phase31cReadCaptureLedger} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/producer/loader.js';
import {phase31cParseProviderResponse as parseProducer} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/producer/envelope.js';
import {phase31cVerifierParseResponse as parseVerifier} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/verifier/envelope.js';
import {thirdFrame,bars as thirdBars,requestProof} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/verifier/third-stream.js';
import {producerNullableBars} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/producer/phase.js';
import {verifierNullableBars} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/verifier/phase.js';
const index=process.argv.indexOf('--evidence-root'),root=process.argv[index+1]!;
if(index<0)throw new Error('evidence root required');
const safe=(relative:string)=>{if(relative.startsWith('/')||relative.split('/').some(v=>!v||v==='.'||v==='..'))throw new Error('unsafe evidence path');let p=root;for(const part of relative.split('/')){p=join(p,part);const s=lstatSync(p);if(s.isSymbolicLink()||(s.isFile()&&s.nlink!==1))throw new Error('evidence alias');}return p;};
const ledger=phase31cReadCaptureLedger(root),mismatches:Record<string,unknown>[]=[],errors:{logicalId:string;error:string}[]=[];
let units=0,pages=0,rows=0,missingVolumes=0,barUnits=0;
const assurance:Record<string,number>={};
for(const record of ledger.records){
 if(record.type!=='UNIT_COMPLETED')continue;
 const commit=record.payload as any,id=String(commit.logicalId);units++;
 try{
  const bytes=readFileSync(safe(commit.unitManifestPath));if(sha(bytes)!==commit.responseSha256)throw new Error('unit digest');
  const unit=JSON.parse(bytes.toString());let total=0;
  for(const [i,t]of unit.pages.entries()){
   const b=readFileSync(safe(t.relayReport.responsePath));if(b.length!==t.responseBytes||sha(b)!==t.responseSha256)throw new Error('raw digest');
   const request=readFileSync(safe(t.relayReport.responsePath.replace(/--response\.bin$/,'--request.bin')));if(sha(request)!==t.requestSha256)throw new Error('request digest');requestProof(request,id,i+1);
   const profile={profile:'FULL_POOL_DIAGNOSTIC_V1_4' as const,expectedRawSha256:t.responseSha256};
   const a=parseProducer(b,'public',profile),v=parseVerifier(b,'public',profile),c=thirdFrame(b,profile);
   if(canonical(a.rows)!==canonical(v.rows)||canonical(a.rows)!==canonical(c.rows)||canonical(a.fields)!==canonical(v.columns)||canonical(a.fields)!==canonical(c.fields)||a.status!==v.status||a.status!==c.status||a.checksumAssurance!==v.checksumAssurance||a.checksumAssurance!==c.checksumAssurance)throw new Error('three raw decoders disagree');
   if(a.method!==t.method||Number(a.page)!==t.page)throw new Error('decoded method/page differs');
   if(a.status!==t.outcome)mismatches.push({logicalId:id,page:t.page,capturedOutcome:t.outcome,decodedOutcome:a.status,decodedRows:a.rows.length,rawResponseSha256:t.responseSha256});
   assurance[a.checksumAssurance]=(assurance[a.checksumAssurance]??0)+1;pages++;rows+=a.rows.length;total+=a.rows.length;
   if(a.method==='query_history_k_data_plus'&&a.rows.length){
    const e={logicalId:id,method:a.method,args:{},observationTime:t.observedAt,sourcePath:t.relayReport.responsePath,sourceSha256:t.responseSha256,status:a.status,errorCode:'0',fields:a.fields,rows:a.rows};
    const adjust=a.rows[0]![a.fields.indexOf('adjustflag')]!,p=producerNullableBars(e,a.code,adjust),q=verifierNullableBars({...e,columns:new Map(a.fields.map((name,n)=>[name,n]))},a.code,adjust);
    const third=thirdBars({id,time:t.observedAt,path:t.relayReport.responsePath,hash:t.responseSha256,fields:[...a.fields],rows:a.rows.map(r=>[...r]),status:a.status},a.code,adjust);
    const normalized=[...third.values()].map(r=>({...r,isST:r.isST===''?null:r.isST,tradestatus:r.tradestatus===''?null:r.tradestatus}));
    if(canonical([...p.facts.values()])!==canonical([...q.facts.values()])||canonical([...p.facts.values()])!==canonical(normalized))throw new Error('three nullable bar parsers disagree');
    missingVolumes += [...p.facts.values()].filter(r=>r.volume===null).length;barUnits++;
   }
  }
  if(unit.pages.length!==commit.pageCount||!unit.pages.at(-1)?.relayReport.terminal)throw new Error('incomplete unit');
 }catch(error){errors.push({logicalId:id,error:String(error instanceof Error?error.message:error)});}
}
const onlyEmptyClassification=mismatches.every(m=>m.capturedOutcome==='SUCCESS'&&m.decodedOutcome==='VERIFIED_EMPTY'&&m.decodedRows===0);
console.log(canonical({ok:errors.length===0&&onlyEmptyClassification,scope:'read-only full-pool protocol/schema audit; not capacity or publication acceptance',units,pages,rows,barUnits,missingVolumes,assurance,mismatchCount:mismatches.length,mismatches,onlyEmptyClassification,errors,ledgerHead:ledger.head,networkRequests:0}));
process.exitCode=errors.length||!onlyEmptyClassification?1:0;
