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
  const mp=DOC+'/826_RATIONAL_CASH_FULL_WINDOW_INPUT_MANIFEST.json';
  ensure(sha(fs.readFileSync(mp))==='80fd379229e8fca186a99cacb7a99e4926a1d2211e67e77dfe53264e4096e0d5','INPUT_MANIFEST_CHANGED');
  const m=read(mp);ensure(sha(fs.readFileSync('/repo/'+m.contractPath))===m.contractSha256,'CONTRACT_CHANGED');
  for(const x of m.acceptedSourceClosure.files)ensure(sha(fs.readFileSync('/repo/'+x.path))===x.sha256,'ACCEPTED_SOURCE_CHANGED:'+x.path);
  for(const x of m.receipts)ensure(sha(fs.readFileSync('/repo/'+x.path))===x.sha256,'RECEIPT_CHANGED');
  const root='/repo/'+m.dataRoot; const files=validateSealedPackage(root,m.dataManifestSha256);
  ensure(sha(fs.readFileSync('/repo/'+m.priorPrefixReceipt.path))===m.priorPrefixReceipt.sha256,'PRIOR_RECEIPT_CHANGED');
  validateSealedPackage('/repo/backend/data/research/equity-leader-grid-backtest/accepted/FIXED-POOL-MECHANISM-20261113/C0/'+m.priorPrefixManifestSha256,m.priorPrefixManifestSha256);
  validateForkDelta();
  const qbytes=fs.readFileSync(root+'/data/capture/qualification.json');ensure(sha(qbytes)===m.qualificationSha256,'QUALIFICATION_CHANGED');
  save('input-check.json',{ok:true,manifestSha256:sha(fs.readFileSync(mp)),acceptedSources:m.acceptedSourceClosure.files.length,sealedChecksums:files,qualificationSha256:sha(qbytes),network:0,businessAccess:0});
  return {m,q:JSON.parse(qbytes.toString()),qsha:sha(qbytes)};
}
function validateForkDelta(){
 const base='/repo/backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/';
 let expected=fs.readFileSync(base+'producer/session.ts','utf8').replaceAll("'./economics.js'","'../producer/economics.js'").replaceAll("'./decision.js'","'../producer/decision.js'")
 .replace('  rulesBySession: Phase41SessionRuleMap,\n): void {','  rulesBySession: Phase41SessionRuleMap,\n  rationalCash: RationalCashContext,\n): void {')
 .replace('applyCompanyAction(work, fixture, session, action);','applyCompanyAction(work, fixture, session, action, rationalCash);')
 .replace('  action: E3CompanyActionFact,\n): void {','  action: E3CompanyActionFact,\n  rationalCash: RationalCashContext,\n): void {')
 .replace('    const dividend = action.dividendPerShareFen ?? 0;\n','').replace('    const grossFen = dividend * entitledQty;','    const grossFen = rationalProducerGrossFen(action, entitledQty, rationalCash);');
 const producer=fs.readFileSync(base+'rational-cash-v1/producer-session.ts','utf8');
 ensure(producer.split('\n// BEGIN PRIVATE RATIONAL CASH EXTENSION\n')[0]===expected,'UNAPPROVED_PRODUCER_DELTA');
 expected=fs.readFileSync(base+'verifier/full-replay/replay.ts','utf8').replace('  events: readonly V3Event[],\n): V3ReplayResult {','  events: readonly V3Event[],\n  rationalCash: RationalCashContext,\n): V3ReplayResult {').replace('          const grossFen = (action.dividendPerShareFen ?? 0) * entitledQty;','          const grossFen = rationalVerifierGrossFen(action, entitledQty, rationalCash);');
 expected=expected.replace("from './intents.js';","from './rational-cash-intents.js';");
 const verifier=fs.readFileSync(base+'verifier/full-replay/rational-cash-replay.ts','utf8');
 ensure(verifier.split('\n// BEGIN PRIVATE RATIONAL CASH EXTENSION\n')[0]===expected,'UNAPPROVED_VERIFIER_DELTA');
 const oldIntents=fs.readFileSync(base+'verifier/full-replay/intents.ts','utf8');const privateIntents=fs.readFileSync(base+'verifier/full-replay/rational-cash-intents.ts','utf8');ensure(privateIntents===oldIntents.replace('const scale = tierCount === 0 ? 1_000_000 : tierCount === 1 ? 750_000 : 562_500;','const scale = cost <= 0 ? 1_000_000 : tierCount === 0 ? 1_000_000 : tierCount === 1 ? 750_000 : 562_500;'),'UNAPPROVED_PRIVATE_INTENT_DELTA');
 save('controlled-diff.json',{ok:true,producerBaselineSha256:sha(fs.readFileSync(base+'producer/session.ts')),verifierBaselineSha256:sha(fs.readFileSync(base+'verifier/full-replay/replay.ts')),onlyDeclaredBaseChanges:true,privateExtensionsIndependentlyImplemented:true});
}
async function main(){
 const mode=process.argv[2];ensure(['unit','real','verify','verify-recovered','recover-once'].includes(mode),'MODE_REQUIRED');
 if(mode==='recover-once'&&fs.existsSync(DOC+'/833_RATIONAL_CASH_RECOVERY_RECEIPT_AND_PUBLICATION.json'))throw new Error('RECOVERY_ALREADY_CONSUMED_NO_MORE_PRODUCER');
 if(mode==='real')ensure(read(DOC+'/829_RATIONAL_CASH_SINGLE_RUN_LEDGER.json').status==='RESERVED','RATIONAL_REAL_RUN_BUDGET_EXHAUSTED');
 const input=guard();
 const {build,rationalRow,POLICY}=await import('./caller.js');
 const {independentProjection,verify,rejects}=await import('./verify.js');
 const {e3CanonicalDigest,e3CanonicalJson}=await import('../../../../src/research/equity-leader-grid-backtest/risk-frontier/shared-v3/canonical.js');
 const base='/repo/backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/';
 const sourceFiles=[...['caller.ts','verify.ts','main.ts'].map(n=>'/repo/backend/scripts/research/equity-leader-grid-backtest/fixed-pool-rational/'+n),base+'rational-cash-v1/producer-session.ts',base+'verifier/full-replay/rational-cash-replay.ts',base+'verifier/full-replay/rational-cash-intents.ts'].map(p=>({path:p.replace('/repo/',''),sha256:sha(fs.readFileSync(p))}));save('source-snapshot.json',sourceFiles);
 if(mode==='verify'||mode==='verify-recovered'){
   const root=process.argv[3],expected=process.argv[4];const allowed=mode==='verify'?'/repo/backend/data/research/equity-leader-grid-backtest/accepted/FIXED-POOL-RATIONAL-CASH-20261113/':'/repo/backend/data/research/equity-leader-grid-backtest/runs/FIXED-POOL-RATIONAL-CASH-20261113/RECOVERED-C0/';ensure(root?.startsWith(allowed)&&/^[a-f0-9]{64}$/.test(expected)&&path.basename(root)===expected,'READBACK_ROOT');validateSealedPackage(root,expected);const folder=mode==='verify'?'/real/':'/';
   const f=read(root+folder+'fixture.json'),table=read(root+folder+'rational-cash.json'),journal=read(root+folder+'journal.json'),state=read(root+folder+'final-state.json');ensure(f.sourceFixtureSha256===input.qsha,'INPUT_QUALIFICATION_IDENTITY');
   const projection=independentProjection(input.q,f,table);const v=verify(f,journal.events,state,table);ensure(f.sessions.length===142&&projection.earliestBlock===null,'FULL_WINDOW_NOT_142');
   save('validated-report.json',{status:'VERIFIED_FULL_CONDITIONAL_WINDOW',fullWindowCompleted:true,sessions:f.sessions.length,rawRows:1288,symbols:8,fills:state.fills.length,orders:state.orders.length,chains:state.chains.length,actions:state.appliedActions.length,positiveCashDividends:state.receivables.filter((x:any)=>x.grossFen>0).length,creditedPositiveDividends:state.receivables.filter((x:any)=>x.grossFen>0&&x.state==='CREDITED').length,dividendGrossFen:state.receivables.reduce((n:number,x:any)=>n+x.grossFen,0),dividendNetFen:state.receivables.reduce((n:number,x:any)=>n+x.netFen,0),finalNavFen:state.sessionCloses.at(-1)?.navFen,rawJournalSha256:sha(fs.readFileSync(root+folder+'journal.json')),realEconomicRuns:0,physicalCumulativeTechnicalInvocations:3,policy:POLICY,formalDataReady:false,PIT:false,completeCorporateActions:false,alphaQualified:false,forwardEvidence:false,forbiddenActions:{network:0,businessDatabase:0,services:0,externalOrders:0,capital:0,deployment:0}});
   save('reverification.json',{status:'VERIFIED_FULL_CONDITIONAL_WINDOW',sealedManifestSha256:expected,projection,verification:v,realEconomicRuns:0,producerImported:false,sourceFiles});console.log(JSON.stringify({status:'VERIFIED_FULL_CONDITIONAL_WINDOW',sessions:v.sessionCount,fills:v.fills,realEconomicRuns:0}));return;
 }
 const {e3InitialWorking,e3ProjectState,e3PolicyOf,e3RiskRowOf}=await import('../../../../src/research/equity-leader-grid-backtest/risk-frontier/engine-v3/projector.js');
 const {e3EmitGenesis,e3RunSession,rationalProducerGrossFen}=await import('../../../../src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/rational-cash-v1/producer-session.js');
 const {rationalVerifierGrossFen,v3ReplayJournal}=await import('../../../../src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/verifier/full-replay/rational-cash-replay.js');
 const clone=<T>(x:T):T=>JSON.parse(JSON.stringify(x));
 const vf=(b:ReturnType<typeof build>)=>({...b.fixture,quantityRulesBySession:b.quantityRulesBySession});
 const run=(b:ReturnType<typeof build>)=>{const w=e3InitialWorking(b.fixture);e3EmitGenesis(w,b.fixture);for(const s of b.fixture.sessions)e3RunSession(w,b.fixture,s,b.ruleMaps,b.rationalCash);const state=e3ProjectState(w);return {journal:{fixtureId:b.fixture.fixtureId,events:w.events},state,verification:verify(vf(b),w.events,state,b.rationalCash)};};
 if(mode==='recover-once'){
   const planFile=DOC+'/832_RATIONAL_CASH_EXACT_FAILURE_RECOVERY_PLAN.json';ensure(sha(fs.readFileSync(planFile))==='a4e540585204cddff1798e1872113ffed553b4fa38a8d6cec909fb350d75cf37','RECOVERY_PLAN_CHANGED');const plan=read(planFile);ensure(plan.status==='AUTHORIZED_ONCE'&&plan.producerRecoveryRemaining===1,'RECOVERY_NOT_AUTHORIZED');
   ensure(sha(fs.readFileSync(DOC+'/831_RATIONAL_CASH_ONE_TIME_FAILURE_RECOVERY_AMENDMENT.md'))===plan.amendmentSha256,'RECOVERY_AMENDMENT_CHANGED');
   for(const x of plan.producerFrozenSources)if(!x.path.endsWith('/main.ts')&&!x.path.endsWith('/verify.ts'))ensure(sha(fs.readFileSync('/repo/'+x.path))===x.sha256,'RECOVERY_PRODUCER_CHANGED');
   const root='/repo/'+plan.sourceRoot;validateSealedPackage(root,plan.manifestSha256);const fixture=read(root+'/fixture.json'),table=read(root+'/rational-cash.json');ensure(sha(fs.readFileSync(root+'/fixture.json'))===plan.fixtureSha256&&sha(fs.readFileSync(root+'/rational-cash.json'))===plan.rationalCashSha256,'RECOVERY_INPUT_CHANGED');
   save('recovery-reservation.json',{planSha256:sha(fs.readFileSync(planFile)),physicalTechnicalInvocationNumber:3,remaining:0,originalInputsUnchanged:true,originalProducerUnchanged:true,sourceFiles});
   fs.writeFileSync('/work/fixture.json',fs.readFileSync(root+'/fixture.json'),{flag:'wx'});fs.writeFileSync('/work/rational-cash.json',fs.readFileSync(root+'/rational-cash.json'),{flag:'wx'});
   const projection=independentProjection(input.q,fixture,table);save('projection-audit.json',projection);
   const work=e3InitialWorking(fixture);e3EmitGenesis(work,fixture);const rules=new Map(fixture.sessions.map((session:any)=>[session.sessionDate,new Map(Object.entries(fixture.quantityRulesBySession[session.sessionIndex]))]));
   for(const session of fixture.sessions)e3RunSession(work,fixture,session,rules as any,table);
   const journal={fixtureId:fixture.fixtureId,events:work.events};const state=e3ProjectState(work);save('journal.json',journal);save('final-state.json',state);
   // Critical order: persist the economic originals BEFORE any independent verification can fail.
   const replay=v3ReplayJournal(fixture,journal.events,table);save('independent-replay-evidence.json',replay);
   save('recovery-report.json',{status:replay.ok?'RECOVERED_REPLAY_VERIFIED':'RECOVERED_REPLAY_FAILED',producerInvocations:1,physicalCumulativeTechnicalInvocations:3,formalAlphaTrials:0,originalProducerUnchanged:true,originalFixtureSha256:plan.fixtureSha256,originalTableSha256:plan.rationalCashSha256,journalSha256:sha(fs.readFileSync('/work/journal.json')),failedChecks:replay.checks.filter(x=>!x.ok)});
   console.log(JSON.stringify({status:replay.ok?'RECOVERED_REPLAY_VERIFIED':'RECOVERED_REPLAY_FAILED',events:journal.events.length,failedChecks:replay.checks.filter(x=>!x.ok)}));if(!replay.ok)process.exitCode=2;return;
 }
 if(mode==='unit'){
   const checks:{name:string;ok:boolean}[]=[];const test=(name:string,ok:boolean)=>{checks.push({name,ok});ensure(ok,'TEST_FAILED:'+name);};
   for(const [amount,qty,total] of [['0.249',100,2490],['6.957',100,69570],['28.02423',100,280242],['0.005',3,2],['0.005',2,1],['0.20',100,2000]] as const){
     const a={key:'vector',symbol:'sh.600000',announced:'2026-01-01',record:'2026-03-30',ex:'2026-03-31',pay:'2026-03-31',amount,stocks:'0',refs:[]};const c=rationalRow(a);const action={actionId:'vector',factSha256:c.row.factSha256,dividendPerShareFen:c.perShare};const table={vector:c.row};
     test('producer total-round '+amount+'x'+qty,rationalProducerGrossFen(action,qty,table)===total);test('independent total-round '+amount+'x'+qty,rationalVerifierGrossFen(action,qty,table)===total);
     for(const bad of [{...c.row,denominator:'0'},{...c.row,numeratorFen:'-1'},{...c.row,numeratorFen:'0001'},{...c.row,sourceAmountCny:'999'},{...c.row,extra:'forbidden'},{...c.row,factSha256:'f'.repeat(64)}])test('both reject bad side row '+amount+Object.keys(bad).join(''),rejects(()=>rationalProducerGrossFen(action,qty,{vector:bad}))&&rejects(()=>rationalVerifierGrossFen(action,qty,{vector:bad})));
     test('missing context rejects '+amount,rejects(()=>rationalProducerGrossFen(action,qty,{}))&&rejects(()=>rationalVerifierGrossFen(action,qty,{})));
     const conflict={...action,dividendPerShareFen:action.dividendPerShareFen===null?0:action.dividendPerShareFen+1};test('legacy amount mismatch rejects '+amount,rejects(()=>rationalProducerGrossFen(conflict,qty,table))&&rejects(()=>rationalVerifierGrossFen(conflict,qty,table)));
     if(total>qty)test('unsafe aggregate rejects '+amount,rejects(()=>rationalProducerGrossFen(action,Number.MAX_SAFE_INTEGER,table))&&rejects(()=>rationalVerifierGrossFen(action,Number.MAX_SAFE_INTEGER,table)));
     test('unsafe quantity rejects '+amount,rejects(()=>rationalProducerGrossFen(action,Number.MAX_SAFE_INTEGER+1,table))&&rejects(()=>rationalVerifierGrossFen(action,Number.MAX_SAFE_INTEGER+1,table)));
     if(amount==='0.005'&&qty===2)test('two one-share lots round after aggregation only',rationalProducerGrossFen(action,2,table)===1&&rationalProducerGrossFen(action,1,table)+rationalProducerGrossFen(action,1,table)===2);
   }
   const synthetic=clone(input.q);
   for(const f of Object.values(synthetic.factsByRequest) as any[]){if(f.method==='query_dividend_data')f.rows=[];if(f.method==='query_history_k_data_plus')for(const row of f.rows){const o:any={date:row.values[f.fields.indexOf('date')],code:row.values[f.fields.indexOf('code')],open:'10',high:'10.50',low:'9.50',close:'10',preclose:'10',volume:'100000',amount:'1000000',adjustflag:'3',turn:'1',tradestatus:'1',pctChg:'0',isST:'0'};row.values=f.fields.map((k:string)=>o[k]);row.sourceRefs={observedAt:'2026-11-13T00:00:00Z',rowSha256:sha(JSON.stringify(row.values)),kind:'SYNTHETIC_ENGINEERING'};}}
   const dates=build(synthetic,input.qsha).projection.dates;const div=Object.values(synthetic.factsByRequest).find((f:any)=>f.method==='query_dividend_data') as any;
   function setDividend(amount:string){const v:any={code:'sh.600000',dividPlanAnnounceDate:dates[0],dividRegistDate:dates[21],dividOperateDate:dates[22],dividPayDate:dates[22],dividCashPsBeforeTax:amount,dividStocksPs:'0.000000'};div.rows=[{values:div.fields.map((k:string)=>v[k]??''),sourceRefs:{kind:'SYNTHETIC_ENGINEERING',rowSha256:'a'.repeat(64)}}];}
   setDividend('0.20');let b=build(synthetic,input.qsha);(b.fixture as any).sessions=b.fixture.sessions.slice(0,8);const integerRun=run(b);
   const {e3DecideSession}=await import('../../../../src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/producer/decision.js');
   const {v41ExpectedDecisions}=await import('../../../../src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/verifier/full-replay/intents.js');
   const emptyWork=e3InitialWorking(b.fixture);emptyWork.positionPolicies.set('sh.600000',{...e3PolicyOf(emptyWork,'sh.600000'),profitTier1Taken:true});
   const risk={global:e3RiskRowOf(emptyWork,'global'),local:{...e3RiskRowOf(emptyWork,'local'),targetExposurePpm:850000},depthExit:false,durationExit:false,triggerKind:'NONE',priorityRank:0};
   const compareEmpty=()=>{const producer=e3DecideSession({work:emptyWork,fixture:b.fixture,session:b.fixture.sessions[0],sessionIndex:0,nextSessionIndex:1,costBps:5,risk:risk as any,rulesBySymbol:b.ruleMaps.get(b.fixture.sessions[1].sessionDate)!});const independent=v41ExpectedDecisions({work:emptyWork as any,fixture:vf(b),session:b.fixture.sessions[0],next:1,risk:risk as any,costBps:5});return {producerQty:producer.intents.find(x=>x.symbol==='sh.600000'&&x.sleeve==='core')?.requestedQty,oldVerifierQty:[...independent.orders.values()].find(x=>x.symbol==='sh.600000'&&x.sleeve==='core')?.requestedQty};};
   const staleTier=compareEmpty();save('intent-vector-observed.json',staleTier);test('minimal stale tier zero-core exposes old independent defect',staleTier.producerQty===700&&staleTier.oldVerifierQty===400);emptyWork.positionPolicies.set('sh.600000',{...e3PolicyOf(emptyWork,'sh.600000'),profitTier1Taken:false});const cleanTier=compareEmpty();test('minimal zero-core no stale tier control agrees',cleanTier.producerQty===700&&cleanTier.oldVerifierQty===700);save('intent-minimal-reproducer.json',{syntheticOnly:true,noProducerSessionExecuted:true,staleTier,cleanTier,rootCause:'accepted producer early returns full scale without live core basis; old independent incorrectly retains historical tier discount'});
   const {v41ExpectedDecisions:fixedExpected}=await import('../../../../src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/verifier/full-replay/rational-cash-intents.js');
   const fixedQuantity=()=>[...fixedExpected({work:emptyWork as any,fixture:vf(b),session:b.fixture.sessions[0],next:1,risk:risk as any,costBps:5}).orders.values()].find(x=>x.symbol==='sh.600000'&&x.sleeve==='core')?.requestedQty;
   emptyWork.positionPolicies.set('sh.600000',{...e3PolicyOf(emptyWork,'sh.600000'),profitTier1Taken:true});test('fixed zero-core stale tier equals producer 700',fixedQuantity()===700);
   emptyWork.availableCashFen=9900000;emptyWork.positionPolicies.set('sh.600000',{...e3PolicyOf(emptyWork,'sh.600000'),lastVerifiedRawCloseFen:1000,profitTier1Taken:true,profitTier2Taken:false});emptyWork.lots.set('held',{lotId:'held',symbol:'sh.600000',sleeve:'core',owningChainId:null,acquiredSessionIndex:0,settlesAtSessionIndex:0,qty:100,settledQty:100,remainingRawBasisFen:100000,allocatedBuyCostFen:0,realizedPnlFen:0});
   const heldOne=compareEmpty();test('positive-cost tier1 original 75 percent unchanged',heldOne.producerQty===300&&heldOne.oldVerifierQty===300&&fixedQuantity()===300);emptyWork.positionPolicies.set('sh.600000',{...e3PolicyOf(emptyWork,'sh.600000'),profitTier2Taken:true});const heldTwo=compareEmpty();test('positive-cost tier2 original 56.25 percent unchanged',heldTwo.producerQty===200&&heldTwo.oldVerifierQty===200&&fixedQuantity()===200);
   const {phase41RunFixture}=await import('../../../../src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/producer/runner.js');const original=phase41RunFixture(b.fixture,b.ruleMaps);
   test('integer path byte-identical accepted producer journal',e3CanonicalDigest(integerRun.journal.events)===e3CanonicalDigest(original.journal.events));test('integer path byte-identical accepted final state',e3CanonicalDigest(integerRun.state)===e3CanonicalDigest(original.finalState));
   setDividend('0.249');b=build(synthetic,input.qsha);(b.fixture as any).sessions=b.fixture.sessions.slice(0,8);const r=run(b);test('fraction cash held credited and independently verified',r.verification.ok&&r.state.receivables.some(x=>x.grossFen>0&&x.state==='CREDITED'));test('independent original-to-rational projection',independentProjection(synthetic,vf(b),b.rationalCash,8).ok);
   const newFull=build(synthetic,input.qsha);test('all 142 synthetic sessions project independently',independentProjection(synthetic,vf(newFull),newFull.rationalCash).verifiedSessions===142);
   const forged=clone(b.rationalCash);Object.values(forged)[0].numeratorFen='1';test('coordinated side amount forgery rejected',rejects(()=>independentProjection(synthetic,vf(b),forged,8)));
   const future=clone(synthetic);const rr=Object.values(future.factsByRequest).find((f:any)=>f.method==='query_history_k_data_plus') as any;rr.rows.at(-1).values[rr.fields.indexOf('high')]='11';test('future prices do not affect early fixture',e3CanonicalDigest(build(future,input.qsha).fixture.sessions.slice(0,8))===e3CanonicalDigest(b.fixture.sessions));
   function rehash(es:any[]){let prev='0'.repeat(64);for(const e of es){e.previousEventSha256=prev;e.eventId=sha(`${e.fixtureId}|${e.sequence}|${e.kind}|${e3CanonicalJson(e.payload)}`);delete e.eventSha256;e.eventSha256=e3CanonicalDigest(e);prev=e.eventSha256;}return es;}
   for(const [label,mutate] of [['cash',(es:any[])=>{es.find(e=>e.kind==='ORDER_FILL_COMMITTED').payload.availableCashAfterFen++;}],['shares',(es:any[])=>{es.find(e=>e.kind==='ORDER_FILL_COMMITTED').payload.fill.qty+=100;}],['dividend',(es:any[])=>{es.find(e=>e.kind==='COMPANY_ACTION_APPLIED').payload.createdReceivable.grossFen++;}],['receivable',(es:any[])=>{es.find(e=>e.kind==='COMPANY_ACTION_APPLIED').payload.createdReceivable.netFen++;}],['omitted-action',(es:any[])=>{es.splice(es.findIndex(e=>e.kind==='COMPANY_ACTION_APPLIED'),1);es.forEach((e,i)=>e.sequence=i);}]] as const){const es=clone(r.journal.events) as any[];mutate(es);test('rehashed '+label+' tampering refused',rejects(()=>verify(vf(b),rehash(es),r.state,b.rationalCash)));}
   const perShareRounded=clone(r.journal.events) as any[];const ca=perShareRounded.find(e=>e.kind==='COMPANY_ACTION_APPLIED');const entitlement=Number(BigInt(ca.payload.createdReceivable.grossFen)*10n/249n);ca.payload.createdReceivable.grossFen=25*entitlement;test('coordinated per-share early rounding refused',rejects(()=>verify(vf(b),rehash(perShareRounded),r.state,b.rationalCash)));
   const halt={...b,fixture:clone(b.fixture)};for(const s of halt.fixture.sessions)for(const f of s.symbolFacts)(f as any).isSuspended=true;const h=run(halt);test('halted zero-fill path conserved',h.state.fills.length===0&&h.verification.ok);
   save('unit.json',{status:'passed',count:checks.length,checks,syntheticOnly:true,realEconomicRuns:0});console.log(JSON.stringify({status:'passed',checks:checks.length}));return;
 }
 const ledger=read(DOC+'/829_RATIONAL_CASH_SINGLE_RUN_LEDGER.json');ensure(JSON.stringify(ledger.sources)===JSON.stringify(sourceFiles),'FROZEN_REAL_SOURCE_CHANGED');
 save('real-run-reservation.json',{stageId:'FIXED-POOL-RATIONAL-CASH-20261113',remaining:0,cumulativeTechnicalRun:2,formalAlphaTrial:0,sourceFiles});
 const b=build(input.q,input.qsha);ensure(b.blockers.length===0&&b.fixture.sessions.length===142,'REQUIRED_INPUT_BLOCKED');save('projection.json',{policy:POLICY,...b.projection,blockers:b.blockers});save('fixture.json',vf(b));save('rational-cash.json',b.rationalCash);const audit=independentProjection(input.q,vf(b),b.rationalCash);save('projection-audit.json',audit);
 const r=run(b);save('journal.json',r.journal);save('final-state.json',r.state);save('verification.json',r.verification);
 const report={stageId:'FIXED-POOL-RATIONAL-CASH-20261113',status:'ACCEPTED_CONDITIONAL_FULL_WINDOW_PENDING_EXTERNAL_REVIEW',fullWindowCompleted:true,policy:POLICY,rawRows:1288,sessions:r.verification.sessionCount,fills:r.state.fills.length,orders:r.state.orders.length,chains:r.state.chains.length,actions:r.state.appliedActions.length,dividendGrossFen:r.state.receivables.reduce((n,x)=>n+x.grossFen,0),dividendNetFen:r.state.receivables.reduce((n,x)=>n+x.netFen,0),creditedPositiveDividends:r.state.receivables.filter(x=>x.grossFen>0&&x.state==='CREDITED').length,navFen:r.state.sessionCloses.at(-1)?.navFen,cashSharesConserved:r.verification.cashShareConservation.allDailyErrorsZero,independentReplayPassed:r.verification.independentReplay.ok,journalSha256:sha(JSON.stringify(r.journal,null,2)+'\n'),formalDataReady:false,PIT:false,completeCorporateActions:false,alphaQualified:false,forwardEvidence:false,forbiddenActions:{network:0,businessDatabase:0,services:0,externalOrders:0,capital:0,deployment:0}};save('report.json',report);console.log(JSON.stringify(report));
}
main().catch(e=>{console.error(e.stack||String(e));process.exitCode=1;});
