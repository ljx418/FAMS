/** Offline historical ticker probe; diagnostic union only, never a release promotion. */
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { decode, sha } from './sina_normalize.mjs';

function wrapper(raw, batch) {
  const expected = batch === 'S001' ? 'KLC_KL_QQQQ' : 'KLC_K2_QQQQ';
  const match = /^\s*var\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*=/.exec(raw.toString('ascii'));
  if (!match || match[1] !== expected) throw Error('REQUESTED_TICKER_WRAPPER_MISMATCH');
}
function verify(entry, raw) {
  if (entry.bytes !== raw.length || sha(raw) !== entry.sha256) throw Error('RAW_IDENTITY');
}
function gaps(rows) {
  return rows.slice(1).flatMap((r,i) => {
    const days = (Date.parse(r.date)-Date.parse(rows[i].date))/86400000;
    return days > 7 ? [{ from: rows[i].date, to: r.date, calendarDays: days }] : [];
  });
}
const controls = [];
wrapper(Buffer.from('var KLC_KL_QQQQ="A";'), 'S001');controls.push('exact_requested_ticker');
assert.throws(() => wrapper(Buffer.from('var KLC_KL_QQQ="A";'), 'S001'), /TICKER/);controls.push('wrong_ticker_rejected');
assert.throws(() => wrapper(Buffer.from('[]'), 'S002'), /TICKER/);controls.push('unknown_wrapper_rejected');
assert.throws(() => verify({ bytes: 1, sha256: '0'.repeat(64) }, Buffer.from('a')), /RAW_IDENTITY/);controls.push('bad_hash_rejected');
const manifestRaw=fs.readFileSync('/work/input/development/manifest.json');
if (sha(manifestRaw)!=='0e5cea92bee86c5dbedf8eb6ced81bb77fe5c77f71e30c887bb8b12c44e91d11') throw Error('ACCEPTED_BASELINE_MANIFEST');
const manifest=JSON.parse(manifestRaw),oldRaw=fs.readFileSync('/work/input/development/QQQ.daily.json');
verify(manifest.symbols.QQQ,oldRaw);
const baseline=JSON.parse(oldRaw),byDate=new Map(baseline.map(r=>[r.date,r]));
const out={ controls, baselineDevelopmentCount:baseline.length, baselineLongGaps:gaps(baseline),
  nominalExecutionQualified:false, QQQ1Accepted:false, QQQ2Activated:false, documents:{} };
for (const batch of ['S001','S002']) {
  const folder='/work/input/'+batch;
  if (!fs.existsSync(folder+'/capture.json')) {out.documents[batch]={status:'NOT_TESTED'};continue;}
  const entry=JSON.parse(fs.readFileSync(folder+'/capture.json'));
  const raw=fs.existsSync(folder+'/response.raw')?fs.readFileSync(folder+'/response.raw'):Buffer.alloc(0);
  verify(entry,raw);
  const result={...entry,nominalExecutionQualified:false};
  if (entry.httpStatus!==200 || entry.state!=='raw_bytes_captured_unqualified') {result.status='TRANSPORT_NOT_ACCEPTED';out.documents[batch]=result;continue;}
  try {
    wrapper(raw,batch);const rows=decode(raw,entry.sha256);
    const dev=rows.filter(r=>r.date>='1999-01-01'&&r.date<='2015-12-31');
    const sealed={validation:rows.filter(r=>r.date>='2016-01-01'&&r.date<='2025-12-31'),recent:rows.filter(r=>r.date>='2026-01-01'&&r.date<='2026-11-11'),outside:rows.filter(r=>r.date<'1999-01-01'||r.date>'2026-11-11')};
    fs.mkdirSync('/work/sealed',{recursive:true});
    for (const [name,part] of Object.entries(sealed)) fs.writeFileSync('/work/sealed/'+batch+'.'+name+'.json',JSON.stringify(part)+'\n',{flag:'wx'});
    const added=dev.filter(r=>!byDate.has(r.date)),overlap=dev.filter(r=>byDate.has(r.date));
    const conflicts=overlap.filter(r=>['open','high','low','close','volume'].some(k=>r[k]!==byDate.get(r.date)[k]));
    const union=[...baseline,...added].sort((a,b)=>a.date.localeCompare(b.date));
    fs.writeFileSync('/work/'+batch+'.development.json',JSON.stringify(dev)+'\n',{flag:'wx'});
    result.status='DECODED_DIAGNOSTIC_ONLY';result.providerCount=rows.length;
    result.providerCoverage={start:rows[0].date,end:rows.at(-1).date};
    result.development={count:dev.length,start:dev[0]?.date??null,end:dev.at(-1)?.date??null};
    result.aliasIdentity='HISTORICAL_ISSUER_ALIAS_KNOWN_PROVIDER_SERIES_NOT_INDEPENDENTLY_ANCHORED';
    result.overlapDates=overlap.length;result.conflictingDates=conflicts.length;result.conflictDateSample=conflicts.slice(0,10).map(r=>r.date);
    result.newDates=added.length;result.proposedUnionCount=union.length;result.proposedUnionLongGaps=gaps(union);
    result.mergeAccepted=false;result.sameUpstreamIndependentAnchor=false;
  } catch(e) { result.status='SINA_PAYLOAD_NOT_QUALIFIED';result.reason=e.message; }
  out.documents[batch]=result;
}
fs.writeFileSync('/work/sina-ticker-readback.json',JSON.stringify(out,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify(out));
