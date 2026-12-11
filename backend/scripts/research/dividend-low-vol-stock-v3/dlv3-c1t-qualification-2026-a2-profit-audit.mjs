// C1-T A2: admit precisely four sealed BaoStock profit responses. No strategy or DB imports.
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { constants, closeSync, fstatSync, lstatSync, openSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const base = 'docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3';
const folder = base + '/productization-2026-10-26/';
const draft = folder + '162_C1T_2026_E11_PROFIT_TRACE_DRAFT.json';
const original = folder + '161_C1T_2026_PRIORITY_EVIDENCE.json';
const activation = folder + '164B_C1T_2026_A2_PROFIT_ACTIVATION.json';
const contract = folder + '135_C1T_2026_QUALIFICATION_CONTRACT_V1.md';
const sandbox = 'scripts/research-sandbox.sh';
const self = 'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-c1t-qualification-2026-a2-profit-audit.mjs';
const normalizer = 'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-203-normalize-l1.ts';
const draftPin = 'e1f76c9c95d6229b7cd51718566f1cb0fe9c3cdc44d5d5e87717f2e25a98794f';
const D = '2025-12-31', PERIOD = '2024Q4', STAT = '2024-12-31';
const syms = ['000100', '002460', '600460', '601238'];
const bronze = 'backend/data/gpt-audit/dividend-low-vol-stock-v3/l1-runs/P3-L2R2-CODEX-20261020T144952Z/bronze/fundamentals';
const sha = b => createHash('sha256').update(b).digest('hex');
const json = b => JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(b));
const same = (a,b) => JSON.stringify(a) === JSON.stringify(b);
const h64 = /^[a-f0-9]{64}$/u;
const validDay = d => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/u.test(d) &&
  Number.isFinite(Date.parse(d)) && new Date(d).toISOString().slice(0,10) === d;
function check(b, m) { if (!b) throw new Error(m); }

function control(root, pin) {
  const read = p => readFileSync(resolve(root,p));
  const receipt = read(activation), d = read(draft);
  check(h64.test(pin) && sha(receipt) === pin && sha(d) === draftPin, 'ADMISSION_HASH');
  const r = json(receipt), m = json(d), before = read(original);
  check(r.owner === 'Codex' && r.mode === 'EXACT_FOUR_PROFIT_PAYLOADS_ONLY' && r.draftSha256 === draftPin &&
    r.decisionAt === D && m.decisionAt === D && r.priorityEvidenceSha256 === m.priorityEvidenceSha256 &&
    sha(before) === m.priorityEvidenceSha256 &&
    sha(readFileSync(fileURLToPath(import.meta.url))) === r.sourceSha256 &&
    sha(readFileSync(process.execPath)) === r.nodeSha256 && sha(read(sandbox)) === r.sandboxSha256 &&
    sha(read(normalizer)) === r.normalizerSha256 && sha(read(contract)) === r.contractSha256, 'FROZEN_INPUT');
  const sections = read(base+'/CURRENT_STAGE_CHECKPOINT.md').toString().split(/^c1tQualification2026:\r?$/mu);
  check(sections.length===2,'CHECKPOINT_SECTION');
  const cp = sections[1].split(/\r?\n/u).slice(1).filter((_,i,a)=>i<a.findIndex(x=>/^\S/u.test(x)));
  for (const line of ['a2ProfitState: SCOPED_AUTHORIZED','a2ProfitActivationSha256: '+pin,
    'a2ProfitJobId: '+r.jobId,'priorityEvidenceSupplementAuthorized: false',
    'actualValueOpenAllowed: false','executionEntryAllowed: false','realNetworkAllowed: false',
    'productionAndTradingAllowed: false','firstDecisionRealValueOpenAllowed: false']) {
    check(cp.filter(x=>x==='  '+line).length===1, 'CHECKPOINT_SCOPE');
  }
  check(same(m.files.map(f=>f.symbol),syms) && m.files.every(f=>{
    const p = bronze+'/'+f.symbol+'/2024/';
    return f.payloadPath === p+'payload.json' && f.metadataPath === p+'metadata.json' &&
      f.reportPeriod === PERIOD && f.provider==='baostock' && f.endpoint==='query_profit_data' &&
      h64.test(f.expectedPayloadSha256) && h64.test(f.metadataSha256) &&
      Number.isSafeInteger(f.bytes) && f.bytes>0 && f.bytes<4096;
  }), 'EXACT_SOURCE_SET');
  const rows = json(before).results.filter(x=>x.field==='E11');
  check(same(rows.map(x=>x.symbol),syms) && rows.every(x=>x.reportPeriod===PERIOD), 'A1_EVIDENCE');
  return {r,m, rows};
}

const decimal = x => (typeof x==='string' || typeof x==='number') &&
  /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?$/u.test(String(x)) && Number.isFinite(Number(x));
function trace(buffer,f,a1) {
  check(buffer.length===f.bytes && sha(buffer)===f.expectedPayloadSha256, 'PAYLOAD_HASH');
  const envelope=json(buffer);
  const fields=['code','statDate','pubDate','netProfit','totalShare'];
  check(Array.isArray(envelope.rows) && Array.isArray(envelope.fields) &&
    fields.every(k=>envelope.fields.includes(k)), 'PROVIDER_SCHEMA');
  const code = (/^[036]/u.test(f.symbol)&&f.symbol.startsWith('6')?'sh.':'sz.')+f.symbol;
  check(envelope.rows.every(r=>r.code===code && validDay(r.statDate) && validDay(r.pubDate)), 'PROVIDER_ROW_IDENTITY');
  const period=envelope.rows.filter(r=>r.statDate===STAT && r.pubDate<=D);
  const usable=period.filter(r=>decimal(r.netProfit)&&decimal(r.totalShare));
  const selected=usable.slice().sort((a,b)=>a.pubDate.localeCompare(b.pubDate)).at(-1);
  const count=selected ? usable.filter(r=>r.pubDate===selected.pubDate).length : 0;
  const prior=a1.selectedNormalizedRevision;
  const polarity=selected ? Number(selected.netProfit)<0?'NEGATIVE':Number(selected.netProfit)===0?'ZERO':'POSITIVE' : null;
  const visible=!!selected && selected.pubDate<D;
  const identityMatch=!!prior && !!selected && selected.statDate===prior.statDate &&
    selected.pubDate===prior.pubDate && selected.pubDate===prior.availableAt && a1.reportPeriod===PERIOD;
  const unitFlagsMatch=!!prior && prior.policyUnits.netProfit==='CNY' && prior.policyUnits.totalShare==='SHARES' &&
    prior.normalizedPresenceFlags.includes('netProfit') && prior.normalizedPresenceFlags.includes('totalShare');
  const signMatch=!!prior && polarity===prior.netProfitSign;
  return {symbol:f.symbol, reportPeriod:PERIOD, sourceSha256:f.expectedPayloadSha256,
    sourceStatDate:selected?.statDate??null, sourcePubDate:selected?.pubDate??null,
    availableAtUnderFrozenMapping:selected?.pubDate??null, latestRevisionCountAtThisDate:count,
    usableProviderRowsForPeriod:usable.length, strictlyBeforeDecision:visible,
    mappedUnits:{netProfit:'CNY',totalShare:'SHARES'}, bothFieldsNumeric:!!selected,
    providerProfitSign:polarity, normalizedProfitSign:prior?.netProfitSign??null,
    identityMatch, unitFlagsMatch, signMatch,
    conclusion:visible&&count===1&&identityMatch&&unitFlagsMatch&&signMatch ?
      'PROVIDER_SIGN_AND_VERSION_REPRODUCED' : 'PROVIDER_TRACE_NOT_REPRODUCED',
    issuerFilingVerified:false, magnitudeComparedToNormalized:false};
}

async function inside(pin) {
  check(process.env.FAMS_RESEARCH_SANDBOX==='offline-v1' && process.cwd()==='/repo/backend' &&
    process.env.DATABASE_URL==='file:/work/research.db' && !process.env.NODE_PATH, 'ISOLATION');
  const {r,m,rows}=control('/repo',pin);
  writeFileSync('/work/a2-activation-consumed',pin+'\n',{flag:'wx',mode:0o600});
  console.log('READY '+pin);
  const cap=m.files.reduce((s,f)=>s+f.bytes,0), input=[];
  let length=0;
  for await (const b of process.stdin) { length+=b.length; check(length<=cap,'INPUT_OVERFLOW'); input.push(b); }
  check(length===cap,'INPUT_TRUNCATED');
  const bytes=Buffer.concat(input,length);
  let offset=0;
  const findings=m.files.map((f,i)=>{const b=bytes.subarray(offset,offset+f.bytes); offset+=f.bytes; return trace(b,f,rows[i]);});
  writeFileSync('/work/a2-profit-evidence.json',JSON.stringify({
    activationSha256:pin, draftSha256:draftPin, jobId:r.jobId, decisionAt:D,
    rawProfitPayloadsVerified:findings.length, findings,
    zero:{networkRequests:0,selectionRuns:0,openingRuns:0,annualSlotsConsumed:0,industryPayloadOpens:0,issuerPayloadOpens:0,production:false},
  },null,2)+'\n',{flag:'wx',mode:0o600});
  console.log('COMPLETE 4');
}

async function host(pin) {
  const root=realpathSync('.');
  const {r,m}=control(root,pin);
  const files=m.files.map(f=>{
    const p=resolve(root,f.payloadPath), mp=resolve(root,f.metadataPath);
    check(realpathSync(p)===p && realpathSync(mp)===mp&&lstatSync(p).isFile()&&lstatSync(p).size===f.bytes,'SOURCE_PATH');
    const b=readFileSync(mp), meta=json(b);
    check(sha(b)===f.metadataSha256&&meta.endpoint===f.endpoint&&meta.provider===f.provider &&
      meta.payloadSha256===f.expectedPayloadSha256,'PROVIDER_METADATA');
    return p;
  });
  const env={PATH:'/usr/sbin:/usr/bin:/sbin:/bin',HOME:process.env.HOME,XDG_RUNTIME_DIR:process.env.XDG_RUNTIME_DIR,
    LANG:'C.UTF-8',FAMS_RESEARCH_TIMEOUT_SECONDS:'120'};
  const child=spawn('/bin/bash',[resolve(root,sandbox),r.jobId,'--','/usr/bin/node','/repo/'+self,'inside',pin],
    {env,stdio:['pipe','pipe','inherit']});
  child.stdin.on('error',()=>{});
  const exit=once(child,'close');
  let out='';
  const ack='READY '+pin+'\n';
  try {
    await new Promise((ok,bad)=>{
      child.stdout.setEncoding('utf8').on('data',s=>{
        out+=s;
        if(out.length>256||(!ack.startsWith(out)&&!out.startsWith(ack))) bad(new Error('HANDSHAKE'));
        if(out===ack) ok();
      });
      child.on('close',()=>bad(new Error('NO_READY')));
      child.on('error',bad);
    });
    control(root,pin);
    const consumed=env.HOME+'/.local/share/fams-research/jobs/'+r.jobId+'/a2-activation-consumed';
    check(lstatSync(consumed).isFile()&&readFileSync(consumed,'utf8')===pin+'\n','NO_CONSUMPTION_RECEIPT');
    for(const [i,p] of files.entries()){
      const fd=openSync(p,constants.O_RDONLY|constants.O_NOFOLLOW);
      try {
        const st=fstatSync(fd);check(st.isFile()&&st.size===m.files[i].bytes,'SOURCE_SIZE');
        child.stdin.write(readFileSync(fd));
      } finally {closeSync(fd);}
    }
    child.stdin.end();
    const [rc]=await exit;
    check(rc===0&&out===ack+'COMPLETE 4\n','AUDIT_EXIT');
    process.stdout.write(out);
  } catch (e) { child.stdin.destroy(); await exit; throw e; }
}

function fixture() {
  const fields=['code','statDate','pubDate','netProfit','totalShare'];
  const row={code:'sz.000100',statDate:STAT,pubDate:'2025-04-29',netProfit:'-4.0',totalShare:'10'};
  const prior={reportPeriod:PERIOD,selectedNormalizedRevision:{statDate:STAT,pubDate:row.pubDate,
    availableAt:row.pubDate,netProfitSign:'NEGATIVE',policyUnits:{netProfit:'CNY',totalShare:'SHARES'},
    normalizedPresenceFlags:['netProfit','totalShare']}};
  const input=rows=>Buffer.from(JSON.stringify({fields,rows}));
  const pin=b=>({bytes:b.length,expectedPayloadSha256:sha(b),symbol:'000100'});
  const b=input([row,{...row,pubDate:'2026-01-01',netProfit:'5'}]);
  check(trace(b,pin(b),prior).conclusion==='PROVIDER_SIGN_AND_VERSION_REPRODUCED','PIT_FIXTURE');
  const flip=input([{...row,netProfit:'4'}]), tie=input([row,row]);
  check(trace(flip,pin(flip),prior).conclusion==='PROVIDER_TRACE_NOT_REPRODUCED' &&
    trace(tie,pin(tie),prior).latestRevisionCountAtThisDate===2 &&
    trace(tie,pin(tie),prior).conclusion==='PROVIDER_TRACE_NOT_REPRODUCED','NEGATIVE_FIXTURE');
  let refused=false;
  try {trace(flip,pin(b),prior);} catch(e){refused=e.message==='PAYLOAD_HASH';}
  check(refused,'HASH_FIXTURE');
  console.log('PASS: PIT visibility, negative sign, sign drift, duplicate revision, hash drift');
}

try {
  const [mode,pin]=process.argv.slice(2);
  if(mode==='fixture') fixture();
  else if(mode==='inside') await inside(pin);
  else if(mode==='host') await host(pin);
  else throw new Error('MODE');
} catch(e) {
  console.error('A2_FAILURE '+(/^[A-Z_]+$/u.test(e?.message??'')?e.message:'BOUNDARY_OR_SCHEMA'));
  process.exitCode=2;
}
