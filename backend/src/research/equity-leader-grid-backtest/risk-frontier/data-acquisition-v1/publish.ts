/** Exclusive, physical publication. All payload bytes are copied by the sole writer. */
import {openSync,readSync,closeSync,lstatSync,readdirSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {phase31cCanonicalJson as encode,phase31cSha256} from './contracts.js';
import {Phase31cWriterClient} from './writer.js';
export interface Phase31cSumEntry{readonly path:string;readonly bytes:number;readonly sha256:string;}
export interface Phase31cSealedIdentity extends Phase31cSumEntry{readonly device:string;readonly inode:string;readonly nlink:number;}
export interface Phase31cSeal{readonly schemaVersion:string;readonly stageId:string;readonly attempt:string;readonly owner:string;readonly jobId:string;readonly ledgerHead:string;readonly payloadFileCount:number;readonly payloadBytes:number;readonly payloadTreeSha256:string;readonly roots:readonly Phase31cSealedIdentity[];readonly entries:readonly Phase31cSumEntry[];}
export const PHASE31C_SEAL_FIELDS=['schemaVersion','stageId','attempt','owner','jobId','ledgerHead','payloadFileCount','payloadBytes','payloadTreeSha256','roots','entries'];
export function* payloadFiles(base:string,relative:string):Generator<string>{
 if(relative.startsWith('/')||relative.split('/').some(x=>!x||x==='.'||x==='..'))throw new Error('publication path');
 const at=join(base,relative),st=lstatSync(at,{bigint:true});if(st.isSymbolicLink())throw new Error('publication symlink');
 if(st.isDirectory()){for(const name of readdirSync(at).sort())yield*payloadFiles(base,relative+'/'+name);}
 else{if(!st.isFile()||st.nlink!==1n)throw new Error('publication file alias');yield relative;}
}
export function hashFile(path:string):{bytes:number;sha256:string}{
 const fd=openSync(path,'r'),hash=createHash('sha256'),chunk=Buffer.alloc(65536);let bytes=0;
 try{let n;while((n=readSync(fd,chunk,0,chunk.length,null))){hash.update(chunk.subarray(0,n));bytes+=n;}}finally{closeSync(fd);}return {bytes,sha256:hash.digest('hex')};
}
export function phase31cFileFacts(path:string){return hashFile(path);}
export function phase31cCollectPayload(base:string,roots:readonly string[]):Phase31cSumEntry[]{
 const paths=new Set<string>();
 for(const optional of ['runtime/source-gate.json','runtime/live-receipt.json','runtime/capabilities','history'])if(existsSync(join(base,optional)))for(const rel of payloadFiles(base,optional))paths.add(rel);
 for(const root of [...roots,'evidence','snapshot','software','build','reports','logs','runtime/capture-plan.json','seals/source-freeze.json'])for(const rel of payloadFiles(base,root))paths.add(rel);
 return [...paths].sort().map(path=>({path,...hashFile(join(base,path))}));
}
export function phase31cPublish(input:{readonly jobRoot:string;readonly candidateRoot:string;readonly writer:Phase31cWriterClient;readonly stageId:string;readonly attempt:string;readonly owner:string;readonly jobId:string;readonly ledgerHead:string;readonly roots:readonly string[];readonly sourceContext:Record<string,unknown>}):Phase31cSeal{
 if(input.stageId!=='PHASE31C-DIAGNOSTIC-ACQUISITION'||input.owner!=='Codex'||input.attempt!=='CODEX_FIX')throw new Error('publication authority');
 const dirs=input.roots.map(root=>{if(!/^roots\/(producer|verifier)\/[A-Za-z0-9-]+$/.test(root))throw new Error('publication root path');const st=lstatSync(join(input.jobRoot,root),{bigint:true});if(!st.isDirectory()||st.isSymbolicLink())throw new Error('publication root alias');return st.dev+':'+st.ino;});
 if(dirs.length!==2||new Set(dirs).size!==2)throw new Error('publication roots not independent');
 input.writer.mkdirExclusive(input.candidateRoot);
 const entries:Phase31cSumEntry[]=[];
 const sourceFiles=phase31cCollectPayload(input.jobRoot,input.roots);
 for(const source of sourceFiles){
  const physical=join(input.jobRoot,source.path),before=lstatSync(physical,{bigint:true}),fd=openSync(physical,'r');
  const target=input.candidateRoot+'/payload/'+source.path;
  input.writer.openFile(target);const hash=createHash('sha256'),chunk=Buffer.alloc(65536);let bytes=0;
  try{let n;while((n=readSync(fd,chunk,0,chunk.length,null))){const part=chunk.subarray(0,n);hash.update(part);bytes+=n;input.writer.append(target,part);}}finally{closeSync(fd);}
  const written=input.writer.closeFile(target),after=lstatSync(physical,{bigint:true}),digest=hash.digest('hex');
  if(before.dev!==after.dev||before.ino!==after.ino||before.size!==after.size||before.mtimeNs!==after.mtimeNs||digest!==source.sha256||bytes!==source.bytes||written.sha256!==digest)throw new Error('publication source or copy drift');
  entries.push({path:'payload/'+source.path,bytes,sha256:digest});
 }
 const context=Buffer.from(encode({...input.sourceContext,roots:input.roots})+'\n');
 input.writer.appendOnlyFile(input.candidateRoot+'/source-context.json',context);
 entries.push({path:'source-context.json',bytes:context.length,sha256:phase31cSha256(context)});entries.sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0);
 const roots=input.roots.map(root=>{const path='payload/'+root,st=lstatSync(join(input.jobRoot,input.candidateRoot,path),{bigint:true});const members=entries.filter(x=>x.path.startsWith(path+'/'));return {path,device:st.dev.toString(),inode:st.ino.toString(),nlink:Number(st.nlink),bytes:members.reduce((n,x)=>n+x.bytes,0),sha256:phase31cSha256(Buffer.from(members.map(x=>x.path+' '+x.sha256).join('\n')))};});
 const seal:Phase31cSeal={schemaVersion:'phase31c.candidate-seal.v2',stageId:input.stageId,attempt:input.attempt,owner:input.owner,jobId:input.jobId,ledgerHead:input.ledgerHead,payloadFileCount:entries.length,payloadBytes:entries.reduce((n,x)=>n+x.bytes,0),payloadTreeSha256:phase31cSha256(Buffer.from(entries.map(x=>x.path+' '+x.sha256).join('\n'))),roots,entries};
 input.writer.appendOnlyFile(input.candidateRoot+'/SHA256SUMS',Buffer.from(entries.map(x=>x.sha256+'  '+x.path).join('\n')+'\n'));
 input.writer.appendOnlyFile(input.candidateRoot+'/candidate-seal.json',Buffer.from(encode(seal)+'\n'));
 return seal;
}
