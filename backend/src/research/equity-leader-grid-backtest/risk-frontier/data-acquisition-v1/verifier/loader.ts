/** Verifier independently walks commitments before reading any raw page. */
import {readFileSync,lstatSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {phase31cCanonicalJson,phase31cSha256,Phase31CError} from '../contracts.js';
import {phase31cVerifierParseResponse} from './envelope.js';
import type {Phase31cVerifierIndex,Phase31cVerifierExchange} from './phase.js';
function checkedPath(base:string,rel:string):string {
 if(!rel||rel.startsWith('/')||rel.split('/').some(p=>!p||p==='.'||p==='..'))throw new Error('verifier invalid relative path');
 let result=base;
 for(const name of rel.split('/')){result=join(result,name);const st=lstatSync(result);if(st.isSymbolicLink()||(st.isFile()&&st.nlink!==1))throw new Error('verifier alias');}
 return result;
}
export function phase31cVerifierReadCaptured(base:string,namespace:string):Phase31cVerifierIndex {
 if(!['fixture','public'].includes(namespace))throw new Error('verifier namespace');
 let last='0'.repeat(64),ordinal=0;
 const commitments=new Map<string,Record<string,unknown>>();
 const raw=new Map<string,string>();
 const history:any[]=[];const revalidations:any[]=[];
 const text=readFileSync(join(base,'capture-ledger.jsonl'),'utf8');
 if(text&&!text.endsWith('\n'))throw new Error('verifier torn capture ledger');
 for(const line of text.split('\n')){
  if(!line)continue;const r=JSON.parse(line) as Record<string,unknown>;ordinal++;
  const body={payload:r.payload,prevHash:r.prevHash,seq:r.seq,type:r.type};
  if(Object.keys(r).sort().join(',')!=='payload,prevHash,recordHash,seq,type'||r.seq!==ordinal||r.prevHash!==last||phase31cSha256(Buffer.from(phase31cCanonicalJson(body)))!==r.recordHash)throw new Error('verifier broken chain');
  last=String(r.recordHash);history.push(r);if(r.type==='RAW_REVALIDATED')revalidations.push(r);const p=r.payload as Record<string,unknown>;
  if(r.type==='RAW_CAPTURED')raw.set(String((p.relayReport as Record<string,unknown>).transportPath),phase31cCanonicalJson(p));
  if(r.type==='UNIT_COMPLETED'){if(commitments.has(String(p.logicalId)))throw new Error('verifier duplicate completion');commitments.set(String(p.logicalId),p);}
  if(r.type==='UNIT_RECONCILED'){
   const corrected=p as any,origin=history[corrected.originalUnitSeq-1],prior=commitments.get(corrected.logicalId);
   if(origin?.type!=='UNIT_COMPLETED'||origin.seq>=ordinal||origin.recordHash!==corrected.originalUnitRecordHash||!prior||prior!==origin.payload||origin.payload.logicalId!==corrected.logicalId||prior.outcome!=='SUCCESS'||corrected.outcome!=='VERIFIED_EMPTY'||corrected.reason!=='EMPTY_RECORD_CLASSIFICATION_CORRECTION'||corrected.contractSha256!=='f0a6b53028c2625f0e139378f97e012c9eb9957a1dfba4b9a52de63fd1d0ed9c'||corrected.observedAt!==prior.observedAt||corrected.namespace!==prior.namespace||corrected.originalUnitManifestPath!==prior.unitManifestPath||corrected.originalUnitManifestSha256!==prior.responseSha256||corrected.unitManifestPath===prior.unitManifestPath||corrected.pageCount!==1)throw new Error('verifier invalid reconciliation lineage');
   const original=readFileSync(checkedPath(base,corrected.originalUnitManifestPath));if(phase31cSha256(original)!==corrected.originalUnitManifestSha256)throw new Error('verifier original unit bytes');
   const unit=JSON.parse(original.toString());if(unit.logicalId!==corrected.logicalId||unit.status!=='SUCCESS'||unit.pages.length!==1||unit.pages[0].relayReport.rowCount!==0||unit.pages[0].relayReport.terminal!==true)throw new Error('verifier nonempty cannot reconcile');
   if(!revalidations.some(v=>v.seq<ordinal&&v.payload.transport?.logicalId===corrected.logicalId&&v.payload.reason===corrected.reason&&v.payload.originalUnitRecordHash===corrected.originalUnitRecordHash&&v.payload.revalidationReceiptSha256===corrected.revalidationReceiptSha256))throw new Error('verifier prior revalidation missing');
   commitments.set(corrected.logicalId,p);
  }
 }
 let authority:any=null;
 if(namespace==='public'){authority=JSON.parse(readFileSync(join(base,'../runtime/source-gate.json'),'utf8'));if(authority.verdict!=='PRIVATE_SOURCE_GATE_ACCEPTED'||authority.owner!=='Codex')throw new Error('verifier public authority missing');}
 for(const event of revalidations){
  const fact=event.payload,record=history[fact.originalSeq-1],current=fact.transport,trace=current?.relayReport;
  if(authority?.purpose!=='FULL_POOL_DIAGNOSTIC_V1_4'||authority.contractSha256!=='f0a6b53028c2625f0e139378f97e012c9eb9957a1dfba4b9a52de63fd1d0ed9c'||fact.contractSha256!==authority.contractSha256||!record||record.seq>=event.seq||record.type!=='RAW_CAPTURED'||record.recordHash!==fact.originalRecordHash)throw new Error('verifier revalidation chain');
  const old=record.payload,body={...fact};delete body.transport;
  if(fact.reason==='EMPTY_RECORD_CLASSIFICATION_CORRECTION'){const previous=history[fact.originalUnitSeq-1];if(previous?.type!=='UNIT_COMPLETED'||previous.seq>=event.seq||previous.recordHash!==fact.originalUnitRecordHash||previous.payload.logicalId!==current.logicalId||previous.payload.responseSha256!==fact.originalUnitManifestSha256||previous.payload.unitManifestPath!==fact.originalUnitManifestPath)throw new Error('verifier correction original unit');}
  if(!(fact.reason==='EMPTY_RECORD_CLASSIFICATION_CORRECTION'?old.outcome==='SUCCESS'&&fact.sdkRows===0&&fact.sdkRowSha256===phase31cSha256(Buffer.alloc(0))&&current.outcome==='VERIFIED_EMPTY'&&trace.rowCount===0&&trace.terminal===true:['QUARANTINED','FAILED'].includes(old.outcome))||fact.originalTransportPath!==old.relayReport.transportPath||phase31cCanonicalJson(trace.revalidation)!==phase31cCanonicalJson(body)||readFileSync(checkedPath(base,fact.originalTransportPath),'utf8').trim()!==phase31cCanonicalJson(old))throw new Error('verifier original raw link');
  const anticipated={...old,error:'',outcome:current.outcome,relayReport:{...old.relayReport,transportPath:trace.transportPath,terminal:trace.terminal,rowCount:trace.rowCount,checksumAssurance:fact.checksumAssurance,revalidation:body}};
  if(phase31cCanonicalJson(anticipated)!==phase31cCanonicalJson(current)||!['SUCCESS','VERIFIED_EMPTY'].includes(current.outcome)||!Number.isSafeInteger(fact.sdkRows)||!/^[a-f0-9]{64}$/.test(fact.sdkRowSha256))throw new Error('verifier revalidated content');
  const bytes=readFileSync(checkedPath(join(base,'../runtime/capabilities'),fact.revalidationReceiptSha256+'.json')),receipt=JSON.parse(bytes.toString());
  if(phase31cSha256(bytes)!==fact.revalidationReceiptSha256||!(fact.reason==='EMPTY_RECORD_CLASSIFICATION_CORRECTION'?(authority.approvedReconciliationReceiptSha256s??[]):[authority.liveReceiptSha256,...(authority.approvedRevalidationReceiptSha256s??[])]).includes(fact.revalidationReceiptSha256)||receipt.issuedBy!=='Codex'||receipt.authorised!==true||receipt.binding.sourceSha256!==fact.sourceSha256||receipt.binding.buildSha256!==fact.buildSha256)throw new Error('verifier revalidation authority');
  const request=readFileSync(checkedPath(base,old.relayReport.responsePath.replace(/--response\.bin$/,'--request.bin')));
  if(request.length!==old.requestBytes||phase31cSha256(request)!==old.requestSha256)throw new Error('verifier original request');
  raw.set(trace.transportPath,phase31cCanonicalJson(current));
 }
 const terminal=new Map<string,Phase31cVerifierExchange>();
 for(const committed of commitments.values()){
  if(committed.namespace!==namespace)throw new Error('verifier completion namespace');
  const path=checkedPath(base,String(committed.unitManifestPath)),file=readFileSync(path);
  if(file.length>16777216||phase31cSha256(file)!==committed.responseSha256)throw new Error('verifier invalid unit digest');
  const unit=JSON.parse(file.toString('utf8')) as Record<string,unknown>;
  if(unit.namespace!==namespace||unit.logicalId!==committed.logicalId||unit.status!==committed.outcome||unit.observedAt!==committed.observedAt)throw new Error('verifier mismatched unit');
  const pages=unit.pages as Record<string,unknown>[];
  if(!pages?.length||pages.length!==committed.pageCount)throw new Error('verifier missing pages');
  // Keep only the commitment index. A single logical response is decoded on
  // demand; never retain twenty years of bars for all one hundred stocks.
  const decode=()=>{
   let seen=0,bytes=0;let fields:readonly string[]|undefined;const rows:(readonly string[])[]=[];
   for(const t of pages){seen++;
    if(namespace==='public'){
     const trace=t.relayReport as any,id=String(trace.liveReceiptSha256??'');
     if(!/^[a-f0-9]{64}$/.test(id)||trace.sourceKind!=='PUBLIC_PROVIDER'||trace.providerHost!=='public-api.baostock.com'||trace.providerPort!==10030||!Array.isArray(trace.resolvedAddresses)||!trace.resolvedAddresses.includes(trace.connectedAddress)||!new Set([authority.liveReceiptSha256,...(authority.approvedReceiptSha256s??[])]).has(id))throw new Error('verifier public provenance refused');
     const bytes=readFileSync(checkedPath(join(base,'../runtime/capabilities'),id+'.json'));if(phase31cSha256(bytes)!==id)throw new Error('verifier public receipt bytes');const receipt=JSON.parse(bytes.toString());if(receipt.authorised!==true||receipt.issuedBy!=='Codex'||receipt.binding.jobId!=='phase31c-acquisition-c0-20261108'||receipt.binding.host!=='public-api.baostock.com'||receipt.binding.port!==10030)throw new Error('verifier public receipt identity');
    }
    if(t.page!==seen||t.namespace!==namespace||t.logicalId!==unit.logicalId||!['SUCCESS','VERIFIED_EMPTY'].includes(String(t.outcome)))throw new Error('verifier unordered/failed page');
    const ref=t.relayReport as Record<string,unknown>,transport=checkedPath(base,String(ref.transportPath));
    const encoded=phase31cCanonicalJson(t);
    if(raw.get(String(ref.transportPath))!==encoded||readFileSync(transport,'utf8').trim()!==encoded)throw new Error('verifier transport not committed');
    const response=checkedPath(base,String(ref.responsePath));const st=lstatSync(response);bytes+=st.size;
    if(st.size!==t.responseBytes||st.size>8388608||bytes>33554432)throw new Error('verifier page size');
    const payload=readFileSync(response);if(phase31cSha256(payload)!==t.responseSha256)throw new Error('verifier raw digest');
    const parsed=phase31cVerifierParseResponse(payload,namespace,authority?.purpose==='FULL_POOL_DIAGNOSTIC_V1_4'&&authority.contractSha256==='f0a6b53028c2625f0e139378f97e012c9eb9957a1dfba4b9a52de63fd1d0ed9c'?{profile:'FULL_POOL_DIAGNOSTIC_V1_4',expectedRawSha256:String(t.responseSha256)}:undefined);
    if(ref.checksumAssurance&&parsed.checksumAssurance!==ref.checksumAssurance)throw new Error('verifier assurance mismatch');
    if(parsed.page!==seen||parsed.method!==t.method||parsed.status!==t.outcome)throw new Error('verifier decoded page identity');
    if(fields&&phase31cCanonicalJson(fields)!==phase31cCanonicalJson(parsed.columns))throw new Error('verifier schema drift');fields=parsed.columns;rows.push(...parsed.rows);
   }
   for(const page of pages){const proof=(page.relayReport as any).revalidation;if(proof&&(proof.sdkRows!==rows.length||proof.sdkRowSha256!==phase31cSha256(Buffer.from(rows.map(r=>phase31cCanonicalJson(r)+'\n').join('')))))throw new Error('verifier SDK replay digest');}
   return {fields:fields??[],rows};
  };
  if((pages[pages.length-1]!.relayReport as Record<string,unknown>).terminal!==true)throw new Error('verifier no terminal');
  const exchange:Phase31cVerifierExchange={logicalId:String(unit.logicalId),observedAt:String(unit.observedAt),status:String(unit.status),errorCode:'0',get fields(){return decode().fields;},get rows(){return decode().rows;},responsePath:resolve(path),responseSha256:String(committed.responseSha256),attempt:Number(pages[pages.length-1]!.attempt),page:pages.length,outcome:String(unit.status)};
  const old=terminal.get(exchange.logicalId);if(old&&old.responseSha256!==exchange.responseSha256)throw new Phase31CError('conflict','verifier conflicting unit');terminal.set(exchange.logicalId,exchange);
 }
 return {terminal,attempts:new Map(),unitCount:terminal.size,ledgerRecords:ordinal,head:last};
}
