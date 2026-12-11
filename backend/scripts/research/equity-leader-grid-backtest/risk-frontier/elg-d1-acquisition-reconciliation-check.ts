/** Actual corrected-unit readback plus tiny disposable lineage falsifiers; no network. */
import {readFileSync,writeFileSync,mkdtempSync,mkdirSync} from 'node:fs';
import {join,dirname} from 'node:path';
import assert from 'node:assert/strict';
import {phase31cCanonicalJson as encode,phase31cSha256 as sha} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/contracts.js';
import {phase31cIndexEvidence,phase31cProducerEnvelope,phase31cReadCaptureLedger} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/producer/loader.js';
import {phase31cVerifierReadCaptured} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/verifier/loader.js';
import {readCatalog} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/verifier/third-stream.js';
const root=process.argv[process.argv.indexOf('--evidence-root')+1]!;
const records=phase31cReadCaptureLedger(root).records as any[];
const corrected=records.filter(r=>r.type==='UNIT_RECONCILED');assert(corrected.length>0);
const event=corrected[0],id=event.payload.logicalId;
function read(e:string){
 const p=phase31cIndexEvidence(e,'public'),v=phase31cVerifierReadCaptured(e,'public'),third=readCatalog(e,'public');
 const a=phase31cProducerEnvelope(p.terminal.get(id)!,'public'),b=v.terminal.get(id)!,c=third(id);
 assert.equal(a.status,'VERIFIED_EMPTY');assert.equal(b.status,'VERIFIED_EMPTY');assert.equal(c.status,'VERIFIED_EMPTY');assert.equal(a.rows.length,0);assert.equal(b.rows.length,0);assert.equal(c.rows.length,0);
}
read(root);
const baseline=records[event.payload.originalUnitSeq-1],pageEvent=records.find(r=>r.type==='RAW_REVALIDATED'&&r.payload.reason==='EMPTY_RECORD_CLASSIFICATION_CORRECTION'&&r.payload.transport.logicalId===id),rawEvent=records[pageEvent.payload.originalSeq-1];
assert.equal(sha(readFileSync(join(root,baseline.payload.unitManifestPath))),baseline.payload.responseSha256);
const gate=JSON.parse(readFileSync(join(root,'../runtime/source-gate.json'),'utf8'));
function fixture(){
 const dir=mkdtempSync('/tmp/phase31c-outcome-fixture-'),e=join(dir,'evidence');mkdirSync(e);
 const rows=JSON.parse(JSON.stringify([rawEvent,baseline,pageEvent,event]));
 const put=(path:string,bytes:Buffer|string)=>{const target=join(dir,path);mkdirSync(dirname(target),{recursive:true});writeFileSync(target,bytes);};
 for(const hash of new Set([gate.liveReceiptSha256,...gate.approvedReceiptSha256s,...gate.approvedRevalidationReceiptSha256s])){const rel='runtime/capabilities/'+hash+'.json';put(rel,readFileSync(join(root,'../'+rel)));}
 put('runtime/source-gate.json',encode(gate)+'\n');
 for(const path of [rawEvent.payload.relayReport.transportPath,rawEvent.payload.relayReport.responsePath,rawEvent.payload.relayReport.responsePath.replace(/--response\.bin$/,'--request.bin'),baseline.payload.unitManifestPath])put('evidence/'+path,readFileSync(join(root,path)));
 const hashRecord=(r:any,n:number,previous:string)=>{r.seq=n;r.prevHash=previous;r.recordHash=sha(Buffer.from(encode({payload:r.payload,prevHash:r.prevHash,seq:r.seq,type:r.type})));};
 hashRecord(rows[0],1,'0'.repeat(64));hashRecord(rows[1],2,rows[0].recordHash);
 const p=rows[2].payload;p.originalSeq=1;p.originalRecordHash=rows[0].recordHash;p.originalUnitSeq=2;p.originalUnitRecordHash=rows[1].recordHash;
 const binding={...p};delete binding.transport;p.transport.relayReport.revalidation=binding;put('evidence/'+p.transport.relayReport.transportPath,encode(p.transport)+'\n');hashRecord(rows[2],3,rows[1].recordHash);
 const q=rows[3].payload;q.originalUnitSeq=2;q.originalUnitRecordHash=rows[1].recordHash;
 const unit=JSON.parse(readFileSync(join(root,q.unitManifestPath),'utf8'));unit.pages=[p.transport];const bytes=Buffer.from(encode(unit)+'\n');q.responseSha256=sha(bytes);put('evidence/'+q.unitManifestPath,bytes);hashRecord(rows[3],4,rows[2].recordHash);
 put('evidence/capture-ledger.jsonl',rows.map((r:any)=>encode(r)+'\n').join(''));
 return {dir,e,rows,put,hashRecord};
}
const happy=fixture();read(happy.e);
const checks:Record<string,boolean>={actualThreeReaderStrictReadback:true,originalManifestHashUnchanged:true,tinyFourEventFixturePassed:true};
const fixedIds=new Set(corrected.map(r=>r.payload.logicalId));const pending=records.find(r=>r.type==='UNIT_COMPLETED'&&r.payload.outcome==='SUCCESS'&&!fixedIds.has(r.payload.logicalId)&&JSON.parse(readFileSync(join(root,r.payload.unitManifestPath),'utf8')).pages.every((p:any)=>p.relayReport.rowCount===0));
if(pending){const pendingId=pending.payload.logicalId;assert.throws(()=>phase31cProducerEnvelope(phase31cIndexEvidence(root,'public').terminal.get(pendingId)!,'public'),/page/);assert.throws(()=>phase31cVerifierReadCaptured(root,'public').terminal.get(pendingId)!.rows,/identity/);assert.throws(()=>readCatalog(root,'public')(pendingId),/identity|terminal/);checks.unreconciledEmptyStillStrictlyRejected=true;}
const readers=[(e:string)=>{const p=phase31cIndexEvidence(e,'public');phase31cProducerEnvelope(p.terminal.get(id)!,'public');},(e:string)=>{const v=phase31cVerifierReadCaptured(e,'public');void v.terminal.get(id)!.rows;},(e:string)=>readCatalog(e,'public')(id)];
for(const fault of ['wrong_original_unit_hash','wrong_original_raw_hash','wrong_receipt','old_revalidation_is_not_correction_authority','change_observation_time','missing_page_event','duplicate_reconciliation']){
 const f=fixture();
 if(fault==='wrong_original_unit_hash')f.rows[3].payload.originalUnitRecordHash='f'.repeat(64);
 if(fault==='wrong_original_raw_hash')f.rows[2].payload.originalRecordHash='f'.repeat(64);
 if(fault==='wrong_receipt')f.rows[2].payload.revalidationReceiptSha256='8b4039af10e279f6e5fa9ee51b7e7d280a7f07e500205b416ff53366dc2209e9';
 if(fault==='old_revalidation_is_not_correction_authority'){
  const p=f.rows[2].payload,old='b0bf6004414d80ad0c0fe3cff6f218d4128c4d21052afac8f405d293b052c53a';p.revalidationReceiptSha256=old;
  const receipt=JSON.parse(readFileSync(join(f.dir,'runtime/capabilities',old+'.json'),'utf8'));p.sourceSha256=receipt.binding.sourceSha256;p.buildSha256=receipt.binding.buildSha256;
  const binding={...p};delete binding.transport;p.transport.relayReport.revalidation=binding;f.put('evidence/'+p.transport.relayReport.transportPath,encode(p.transport)+'\n');
  f.rows[3].payload.revalidationReceiptSha256=old;const file='evidence/'+f.rows[3].payload.unitManifestPath,unit=JSON.parse(readFileSync(join(f.dir,file),'utf8'));unit.pages=[p.transport];const bytes=Buffer.from(encode(unit)+'\n');f.put(file,bytes);f.rows[3].payload.responseSha256=sha(bytes);
 }
 if(fault==='change_observation_time')f.rows[3].payload.observedAt='2099-01-01T00:00:00Z';
 if(fault==='missing_page_event')f.rows.splice(2,1);
 if(fault==='duplicate_reconciliation')f.rows.push(JSON.parse(JSON.stringify(f.rows[3])));
 let previous='0'.repeat(64);f.rows.forEach((r:any,i:number)=>{f.hashRecord(r,i+1,previous);previous=r.recordHash;});f.put('evidence/capture-ledger.jsonl',f.rows.map((r:any)=>encode(r)+'\n').join(''));
 for(const reader of readers)assert.throws(()=>reader(f.e));checks[fault+'RejectedByThreeReaders']=true;
}
console.log(encode({ok:true,scope:'one corrected actual unit + disposable four-event fixtures, not full-pool acceptance',logicalId:id,correctedUnitsInActualLedger:corrected.length,checks,networkRequests:0}));
