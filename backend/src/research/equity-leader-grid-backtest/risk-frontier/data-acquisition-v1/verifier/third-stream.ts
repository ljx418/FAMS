/** Third implementation: own wire parser, plan enumeration and complete canonical rows.
 * Does not import either producer/verifier loader, parser or normalizer. */
import {openSync,closeSync,readSync,readFileSync,lstatSync} from 'node:fs';
import {join} from 'node:path';
import {inflateSync} from 'node:zlib';
import {TextDecoder} from 'node:util';
import {phase31cCanonicalJson as encode, phase31cSha256 as sha} from '../contracts.js';

type Obj=Record<string,any>;
const AXES=['pit_membership','industry_classification','qfq_daily_bars','raw_daily_bars','trading_calendar','listing_status','st_risk_warning','suspension_resume','price_limit_status','dated_order_lot_rule','dated_price_limit_rule','dated_regulatory_fee_schedule','company_actions','benchmark_b0','benchmark_b1','benchmark_p0_diagnostic'];
const digest=(x:unknown)=>sha(Buffer.from(encode(x)));
function file(root:string,relative:string):string {
 if(!relative||relative.startsWith('/')||relative.split('/').some(x=>!x||x==='.'||x==='..'))throw new Error('third_unsafe_path');
 let p=root;for(const part of relative.split('/')){p=join(p,part);const st=lstatSync(p);if(st.isSymbolicLink()||(st.isFile()&&st.nlink!==1))throw new Error('third_alias');}return p;
}
export function* lines(path:string):Generator<string> {
 const fd=openSync(path,'r'),chunk=Buffer.alloc(65536);let pending=Buffer.alloc(0);
 try{let n;while((n=readSync(fd,chunk,0,chunk.length,null))){pending=Buffer.concat([pending,chunk.subarray(0,n)]);let end;while((end=pending.indexOf(10))>=0){if(end>1048576)throw new Error('third_row_limit');yield pending.subarray(0,end).toString('utf8');pending=pending.subarray(end+1);}if(pending.length>1048576)throw new Error('third_unterminated_row_limit');}if(pending.length)throw new Error('third_torn_line');}finally{closeSync(fd);}
}
export function thirdFrame(raw:Buffer,sample?:{readonly profile:'SEALED_REAL_ENGINEERING'|'FULL_POOL_DIAGNOSTIC_V1_4';readonly expectedRawSha256:string}):{fields:string[];rows:string[][];status:string;method:string;page:number;perPage:number;checksumAssurance:string} {
 if(sample&&(!['SEALED_REAL_ENGINEERING','FULL_POOL_DIAGNOSTIC_V1_4'].includes(sample.profile)||sha(raw)!==sample.expectedRawSha256))throw new Error('third_sealed_SHA');
 if(raw.length<21||raw.length>8388608)throw new Error('third_wire_limit');
 const h=raw.subarray(0,21).toString('ascii').split('\x01');
 if(h.length!==3||h[0]!=='00.9.10'||!/^\d{2}$/.test(h[1]!)||!/^\d{10}$/.test(h[2]!))throw new Error('third_frame_header');
 const end=Buffer.from('<![CDATA[]]>\n'),length=Number(h[2]);
 if(raw.subarray(0,21).some(x=>x>127)||!['01','03','04','14','16','34','46','96'].includes(h[1]!)||length>16777216||!raw.subarray(-end.length).equals(end))throw new Error('third_frame_boundary');
 const data=raw.subarray(21,-end.length);let wire:Buffer;
 if(h[1]==='96'){if(length>data.length)throw new Error('third_compressed_length');wire=data.subarray(0,length);}
 else {const decoded=new TextDecoder('utf-8',{fatal:true}).decode(data);let at=0,points=0;for(const symbol of decoded){if(points===length)break;at+=symbol.length;points++;}if(points!==length)throw new Error('third_character_length');wire=Buffer.from(decoded.slice(0,at));}
 const tail=data.subarray(wire.length);
 const opaque=Boolean(sample)&&h[1]==='96'&&tail.every(b=>b<=127)&&/^\x01(?:0|[1-9][0-9]{0,9})\n$/.test(tail.toString())&&Number(tail.toString().slice(1,-1))<=4294967295;
 if(tail.length&&!opaque){if(tail.some(b=>b>127))throw new Error('third_crc_non_ascii');const text=tail.toString('ascii');if(!/^\x01(?:0|[1-9][0-9]{0,9})$/.test(text)||Number(text.slice(1))>4294967295)throw new Error('third_crc_suffix');let state=-1;for(const b of raw.subarray(0,21+wire.length)){state^=b;for(let j=0;j<8;j++)state=(state>>>1)^((state&1)?-306674912:0);}if(((state^-1)>>>0)!==Number(text.slice(1)))throw new Error('third_crc_mismatch');}
 let body=wire;
 if(h[1]==='96'){const decoded=inflateSync(wire,{info:true,maxOutputLength:16777216}) as unknown as {buffer:Buffer;engine:{bytesWritten:number}};if(decoded.engine.bytesWritten!==wire.length)throw new Error('third_zlib_unused');body=decoded.buffer;}
 if(body.length>16777216)throw new Error('third_decompression_limit');new TextDecoder('utf-8',{fatal:true}).decode(body);
 const s=body.toString('utf8').split('\x01');
 const offset=h[1]==='96'?8:['34','46'].includes(h[1]!)?9:10;
 const fields=(s[offset]??'').split(',').map(v=>v.trim()).filter(Boolean);
 const rows=(JSON.parse(s[6]||'{"record":[]}').record??[]) as string[][];
 if(!Array.isArray(rows)||rows.some(r=>!Array.isArray(r)||r.some(v=>typeof v!=='string')))throw new Error('third_record_type');
 return {fields,rows,checksumAssurance:opaque?'OPAQUE_PROVIDER_TRAILER_UNVERIFIED':tail.length?'IEEE_CRC32_VERIFIED':'NOT_PRESENT',status:s[0]!=='0'?'FAILED':rows.length?'SUCCESS':'VERIFIED_EMPTY',method:s[2]??'',page:['login','logout'].includes(s[2]??'')?0:Number(s[4]),perPage:Number(s[5])};
}
interface Unit {id:string;time:string;path:string;hash:string;fields:string[];rows:string[][];status:string;}
export function requestProof(bytes:Buffer,id:string,page:number):{method:string;perPage:number}{
 if(bytes.length>8388608||bytes[bytes.length-1]!==10)throw new Error('third_request_boundary');
 const split=bytes.lastIndexOf(1,bytes.length-2),body=bytes.subarray(0,split),announced=bytes.subarray(split+1,bytes.length-1).toString();
 let crc=0xffffffff;for(const b of body){crc^=b;for(let i=0;i<8;i++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}crc=(crc^0xffffffff)>>>0;
 if(!/^\d+$/.test(announced)||Number(announced)!==crc)throw new Error('third_request_crc');
 const h=body.subarray(0,21).toString().split('\x01'),text=body.subarray(21).toString('utf8'),args=text.split('\x01');
 if(h[0]!=='00.9.10'||Number(h[2])!==[...text].length||args[2]!==String(page)||args[3]!=='10000')throw new Error('third_request_header_or_page');
 const symbol=id.split('-')[1]??'',code=id==='p0-000300'?'sh.000300':(/^(60|68|51|58)/.test(symbol)?'sh.':'sz.')+symbol;
 let method='',kind='',projection:string[]=[];
 if(id==='m0-calendar'){method='query_trade_dates';kind='33';projection=['2005-11-01','2026-10-28'];}
 else if(id.startsWith('basic-')){method='query_stock_basic';kind='45';projection=[code,''];}
 else if(id.startsWith('factor-')){method='query_adjust_factor';kind='15';projection=[code,'2005-11-01','2026-10-28'];}
 else if(id.startsWith('div-')){method='query_dividend_data';kind='13';projection=[code,id.split('-')[2]!,'report'];}
 else {method='query_history_k_data_plus';kind='95';projection=[code,'date,code,open,high,low,close,preclose,volume,amount,adjustflag,turn,tradestatus,pctChg,isST','2005-11-01','2026-10-28','d',id.startsWith('qfq-')?'2':'3'];}
 if(h[1]!==kind||args[0]!==method||encode(args.slice(4))!==encode(projection))throw new Error('third_request_frozen_arguments:'+id);
 return {method,perPage:10000};
}
export function thirdLedgerHead(root:string):string{
 let head='0'.repeat(64),n=0;for(const line of lines(join(root,'capture-ledger.jsonl'))){const r=JSON.parse(line);if(r.seq!==++n||r.prevHash!==head||digest({payload:r.payload,prevHash:r.prevHash,seq:r.seq,type:r.type})!==r.recordHash)throw new Error('third_ledger_chain');head=r.recordHash;}return head;
}
export function readCatalog(root:string,namespace:string) {
 let previous='0'.repeat(64),number=0;const raw=new Map<string,Obj>(),units=new Map<string,Obj>(),records:Obj[]=[],replays:Obj[]=[];
 for(const text of lines(join(root,'capture-ledger.jsonl'))){const r=JSON.parse(text);number++;
  if(Object.keys(r).sort().join(',')!=='payload,prevHash,recordHash,seq,type'||r.seq!==number||r.prevHash!==previous||digest({payload:r.payload,prevHash:r.prevHash,seq:r.seq,type:r.type})!==r.recordHash)throw new Error('third_ledger_chain');
  previous=r.recordHash;records.push(r);if(r.type==='RAW_REVALIDATED')replays.push(r);if(r.type==='RAW_CAPTURED')raw.set(r.payload.relayReport.transportPath,r.payload);
  if(r.type==='UNIT_COMPLETED'){if(r.payload.namespace!==namespace)throw new Error('third_namespace');if(units.has(r.payload.logicalId))throw new Error('third_duplicate_completion');units.set(r.payload.logicalId,r.payload);}
  if(r.type==='UNIT_RECONCILED'){
   const p=r.payload,original=records[p.originalUnitSeq-1],prior=units.get(p.logicalId);
   if(original?.type!=='UNIT_COMPLETED'||original.seq>=r.seq||original.recordHash!==p.originalUnitRecordHash||!prior||prior!==original.payload||original.payload.logicalId!==p.logicalId||prior.outcome!=='SUCCESS'||p.outcome!=='VERIFIED_EMPTY'||p.reason!=='EMPTY_RECORD_CLASSIFICATION_CORRECTION'||p.contractSha256!=='f0a6b53028c2625f0e139378f97e012c9eb9957a1dfba4b9a52de63fd1d0ed9c'||p.observedAt!==prior.observedAt||p.namespace!==prior.namespace||p.originalUnitManifestPath!==prior.unitManifestPath||p.originalUnitManifestSha256!==prior.responseSha256||p.unitManifestPath===prior.unitManifestPath||p.pageCount!==1)throw new Error('third_reconciliation_lineage');
   const bytes=readFileSync(file(root,p.originalUnitManifestPath));if(sha(bytes)!==p.originalUnitManifestSha256)throw new Error('third_reconciliation_original_bytes');
   const u=JSON.parse(bytes.toString());if(u.logicalId!==p.logicalId||u.status!=='SUCCESS'||u.pages.length!==1||u.pages[0].relayReport.rowCount!==0||u.pages[0].relayReport.terminal!==true)throw new Error('third_reconciliation_nonempty');
   if(!replays.some(v=>v.seq<r.seq&&v.payload.transport?.logicalId===p.logicalId&&v.payload.reason===p.reason&&v.payload.originalUnitRecordHash===p.originalUnitRecordHash&&v.payload.revalidationReceiptSha256===p.revalidationReceiptSha256))throw new Error('third_prior_revalidation_missing');units.set(p.logicalId,p);
  }
 }
 let gate:Obj|null=null;
 if(namespace==='public'){gate=JSON.parse(readFileSync(join(root,'../runtime/source-gate.json'),'utf8'));if(gate?.owner!=='Codex'||gate?.verdict!=='PRIVATE_SOURCE_GATE_ACCEPTED')throw new Error('third_public_authority_missing');}
 for(const event of replays){
  const p=event.payload,original=records[p.originalSeq-1],t=p.transport;
  if(gate?.purpose!=='FULL_POOL_DIAGNOSTIC_V1_4'||gate.contractSha256!=='f0a6b53028c2625f0e139378f97e012c9eb9957a1dfba4b9a52de63fd1d0ed9c'||p.contractSha256!==gate.contractSha256||original?.type!=='RAW_CAPTURED'||original.seq>=event.seq||original.recordHash!==p.originalRecordHash)throw new Error('third_revalidation_lineage');
  const old=original.payload,binding={...p};delete binding.transport;
  if(p.reason==='EMPTY_RECORD_CLASSIFICATION_CORRECTION'){const u=records[p.originalUnitSeq-1];if(u?.type!=='UNIT_COMPLETED'||u.seq>=event.seq||u.recordHash!==p.originalUnitRecordHash||u.payload.logicalId!==t.logicalId||u.payload.responseSha256!==p.originalUnitManifestSha256||u.payload.unitManifestPath!==p.originalUnitManifestPath)throw new Error('third_page_original_unit_link');}
  if(!(p.reason==='EMPTY_RECORD_CLASSIFICATION_CORRECTION'?old.outcome==='SUCCESS'&&p.sdkRows===0&&p.sdkRowSha256===sha(Buffer.alloc(0))&&t.outcome==='VERIFIED_EMPTY'&&t.relayReport.rowCount===0&&t.relayReport.terminal===true:['FAILED','QUARANTINED'].includes(old.outcome))||p.originalTransportPath!==old.relayReport.transportPath||encode(t.relayReport.revalidation)!==encode(binding)||readFileSync(file(root,p.originalTransportPath),'utf8').trim()!==encode(old))throw new Error('third_revalidation_original');
  const expected={...old,outcome:t.outcome,error:'',relayReport:{...old.relayReport,transportPath:t.relayReport.transportPath,terminal:t.relayReport.terminal,rowCount:t.relayReport.rowCount,checksumAssurance:p.checksumAssurance,revalidation:binding}};
  if(encode(expected)!==encode(t)||!['SUCCESS','VERIFIED_EMPTY'].includes(t.outcome)||!Number.isSafeInteger(p.sdkRows)||!/^[a-f0-9]{64}$/.test(p.sdkRowSha256))throw new Error('third_revalidation_mutation');
  const cap=readFileSync(file(join(root,'../runtime/capabilities'),p.revalidationReceiptSha256+'.json')),receipt=JSON.parse(cap.toString());
  if(sha(cap)!==p.revalidationReceiptSha256||!(p.reason==='EMPTY_RECORD_CLASSIFICATION_CORRECTION'?(gate.approvedReconciliationReceiptSha256s??[]):[gate.liveReceiptSha256,...(gate.approvedRevalidationReceiptSha256s??[])]).includes(p.revalidationReceiptSha256)||receipt.issuedBy!=='Codex'||receipt.authorised!==true||receipt.binding.sourceSha256!==p.sourceSha256||receipt.binding.buildSha256!==p.buildSha256)throw new Error('third_revalidation_authority');
  const request=readFileSync(file(root,old.relayReport.responsePath.replace(/--response\.bin$/,'--request.bin')));
  if(request.length!==old.requestBytes||sha(request)!==old.requestSha256)throw new Error('third_revalidation_request');
  raw.set(t.relayReport.transportPath,t);
 }
 const read=(id:string):Unit=>{
  const commit=units.get(id);if(!commit)throw new Error('third_missing_unit:'+id);
  const path=file(root,String(commit.unitManifestPath)),bytes=readFileSync(path);
  if(bytes.length>16777216||sha(bytes)!==commit.responseSha256)throw new Error('third_unit_digest');
  const u=JSON.parse(bytes.toString('utf8'));if(u.logicalId!==id||u.namespace!==namespace||u.observedAt!==commit.observedAt||u.status!==commit.outcome||u.pages.length!==commit.pageCount||!['SUCCESS','VERIFIED_EMPTY'].includes(u.status))throw new Error('third_unit_commit');
  if(!u.pages.length||u.observedAt!==u.pages[u.pages.length-1].observedAt||!Number.isFinite(Date.parse(u.observedAt))||u.status!==(u.pages.every((p:Obj)=>p.outcome==='VERIFIED_EMPTY')?'VERIFIED_EMPTY':'SUCCESS'))throw new Error('third_unit_time_or_outcome');
  const rows:string[][]=[];let fields:string[]|undefined,total=0;
  for(let i=0;i<u.pages.length;i++){
   const t=u.pages[i],rel=t.relayReport.transportPath;
   if(namespace==='public'){
    const proof=t.relayReport,hash=String(proof.liveReceiptSha256??'');
    if(proof.sourceKind!=='PUBLIC_PROVIDER'||proof.providerHost!=='public-api.baostock.com'||proof.providerPort!==10030||!/^[a-f0-9]{64}$/.test(hash)||![gate!.liveReceiptSha256,...(gate!.approvedReceiptSha256s??[])].includes(hash)||!Array.isArray(proof.resolvedAddresses)||!proof.resolvedAddresses.includes(proof.connectedAddress))throw new Error('third_public_provenance');
    const capability=readFileSync(file(join(root,'../runtime/capabilities'),hash+'.json'));if(sha(capability)!==hash)throw new Error('third_public_capability_digest');const receipt=JSON.parse(capability.toString());if(receipt.issuedBy!=='Codex'||receipt.authorised!==true||receipt.binding.jobId!=='phase31c-acquisition-c0-20261108'||receipt.binding.host!=='public-api.baostock.com'||receipt.binding.port!==10030)throw new Error('third_public_capability_identity');
   }
   if(t.page!==i+1||t.logicalId!==id||t.namespace!==namespace||encode(raw.get(rel))!==encode(t)||readFileSync(file(root,rel),'utf8').trim()!==encode(t))throw new Error('third_page_commit');
   const p=file(root,t.relayReport.responsePath),st=lstatSync(p);total+=st.size;
   if(st.size!==t.responseBytes||st.size>8388608||total>33554432)throw new Error('third_logical_limit');
   const captured=readFileSync(p);if(sha(captured)!==t.responseSha256)throw new Error('third_raw_digest');
   const requestPath=t.relayReport.requestPath??String(t.relayReport.responsePath).replace(/--response\.bin$/,'--request.bin'),request=readFileSync(file(root,requestPath));
   if(request.length!==t.requestBytes||sha(request)!==t.requestSha256)throw new Error('third_request_digest');
   const proof=requestProof(request,id,i+1);
   const decoded=thirdFrame(captured,gate?.purpose==='FULL_POOL_DIAGNOSTIC_V1_4'&&gate.contractSha256==='f0a6b53028c2625f0e139378f97e012c9eb9957a1dfba4b9a52de63fd1d0ed9c'?{profile:'FULL_POOL_DIAGNOSTIC_V1_4',expectedRawSha256:String(t.responseSha256)}:undefined);if(decoded.method!==proof.method||decoded.perPage!==proof.perPage||!['SUCCESS','VERIFIED_EMPTY'].includes(decoded.status)||((i===u.pages.length-1)!==(decoded.rows.length<proof.perPage)))throw new Error('third_raw_terminal_or_method');if(t.relayReport.checksumAssurance&&decoded.checksumAssurance!==t.relayReport.checksumAssurance)throw new Error('third_assurance_mismatch');if(decoded.status!==t.outcome||decoded.method!==t.method||decoded.page!==i+1)throw new Error('third_raw_identity');
   if(fields&&encode(fields)!==encode(decoded.fields))throw new Error('third_schema_drift');fields=decoded.fields;rows.push(...decoded.rows);
  }
  if(!u.pages.length||u.pages[u.pages.length-1].relayReport.terminal!==true)throw new Error('third_incomplete_pages');
  for(const page of u.pages){const binding=page.relayReport.revalidation;if(binding&&(binding.sdkRows!==rows.length||binding.sdkRowSha256!==sha(Buffer.from(rows.map(r=>encode(r)+'\n').join('')))))throw new Error('third_revalidation_sdk_rows');}
  return {id,time:u.observedAt,path:"/work/phase31c/evidence/"+commit.unitManifestPath,hash:sha(bytes),fields:fields??[],rows,status:u.status};
 };
 return Object.assign(read,{ids:[...units.keys()]});
}
const field=(u:Unit,r:string[],name:string)=>r[u.fields.indexOf(name)];
function date(v:string|undefined):string|null {if(!v||!/^\d{4}-\d{2}-\d{2}$/.test(v))return null;const d=new Date(v+'T00:00:00Z');return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===v?v:null;}
function numeric(v:string|undefined):number|null {if(v===undefined||v.trim()==='')return null;const n=Number(v);return Number.isFinite(n)?n:null;}
export function bars(u:Unit,code:string,adjust:string):Map<string,Obj> {
 const out=new Map<string,Obj>();let last='';
 for(const r of u.rows){const d=date(field(u,r,'date'));if(!d||d<='2005-10-31'||d>'2026-10-28'||d<=last||field(u,r,'code')!==code||field(u,r,'adjustflag')!==adjust)throw new Error('third_bar_identity');last=d;
  const v:Obj={date:d};for(const k of ['open','high','low','close','volume']){const n=numeric(field(u,r,k));if((n===null&&k!=='volume')||(n!==null&&(k==='volume'?n<0:n<=0))||(n===null&&field(u,r,k)!==''))throw new Error('third_bar_value');v[k]=n;}
  if(v.low>Math.min(v.open,v.close)||v.high<Math.max(v.open,v.close)||v.low>v.high)throw new Error('third_bar_ohlc');
  v.isST=field(u,r,'isST');v.tradestatus=field(u,r,'tradestatus');if(!['0','1',''].includes(v.isST)||!['0','1',''].includes(v.tradestatus))throw new Error('third_bar_flags');out.set(d,v);
 }return out;
}
function row(axis:string,symbol:string|null,session:string|null,adjust:string,source:Unit|null,calendarTime:string,payload:Obj|null,reason:string|null,key:string|null=null,effective?:string,kind?:string):Obj {
 const valueKind=kind??(reason===null?'OBSERVED':'UNKNOWN');
 return {schemaVersion:'fams.elg-risk-frontier.er0.v1',strategyId:'equity_leader_grid_backtest_v1',unitId:digest({axis,symbol,sessionDate:session,adjustType:adjust,actionKey:key}),axis,symbol,sessionDate:session,adjustType:adjust,
  observationTime:source?.time??calendarTime,effectiveTime:effective??session+'T00:00:00+08:00',valueKind,grade:reason===null?'C':'U',evidenceProfile:'DEVELOPMENT_REPLAY',exposureStatus:'EXPOSED',sourcePath:source?.path??'',sourceSha256:source?.hash??'',parserVersion:'phase31.data.v1',unknownReason:reason,payload};
}
function actions(symbol:string,year:number,u:Unit):Obj[] {
 const prefix=symbol+'|'+year+'|',records=new Map<string,{r:string[];value:Obj}>();
 for(let index=0;index<u.rows.length;index++){
  const r=u.rows[index]!,f=(name:string)=>field(u,r,name),announcement=date(f('dividPlanDate')),record=date(f('dividRegDate')),ex=date(f('dividOperateDate')),pay=date(f('dividPayDate')),listing=date(f('dividStockMarketDate'));
  const n=(name:string)=>{const v=numeric(f(name));return v!==null&&v>=0?v:null;};
  const cash=n('dividCashPsBeforeTax'),stock=n('dividStocksPs'),reserve=n('dividReserveToStockPs'),share=stock===null||reserve===null?null:stock+reserve;
  const key=prefix+(record!==null&&ex!==null?digest({symbol,reportYear:year,recordDate:record,exDate:ex}):'UNRESOLVED_ROW:'+index);
  const missing=[announcement===null?'announcementDate':null,record===null?'recordDate':null,ex===null?'exDate':null,cash===null?'cashPerShareBeforeTax':null,share===null?'shareRatio':null].filter((x):x is string=>x!==null).sort();
  let reason:string|null=null;let payload:Obj|null=null;
  if(missing.length)reason='company_action_required_fields_missing:'+missing.join(',');
  else if(cash===0&&share===0)reason='company_action_zero_event';
  else if(cash!>0&&pay===null)reason='company_action_required_fields_missing:payDate';
  else if(share!>0&&listing===null)reason='company_action_required_fields_missing:stockMarketDate';
  else if(!(announcement!<=record!&&record!<ex!)||(pay!==null&&pay<ex!)||(listing!==null&&listing<ex!))reason='company_action_date_order_invalid';
  else if(cash!>0&&share!>0&&pay!==listing)reason='company_action_multi_leg_timing_not_representable';
  else payload={actionId:digest({symbol,reportYear:year,recordDate:record,exDate:ex}),actionType:cash!>0&&share!>0?'MIXED':share!>0?'STOCK_DIVIDEND':'CASH_DIVIDEND',announcementDate:announcement,recordDate:record,exDate:ex,payDate:pay,cashPerShare:cash,shareRatio:share};
  const value=row('company_actions',symbol,ex,'none',u,u.time,payload,reason,key,(ex??year+'-12-31')+'T00:00:00+08:00');value.__key=key;
  const known=records.get(key);if(known&&encode(known.r)!==encode(r))throw new Error('third_action_conflict');records.set(key,{r,value});
 }
 if(!records.size){const key=prefix+'VERIFIED_EMPTY_OR_UNRESOLVED';return [{...row('company_actions',symbol,null,'none',u,u.time,null,'company_action_verified_empty_or_unresolved',key,year+'-12-31T00:00:00+08:00'),__key:key}];}
 return [...records.values()].map(x=>x.value);
}
export function* expectedRows(root:string,planPath:string,supportRoot?:string):Generator<Obj> {
 const plan=JSON.parse(readFileSync(planPath,'utf8'));
 const universeFile=supportRoot?join(supportRoot,String(plan.universe.path).replace(/^\/repo\//,'')):plan.universe.path;
 const universeBytes=readFileSync(universeFile),universe=JSON.parse(universeBytes.toString('utf8'));
 const symbols=universe.symbols.map((x:Obj)=>String(x.symbol)).sort();
 if(symbols.length!==100||new Set(symbols).size!==100||new Set(universe.symbols.map((x:Obj)=>x.groupId)).size!==13||sha(universeBytes)!==plan.universe.sha256||encode(symbols)!==encode(plan.symbols))throw new Error('third_frozen_pool');
 const ids=new Set<string>(['m0-calendar','p0-000300']);
 for(const symbol of symbols){for(const prefix of ['basic','raw','qfq','factor'])ids.add(prefix+'-'+symbol);for(let year=2005;year<=2026;year++)ids.add('div-'+symbol+'-'+year);}
 if(encode([...ids].sort())!==encode(Object.keys(plan.units).sort())||plan.logicalP!==2601||plan.calendarUnits!==1)throw new Error('third_P_exact_set');
 const get=readCatalog(root,plan.namespace);if(encode(get.ids.sort())!==encode([...ids].sort()))throw new Error('third_completed_P_exact_set');for(const id of ids)get(id); // All declared physical units must be complete, factor included.
 const cal=get('m0-calendar'),sessions:string[]=[];
 for(const r of cal.rows){const d=date(field(cal,r,'calendar_date'));if(!d||d<'2005-11-01'||d>'2026-10-28')throw new Error('third_calendar_date');if(field(cal,r,'is_trading_day')==='1')sessions.push(d);}
 if(!sessions.length||sessions.some((d,i)=>i>0&&d<=sessions[i-1]!))throw new Error('third_calendar_order');
 const months=new Set(sessions.map(d=>d.slice(0,7)).filter(m=>m>='2006-11'&&m<='2026-10'));
 if(plan.namespace==='public'&&months.size!==240)throw new Error('third_calendar_240_months');
 const universeSource:Unit={id:'universe',time:cal.time,path:plan.universe.path,hash:sha(universeBytes),fields:[],rows:[],status:'SUCCESS'};
 for(const axis of AXES){
  if(axis==='trading_calendar'){for(const [i,d]of sessions.entries())yield row(axis,null,d,'none',cal,cal.time,{date:d,isOpen:true,sessionIndex:i+1},null);continue;}
  if(axis==='benchmark_b0'||axis==='benchmark_b1'){for(const d of sessions)yield row(axis,null,d,'none',null,cal.time,null,axis==='benchmark_b0'?'official_b0_ohlc_authority_missing':'target_specific_official_b1_identity_missing');continue;}
  if(axis==='benchmark_p0_diagnostic'){const u=get('p0-000300'),values=bars(u,'sh.000300','3');for(const d of sessions){const v=values.get(d);yield row(axis,null,d,'none',u,cal.time,v?{date:d,open:v.open,high:v.high,low:v.low,close:v.close}:null,v?null:'bar_row_absent_for_session');}continue;}
  for(const symbol of symbols){
   if(axis==='company_actions'){
    const values:Obj[]=[];for(let year=2005;year<=2026;year++)values.push(...actions(symbol,year,get('div-'+symbol+'-'+year)));
    values.sort((a,b)=>{const d=a.sessionDate??'',e=b.sessionDate??'';return d<e?-1:d>e?1:a.__key<b.__key?-1:a.__key>b.__key?1:0;});
    for(const value of values){delete value.__key;yield value;}continue;
   }
   let u:Unit|null=null,values:Map<string,Obj>|undefined,listing:Obj|undefined;
   const code=(symbol[0]==='6'?'sh.':'sz.')+symbol;
   if(['qfq_daily_bars','raw_daily_bars','st_risk_warning','suspension_resume'].includes(axis)){const qfq=axis==='qfq_daily_bars';u=get((qfq?'qfq-':'raw-')+symbol);values=bars(u,code,qfq?'2':'3');}
   if(axis==='listing_status'){u=get('basic-'+symbol);const r=u.rows[0];if(r&&field(u,r,'code')!==code)throw new Error('third_listing_code');listing={ipo:r?date(field(u,r,'ipoDate')):null,out:r?date(field(u,r,'outDate')):null};}
   for(const d of sessions){
    if(axis==='pit_membership'||axis==='industry_classification'){yield row(axis,symbol,d,'none',universeSource,cal.time,null,axis==='pit_membership'?'historical_pit_leader_membership_authority_missing':'historical_industry_classification_authority_missing');continue;}
    if(values){const v=values.get(d),adjust=axis==='qfq_daily_bars'?'qfq':axis==='raw_daily_bars'?'raw':'none';let payload:Obj|null=null;
     if(v)payload=axis==='st_risk_warning'?{isSt:v.isST==='1',label:v.isST==='1'?'ST':'NORMAL'}:axis==='suspension_resume'?{status:v.tradestatus==='1'?'TRADABLE':'SUSPENDED',allowedActions:v.tradestatus==='1'?['buy','sell']:[]}:{date:d,open:v.open,high:v.high,low:v.low,close:v.close,volume:v.volume};
     const missing=!v?'bar_row_absent_for_session':axis==='st_risk_warning'&&v.isST===''?'provider_isST_missing':axis==='suspension_resume'&&v.tradestatus===''?'provider_tradestatus_missing':['raw_daily_bars','qfq_daily_bars'].includes(axis)&&v.volume===null?'provider_volume_missing':null;
     yield row(axis,symbol,d,adjust,u,cal.time,missing===null?payload:null,missing);continue;
    }
    if(listing){if(listing.ipo===null)yield row(axis,symbol,d,'none',u,cal.time,null,'listing_date_authority_missing');else{const gone=listing.out!==null&&d>listing.out;yield row(axis,symbol,d,'none',u,cal.time,{status:d>=listing.ipo&&!gone?'LISTED':gone?'DELISTED':'NOT_YET_LISTED',listingDate:listing.ipo,delistingDate:listing.out},null,null,undefined,'DERIVED');}continue;}
    yield row(axis,symbol,d,'none',null,cal.time,null,'dated_rule_authority_missing');
   }
  }
 }
}
