/** Read ONLY this immutable candidate. Hashes, exact set and semantics are re-derived. */
import {readFileSync,lstatSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
import {phase31cCanonicalJson as encode,phase31cSha256 as sha} from './contracts.js';
import {payloadFiles,hashFile,PHASE31C_SEAL_FIELDS,type Phase31cSeal} from './publish.js';
import {thirdLedgerHead} from './verifier/third-stream.js';
import {phase31cThirdRebuild} from './verifier/rebuild.js';
export {phase31cCanonicalJson} from './contracts.js';
export function phase31cReadback(input:{readonly candidateRoot:string;readonly jobRoot:string}){
 const findings:string[]=[],checks:Record<string,boolean>={},files:Record<string,unknown>[]=[];
 let seal:Phase31cSeal|undefined;let rootRows:Record<string,number>={};
 try{
  const base=input.candidateRoot;
  const own=lstatSync(base,{bigint:true});if(!own.isDirectory()||own.isSymbolicLink())throw new Error('candidate_root_alias');
  const names=readdirSync(base).sort();if(names.join('|')!==['SHA256SUMS','candidate-seal.json','payload','source-context.json'].sort().join('|'))throw new Error('candidate_exact_top_level_set');
  for(const f of ['SHA256SUMS','candidate-seal.json','source-context.json']){const st=lstatSync(join(base,f),{bigint:true});if(!st.isFile()||st.isSymbolicLink()||st.nlink!==1n||st.size>16777216n)throw new Error('candidate_metadata_identity');}
  seal=JSON.parse(readFileSync(join(base,'candidate-seal.json'),'utf8')) as Phase31cSeal;
  if(Object.keys(seal).sort().join('|')!==[...PHASE31C_SEAL_FIELDS].sort().join('|')||seal.schemaVersion!=='phase31c.candidate-seal.v2'||seal.stageId!=='PHASE31C-DIAGNOSTIC-ACQUISITION'||seal.owner!=='Codex'||seal.attempt!=='CODEX_FIX')throw new Error('seal_authority_or_shape');
  const sum=new Map<string,string>();for(const line of readFileSync(join(base,'SHA256SUMS'),'utf8').split('\n')){if(!line)continue;const m=/^([a-f0-9]{64})  ([^\r\n]+)$/.exec(line);if(!m||sum.has(m[2]!))throw new Error('SUMS_duplicate_or_invalid');sum.set(m[2]!,m[1]!);}
  const actual=[...payloadFiles(base,'payload'),'source-context.json'].sort(),declared=seal.entries.map(x=>x.path).sort();
  if(new Set(declared).size!==declared.length||encode(actual)!==encode(declared)||encode([...sum.keys()].sort())!==encode(declared))throw new Error('sealed_payload_exact_set');
  let bytes=0;for(const entry of seal.entries){if(Object.keys(entry).sort().join(',')!=='bytes,path,sha256'||sum.get(entry.path)!==entry.sha256)throw new Error('SUMS_seal_digest_disagreement');const facts=hashFile(join(base,entry.path));if(facts.bytes!==entry.bytes||facts.sha256!==entry.sha256)throw new Error('sealed_file_changed:'+entry.path);bytes+=facts.bytes;}
  if(bytes!==seal.payloadBytes||seal.entries.length!==seal.payloadFileCount||sha(Buffer.from(seal.entries.map(e=>e.path+' '+e.sha256).join('\n')))!==seal.payloadTreeSha256)throw new Error('seal_aggregate');
  const context=JSON.parse(readFileSync(join(base,'source-context.json'),'utf8'));
  if(context.stageId!==seal.stageId||context.attempt!==seal.attempt||context.owner!==seal.owner||context.jobId!==seal.jobId||context.ledgerHead!==seal.ledgerHead)throw new Error('source_context_identity');
  const payload=join(base,'payload'),freeze=JSON.parse(readFileSync(join(payload,'seals/source-freeze.json'),'utf8'));
  if(encode(freeze)!==encode(context.sourceFreeze))throw new Error('source_context_freeze_disagreement');
  if(!/^snapshot\/[a-f0-9]{64}\/repo$/.test(freeze.snapshotPrefix))throw new Error('sealed_snapshot_prefix');
  const bounded=(parts:string[])=>{const relative=parts.join('/');if(relative.startsWith('/')||relative.split('/').some(p=>!p||p==='.'||p==='..')||!sum.has(relative))throw new Error('source_outside_sealed_payload');return join(base,relative);};

  for(const e of [...freeze.sources,...freeze.buildInputs]){const facts=hashFile(bounded(['payload',freeze.snapshotPrefix,'backend',e.path]));if(facts.sha256!==e.sha256||facts.bytes!==e.bytes)throw new Error('sealed_source_closure_changed');}
  for(const e of freeze.supportInputs??[]){const facts=hashFile(bounded(['payload',freeze.snapshotPrefix,e.path]));if(facts.sha256!==e.sha256||facts.bytes!==e.bytes)throw new Error('sealed_support_changed');}
  for(const e of freeze.rootFiles){const facts=hashFile(bounded(['payload',freeze.snapshotPrefix,e.path]));if(facts.sha256!==e.sha256||facts.bytes!==e.bytes)throw new Error('sealed_root_closure_changed');}
  for(const e of freeze.buildOutputs){const facts=hashFile(bounded(['payload',e.path]));if(facts.sha256!==e.sha256||facts.bytes!==e.bytes)throw new Error('sealed_build_changed');}
  if(thirdLedgerHead(join(payload,'evidence'))!==seal.ledgerHead)throw new Error('sealed_ledger_head');
  const softwarePath='docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/phase31b-inputs/software-manifest.json';
  if(hashFile(join(payload,freeze.snapshotPrefix,softwarePath)).sha256!==freeze.softwareManifestSha256)throw new Error('software_manifest_binding');
  const software=JSON.parse(readFileSync(join(payload,freeze.snapshotPrefix,softwarePath),'utf8'));
  const softwareSet=software.files.map((e:any)=>'payload/software/'+e.bundlePath).sort();
  if(encode([...payloadFiles(base,'payload/software')].sort())!==encode(softwareSet))throw new Error('software_exact_set');
  for(const e of software.files){const f=hashFile(join(payload,'software',e.bundlePath));if(f.bytes!==e.bytes||f.sha256!==e.sha256)throw new Error('software_payload_hash');}
  if(encode(context.roots.map((p:string)=>'payload/'+p))!==encode(seal.roots.map(r=>r.path))||seal.roots[0]?.path.split('/')[2]!=='producer'||seal.roots[1]?.path.split('/')[2]!=='verifier')throw new Error('sealed_root_role_identity');
  const ids=new Set<string>();if(seal.roots.length!==2)throw new Error('two_roots_required');
  for(const root of seal.roots){if(!/^payload\/roots\/(producer|verifier)\/[A-Za-z0-9-]+$/.test(root.path))throw new Error('seal_root_path');const st=lstatSync(join(base,root.path),{bigint:true});if(!st.isDirectory()||st.isSymbolicLink()||root.device!==st.dev.toString()||root.inode!==st.ino.toString()||root.nlink!==Number(st.nlink))throw new Error('seal_root_exact_identity');const members=seal.entries.filter(e=>e.path.startsWith(root.path+'/'));if(root.bytes!==members.reduce((n,e)=>n+e.bytes,0)||root.sha256!==sha(Buffer.from(members.map(e=>e.path+' '+e.sha256).join('\n'))))throw new Error('sealed_root_aggregate');ids.add(st.dev+':'+st.ino);files.push({path:root.path,device:root.device,inode:root.inode});}
  if(ids.size!==2)throw new Error('sealed_roots_alias');
  const third=phase31cThirdRebuild({producerRoot:join(base,seal.roots[0]!.path),verifierRoot:join(base,seal.roots[1]!.path),evidenceRoot:join(payload,'evidence'),planPath:join(payload,'runtime/capture-plan.json'),sealedSupportRoot:join(payload,freeze.snapshotPrefix)});
  if(!third.ok)throw new Error('sealed_semantic_reconstruction:'+third.findings.join(';'));
  rootRows=Object.fromEntries(seal.roots.map(x=>[x.path,third.producerRows]));checks['exact_set_hash_identity_and_third_reconstruction']=true;
 }catch(error){findings.push(String(error instanceof Error?error.message:error));}
 return {ok:findings.length===0,checks,findings,files,payloadFileCount:seal?.payloadFileCount??0,payloadBytes:seal?.payloadBytes??0,payloadTreeSha256:seal?.payloadTreeSha256??'',rootRows,ledgerHead:seal?.ledgerHead??'',stageId:seal?.stageId??'',attempt:seal?.attempt??''};
}
