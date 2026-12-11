/** Producer evidence reader. Successful units are accountant-committed page manifests. */
import { readFileSync, statSync, lstatSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Phase31CError, phase31cCanonicalDigest, phase31cCanonicalJson, phase31cSha256 } from '../contracts.js';
import { phase31cParseProviderResponse } from './envelope.js';

export interface Phase31cTransport {
 readonly logicalId:string; readonly attempt:number; readonly page:number; readonly observedAt:string;
 readonly method:string; readonly outcome:string; readonly namespace:string;
 readonly requestBytes:number; readonly responseBytes:number; readonly requestSha256:string; readonly responseSha256:string;
 readonly error:string; readonly relayReport:Record<string,unknown>;
}
export interface Phase31cCapturedExchange {
 readonly fullDiagnostic?:boolean; readonly transport:Phase31cTransport; readonly responsePath:string; readonly responseSha256:string;
 readonly pages:readonly {transport:Phase31cTransport; path:string}[];
}
export interface Phase31cEvidenceIndex {
 readonly terminal:ReadonlyMap<string,Phase31cCapturedExchange>;
 readonly attempts:ReadonlyMap<string,readonly Phase31cCapturedExchange[]>;
 readonly unitCount:number; readonly ledgerRecords:number; readonly head:string;
}
function safe(root:string,relative:string):string {
 if(!relative||relative.split('/').some(x=>!x||x==='.'||x==='..')||relative.startsWith('/'))throw new Phase31CError('evidence','unsafe evidence path');
 let at=root;for(const component of relative.split('/')){at=join(at,component);const st=lstatSync(at);if(st.isSymbolicLink()||(st.isFile()&&st.nlink!==1))throw new Phase31CError('evidence','aliased evidence path');}
 return at;
}
export function phase31cReadCaptureLedger(root:string) {
 const file=join(root,'capture-ledger.jsonl');let seq=1,head='0'.repeat(64);
 const records:Record<string,unknown>[]=[];
 for(const line of readFileSync(file,'utf8').split('\n')){
  if(!line)continue;const record=JSON.parse(line) as Record<string,unknown>;
  if(Object.keys(record).sort().join(',')!=='payload,prevHash,recordHash,seq,type'||record.seq!==seq||record.prevHash!==head||phase31cCanonicalDigest({seq:record.seq,prevHash:record.prevHash,type:record.type,payload:record.payload})!==record.recordHash)throw new Phase31CError('ledger','invalid capture chain');
  head=String(record.recordHash);seq++;records.push(record);
 }
 return {records,head};
}
export function phase31cIndexEvidence(root:string,namespace:string):Phase31cEvidenceIndex {
 if(namespace!=='fixture'&&namespace!=='public')throw new Phase31CError('source','unknown source capability');
 const ledger=phase31cReadCaptureLedger(root), rawFacts=new Map<string,string>();
 const commits=new Map<string,Record<string,unknown>>();
 for(const r of ledger.records){const p=r.payload as Record<string,unknown>;
  if(r.type==='RAW_CAPTURED')rawFacts.set(String((p.relayReport as Record<string,unknown>).transportPath),phase31cCanonicalJson(p));
  if(r.type==='UNIT_COMPLETED'){if(commits.has(String(p.logicalId)))throw new Phase31CError('ledger','duplicate unit');commits.set(String(p.logicalId),p);}
  if(r.type==='UNIT_RECONCILED'){
   const q=p as any,oldRecord=ledger.records[q.originalUnitSeq-1] as any,previous=commits.get(q.logicalId);
   if(!oldRecord||oldRecord.type!=='UNIT_COMPLETED'||oldRecord.seq>=Number(r.seq)||oldRecord.recordHash!==q.originalUnitRecordHash||oldRecord.payload.logicalId!==q.logicalId||!previous||previous!==oldRecord.payload||previous.outcome!=='SUCCESS'||q.outcome!=='VERIFIED_EMPTY'||q.reason!=='EMPTY_RECORD_CLASSIFICATION_CORRECTION'||q.contractSha256!=='f0a6b53028c2625f0e139378f97e012c9eb9957a1dfba4b9a52de63fd1d0ed9c'||q.originalUnitManifestPath!==previous.unitManifestPath||q.originalUnitManifestSha256!==previous.responseSha256||q.observedAt!==previous.observedAt||q.namespace!==previous.namespace||q.unitManifestPath===previous.unitManifestPath||q.pageCount!==1)throw new Phase31CError('reconciliation','invalid original completion link');
   const oldBytes=readFileSync(safe(root,q.originalUnitManifestPath));if(phase31cSha256(oldBytes)!==q.originalUnitManifestSha256)throw new Phase31CError('reconciliation','original manifest changed');
   const oldUnit=JSON.parse(oldBytes.toString());if(oldUnit.status!=='SUCCESS'||oldUnit.logicalId!==q.logicalId||oldUnit.pages.length!==1||oldUnit.pages[0].relayReport.rowCount!==0||oldUnit.pages[0].relayReport.terminal!==true)throw new Phase31CError('reconciliation','only verified empty may be reconciled');
   const antecedent=ledger.records.find((x:any)=>x.type==='RAW_REVALIDATED'&&Number(x.seq)<Number(r.seq)&&x.payload.transport?.logicalId===q.logicalId&&x.payload.reason===q.reason&&x.payload.originalUnitRecordHash===q.originalUnitRecordHash&&x.payload.revalidationReceiptSha256===q.revalidationReceiptSha256);
   if(!antecedent)throw new Phase31CError('reconciliation','missing prior page revalidation');commits.set(q.logicalId,p);
  }
 }
 const terminal=new Map<string,Phase31cCapturedExchange>();
 let gate:any=null;
 if(namespace==='public'){gate=JSON.parse(readFileSync(join(root,'../runtime/source-gate.json'),'utf8'));if(gate.owner!=='Codex'||gate.verdict!=='PRIVATE_SOURCE_GATE_ACCEPTED')throw new Phase31CError('source','public_source_gate_missing');}
 // Revalidation is a new, linked fact. Historical raw outcomes remain immutable.
 for(const r of ledger.records){if(r.type!=='RAW_REVALIDATED')continue;
  const p=r.payload as any,original=ledger.records[Number(p.originalSeq)-1] as any,t=p.transport,proof=t?.relayReport;
  if(!gate||gate.purpose!=='FULL_POOL_DIAGNOSTIC_V1_4'||gate.contractSha256!=='f0a6b53028c2625f0e139378f97e012c9eb9957a1dfba4b9a52de63fd1d0ed9c'||p.contractSha256!==gate.contractSha256||!original||original.type!=='RAW_CAPTURED'||original.seq>=Number(r.seq)||original.recordHash!==p.originalRecordHash||!(p.reason==='EMPTY_RECORD_CLASSIFICATION_CORRECTION'?original.payload.outcome==='SUCCESS'&&p.sdkRows===0&&p.sdkRowSha256===phase31cSha256(Buffer.alloc(0))&&t.outcome==='VERIFIED_EMPTY'&&proof.rowCount===0&&proof.terminal===true:['FAILED','QUARANTINED'].includes(original.payload.outcome)))throw new Phase31CError('revalidation','invalid original or authority');
  const old=original.payload,binding={...p};delete binding.transport;
  if(p.reason==='EMPTY_RECORD_CLASSIFICATION_CORRECTION'){const origin=ledger.records[p.originalUnitSeq-1] as any;if(origin?.type!=='UNIT_COMPLETED'||origin.seq>=Number(r.seq)||origin.recordHash!==p.originalUnitRecordHash||origin.payload.logicalId!==t.logicalId||origin.payload.responseSha256!==p.originalUnitManifestSha256||origin.payload.unitManifestPath!==p.originalUnitManifestPath)throw new Phase31CError('reconciliation','page original unit link');}
  if(phase31cCanonicalJson(proof.revalidation)!==phase31cCanonicalJson(binding)||p.originalTransportPath!==old.relayReport.transportPath||readFileSync(safe(root,p.originalTransportPath),'utf8').trim()!==phase31cCanonicalJson(old))throw new Phase31CError('revalidation','original transport mismatch');
  const expected={...old,outcome:t.outcome,error:'',relayReport:{...old.relayReport,transportPath:proof.transportPath,terminal:proof.terminal,rowCount:proof.rowCount,checksumAssurance:p.checksumAssurance,revalidation:binding}};
  if(phase31cCanonicalJson(expected)!==phase31cCanonicalJson(t)||!['SUCCESS','VERIFIED_EMPTY'].includes(t.outcome)||!Number.isSafeInteger(p.sdkRows)||!/^[a-f0-9]{64}$/.test(p.sdkRowSha256))throw new Phase31CError('revalidation','changed economic source');
  const capability=readFileSync(safe(join(root,'../runtime/capabilities'),p.revalidationReceiptSha256+'.json'));
  const receipt=JSON.parse(capability.toString());
  if(phase31cSha256(capability)!==p.revalidationReceiptSha256||!(p.reason==='EMPTY_RECORD_CLASSIFICATION_CORRECTION'?(gate.approvedReconciliationReceiptSha256s??[]):[gate.liveReceiptSha256,...(gate.approvedRevalidationReceiptSha256s??[])]).includes(p.revalidationReceiptSha256)||receipt.issuedBy!=='Codex'||receipt.authorised!==true||receipt.binding.sourceSha256!==p.sourceSha256||receipt.binding.buildSha256!==p.buildSha256)throw new Phase31CError('revalidation','successor receipt mismatch');
  const request=readFileSync(safe(root,String(old.relayReport.responsePath).replace(/--response\.bin$/,'--request.bin')));
  if(phase31cSha256(request)!==old.requestSha256||request.length!==old.requestBytes)throw new Phase31CError('revalidation','original request mismatch');
  rawFacts.set(proof.transportPath,phase31cCanonicalJson(t));
 }
 for(const commit of commits.values()){
  if(commit.namespace!==namespace)throw new Phase31CError('source','completion namespace mismatch');
  const file=safe(root,String(commit.unitManifestPath));const bytes=readFileSync(file);
  if(bytes.length>16*1024*1024||phase31cSha256(bytes)!==commit.responseSha256)throw new Phase31CError('evidence','unit manifest digest mismatch');
  const unit=JSON.parse(bytes.toString('utf8')) as {logicalId:string;namespace:string;status:string;observedAt:string;pages:Phase31cTransport[]};
  if(unit.logicalId!==commit.logicalId||unit.namespace!==namespace||unit.status!==commit.outcome||unit.observedAt!==commit.observedAt||unit.pages.length!==commit.pageCount||!unit.pages.length)throw new Phase31CError('evidence','unit commit mismatch');
  const pages: {transport:Phase31cTransport;path:string}[]=[];let total=0;
  for(const [i,t]of unit.pages.entries()){
   if(t.logicalId!==unit.logicalId||t.namespace!==namespace||t.page!==i+1||!['SUCCESS','VERIFIED_EMPTY'].includes(t.outcome))throw new Phase31CError('evidence','missing or failed page');
   if(namespace==='public'){
    const proof=t.relayReport,digest=String(proof.liveReceiptSha256??'');
    if(!/^[a-f0-9]{64}$/.test(digest)||!([gate.liveReceiptSha256,...(gate.approvedReceiptSha256s??[])]).includes(digest)||proof.sourceKind!=='PUBLIC_PROVIDER'||proof.providerHost!=='public-api.baostock.com'||proof.providerPort!==10030||!Array.isArray(proof.resolvedAddresses)||!proof.resolvedAddresses.includes(proof.connectedAddress))throw new Phase31CError('source','public_source_proof_missing');
    const receipt=readFileSync(safe(join(root,'../runtime/capabilities'),digest+'.json'));
    if(phase31cSha256(receipt)!==digest)throw new Phase31CError('source','public_receipt_digest');const value=JSON.parse(receipt.toString());
    if(value.issuedBy!=='Codex'||value.authorised!==true||value.binding.jobId!=='phase31c-acquisition-c0-20261108'||value.binding.host!=='public-api.baostock.com'||value.binding.port!==10030)throw new Phase31CError('source','public_receipt_identity');
   }
   const rel=String(t.relayReport.transportPath), physical=safe(root,rel);
   if(rawFacts.get(rel)!==phase31cCanonicalJson(t)||readFileSync(physical,'utf8').trim()!==phase31cCanonicalJson(t))throw new Phase31CError('evidence','transport not bound to capture');
   const path=safe(root,String(t.relayReport.responsePath));const st=statSync(path);total+=st.size;
   if(st.size!==t.responseBytes||st.size>8*1024*1024||total>32*1024*1024||phase31cSha256(readFileSync(path))!==t.responseSha256)throw new Phase31CError('evidence','raw page bytes mismatch');
   pages.push({transport:t,path});
  }
  if(pages[pages.length-1]?.transport.relayReport.terminal!==true)throw new Phase31CError('evidence','no terminal page');
  const t=pages[pages.length-1]!.transport;
  const e:Phase31cCapturedExchange={fullDiagnostic:gate?.purpose==='FULL_POOL_DIAGNOSTIC_V1_4'&&gate.contractSha256==='f0a6b53028c2625f0e139378f97e012c9eb9957a1dfba4b9a52de63fd1d0ed9c',transport:{...t,outcome:unit.status,observedAt:unit.observedAt},responsePath:resolve(file),responseSha256:String(commit.responseSha256),pages};
  const old=terminal.get(unit.logicalId);if(old&&old.responseSha256!==e.responseSha256)throw new Phase31CError('conflict','two unit commitments differ');terminal.set(unit.logicalId,e);
 }
 return {terminal,attempts:new Map(),unitCount:terminal.size,ledgerRecords:ledger.records.length,head:ledger.head};
}
export function phase31cProducerEnvelope(exchange:Phase31cCapturedExchange,namespace:string){
 let fields:readonly string[]|null=null;const rows:(readonly string[])[]=[];
 for(const page of exchange.pages){
  const raw=readFileSync(page.path);
  const parsed=phase31cParseProviderResponse(raw,namespace,exchange.fullDiagnostic?{profile:'FULL_POOL_DIAGNOSTIC_V1_4',expectedRawSha256:page.transport.responseSha256}:undefined);
  if(page.transport.relayReport.checksumAssurance&&parsed.checksumAssurance!==page.transport.relayReport.checksumAssurance)throw new Phase31CError('revalidation','assurance mismatch');
  if(parsed.status!==page.transport.outcome||parsed.method!==page.transport.method||Number(parsed.page)!==page.transport.page)throw new Phase31CError('evidence','SDK page does not match capture');
  if(fields!==null&&fields.join('\0')!==parsed.fields.join('\0'))throw new Phase31CError('evidence','page schema changed');fields=parsed.fields;rows.push(...parsed.rows);
 }
 for(const page of exchange.pages){const binding=page.transport.relayReport.revalidation as any;if(binding&&(binding.sdkRows!==rows.length||binding.sdkRowSha256!==phase31cSha256(Buffer.from(rows.map(r=>phase31cCanonicalJson(r)+'\n').join('')))))throw new Phase31CError('revalidation','SDK digest does not match decoded raw');}
 return {logicalId:exchange.transport.logicalId,method:exchange.transport.method,args:{},observationTime:exchange.transport.observedAt,sourcePath:exchange.responsePath,sourceSha256:exchange.responseSha256,fields:fields??[],rows,status:exchange.transport.outcome,errorCode:'0'};
}
