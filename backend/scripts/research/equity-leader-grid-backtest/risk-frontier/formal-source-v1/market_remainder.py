#!/usr/bin/env python3
"""427 bounded data continuation; immutable accepted engine and known diagnostic profile."""
import hashlib,json,os,re,sys
from pathlib import Path
REPO=Path(__file__).resolve().parents[6]
# AUTHORITY_BEGIN: pure stdlib, embedded verbatim in the host preflight.
DOC=Path('docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux')
PINNED={'backend/scripts/research/equity-leader-grid-backtest/risk-frontier/elg-d1-acquisition-wire.py': (17250, '4d405b0562d829ac7b4a61573699dca0fc613fa7a63c4ff1d1a8f0a778875630'), 'backend/scripts/research/equity-leader-grid-backtest/risk-frontier/formal-source-v1/bulk_universe.py': (17580, 'b0f84114a964ac1ae92d72643ef896be0c6514dc5ac53366749f5c3fcfd6a4e2'), 'backend/scripts/research/equity-leader-grid-backtest/risk-frontier/formal-source-v1/collector.py': (40787, 'd7bbbb6b71b09c24f32d284d8f28d08526606a37bb908960a23c04811bc09507'), 'backend/scripts/research/equity-leader-grid-backtest/risk-frontier/formal-source-v1/contracts.py': (44494, 'fed571ad022865409f8fb6d342ff070467545deacad5ee5e0e657008895ca509'), 'backend/scripts/research/equity-leader-grid-backtest/risk-frontier/formal-source-v1/market_slice.py': (18401, '91d10376a250c88ddb80120711553184b0eb91331b44554cfe4709eda3c209f1'), 'backend/scripts/research/equity-leader-grid-backtest/risk-frontier/formal-source-v1/universe.py': (40318, 'd6eda41ed5253ba832ef2ee7467a54ff49ec67ca1edceb13f21be0fb5683bc75'), 'scripts/research-formal-source-sandbox.sh': (8108, 'fb24e7deb03e46b1a2f3e67ecf3490f380411cfc4ec6203a45d72968992c7e56'), 'scripts/research-phase33-bulk-universe-sandbox.sh': (11134, 'b795ef29a25f5b3fcae8eabe0674840fc3d4e48970550cee1b3a1231d0a4cd15'), 'scripts/research-phase33-market-slice-sandbox.sh': (10436, 'ccbd8fdf79751790e7870c4ccc81c2968b9cb25ba5e61ddd1616da2c7677775a')}
OWN=('backend/scripts/research/equity-leader-grid-backtest/risk-frontier/formal-source-v1/market_remainder.py', 'scripts/research-phase33-market-remainder-sandbox.sh')
PLAN_NAME='426_PHASE_3_3_MARKET_REMAINDER_EXACT_PLAN.json'
PLAN_SHA='54b13f0fac1f76c80c4282774d8180b30a6eda4ce881296cdf896bf949daf0b4'
PLAN_CANON_SHA='dc35db88923963c3f49e066fd83225e0c9b72b5a020e7ad6a6c61e381224d50e'
GATE_NAME='PHASE33_MARKET_SLICE_LIVE_GATE.json'
def digest(raw):return hashlib.sha256(raw).hexdigest()
def canonical(o):return json.dumps(o,sort_keys=True,separators=(',',':'),ensure_ascii=False,allow_nan=False).encode()
def strict_json(raw):
 def pairs(items):
  d={}
  for k,v in items:
   if k in d:raise ValueError('duplicate JSON key')
   d[k]=v
  return d
 def bad(_):raise ValueError('nonstandard JSON number')
 return json.loads(raw,object_pairs_hook=pairs,parse_constant=bad)
def read_doc(name,expected):
 p=REPO/DOC/name
 if Path(name).is_absolute() or '..' in Path(name).parts or any(q.is_symlink() for q in [p,*p.parents]):raise ValueError('metadata path')
 raw=p.read_bytes()
 if len(raw)>1048576 or digest(raw)!=expected:raise ValueError('metadata physical hash')
 return strict_json(raw)
def fields():
 text=(REPO/DOC/'CURRENT_STAGE_CHECKPOINT.md').read_text();block=text.split('## 当前状态与唯一执行权威\n',1)[1].split('\n## ',1)[0];d={}
 for k,v in re.findall(r'^- ([A-Za-z][A-Za-z0-9]*): `([^`]+)`\s*$',block,re.M):
  if k in d:raise ValueError('duplicate authority field')
  d[k]=v
 return d
def check_sources():
 for rel,(size,sha) in PINNED.items():
  p=REPO/rel
  if any(q.is_symlink() for q in [p,*p.parents]):raise ValueError('source symlink')
  raw=p.read_bytes()
  if len(raw)!=size or digest(raw)!=sha:raise ValueError('accepted source drift')
def closure():return [{'path':q,'bytes':(REPO/q).stat().st_size,'sha256':digest((REPO/q).read_bytes())} for q in sorted(list(PINNED)+list(OWN))]
def validate_plan(p):
 if digest(canonical(p))!=PLAN_CANON_SHA:raise ValueError('exact market plan')
 return p
def current_plan():
 f=fields()
 if f.get('activeMarketSlicePlan')!=PLAN_NAME or f.get('activeMarketSlicePlanSha256')!=PLAN_SHA:raise ValueError('market plan authority')
 return validate_plan(read_doc(PLAN_NAME,PLAN_SHA)),PLAN_NAME,PLAN_SHA
def validate_gate(g,p):
 keys={'schemaVersion','batchId','owner','mode','jobId','planSha256','sourceClosure','sourceClosureSha256','engineeringReceiptSha256','nativeReceiptSha256','requestIds','limits','formalDataAccepted','performanceAuthorized','productionAuthorized'}
 expected={'schemaVersion':'elg.phase33.market-slice-live.v1','batchId':p['batchId'],'owner':'Codex','mode':'FIXED_MARKET_SLICE','jobId':p['liveJob'],'planSha256':PLAN_SHA}
 if not isinstance(g,dict) or set(g)!=keys or any(g[k]!=v for k,v in expected.items()):raise ValueError('market gate identity')
 if any(g[k] is not False for k in ('formalDataAccepted','performanceAuthorized','productionAuthorized')):raise ValueError('market gate capability')
 if any(not isinstance(g[k],str) or not re.fullmatch('[0-9a-f]{64}',g[k]) for k in ('engineeringReceiptSha256','nativeReceiptSha256')):raise ValueError('market gate receipt')
 if g['sourceClosure']!=closure() or g['sourceClosureSha256']!=digest(canonical(closure())):raise ValueError('market gate source')
 if g['requestIds']!=sorted(r['id'] for r in p['requests']) or canonical(g['limits'])!=canonical(p['limits']):raise ValueError('market gate budget')
 return g
def read_gate(p):
 actual,_,_=current_plan()
 if canonical(actual)!=canonical(p):raise ValueError('market plan changed')
 f=fields()
 if f.get('activeMarketSliceReceipt')!=GATE_NAME:raise ValueError('NO_MARKET_SLICE_GATE')
 return validate_gate(read_doc(GATE_NAME,f.get('activeMarketSliceReceiptSha256')),p)
# AUTHORITY_END
check_sources()
sys.path.insert(0,str(Path(__file__).parent))
import market_slice as parent
parent.PINNED=PINNED;parent.OWN=OWN
parent.PLAN_NAME=PLAN_NAME;parent.PLAN_SHA=PLAN_SHA;parent.PLAN_CANON_SHA=PLAN_CANON_SHA
parent.current_plan=current_plan;parent.closure=closure;parent.read_gate=read_gate;parent.validate_gate=validate_gate;parent.validate_plan=validate_plan
parent.bulk.current_plan=current_plan;parent.bulk.closure=closure;parent.bulk.read_gate=read_gate
original_decode=parent.u.decode_response
def explicit_profile(raw,profile='STRICT'):
 if profile=='STRICT' and raw[8:10]==b'96':
  result=original_decode(raw,'FULL_POOL_DIAGNOSTIC_V1_4')
  if result.checksum_assurance not in ('OPAQUE_PROVIDER_TRAILER_UNVERIFIED','IEEE_CRC32_VERIFIED'):raise parent.wire.WireError('unsupported96 assurance')
  return result
 return original_decode(raw,profile)
parent.u.decode_response=explicit_profile
original_fixture=parent.fixture_response
def fixture_response(r):
 raw=original_fixture(r)
 return raw[:-len(parent.wire.TERMINATOR)]+b'\n'+parent.wire.TERMINATOR if r['responseType']=='96' else raw
parent.fixture_response=fixture_response;parent.bulk.fixture_response=fixture_response

PRIOR_SHA={
 'SZ-000001-RAW.request':'dbd740b045f8034c4eea2710ddb83fc70cb3f777fbb51783b36108365635a7f5',
 'SZ-000001-RAW.envelope.json':'021964b8146d5381ac984cc1359d12100f2a29d1bc2f9da5d2f8981fa519aef1',
 'profile-candidate.json':'d9a28db8d9c17d535497217c90cb91a0e799f2794edc7744b23cd150b9b9a74c',
 'SZ-000001-RAW.response.partial':'90cb4f17b182700e1bca83f063342132476ceec2470e9db210d013baed1cf1b9',
}
def prior_rowset():
 root=Path('/work/prior')
 for name,sha in PRIOR_SHA.items():
  if (root/name).is_symlink() or digest((root/name).read_bytes())!=sha:raise ValueError('reuse physical hash')
 c=strict_json((root/'profile-candidate.json').read_bytes());raw=(root/'SZ-000001-RAW.response.partial').read_bytes()
 request=(root/'SZ-000001-RAW.request').read_bytes();e=strict_json((root/'SZ-000001-RAW.envelope.json').read_bytes())
 if digest(request)!=c['requestSha256'] or e['requestSha256']!=c['requestSha256'] or e['responseSha256']!=c['rawResponseSha256'] or e['requestId']!='SZ-000001-RAW' or e['completeCapture'] is not False or e['observation'] is not None or e['availableAt'] is not None:raise ValueError('reuse original provenance')
 f=original_decode(raw,'FULL_POOL_DIAGNOSTIC_V1_4');a=f.body.split(parent.SEP);fields=[v.strip(' ') for v in a[8].split(',')];rows=strict_json(a[6])['record']
 refs=[{'rawResponseSha256':digest(raw),'rowIndex':i,'valuesSha256':digest(canonical(row))} for i,row in enumerate(rows)]
 if fields!=c['fields'] or rows!=c['records'] or refs!=c['rowSourceRefs'] or c['checksumAssurance']!=f.checksum_assurance or f.checksum_assurance!='OPAQUE_PROVIDER_TRAILER_UNVERIFIED':raise ValueError('reuse rows differ from immutable raw')
 return c,e
def validate_logical_units(units,p):
 expected=[p['reusedRawUnit']['requestId']]+[r['id'] for r in p['requests'] if r['method'] not in ('login','logout')]
 ids=[u['requestId'] for u in units]
 if len(ids)!=20 or len(set(ids))!=20 or ids!=expected:raise ValueError('logical20 IDs/order/uniqueness')
original_coverage=parent.coverage
def coverage(s):
 ids=[e['requestId'] for e in s['envelopes']]
 if len(ids)!=len(set(ids)):raise ValueError('duplicate envelope id')
 p,_,_=current_plan();d=original_coverage(s)
 if len(d['units'])!=19:raise ValueError('network19 denominator')
 c,e=prior_rowset();fs=c['fields'];rows=c['records'];calendar=strict_json(Path('/work/calendar-window.json').read_bytes());expected=calendar['signalSessions']+[calendar['executionDate']];dates=[row[fs.index('date')] for row in rows]
 reused={'requestId':'SZ-000001-RAW','method':'query_history_k_data_plus','basis':'raw','state':'REUSED_UNQUALIFIED_SOURCE_ROWSET','rowCount':len(rows),'observedDates':dates,'missingCalendarDates':[x for x in expected if x not in dates],'extraDates':[x for x in dates if x not in expected],'missingOhlcv':{k:sum(row[fs.index(k)] in (None,'') for row in rows) for k in ['open','high','low','close','volume']},'rawResponseSha256':c['rawResponseSha256'],'profileCandidateSha256':PRIOR_SHA['profile-candidate.json'],'originalCompleteCapture':False,'originalError':e['error'],'availableAt':None,'checksumAssurance':c['checksumAssurance'],'blockingReasons':['OPAQUE_PROVIDER_TRAILER_UNVERIFIED','PIT_UNQUALIFIED'],'rowSourceRefs':c['rowSourceRefs']}
 d['units'].insert(0,reused);validate_logical_units(d['units'],p)
 d.update(expectedDataUnitCount=20,newNetworkDataUnitCount=19,newObservedDataUnitCount=d.pop('observedDataUnitCount'),reusedUnqualifiedUnitCount=1,logicalUnitCount=20,networkPlanSha256=PLAN_SHA,sourceMode=s['mode'],evidenceMix='FROZEN_PRIOR_REAL_RAW_PLUS_'+s['mode'])
 return d
parent.coverage=coverage
if __name__=='__main__':
 try:sys.exit(parent.main())
 except (ValueError,RuntimeError,AssertionError,OSError,parent.wire.WireError) as e:print('MARKET_REMAINDER_REFUSED: '+str(e),file=sys.stderr);sys.exit(2)
