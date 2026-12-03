/** Actual disposable-file mutations against the independent reader. Never changes the source roots. */
import { constants, openSync, closeSync, readSync, writeSync, mkdirSync, readdirSync, statSync, lstatSync,
  renameSync, writeFileSync, unlinkSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { Phase31BError, phase31bCanonicalDigest, phase31bCanonicalJson } from '../contracts.js';
import { phase31bBoundedLines, phase31bPhysicalFileSha256, phase31bReadBoundedText } from '../io.js';
import { phase31bReadback, Phase31BReadbackInput } from './readback.js';

export function phase31bReadbackNegativeControls(input: Phase31BReadbackInput): {checks: number; failures: string[]} {
  const root = '/tmp/phase31b-semantic-negative';
  mkdirSync(root); // no reuse or cleanup of another invocation
  let copied = 0;
  const writeMetadata = (path: string, value: string): void => {
    const bytes=Buffer.from(value,'utf8');
    if(bytes.length>16*1024*1024) throw new Phase31BError('negative-control','metadata bound exceeded');
    const fd=openSync(path,constants.O_WRONLY|constants.O_TRUNC);
    try { for(let cursor=0;cursor<bytes.length;) { const n=writeSync(fd,bytes,cursor,Math.min(65536,bytes.length-cursor),null);if(n<=0)throw new Error('short metadata write');cursor+=n; } }
    finally {closeSync(fd);}
  };

  const copy = (source: string, target: string): void => {
    const info = lstatSync(source);
    if (info.isDirectory()) {
      mkdirSync(target,{recursive:true});
      for (const name of readdirSync(source)) copy(resolve(source,name),resolve(target,name));
      return;
    }
    copied += info.size;
    if (!info.isFile() || copied > 416*1024*1024) throw new Phase31BError('negative-control','temporary copy exceeds its memory budget');
    mkdirSync(dirname(target),{recursive:true});
    const sourceFd = openSync(source,constants.O_RDONLY|constants.O_NOFOLLOW);
    const targetFd = openSync(target,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL,0o600);
    try {
      const bytes = Buffer.allocUnsafe(65536);
      let count: number;
      while ((count=readSync(sourceFd,bytes,0,bytes.length,null)) > 0) {
        let offset=0;
        while (offset<count) { const n=writeSync(targetFd,bytes,offset,count-offset,null); if (n<=0) throw new Error('short temporary write'); offset+=n; }
      }
    } finally { closeSync(sourceFd); closeSync(targetFd); }
  };
  copy(input.producerRoot,resolve(root,'roots/producer'));
  copy(input.verifierRoot,resolve(root,'roots/verifier'));
  copy(resolve(input.envelopeRoot,'..'),resolve(root,'evidence'));
  copy(resolve(input.envelopeRoot,'../../seals'),resolve(root,'seals'));
  copy(input.universePath,resolve(root,'inputs/universe.json'));
  const candidate: Phase31BReadbackInput = {...input,
    envelopeRoot:resolve(root,'evidence/envelopes'),transportRoot:resolve(root,'evidence/transport'),
    wireRoot:resolve(root,'evidence/wire'),ledgerPath:resolve(root,'evidence/ledger/wire-ledger.jsonl'),
    producerRoot:resolve(root,'roots/producer'),verifierRoot:resolve(root,'roots/verifier'),
    universePath:resolve(root,'inputs/universe.json')};
  let checks=0;
  const failures: string[]=[];
  const refuse = (name: string, source: Phase31BReadbackInput): void => {
    checks++;
    try { if (phase31bReadback(source).ok) failures.push(name); }
    catch (error) { if (!(error instanceof Phase31BError)) throw error; }
  };
  checks++;
  if (!phase31bReadback(candidate).ok) throw new Phase31BError('negative-control','the unchanged disposable roots fail the baseline');

  type Index = {indexSha256:string; totalRows:number; totalBytes:number;
    shards:{relativePath:string;sha256:string;bytes:number;rows:number;firstKey:string}[]};
  const originals = new Map<string,Record<string,unknown>>();
  const mutate = (base: string, directory: string, transform: (row: Record<string,unknown>)=>Record<string,unknown>|null): void => {
    const indexPath=resolve(base,directory,'shard-index.json');
    const index=JSON.parse(phase31bReadBoundedText(indexPath,1024*1024)) as Index;
    const first=index.shards[0];
    if (!first) throw new Error('missing first shard');
    const path=resolve(base,directory,first.relativePath);
    const temporary=path+'.negative-new';
    const fd=openSync(temporary,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL,0o600);
    let count=0;
    let writtenRows=0;
    try {
      for (const line of phase31bBoundedLines(path,1024*1024,64*1024*1024)) {
        let row=JSON.parse(line) as Record<string,unknown>;
        if (count===0) {
          if (!originals.has(base)) originals.set(base,row);
          const changed=transform({...originals.get(base)});
          if (changed===null) { count++; continue; }
          row=changed;
        }
        if (writtenRows===0) first.firstKey=phase31bCanonicalJson([row['axis'],row['symbol'],row['sessionDate'],row['adjustType'],null]);
        writtenRows++;
        const bytes=Buffer.from(phase31bCanonicalJson(row)+'\n');
        for (let cursor=0;cursor<bytes.length;) { const n=writeSync(fd,bytes,cursor,Math.min(65536,bytes.length-cursor),null); if(n<=0) throw new Error('short negative write'); cursor+=n; }
        count++;
      }
    } finally { closeSync(fd); }
    renameSync(temporary,path);
    first.bytes=statSync(path).size;
    first.rows=writtenRows;
    first.sha256=phase31bPhysicalFileSha256(path,64*1024*1024);
    index.totalRows=index.shards.reduce((n,x)=>n+x.rows,0);
    index.totalBytes=index.shards.reduce((n,x)=>n+x.bytes,0);
    const body: Record<string,unknown>={...index};
    delete body['indexSha256'];
    index.indexSha256=phase31bCanonicalDigest(body);
    writeFileSync(indexPath,phase31bCanonicalJson(index)+'\n');
  };
  for (const field of ['unknownReason','payload','sourcePath','sourceSha256','observationTime']) {
    const change=(row:Record<string,unknown>):Record<string,unknown>=>({...row,[field]:
      field==='unknownReason'?'historical_industry_classification_authority_missing':field==='payload'?{forged:true}:
        field==='sourceSha256'?'0'.repeat(64):field==='sourcePath'?'evidence/envelopes/forged.json':'2026-01-01T00:00:00.000Z'});
    mutate(candidate.producerRoot,'data-units',change);
    mutate(candidate.verifierRoot,'verifier-data-units',change);
    refuse('coordinated roots with recomputed shard/index hashes accepted: '+field,candidate);
  }
  mutate(candidate.producerRoot,'data-units',()=>null);
  mutate(candidate.verifierRoot,'verifier-data-units',()=>null);
  refuse('coordinated missing row and recomputed counts accepted',candidate);

  // Envelope/transport bytes and the valid original roots stay unchanged; only the ledger
  // loses one completion and is re-signed as a completely self-consistent hash chain.
  const ledger=Array.from(phase31bBoundedLines(candidate.ledgerPath,1024*1024,16*1024*1024),line=>JSON.parse(line) as Record<string,unknown>);
  const omitted=ledger.findIndex(x=>x['type']==='COMPLETION' && (x['payload'] as Record<string,unknown>)['envelopePath']);
  if(omitted<0) throw new Error('no envelope completion in baseline');
  const changed=ledger.filter((_,i)=>i!==omitted);
  let previous='0'.repeat(64);
  const lines=changed.map((row,seq)=>{const body={seq,prevHash:previous,type:row['type'],payload:row['payload']};previous=phase31bCanonicalDigest(body);return phase31bCanonicalJson({...body,recordHash:previous})+'\n';});
  writeMetadata(candidate.ledgerPath,lines.join(''));
  refuse('missing envelope completion with a re-signed ledger accepted',{...candidate,producerRoot:input.producerRoot,verifierRoot:input.verifierRoot});
  // This is a bounded memory fixture, not a publication and not a new candidate.
  unlinkSync(candidate.ledgerPath);
  return {checks,failures};
}
