/** Offline delta proof for208. Optional raw frames arrive through stdin, never sockets. */
import {readFileSync,mkdtempSync,cpSync,mkdirSync,writeFileSync,unlinkSync} from 'node:fs';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {deflateSync} from 'node:zlib';
import {phase31cParseProviderResponse as producer} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/producer/envelope.js';
import {phase31cVerifierParseResponse as verifier} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/verifier/envelope.js';
import {thirdFrame,readCatalog} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/verifier/third-stream.js';
import {phase31cIndexEvidence,phase31cProducerEnvelope} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/producer/loader.js';
import {phase31cVerifierReadCaptured} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/verifier/loader.js';
import {phase31cCanonicalJson as canonical} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/contracts.js';
import {producerNullableBars,producerProjectNullable} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/producer/phase.js';
import {verifierNullableBars,verifierProjectNullable} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/verifier/phase.js';
import type {Phase31DataUnit} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-v1/contracts.js';

const sha=(b:Buffer)=>createHash('sha256').update(b).digest('hex');
const profile=(b:Buffer)=>({profile:'FULL_POOL_DIAGNOSTIC_V1_4' as const,expectedRawSha256:sha(b)});
const checks:string[]=[];
function check(name:string,run:()=>void){run();checks.push(name);}
const fields=['date','code','open','high','low','close','preclose','volume','amount','adjustflag','turn','tradestatus','pctChg','isST'];
const rows=[['2005-11-01','sz.000002','10','11','9','10','10','','0','3','0','1','0','0'],['2005-11-02','sz.000002','10','11','9','10','10','100','0','3','0','','0','']];
const envelope={logicalId:'raw-000002',method:'query_history_k_data_plus',args:{},observationTime:'2026-11-09T00:00:00Z',sourcePath:'sealed',sourceSha256:'a'.repeat(64),status:'SUCCESS',errorCode:'0',fields,rows};
const p=producerNullableBars(envelope,'sz.000002','3');
const v=verifierNullableBars({...envelope,columns:new Map(fields.map((f,i)=>[f,i]))},'sz.000002','3');
check('independent nullable facts agree, no sentinel passed to A',()=>{assert.deepEqual([...p.facts],[...v.facts]);assert.equal(p.complete.length,0);assert.equal(v.complete.length,0);});
const base={axis:'raw_daily_bars',sessionDate:'2005-11-01',payload:null,unknownReason:'bar_row_absent_for_session',valueKind:'UNKNOWN',grade:'U'} as Phase31DataUnit;
for(const [day,axis,reason]of [['2005-11-01','raw_daily_bars','provider_volume_missing'],['2005-11-01','st_risk_warning',null],['2005-11-01','suspension_resume',null],['2005-11-02','raw_daily_bars',null],['2005-11-02','st_risk_warning','provider_isST_missing'],['2005-11-02','suspension_resume','provider_tradestatus_missing']] as const){
 check(day+'/'+axis,()=>{const u={...base,sessionDate:day,axis},a=producerProjectNullable(u,p.facts),b=verifierProjectNullable(u,v.facts);assert.deepEqual(a,b);assert.equal(a.unknownReason,reason);assert.equal(a.valueKind,reason===null?'OBSERVED':'UNKNOWN');if(reason!==null)assert.equal(a.payload,null);});
}
for(const [label,column,value]of [['negative volume','volume','-1'],['invalid ST','isST','x'],['OHLC violation','high','1'],['nonfinite volume','volume','nan']] as const){
 check(label+' rejected by both',()=>{const bad={...envelope,rows:rows.map(r=>[...r])};bad.rows[0]![fields.indexOf(column)]=value;assert.throws(()=>producerNullableBars(bad,'sz.000002','3'));assert.throws(()=>verifierNullableBars({...bad,columns:new Map(fields.map((f,i)=>[f,i]))},'sz.000002','3'));});
}
const body=Buffer.from(['0','ok','query_history_k_data_plus','anonymous','1','10000',JSON.stringify({record:rows}),'sz.000002',fields.join(',')].join('\x01')+'\x01\n');
const compressed=deflateSync(body),header=Buffer.from('00.9.10\x0196\x01'+String(compressed.length).padStart(10,'0'));
const raw=Buffer.concat([header,compressed,Buffer.from('\x01123\n<![CDATA[]]>\n')]);
check('opaque LF accepted only by explicit diagnostic profile in all three parsers',()=>{assert.throws(()=>producer(raw,'public'));assert.throws(()=>verifier(raw,'public'));assert.throws(()=>thirdFrame(raw));const a=producer(raw,'public',profile(raw)),b=verifier(raw,'public',profile(raw)),c=thirdFrame(raw,profile(raw));assert.deepEqual(a.rows,rows);assert.deepEqual(a.rows,b.rows);assert.deepEqual(a.rows,c.rows);assert.equal(a.checksumAssurance,'OPAQUE_PROVIDER_TRAILER_UNVERIFIED');assert.equal(b.checksumAssurance,a.checksumAssurance);assert.equal(c.checksumAssurance,a.checksumAssurance);});
for(const suffix of ['\x010123\n','\x014294967296\n','\x01123\nextra'])check('malformed opaque suffix '+JSON.stringify(suffix),()=>{const b=Buffer.concat([header,compressed,Buffer.from(suffix+'<![CDATA[]]>\n')]);assert.throws(()=>producer(b,'public',profile(b)));assert.throws(()=>verifier(b,'public',profile(b)));assert.throws(()=>thirdFrame(b,profile(b)));});
const rootIndex=process.argv.indexOf('--evidence-root');
const frames:{logicalId:string;rawBase64:string}[]=rootIndex>=0?readFileSync(join(process.argv[rootIndex+1]!,'capture-ledger.jsonl'),'utf8').trim().split('\n').map(line=>JSON.parse(line)).filter(r=>r.type==='RAW_CAPTURED').map(r=>{const p=r.payload,b=readFileSync(join(process.argv[rootIndex+1]!,p.relayReport.responsePath));assert.equal(b.length,p.responseBytes);assert.equal(sha(b),p.responseSha256);return {logicalId:p.logicalId+':'+r.seq,rawBase64:b.toString('base64')};}):JSON.parse(readFileSync(0,'utf8').trim()||'[]');
let missingVolumes=0;
for(const f of frames){check('sealed real '+f.logicalId,()=>{const b=Buffer.from(f.rawBase64,'base64'),a=producer(b,'public',profile(b)),v=verifier(b,'public',profile(b)),c=thirdFrame(b,profile(b));assert.deepEqual(a.rows,v.rows);assert.deepEqual(a.rows,c.rows);assert.deepEqual(a.fields,v.columns);assert.deepEqual(a.fields,c.fields);assert.equal(a.status,v.status);assert.equal(a.status,c.status);assert.equal(a.checksumAssurance,v.checksumAssurance);assert.equal(a.checksumAssurance,c.checksumAssurance);if(a.method==='query_history_k_data_plus'&&a.status==='SUCCESS'){const e={...envelope,fields:a.fields,rows:a.rows};const adjust=a.rows[0]![a.fields.indexOf('adjustflag')]!;const x=producerNullableBars(e,a.code,adjust),y=verifierNullableBars({...e,columns:new Map(a.fields.map((name,i)=>[name,i]))},a.code,adjust);assert.deepEqual([...x.facts],[...y.facts]);missingVolumes += [...x.facts.values()].filter(r=>r.volume===null).length;}});}
let revalidatedUnits=0;
if(rootIndex>=0){
 const evidence=process.argv[rootIndex+1]!,records=readFileSync(join(evidence,'capture-ledger.jsonl'),'utf8').trim().split('\n').map(line=>JSON.parse(line));
 if(records.some(r=>r.type==='RAW_REVALIDATED')){
  const readAll=(e:string)=>{
   const p=phase31cIndexEvidence(e,'public'),v=phase31cVerifierReadCaptured(e,'public'),third=readCatalog(e,'public');
   assert.deepEqual([...p.terminal.keys()].sort(),[...v.terminal.keys()].sort());assert.deepEqual([...p.terminal.keys()].sort(),third.ids.sort());
   for(const [id,exchange]of p.terminal){const a=phase31cProducerEnvelope(exchange,'public'),b=v.terminal.get(id)!,c=third(id);assert.deepEqual(a.rows,b.rows);assert.deepEqual(a.rows,c.rows);assert.deepEqual(a.fields,b.fields);assert.deepEqual(a.fields,c.fields);}
  };
  check('linked revalidation units independently read from original wire in all three readers',()=>readAll(evidence));
  revalidatedUnits=records.filter(r=>r.type==='RAW_REVALIDATED').length;
  const clone=()=>{const root=mkdtempSync('/tmp/phase31c-revalidation-negative-');cpSync(evidence,join(root,'evidence'),{recursive:true});mkdirSync(join(root,'runtime'));cpSync(join(evidence,'../runtime/capabilities'),join(root,'runtime/capabilities'),{recursive:true});cpSync(join(evidence,'../runtime/source-gate.json'),join(root,'runtime/source-gate.json'));return root;};
  const readers=[(e:string)=>{const index=phase31cIndexEvidence(e,'public');for(const entry of index.terminal.values())phase31cProducerEnvelope(entry,'public');},(e:string)=>{const index=phase31cVerifierReadCaptured(e,'public');for(const entry of index.terminal.values())void entry.rows;},(e:string)=>{const read=readCatalog(e,'public');for(const id of read.ids)read(id);}];
  for(const failure of ['missing_raw','changed_raw','wrong_original_hash','wrong_sdk_digest','wrong_assurance','old_source_receipt_not_revalidation_authority','missing_revalidation_event']){
   check('three readers refuse '+failure,()=>{
    const root=clone(),e=join(root,'evidence'),ledgerPath=join(e,'capture-ledger.jsonl'),ledger=readFileSync(ledgerPath,'utf8').trim().split('\n').map(line=>JSON.parse(line));
    const event=ledger.find(r=>r.type==='RAW_REVALIDATED'),p=event.payload,t=p.transport;
    if(failure==='missing_raw')unlinkSync(join(e,t.relayReport.responsePath));
    else if(failure==='changed_raw'){const path=join(e,t.relayReport.responsePath),bytes=readFileSync(path);bytes[21]=bytes[21]!^1;writeFileSync(path,bytes);}
    else{
     if(failure==='wrong_original_hash')p.originalRecordHash='f'.repeat(64);
     if(failure==='wrong_sdk_digest')p.sdkRowSha256='f'.repeat(64);
     if(failure==='wrong_assurance')p.checksumAssurance='FORGED_VERIFIED';
     if(failure==='old_source_receipt_not_revalidation_authority'){
      p.revalidationReceiptSha256='8b4039af10e279f6e5fa9ee51b7e7d280a7f07e500205b416ff53366dc2209e9';
      const receipt=JSON.parse(readFileSync(join(root,'runtime/capabilities',p.revalidationReceiptSha256+'.json'),'utf8'));p.sourceSha256=receipt.binding.sourceSha256;p.buildSha256=receipt.binding.buildSha256;
     }
     if(failure==='missing_revalidation_event')ledger.splice(ledger.indexOf(event),1);
     else{
      const binding={...p};delete binding.transport;t.relayReport.revalidation=binding;t.relayReport.checksumAssurance=p.checksumAssurance;
      writeFileSync(join(e,t.relayReport.transportPath),canonical(t)+'\n');
      const commit=ledger.find(r=>r.type==='UNIT_COMPLETED'&&r.payload.logicalId===t.logicalId).payload,path=join(e,commit.unitManifestPath),unit=JSON.parse(readFileSync(path,'utf8'));unit.pages[t.page-1]=t;const bytes=Buffer.from(canonical(unit)+'\n');writeFileSync(path,bytes);commit.responseSha256=sha(bytes);
     }
     let last='0'.repeat(64);ledger.forEach((r,i)=>{r.seq=i+1;r.prevHash=last;r.recordHash=sha(Buffer.from(canonical({payload:r.payload,prevHash:r.prevHash,seq:r.seq,type:r.type})));last=r.recordHash;});writeFileSync(ledgerPath,ledger.map(r=>canonical(r)+'\n').join(''));
    }
    for(const reader of readers)assert.throws(()=>reader(e));
   });
  }
 }
}
console.log(JSON.stringify({ok:true,scope:'208 offline affected codec, nullable projections and linked revalidation readers only',checks,realFrames:frames.length,missingVolumes,revalidatedUnits,networkRequests:0,fullPoolAccepted:false}));
