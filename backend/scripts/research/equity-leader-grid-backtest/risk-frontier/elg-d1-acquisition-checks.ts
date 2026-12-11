/** Decisive tests use actual captured P, actual roots and a disposable sealed copy. */
import {existsSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,writeFileSync,cpSync,lstatSync,rmSync,renameSync,linkSync,symlinkSync,openSync,closeSync,writeSync,fsyncSync} from 'node:fs';
import {join} from 'node:path';
import {phase31cCapacityGate} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/capacity.js';
import {phase31cReadback} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/readback.js';
import {phase31cThirdRebuild} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/verifier/rebuild.js';
import {lines,requestProof,thirdFrame} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/verifier/third-stream.js';
import {phase31cCanonicalJson as encode,phase31cSha256 as sha} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/contracts.js';
import {phase31cPublish} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/publish.js';
import type {Phase31cWriterClient} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/writer.js';
const arg=(name:string)=>process.argv[process.argv.indexOf(name)+1]!;
const root=arg('--job-root'),epoch=arg('--epoch');
const checks:{id:string;ok:boolean;detail:string}[]=[];
const check=(id:string,ok:boolean,detail='')=>checks.push({id,ok,detail});
const p=join(root,'roots/producer',epoch),v=join(root,'roots/verifier',epoch),evidence=join(root,'evidence'),plan=join(root,'runtime/capture-plan.json');
const units=JSON.parse(readFileSync(join(root,'runtime/capture-plan.json'),'utf8')).units;
const unitFiles=readdirSync(join(evidence,'units')).sort();
for(const prefix of ['raw-','qfq-','div-']){
 const id=Object.keys(units).filter(x=>x.startsWith(prefix)).sort()[0]!,u=JSON.parse(readFileSync(join(evidence,'units',id+'.json'),'utf8')),t=u.pages[0],request=readFileSync(join(evidence,t.relayReport.responsePath.replace(/--response\.bin$/,'--request.bin')));
 check('request-'+prefix+'positive',requestProof(request,id,1).method===units[id].method);
 const wrong=prefix==='div-'?id.slice(0,-4)+(Number(id.slice(-4))+1):id.replace(prefix,prefix==='raw-'?'qfq-':'raw-');let refused=false;
 try{requestProof(request,wrong,1);}catch{refused=true;}check('request-'+prefix+'wrong-identity-refused',refused);
 const broken=Buffer.from(request);broken[broken.length-2]=broken[broken.length-2]===48?49:48;refused=false;try{requestProof(broken,id,1);}catch{refused=true;}check('request-'+prefix+'wrong-CRC-refused',refused);
}
const factor=unitFiles.map(n=>JSON.parse(readFileSync(join(evidence,'units',n),'utf8'))).find(u=>u.pages.length>1);
check('SDK-actual-multiple-pages',Boolean(factor)&&factor.pages.every((p:any,i:number)=>{const r=thirdFrame(readFileSync(join(evidence,p.relayReport.responsePath)));return r.page===i+1&&((i===factor.pages.length-1)===(r.rows.length<r.perPage));}));
{
 const temp=mkdtempSync('/tmp/phase31c-plan-'),altered=JSON.parse(readFileSync(plan,'utf8'));delete altered.units[Object.keys(altered.units)[0]!];const path=join(temp,'plan.json');writeFileSync(path,encode(altered));
 const result=phase31cThirdRebuild({producerRoot:p,verifierRoot:v,evidenceRoot:evidence,planPath:path});check('plan-missing-unit-refused',!result.ok&&result.findings.includes('third_P_exact_set'),result.findings.join(';'));rmSync(temp,{recursive:true});
}
const baseline=phase31cThirdRebuild({producerRoot:p,verifierRoot:v,evidenceRoot:evidence,planPath:plan});
check('third-full-positive',baseline.ok,baseline.findings.join(';'));
const first=JSON.parse(lines(join(p,readdirSync(p).sort()[0]!)).next().value!);
for(const [label,mutate] of [
 ['payload',(r:any)=>r.payload={forged:true}],['source',(r:any)=>r.sourceSha256='f'.repeat(64)],
 ['observation-time',(r:any)=>r.observationTime='2000-01-01T00:00:00Z'],
 ['unknown-reason',(r:any)=>r.unknownReason='invented_authority'],
 ['value-kind',(r:any)=>r.valueKind='OBSERVED'],
 ['unit-id',(r:any)=>r.unitId='a'.repeat(64)],
] as const){
 const temp=mkdtempSync('/tmp/phase31c-tamper-'),a=join(temp,'producer'),b=join(temp,'verifier');mkdirSync(a);mkdirSync(b);
 const changed=JSON.parse(encode(first));mutate(changed);
 for(const dir of [a,b])writeFileSync(join(dir,'shard-00001.jsonl'),encode(changed)+'\n');
 const result=phase31cThirdRebuild({producerRoot:a,verifierRoot:b,evidenceRoot:evidence,planPath:plan});
 check('third-coordinated-'+label,!result.ok&&result.findings.some(x=>x.includes('third_full_field_or_identity_mismatch')),result.findings.join(';'));rmSync(temp,{recursive:true});
}
{
 const temp=mkdtempSync('/tmp/phase31c-missing-');mkdirSync(join(temp,'a'));mkdirSync(join(temp,'b'));
 const result=phase31cThirdRebuild({producerRoot:join(temp,'a'),verifierRoot:join(temp,'b'),evidenceRoot:evidence,planPath:plan});
 check('third-missing-all',!result.ok,result.findings.join(';'));rmSync(temp,{recursive:true});
}
for(const alias of ['hard','symbolic']){
 const temp=mkdtempSync('/tmp/phase31c-alias-'),a=join(temp,'a'),b=join(temp,'b');mkdirSync(a);mkdirSync(b);const path=join(a,'shard-00001.jsonl');writeFileSync(path,encode(first)+'\n');
 if(alias==='hard')linkSync(path,join(b,'shard-00001.jsonl'));else symlinkSync(path,join(b,'shard-00001.jsonl'));
 const result=phase31cThirdRebuild({producerRoot:a,verifierRoot:b,evidenceRoot:evidence,planPath:plan});check(alias==='hard'?'hard-linked-root-refused':'symlink-root-refused',!result.ok&&result.findings.includes('third_invalid_shard'),result.findings.join(';'));rmSync(temp,{recursive:true});
}
{
 const temp=mkdtempSync('/tmp/phase31c-fsync-');let fd=-1;
 const writer={mkdirExclusive:(p:string)=>mkdirSync(join(temp,p),{recursive:true}),openFile:(p:string)=>{mkdirSync(join(temp,p,'..'),{recursive:true});fd=openSync(join(temp,p),'wx');},append:(_p:string,bytes:Buffer)=>writeSync(fd,bytes),closeFile:()=>{closeSync(fd);fsyncSync(fd);return {bytes:0,sha256:''};}} as unknown as Phase31cWriterClient;
 let failed=false;
 try{phase31cPublish({jobRoot:root,candidateRoot:'candidate',writer,stageId:'PHASE31C-DIAGNOSTIC-ACQUISITION',attempt:'CODEX_FIX',owner:'Codex',jobId:'fixture',ledgerHead:'0'.repeat(64),roots:['roots/producer/'+epoch,'roots/verifier/'+epoch],sourceContext:{}});}catch(error){failed=String(error).includes('EBADF');}
 check('publication-fsync-failure-no-seal',failed&&!existsSync(join(temp,'candidate/candidate-seal.json')));rmSync(temp,{recursive:true});
}
const occupancy={rawBytes:0,softwareBytes:0,sourceBytes:0,logBytes:0,failureBytes:0,sealBytes:0,remainingLogBytes:0};
const count={sessions:200,actions:2200,units:223000,rows:223000,bytes:100,digest:'x'};
check('capacity-positive',phase31cCapacityGate({producer:count,verifier:count,occupancy}).ok);
check('capacity-publication-copies-included',!phase31cCapacityGate({producer:{...count,bytes:7*1024**3},verifier:{...count,bytes:7*1024**3},occupancy}).ok);
check('capacity-disagreement',!phase31cCapacityGate({producer:count,verifier:{...count,digest:'z'},occupancy}).ok);
check('capacity-missing-denominator',!phase31cCapacityGate({producer:{...count,rows:1},verifier:count,occupancy}).ok);
const candidateArg=process.argv.includes('--candidate-root')?arg('--candidate-root'):'';
if(candidateArg&&existsSync(candidateArg)){
 const original=phase31cReadback({candidateRoot:candidateArg,jobRoot:'unused'});check('readback-original-positive',original.ok,original.findings.join(';'));
 const temp=mkdtempSync('/tmp/phase31c-seal-'),candidate=join(temp,'candidate');cpSync(candidateArg,candidate,{recursive:true});
 let seal=JSON.parse(readFileSync(join(candidate,'candidate-seal.json'),'utf8'));
 for(const r of seal.roots){const st=lstatSync(join(candidate,r.path),{bigint:true});r.device=st.dev.toString();r.inode=st.ino.toString();r.nlink=Number(st.nlink);}
 const store=()=>writeFileSync(join(candidate,'candidate-seal.json'),encode(seal)+'\n');store();
 const ok=phase31cReadback({candidateRoot:candidate,jobRoot:'unused'});check('readback-independent-copy-positive',ok.ok,ok.findings.join(';'));
 const freezePath=join(candidate,'payload/seals/source-freeze.json'),freezeBytes=readFileSync(freezePath);
 const originalSeal=encode(seal),contextBytes=readFileSync(join(candidate,'source-context.json')),sumsBytes=readFileSync(join(candidate,'SHA256SUMS'));
 const reset=()=>{seal=JSON.parse(originalSeal);store();writeFileSync(join(candidate,'source-context.json'),contextBytes);writeFileSync(join(candidate,'SHA256SUMS'),sumsBytes);writeFileSync(freezePath,freezeBytes);};
 const resign=()=>{seal.entries.sort((a:any,b:any)=>a.path<b.path?-1:a.path>b.path?1:0);seal.payloadBytes=seal.entries.reduce((n:number,e:any)=>n+e.bytes,0);seal.payloadFileCount=seal.entries.length;seal.payloadTreeSha256=sha(Buffer.from(seal.entries.map((e:any)=>e.path+' '+e.sha256).join('\n')));writeFileSync(join(candidate,'SHA256SUMS'),seal.entries.map((e:any)=>e.sha256+'  '+e.path).join('\n')+'\n');store();};
 const alteredFreeze=JSON.parse(freezeBytes.toString()),alteredContext=JSON.parse(contextBytes.toString());alteredFreeze.sources[0].path='../../../../../not-sealed';alteredContext.sourceFreeze=alteredFreeze;
 for(const [path,data]of [['payload/seals/source-freeze.json',Buffer.from(encode(alteredFreeze)+'\n')],['source-context.json',Buffer.from(encode(alteredContext)+'\n')]] as const){writeFileSync(join(candidate,path),data);const e=seal.entries.find((e:any)=>e.path===path);e.bytes=data.length;e.sha256=sha(data);}resign();
 const escaped=phase31cReadback({candidateRoot:candidate,jobRoot:'unused'});check('readback-resigned-source-path-escape',!escaped.ok&&escaped.findings.includes('source_outside_sealed_payload'),escaped.findings.join(';'));reset();
 seal.roots[0].bytes=0;store();let verdict=phase31cReadback({candidateRoot:candidate,jobRoot:'unused'});check('readback-root-aggregate-forgery',!verdict.ok&&verdict.findings.includes('sealed_root_aggregate'),verdict.findings.join(';'));reset();
 seal.ledgerHead='f'.repeat(64);const context=JSON.parse(contextBytes.toString());context.ledgerHead=seal.ledgerHead;const c=Buffer.from(encode(context)+'\n');writeFileSync(join(candidate,'source-context.json'),c);const entry=seal.entries.find((e:any)=>e.path==='source-context.json');entry.bytes=c.length;entry.sha256=sha(c);resign();verdict=phase31cReadback({candidateRoot:candidate,jobRoot:'unused'});check('readback-coordinated-false-ledger-head',!verdict.ok&&verdict.findings.includes('sealed_ledger_head'),verdict.findings.join(';'));reset();
 const omitted=seal.entries.find((e:any)=>e.path.startsWith('payload/software/'));renameSync(join(candidate,omitted.path),join(temp,'saved'));seal.entries=seal.entries.filter((e:any)=>e.path!==omitted.path);resign();verdict=phase31cReadback({candidateRoot:candidate,jobRoot:'unused'});check('readback-resigned-missing-software',!verdict.ok&&verdict.findings.includes('software_exact_set'),verdict.findings.join(';'));renameSync(join(temp,'saved'),join(candidate,omitted.path));reset();
 rmSync(temp,{recursive:true});
}
const failed=checks.filter(c=>!c.ok);process.stdout.write(encode({ok:failed.length===0,checks,failed:failed.map(c=>c.id)})+'\n');process.exitCode=failed.length?1:0;
