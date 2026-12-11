/** Offline entry. All accepted bytes are verified before importing economic modules. */
import fs from 'node:fs';import path from 'node:path';import {createHash} from 'node:crypto';
const DOC='/repo/docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux';
const sha=(bytes:Buffer|string)=>createHash('sha256').update(bytes).digest('hex');
function ensure(ok:unknown,m:string):asserts ok {if(!ok)throw new Error(m);}
function read(p:string){return JSON.parse(fs.readFileSync(p,'utf8'));}
function save(name:string,value:unknown){fs.writeFileSync('/work/'+name,JSON.stringify(value,null,2)+'\n',{flag:'wx'});}
function validateSealedPackage(root:string, expectedManifestSha:string){
  ensure(sha(fs.readFileSync(root+'/manifest.json'))===expectedManifestSha,'SEALED_MANIFEST_CHANGED');
  const m=read(root+'/manifest.json');ensure(Array.isArray(m.files),'SEALED_FILE_LIST_REQUIRED');
  const expected=new Map<string,string>();
  for(const f of m.files){ensure(typeof f.path==='string'&&!path.isAbsolute(f.path)&&!f.path.split('/').some((s:string)=>s==='..'||s==='.'||s===''),'UNSAFE_SEALED_PATH');ensure(!expected.has(f.path)&&f.path!=='manifest.json'&&f.path!=='SHA256SUMS','DUPLICATE_SEALED_PATH');const bytes=fs.readFileSync(root+'/'+f.path);ensure(bytes.length===f.bytes&&sha(bytes)===f.sha256,'SEALED_PAYLOAD_CHANGED:'+f.path);expected.set(f.path,f.sha256);}
  expected.set('manifest.json',expectedManifestSha);
  const lines=fs.readFileSync(root+'/SHA256SUMS','utf8').trim().split('\n');const seen=new Set<string>();
  for(const line of lines){const match=line.match(/^([a-f0-9]{64})  (.+)$/);ensure(match&&expected.get(match[2])===match[1]&&!seen.has(match[2]),'CHECKSUM_SET_MISMATCH');seen.add(match[2]);}
  ensure(seen.size===expected.size,'CHECKSUM_SET_INCOMPLETE');
  const actual:string[]=[];function walk(dir:string,relative=''){for(const name of fs.readdirSync(dir)){const file=dir+'/'+name;const rel=relative+name;const stat=fs.lstatSync(file);ensure(!stat.isSymbolicLink(),'SEALED_SYMLINK_FORBIDDEN');if(stat.isDirectory())walk(file,rel+'/');else{ensure(stat.isFile(),'SEALED_NON_FILE');actual.push(rel);}}}walk(root);
  ensure(actual.length===expected.size+1&&actual.every(n=>n==='SHA256SUMS'||expected.has(n)),'SEALED_EXACT_SET_MISMATCH');return expected.size;
}
function guard(){
  ensure(process.env.FAMS_RESEARCH_SANDBOX==='offline-v1'&&process.cwd()==='/repo/backend'&&process.env.DATABASE_URL?.includes('/work/'),'RESEARCH_SANDBOX_REQUIRED');
  const mp=DOC+'/814_FIXED_POOL_MECHANISM_INPUT_MANIFEST.json';
  ensure(sha(fs.readFileSync(mp))==='8e88fa8e70361aa6fa6be870c09462e780e0b754f8a32437c6d2b4f6e731d134','INPUT_MANIFEST_CHANGED');
  const m=read(mp);ensure(sha(fs.readFileSync('/repo/'+m.contractPath))===m.contractSha256,'CONTRACT_CHANGED');
  for(const x of m.acceptedSourceClosure.files)ensure(sha(fs.readFileSync('/repo/'+x.path))===x.sha256,'ACCEPTED_SOURCE_CHANGED:'+x.path);
  for(const x of m.receipts)ensure(sha(fs.readFileSync('/repo/'+x.path))===x.sha256,'RECEIPT_CHANGED');
  const root='/repo/'+m.dataRoot; const files=validateSealedPackage(root,m.dataManifestSha256);
  const qbytes=fs.readFileSync(root+'/data/capture/qualification.json');ensure(sha(qbytes)===m.qualificationSha256,'QUALIFICATION_CHANGED');
  save('input-check.json',{ok:true,manifestSha256:sha(fs.readFileSync(mp)),acceptedSources:m.acceptedSourceClosure.files.length,sealedChecksums:files,qualificationSha256:sha(qbytes),network:0,businessAccess:0});
  return {m,q:JSON.parse(qbytes.toString()),qsha:sha(qbytes)};
}
async function main(){
 const mode=process.argv[2];ensure(['selftest','real','verify'].includes(mode),'MODE_REQUIRED_SELFTEST_REAL_OR_VERIFY');
 if(mode==='real')ensure(read(DOC+'/817_FIXED_POOL_SINGLE_RUN_LEDGER.json').status==='RESERVED_NOT_YET_OBSERVED','REAL_RUN_BUDGET_EXHAUSTED');
 const input=guard();
 const {build,fen,POLICY,SYMBOLS}=await import('./caller.js');
 const {verify,independentProjection,rejects}=await import('./verify.js');
 const {e3CanonicalDigest,e3CanonicalJson}=await import('../../../../src/research/equity-leader-grid-backtest/risk-frontier/shared-v3/canonical.js');
 const {v3ReplayJournal}=await import('../../../../src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/verifier/full-replay/replay.js');
 const sourceFiles=['caller.ts','verify.ts','main.ts'].map(name=>({name,sha256:sha(fs.readFileSync('/repo/backend/scripts/research/equity-leader-grid-backtest/fixed-pool/'+name))}));save('source-snapshot.json',sourceFiles);
 if(mode==='verify'){
   const root=process.argv[3];const expectedSha=process.argv[4];
   ensure(root?.startsWith('/repo/backend/data/research/equity-leader-grid-backtest/accepted/FIXED-POOL-MECHANISM-20261113/')&&/^[a-f0-9]{64}$/.test(expectedSha)&&path.basename(root)===expectedSha,'READBACK_ROOT_OR_HASH_REQUIRED');
   const sealedFiles=validateSealedPackage(root,expectedSha);const fixture=read(root+'/real/fixture.json');const journal=read(root+'/real/journal.json');const finalState=read(root+'/real/final-state.json');const report=read(root+'/real/report.json');const projection=read(root+'/real/projection.json');
   ensure(fixture.sourceFixtureSha256===input.qsha,'FIXTURE_QUALIFICATION_IDENTITY');
   const audit=independentProjection(input.q,fixture);const v=verify(fixture,journal.events,finalState);
   ensure(report.journalSha256===sha(fs.readFileSync(root+'/real/journal.json')),'ORIGINAL_JOURNAL_IDENTITY');
   ensure(report.status==='BLOCKED_WITH_VERIFIED_PREFIX'&&report.fullWindowCompleted===false&&audit.earliestBlock?.date===report.blockedAt.date&&audit.earliestBlock?.symbol===report.blockedAt.symbol&&report.realMechanismSessions===audit.verifiedSessions&&report.fills===finalState.fills.length,'ORIGINAL_REPORT_SCOPE_MISMATCH');
   ensure(projection.policy.signalBasis==='MODELED_RAW_SIGNAL_PROXY_NOT_QFQ'&&projection.blockers[0].date===audit.earliestBlock?.date,'PROJECTION_BLOCKER_MISMATCH');
   save('reverification.json',{status:'VERIFIED_BLOCKED_PREFIX_NOT_FULL_WINDOW',sealedManifestSha256:expectedSha,sealedFiles,projection:audit,verification:v,realEconomicRuns:0,producerImported:false,originalJournalUnchanged:true,sourceFiles});console.log(JSON.stringify({status:'VERIFIED_BLOCKED_PREFIX_NOT_FULL_WINDOW',verifiedSessions:audit.verifiedSessions,fills:v.fills,realEconomicRuns:0}));return;
 }
 const {phase41RunFixture}=await import('../../../../src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/producer/runner.js');
 const clone=<T>(x:T):T=>JSON.parse(JSON.stringify(x));
 const verifierFixture=(b:ReturnType<typeof build>)=>({...b.fixture,quantityRulesBySession:b.quantityRulesBySession});
 const execute=(b:ReturnType<typeof build>)=>{const r=phase41RunFixture(b.fixture,b.ruleMaps);return {r,v:verify(verifierFixture(b),r.journal.events,r.finalState)};};
 if(mode==='selftest'){
   const checks:{name:string;ok:boolean}[]=[];const test=(name:string,ok:boolean)=>{checks.push({name,ok});ensure(ok,'TEST_FAILED:'+name);};
   test('controller trial ledger closes real execution budget',read(DOC+'/817_FIXED_POOL_SINGLE_RUN_LEDGER.json').realRunRemaining===0);
   const synthetic=clone(input.q);
   for(const f of Object.values(synthetic.factsByRequest) as any[]){
     if(f.method==='query_dividend_data')f.rows=[];
     if(f.method==='query_history_k_data_plus')for(const row of f.rows){const o:any={date:row.values[f.fields.indexOf('date')],code:row.values[f.fields.indexOf('code')],open:'10',high:'10.50',low:'9.50',close:'10',preclose:'10',volume:'100000',amount:'1000000',adjustflag:'3',turn:'1',tradestatus:'1',pctChg:'0',isST:'0'};row.values=f.fields.map((key:string)=>o[key]);row.sourceRefs={observedAt:'2026-11-13T00:00:00Z',rowSha256:sha(JSON.stringify(row.values)),kind:'SYNTHETIC_ENGINEERING'};}
   }
   const full=build(synthetic,input.qsha);const ds=full.projection.dates;
   const div=Object.values(synthetic.factsByRequest).find((f:any)=>f.method==='query_dividend_data') as any;
   const values:Record<string,string>={code:'sh.600000',dividPlanAnnounceDate:ds[0],dividRegistDate:ds[21],dividOperateDate:ds[22],dividPayDate:ds[22],dividCashPsBeforeTax:'0.20',dividStocksPs:'0.000000'};
   div.rows=[{values:div.fields.map((k:string)=>values[k]??''),sourceRefs:{kind:'SYNTHETIC_ENGINEERING',rowSha256:'a'.repeat(64)}}];
   const b=build(synthetic,input.qsha);(b.fixture as any).sessions=b.fixture.sessions.slice(0,8);
   const {r,v}=execute(b);test('synthetic complete lifecycle independent replay and conservation',v.ok);test('synthetic producer creates genuine fills',r.finalState.fills.length>0);test('synthetic cash action recorded exactly once',r.finalState.appliedActions.length===1);test('synthetic cash dividend is credited',r.finalState.receivables.some(x=>x.state==='CREDITED'));
   const proj=independentProjection(synthetic,verifierFixture(b),8);test('independent raw projection',proj.ok);
   test('integer fen amount exact',fen('0.420000')===42);test('fractional fen refused not rounded',rejects(()=>fen('6.957')));test('empty monetary fact refused',rejects(()=>fen('')));
   const dup=clone(synthetic);const d=Object.values(dup.factsByRequest).find((f:any)=>f.method==='query_dividend_data') as any;d.rows.push(clone(d.rows[0]));test('economic duplicates deduplicate with both sources',build(dup,input.qsha).projection.actions.length===1&&build(dup,input.qsha).projection.actions[0].refs.length===2);d.rows[1].values[d.fields.indexOf('dividCashPsBeforeTax')]='0.21';test('conflicting dividend refuses whole projection',rejects(()=>build(dup,input.qsha)));
   const missing=clone(synthetic);const raw=Object.values(missing.factsByRequest).find((f:any)=>f.method==='query_history_k_data_plus') as any;raw.rows.pop();test('one missing target row blocks before runtime',rejects(()=>build(missing,input.qsha)));
   const unknown=clone(synthetic);const u=Object.values(unknown.factsByRequest).find((f:any)=>f.method==='query_history_k_data_plus') as any;u.rows[20].values[u.fields.indexOf('tradestatus')]='';test('unknown status never defaults to tradable',rejects(()=>build(unknown,input.qsha)));
   const fraction=clone(synthetic);const fd=Object.values(fraction.factsByRequest).find((f:any)=>f.method==='query_dividend_data') as any;fd.rows[0].values[fd.fields.indexOf('dividCashPsBeforeTax')]='6.957';const limited=build(fraction,input.qsha);test('fraction blocks before event with all eight retained',limited.blockers.length===1&&limited.fixture.sessions.at(-1)!.sessionDate<ds[22]&&limited.fixture.sessions.every(s=>s.symbolFacts.length===8));
   const future=clone(synthetic);const fu=Object.values(future.factsByRequest).find((f:any)=>f.method==='query_history_k_data_plus') as any;fu.rows.at(-1).values[fu.fields.indexOf('high')]='11';test('future prices cannot change earlier projected facts',e3CanonicalDigest(build(future,input.qsha).fixture.sessions.slice(0,8))===e3CanonicalDigest(b.fixture.sessions));
   function rehash(events:any[]){let previous='0'.repeat(64);for(const e of events){e.previousEventSha256=previous;e.eventId=sha(`${e.fixtureId}|${e.sequence}|${e.kind}|${e3CanonicalJson(e.payload)}`);delete e.eventSha256;e.eventSha256=e3CanonicalDigest(e);previous=e.eventSha256;}return events;}
   for(const [label,mutate] of [
     ['cash',(es:any[])=>{es.find(x=>x.kind==='ORDER_FILL_COMMITTED').payload.availableCashAfterFen+=1;}],
     ['shares',(es:any[])=>{es.find(x=>x.kind==='ORDER_FILL_COMMITTED').payload.fill.qty+=100;}],
     ['company-action',(es:any[])=>{es.find(x=>x.kind==='COMPANY_ACTION_APPLIED').payload.createdReceivable.netFen+=1;}],
     ['omitted-action',(es:any[])=>{const i=es.findIndex(x=>x.kind==='COMPANY_ACTION_APPLIED');es.splice(i,1);es.forEach((x,i)=>x.sequence=i);}]
   ] as const){const es=clone(r.journal.events) as any[];mutate(es);const rejected=rejects(()=>verify(verifierFixture(b),rehash(es),r.finalState));test(`coordinated rehashed ${label} tampering refused`,rejected);}
   const bad=clone(b.fixture);(bad.sessions[0].symbolFacts[0] as any).rawOpenFen+=1;test('forged input projection refused',rejects(()=>independentProjection(synthetic,{...bad,quantityRulesBySession:b.quantityRulesBySession},8)));
   for(const [label,mutate] of [
     ['ATR',(f:any)=>{f.sessions[0].symbolFacts[0].qfqAtr20Fen+=1;}],
     ['limit',(f:any)=>{f.sessions[0].symbolFacts[0].upperLimitFen+=1;}],
     ['capacity',(f:any)=>{f.sessions[0].symbolFacts[0].maxFillQty=1;}],
     ['universe',(f:any)=>{f.sessions[0].symbolFacts[0].symbol='foreign';}],
     ['initial-cash',(f:any)=>{f.initialization.initialCashFen+=1;}],
     ['cost-model',(f:any)=>{f.costSliceId='20bp';}],
     ['quantity-rule',(f:any)=>{f.quantityRulesBySession[0]['sh.600000'].minBuyQty=1;}],
     ['omitted-action-input',(f:any)=>{f.sessions.find((s:any)=>s.companyActionFacts.length).companyActionFacts=[];}]
   ] as const){const f=clone(verifierFixture(b));mutate(f);test('independent projection refuses '+label,rejects(()=>independentProjection(synthetic,f,8)));}
   // Full synthetic input audit is construction only: no additional economic run.
   test('complete synthetic prefix is independently constructed',independentProjection(synthetic,{...build(synthetic,input.qsha).fixture,quantityRulesBySession:build(synthetic,input.qsha).quantityRulesBySession}).ok);
   const truncated=clone(verifierFixture(b));test('unapproved truncated prefix refused',rejects(()=>independentProjection(synthetic,truncated)));
   const seal='/work/seal-negative';fs.mkdirSync(seal);fs.writeFileSync(seal+'/fact','bound');
   const sm={files:[{path:'fact',bytes:5,sha256:sha('bound')}]};const mb=JSON.stringify(sm)+'\n';fs.writeFileSync(seal+'/manifest.json',mb);const mh=sha(mb);fs.writeFileSync(seal+'/SHA256SUMS',sha('bound')+'  fact\n'+mh+'  manifest.json\n');
   test('signed manifest exact set positive',validateSealedPackage(seal,mh)===2);
   fs.unlinkSync(seal+'/fact');fs.writeFileSync(seal+'/SHA256SUMS',mh+'  manifest.json\n');test('deleted payload and coordinated sums omission rejected',rejects(()=>validateSealedPackage(seal,mh)));
   fs.writeFileSync(seal+'/fact','other');fs.writeFileSync(seal+'/SHA256SUMS',sha('other')+'  fact\n'+mh+'  manifest.json\n');test('modified payload and coordinated sums rejected',rejects(()=>validateSealedPackage(seal,mh)));
   const halt={...b};const haltedFixture=clone(b.fixture);for(const s of haltedFixture.sessions)for(const f of s.symbolFacts)(f as any).isSuspended=true;halt.fixture=haltedFixture;const hr=execute(halt);test('all halted produces no fills and passes conservation',hr.r.finalState.fills.length===0&&hr.v.ok);
   save('selftest.json',{status:'passed',checks,count:checks.length,syntheticOnly:true,realEconomicRuns:0,policy:POLICY});console.log(JSON.stringify({status:'passed',checks:checks.length}));return;
 }
 // Atomic local reservation. Controller pins this unique job in the stage trial ledger before invocation.
 save('real-run-reservation.json',{stageId:'FIXED-POOL-MECHANISM-20261113',attempt:'C0',realEconomicRun:1,remaining:0,policySha256:e3CanonicalDigest(POLICY),sourceFiles});
 const b=build(input.q,input.qsha);save('projection.json',{policy:b.policy,...b.projection,blockers:b.blockers});save('fixture.json',verifierFixture(b));
 const projectionAudit=independentProjection(input.q,verifierFixture(b));save('projection-audit.json',projectionAudit);
 const {r,v}=execute(b);save('journal.json',r.journal);save('final-state.json',r.finalState);save('verification.json',v);
 const report={stageId:'FIXED-POOL-MECHANISM-20261113',attempt:'C0',status:b.blockers.length?'BLOCKED_WITH_VERIFIED_PREFIX':'ACCEPTED_CONDITIONAL_MECHANISM',fullWindowCompleted:b.blockers.length===0,policy:POLICY,observedSymbols:SYMBOLS,allRawRowsValidated:1288,sourceCalendarSessions:b.projection.dates.length,warmupOnlySessions:19,realMechanismSessions:r.sessionCloses.length,firstDecisionDate:b.fixture.sessions[0].sessionDate,earliestFillDate:r.journal.events.find(e=>e.kind==='ORDER_FILL_COMMITTED')?.sessionDate??null,lastExecutedDate:r.sessionCloses.at(-1)?.sessionDate,blockedAt:b.blockers[0]??null,allBlockers:b.blockers,fills:r.finalState.fills.length,orders:r.finalState.orders.length,chains:r.finalState.chains.length,actionCount:r.finalState.appliedActions.length,navFen:r.sessionCloses.at(-1)?.navFen,cashShareConservation:v.cashShareConservation.allDailyErrorsZero,independentReplayPassed:v.independentReplay.ok,formalDataReady:false,original281Passed:false,alphaOrPerformanceQualified:false,forwardEvidence:false,forbiddenActions:{network:0,businessDatabase:0,businessService:0,externalOrders:0,capital:0,deployment:0},journalSha256:sha(JSON.stringify(r.journal,null,2)+'\n'),sourceFiles};save('report.json',report);console.log(JSON.stringify(report));
}
main().catch(e=>{console.error(e.stack||String(e));process.exitCode=1;});
