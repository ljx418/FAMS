/** 204: offline, sealed real engineering sample. Ordinary capture/STRICT is unchanged. */
import {createHash} from 'node:crypto';
import {readFileSync,lstatSync,readdirSync,existsSync,mkdtempSync,mkdirSync,copyFileSync,unlinkSync,rmSync} from 'node:fs';
import {join,relative,dirname} from 'node:path';
import {tmpdir} from 'node:os';
import {phase31cCanonicalJson as canonical,phase31cSha256 as sha} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/contracts.js';
import {Phase31cAccountantChannel,Phase31cWriterClient} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/writer.js';
type O=Record<string,any>;
const AUDIT='/repo/docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/';
const CONTRACT='e2fef2f8065f81009b1f2910040738c7571c0d574cb94832e0ebddcfaf5a8f90';
const OBS='53d0ee137cdbbad7f3ccee4622869088a983dff3c084cf230348479dbd92d7c0';
const ROOT='/work/phase31c';
const SAMPLE='roots/engineering-samples/'+CONTRACT;
const idPath=(role:string)=>'roots/'+role+'/real-minimal-'+CONTRACT+'/records.jsonl';
function arg(k:string,def=''):string{const i=process.argv.indexOf(k);return i<0?def:process.argv[i+1]!;}
function need(ok:unknown,message:string):asserts ok{if(!ok)throw new Error(message);}
function bytes(path:string):Buffer{const s=lstatSync(path);need(s.isFile()&&!s.isSymbolicLink()&&s.nlink===1&&s.size<=64*1024*1024,'unsafe or oversized file '+path);return readFileSync(path);}
function safe(base:string,path:string):string{need(!path.startsWith('/')&&path.split('/').every(p=>p&&p!=='.'&&p!=='..'),'unsafe path');let p=base;for(const part of path.split('/')){p=join(p,part);const s=lstatSync(p);need(!s.isSymbolicLink()&&(!s.isFile()||s.nlink===1),'file alias');}return p;}
function context(bundle?:string):O{
 const observation=bytes(bundle?join(bundle,'observations.json'):AUDIT+'203_PHASE_3_1C_REAL_PROTOCOL_OBSERVATIONS.json');need(sha(observation)===OBS,'observation binding');
 const contract=bytes(bundle?join(bundle,'contract.md'):AUDIT+'204_PHASE_3_1C_SEALED_REAL_MINIMAL_LOOP_CONTRACT.md');need(sha(contract)===CONTRACT,'contract binding');
 const obs:O=JSON.parse(observation.toString());const sdkBytes=bytes(bundle?join(bundle,'sdk-observation.json'):ROOT+'/reports/forensic-corpus.json');need(sha(sdkBytes)===obs.actualCapture.rawReportSha256,'SDK report binding');const sdk:O=JSON.parse(sdkBytes.toString());
 const ledger=bytes(bundle?join(bundle,'capture-ledger.jsonl'):ROOT+'/evidence/capture-ledger.jsonl');let head='0'.repeat(64),seq=0;const captured:O[]=[];
 for(const line of ledger.toString().trimEnd().split('\n')){const r=JSON.parse(line);seq++;need(r.seq===seq&&r.prevHash===head&&sha(Buffer.from(canonical({payload:r.payload,prevHash:r.prevHash,seq:r.seq,type:r.type})))===r.recordHash,'ledger chain');head=r.recordHash;if(r.type==='RAW_CAPTURED')captured.push(r.payload);}
 need(head===obs.actualCapture.head&&seq===77,'sample exact ledger');
 const frames:O[]=[];
 for(const f of obs.frames as O[]){const matches=captured.filter(t=>t.responseSha256===f.rawSha256&&t.logicalId===f.logicalId&&t.page===f.page);need(matches.length===1,'frame identity');const t=matches[0]!;const rr=t.relayReport;
  const path=bundle?join(bundle,'raw',t.responseSha256+'.bin'):safe(ROOT+'/evidence',rr.responsePath);const raw=bytes(path);need(raw.length===t.responseBytes&&sha(raw)===t.responseSha256,'raw SHA/size');
  const request=bytes(bundle?join(bundle,'requests',t.requestSha256+'.bin'):safe(ROOT+'/evidence',rr.responsePath.replace(/--response\.bin$/,'--request.bin')));need(request.length===t.requestBytes&&sha(request)===t.requestSha256,'request SHA/size');
  const transport=bytes(bundle?join(bundle,'transport',t.responseSha256+'.json'):safe(ROOT+'/evidence',rr.transportPath));need(transport.toString().trim()===canonical(t),'transport binding');
  const cap=bytes(bundle?join(bundle,'capabilities',rr.liveReceiptSha256+'.json'):safe(ROOT+'/runtime/capabilities',rr.liveReceiptSha256+'.json'));need(sha(cap)===rr.liveReceiptSha256,'receipt hash');const receipt:O=JSON.parse(cap.toString());
  need(t.namespace==='public'&&rr.sourceKind==='PUBLIC_PROVIDER'&&rr.providerHost==='public-api.baostock.com'&&rr.providerPort===10030&&rr.resolvedAddresses.includes(rr.connectedAddress)&&receipt.issuedBy==='Codex'&&receipt.authorised===true&&receipt.binding.jobId==='phase31c-acquisition-c0-20261108','public provenance');
  frames.push({...f,t,raw,request,transport,cap,path});
 }
 const ids=[...obs.fixedDataIds,'m0-calendar','p0-000300'].sort();need(ids.length===14&&new Set(ids).size===14,'fixed fourteen');
 for(const id of ids)need(frames.filter(f=>f.logicalId===id).length===1,'unit missing/duplicate');
 return {obs,sdk,frames,ids,observation,contract,sdkBytes,ledger,bundle};
}
async function decoder(role:string):(Promise<(b:Buffer,expected?:string)=>O>){
 if(role==='producer'){const {phase31cParseProviderResponse:p}=await import('../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/producer/envelope.js');return (b,e)=>p(b,'public',e?{profile:'SEALED_REAL_ENGINEERING',expectedRawSha256:e}:undefined);}
 if(role==='verifier'){const {phase31cVerifierParseResponse:p}=await import('../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/verifier/envelope.js');return (b,e)=>p(b,'public',e?{profile:'SEALED_REAL_ENGINEERING',expectedRawSha256:e}:undefined);}
 const {thirdFrame:p}=await import('../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/verifier/third-stream.js');return (b,e)=>p(b,e?{profile:'SEALED_REAL_ENGINEERING',expectedRawSha256:e}:undefined);
}
function checksForValues(id:string,v:O):void{
 if(!/^(raw|qfq|p0)-/.test(id))return;
 const symbol=id.split('-')[1],code=symbol==='000300'?'sh.000300':symbol==='000002'?'sz.000002':'sh.600009';need(v.code===code&&v.adjustflag===(id.startsWith('qfq-')?'2':'3'),'bar code/basis');need(/^\d{4}-\d{2}-\d{2}$/.test(v.date)&&v.date>='2005-11-01'&&v.date<='2026-10-28','bar date');
 for(const key of ['open','high','low','close'])need(v[key]!==''&&Number.isFinite(Number(v[key]))&&Number(v[key])>0,'price invalid');
 need(Number(v.low)<=Math.min(Number(v.open),Number(v.close))&&Number(v.high)>=Math.max(Number(v.open),Number(v.close)),'OHLC');
 if(v.volume!=='')need(Number.isFinite(Number(v.volume))&&Number(v.volume)>=0,'volume invalid');
 need(['0','1'].includes(v.tradestatus),'trade status');need(['0','1'].includes(v.isST)||(id.startsWith('p0-')&&v.isST===''),'ST missing');
}
function origin(f:O):O{return {rawSha256:f.t.responseSha256,requestSha256:f.t.requestSha256,sourceKind:'PUBLIC_PROVIDER',sourcePath:ROOT+'/evidence/'+f.t.relayReport.responsePath,observedAt:f.t.observedAt,captureOutcome:f.t.outcome,receiptSha256:f.t.relayReport.liveReceiptSha256};}
function makeRecord(id:string,index:number,fields:string[],values:O,f:O):O{
 checksForValues(id,values);const bar=/^(raw|qfq|p0)-/.test(id);
 return {logicalId:id,rowIndex:index,method:f.t.method,fields,values,normalizedVolume:bar&&values.volume!==''?Number(values.volume):null,normalizedIsST:bar&&values.isST!==''?Number(values.isST):null,unknownReasons:bar?[...(values.volume===''?['provider_volume_missing']:[]),...(values.isST===''?['provider_isST_missing']:[])].sort():[],source:origin(f),checksumAssurance:f.responseType==='96'?'OPAQUE_PROVIDER_TRAILER_UNVERIFIED':'UNCOMPRESSED_CRC32_VERIFIED',profile:'ENGINEERING_SAMPLE_ONLY'};
}
async function generate(ctx:O,role:string,consume:(record:O)=>void):Promise<O>{
 const read=await decoder(role),units:O[]=[],controls:O[]=[];for(const f of ctx.frames as O[]){if(!f.logicalId.startsWith('session-'))continue;const p=read(f.raw,f.rawSha256);need(p.method===f.t.method&&['login','logout'].includes(p.method)&&p.rows.length===0&&['01','03'].includes(f.responseType),'session control parse/CRC');controls.push({rawSha256:f.rawSha256,method:p.method,captureOutcome:f.t.outcome,rows:0});}need(controls.length===4,'four retained controls');let total=0,opaque=0,missingVolume=0;const hash=createHash('sha256');
 for(const id of ctx.ids as string[]){const f=(ctx.frames as O[]).find(t=>t.logicalId===id)!;const p=read(f.raw,f.rawSha256);const fields:string[]=role==='verifier'?p.columns:p.fields;need(p.method===f.t.method&&['SUCCESS','VERIFIED_EMPTY'].includes(p.status),'parsed method/status');need(fields.length>0&&new Set(fields).size===fields.length,'columns');
  const sdk=ctx.sdk.sdkObservation.results.find((v:O)=>v.logicalId===id);const rowHash=createHash('sha256');
  for(let i=0;i<p.rows.length;i++){const row=p.rows[i] as unknown[];need(row.length===fields.length&&row.every(v=>typeof v==='string'),'row shape/types');let values:O;
   if(role==='producer')values=Object.fromEntries(fields.map((k,j)=>[k,row[j]]));
   else if(role==='verifier'){values={};for(let j=0;j<row.length;j++)values[fields[j]!]=row[j];}
   else values=fields.reduce((o:O,k:string,j:number)=>({...o,[k]:row[j]}),{});
   const record=makeRecord(id,i,fields,values,f);const data=Buffer.from(canonical(record)+'\n');hash.update(data);consume(record);rowHash.update(canonical(row)+'\n');total++;opaque+=record.checksumAssurance==='OPAQUE_PROVIDER_TRAILER_UNVERIFIED'?1:0;missingVolume+=record.unknownReasons.includes('provider_volume_missing')?1:0;
  }
  const sdkMatch=!sdk||(sdk.rows===p.rows.length&&canonical(sdk.fields)===canonical(fields)&&sdk.sdkRowSha256===rowHash.digest('hex'));need(sdkMatch,'SDK row/field/hash mismatch '+id);units.push({logicalId:id,rows:p.rows.length,status:p.status,sdkMatched:Boolean(sdk)});
 }
 return {ok:true,role,rows:total,digest:hash.digest('hex'),units,retainedControls:controls,opaqueRows:opaque,missingVolumeRows:missingVolume,profile:'ENGINEERING_SAMPLE_ONLY',fullPoolAccepted:false};
}
async function negativeChecks(ctx:O):Promise<O>{
 const checks:O={};const compressed=ctx.frames.find((v:O)=>v.responseType==='96');const plain=ctx.frames.find((v:O)=>v.logicalId==='basic-000002');
 for(const name of ['producer','verifier','third']){const read=await decoder(name);const refused=(f:()=>unknown)=>{try{f();return false;}catch{return true;}};
  checks[name+'_default_strict_refuses_opaque']=refused(()=>read(compressed.raw));checks[name+'_wrong_expected_sha_refused']=refused(()=>read(compressed.raw,'0'.repeat(64)));
  const corrupt=Buffer.from(compressed.raw);corrupt[30]^=64;checks[name+'_compressed_corruption_refused']=refused(()=>read(corrupt,sha(corrupt)));
  const bad=Buffer.from(plain.raw);bad[bad.length-14]^=1;checks[name+'_uncompressed_bad_crc_refused']=refused(()=>read(bad,sha(bad)));
  const extra=Buffer.concat([plain.raw,plain.raw]);checks[name+'_second_frame_refused']=refused(()=>read(extra,sha(extra)));
 }
 const changed=structuredClone(ctx.sdk);changed.sdkObservation.results[0].sdkRowSha256='0'.repeat(64);let refused=false;try{await generate({...ctx,sdk:changed},'third',()=>{});}catch{refused=true;}checks.sdk_digest_drift_refused=refused;
 const p0=ctx.frames.find((v:O)=>v.logicalId==='p0-000300');const row={date:'2026-10-28',code:'sh.000300',adjustflag:'3',open:'1',high:'1',low:'1',close:'1',volume:'',tradestatus:'1',isST:''};const unknown=makeRecord('p0-000300',0,Object.keys(row),row,p0);checks.missing_st_and_volume_are_unknown=unknown.normalizedIsST===null&&unknown.normalizedVolume===null&&unknown.unknownReasons.includes('provider_isST_missing')&&unknown.values.isST==='';checks.missing_st_is_never_false_or_zero=unknown.normalizedIsST!==false&&unknown.normalizedIsST!==0;
 need(Object.values(checks).every(v=>v===true),'negative controls failed');return checks;
}
function writer(role:string){return new Phase31cWriterClient(new Phase31cAccountantChannel(Number(arg('--writer-fd'))),role);}
async function rootRun(ctx:O,role:string,dry:boolean):Promise<O>{
 const w=writer(role);let pending:Buffer[]=[],length=0;const path=idPath(role);
 if(!dry&&existsSync(ROOT+'/'+path)){const existing=bytes(ROOT+'/'+path);let offset=0;const summary=await generate(ctx,role,r=>{const line=Buffer.from(canonical(r)+'\n');need(existing.subarray(offset,offset+line.length).equals(line),'existing root differs; never overwrite or replace');offset+=line.length;});need(offset===existing.length&&sha(existing)===summary.digest,'existing root incomplete; preserve and block');const st=lstatSync(ROOT+'/'+path,{bigint:true});return {...summary,reusedCompleteRoot:true,file:{path,bytes:existing.length,sha256:summary.digest,identity:{device:st.dev.toString(),inode:st.ino.toString()}}};}
 if(!dry)w.mkdirExclusive(path.slice(0,path.lastIndexOf('/')));if(!dry)w.openFile(path);
 const flush=()=>{if(length&&!dry)w.append(path,Buffer.concat(pending,length));pending=[];length=0;};
 const summary=await generate(ctx,role,r=>{const data=Buffer.from(canonical(r)+'\n');need(data.length<=1048576,'row limit');if(length+data.length>65536)flush();pending.push(data);length+=data.length;});flush();if(!dry){const file=w.closeFile(path);need(file.sha256===summary.digest,'written root digest');summary.file={path,bytes:file.bytes,sha256:file.sha256,identity:{device:lstatSync(ROOT+'/'+path,{bigint:true}).dev.toString(),inode:lstatSync(ROOT+'/'+path,{bigint:true}).ino.toString()}};}return summary;
}
async function thirdRun(ctx:O,rootBase=ROOT,override?:[Buffer,Buffer]):Promise<O>{const a=override?override[0]:bytes(rootBase+'/'+idPath('producer')),b=override?override[1]:bytes(rootBase+'/'+idPath('verifier'));need(a.equals(b),'dual root disagreement');const stA=lstatSync(rootBase+'/'+idPath('producer'),{bigint:true}),stB=lstatSync(rootBase+'/'+idPath('verifier'),{bigint:true});need(stA.dev!==stB.dev||stA.ino!==stB.ino,'same physical root');let offset=0;
 const result=await generate(ctx,'third',r=>{const expected=Buffer.from(canonical(r)+'\n');need(a.subarray(offset,offset+expected.length).equals(expected),'third all-field mismatch');offset+=expected.length;});need(offset===a.length&&sha(a)===result.digest,'third exact bytes');return {...result,bytes:offset,rootsDistinct:true};}
function walk(base:string):string[]{return readdirSync(base,{withFileTypes:true}).flatMap(e=>{const p=join(base,e.name);need(!e.isSymbolicLink(),'bundle symlink');return e.isDirectory()?walk(p):[p];});}
async function seal(ctx:O):Promise<O>{const w=writer('publisher');w.mkdirExclusive(SAMPLE);const entries:O[]=[];const put=(path:string,data:Buffer)=>{const x=w.appendOnlyFile(SAMPLE+'/'+path,data);entries.push({path,bytes:x.bytes,sha256:x.sha256});};
 put('observations.json',ctx.observation);put('contract.md',ctx.contract);put('sdk-observation.json',ctx.sdkBytes);put('capture-ledger.jsonl',ctx.ledger);put('source-freeze.json',bytes(ROOT+'/seals/source-freeze.json'));put('build-manifest.json',bytes(ROOT+'/reports/build-manifest.json'));
 for(const role of ['producer','verifier'])put(idPath(role),bytes(ROOT+'/'+idPath(role)));
 const seen=new Set<string>();for(const f of ctx.frames as O[]){for(const [path,data]of [['raw/'+f.t.responseSha256+'.bin',f.raw],['requests/'+f.t.requestSha256+'.bin',f.request],['transport/'+f.t.responseSha256+'.json',f.transport],['capabilities/'+f.t.relayReport.liveReceiptSha256+'.json',f.cap]] as [string,Buffer][]){if(!seen.has(path)){put(path,data);seen.add(path);}}}
 entries.sort((a,b)=>a.path<b.path?-1:1);put('SHA256SUMS',Buffer.from(entries.map(e=>e.sha256+'  '+e.path+'\n').join('')));const payload=Buffer.from(canonical({schemaVersion:'phase31c.real-engineering-sample-seal.v1',contractSha256:CONTRACT,observationsSha256:OBS,entries,profile:'ENGINEERING_SAMPLE_ONLY',fullPoolAccepted:false})+'\n');const result=w.appendOnlyFile(SAMPLE+'/seal.json',payload);return {ok:true,path:SAMPLE,sealSha256:result.sha256,files:entries.length+1,bytes:entries.reduce((n,e)=>n+e.bytes,0)+payload.length};}
async function readback(base:string,expected:string):Promise<O>{const sealBytes=bytes(base+'/seal.json');need(sha(sealBytes)===expected,'seal binding');const seal=JSON.parse(sealBytes.toString());need(seal.contractSha256===CONTRACT&&seal.observationsSha256===OBS&&seal.profile==='ENGINEERING_SAMPLE_ONLY'&&seal.fullPoolAccepted===false,'sample contract/profile');
 const actual=walk(base).map(p=>relative(base,p)).sort(),wanted=[...seal.entries.map((e:O)=>e.path),'seal.json'].sort();need(canonical(actual)===canonical(wanted),'bundle exact set');
 for(const e of seal.entries){const data=bytes(safe(base,e.path));need(data.length===e.bytes&&sha(data)===e.sha256,'bundle file hash '+e.path);}
 const expectedSums=seal.entries.filter((e:O)=>e.path!=='SHA256SUMS').map((e:O)=>e.sha256+'  '+e.path+'\n').join('');need(bytes(base+'/SHA256SUMS').toString()===expectedSums,'SHA256SUMS exact');
 const ctx=context(base),result=await thirdRun(ctx,base);const root=bytes(base+'/'+idPath('producer')),newline=root.indexOf(10);const tamperChecks:O={};let rejected=false;
 for(const field of ['observedAt','receiptSha256','sourceKind','logicalId']){const first=JSON.parse(root.subarray(0,newline).toString());if(field==='logicalId')first.logicalId='basic-000063';else first.source[field]=field==='observedAt'?'2000-01-01T00:00:00.000Z':field==='receiptSha256'?'0'.repeat(64):'FIXTURE';const forged=Buffer.concat([Buffer.from(canonical(first)+'\n'),root.subarray(newline+1)]);rejected=false;try{await thirdRun(ctx,base,[forged,forged]);}catch{rejected=true;}need(rejected,'coordinated '+field+' tamper escaped third');tamperChecks[field]=true;}
 const scratch=mkdtempSync(join(tmpdir(),'real-minimal-inputs-'));try{
  for(const p of walk(base)){const rel=relative(base,p);if(rel.startsWith('roots/'))continue;const dest=join(scratch,rel);mkdirSync(dirname(dest),{recursive:true});copyFileSync(p,dest);}
  need(context(scratch).ids.length===14,'clone positive');unlinkSync(join(scratch,'raw',ctx.frames[0].t.responseSha256+'.bin'));rejected=false;try{context(scratch);}catch{rejected=true;}need(rejected,'missing sealed raw escaped reader');
 }finally{rmSync(scratch,{recursive:true,force:true});}
 return {...result,ok:true,sealSha256:expected,exactFiles:actual.length,readOnly:true,onlySealedInputs:true,coordinatedSourceTamperRefused:true,coordinatedTamperChecks:tamperChecks,missingSealedRawRefused:true,fullPoolAccepted:false};}
async function main():Promise<void>{const op=arg('--operation'),role=arg('--role','third');let result:O;
 if(op==='readback')result=await readback(arg('--bundle'),arg('--expected-seal'));
 else {const ctx=context();if(op==='check')result={...await generate(ctx,role,()=>{}),checks:role==='third'?await negativeChecks(ctx):{}};else if(op==='write')result=await rootRun(ctx,role,false);else if(op==='third')result=await thirdRun(ctx);else if(op==='seal')result=await seal(ctx);else throw new Error('unknown operation');}
 process.stdout.write(canonical(result)+'\n');}
main().catch(e=>{process.stderr.write(String(e?.stack??e)+'\n');process.stdout.write(canonical({ok:false,error:String(e)})+'\n');process.exitCode=1;});
