#!/usr/bin/env python3
"""440 byte capture/semantic qualification separation; accepted transport immutable."""
import hashlib,json,os,re,sys
from pathlib import Path
REPO=Path(__file__).resolve().parents[6]
# AUTHORITY_BEGIN: pure stdlib, embedded verbatim in the host preflight.
DOC=Path('docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux')
PINNED={'backend/scripts/research/equity-leader-grid-backtest/risk-frontier/elg-d1-acquisition-wire.py': (17250, '4d405b0562d829ac7b4a61573699dca0fc613fa7a63c4ff1d1a8f0a778875630'), 'backend/scripts/research/equity-leader-grid-backtest/risk-frontier/formal-source-v1/bulk_universe.py': (17580, 'b0f84114a964ac1ae92d72643ef896be0c6514dc5ac53366749f5c3fcfd6a4e2'), 'backend/scripts/research/equity-leader-grid-backtest/risk-frontier/formal-source-v1/collector.py': (40787, 'd7bbbb6b71b09c24f32d284d8f28d08526606a37bb908960a23c04811bc09507'), 'backend/scripts/research/equity-leader-grid-backtest/risk-frontier/formal-source-v1/contracts.py': (44494, 'fed571ad022865409f8fb6d342ff070467545deacad5ee5e0e657008895ca509'), 'backend/scripts/research/equity-leader-grid-backtest/risk-frontier/formal-source-v1/market_remainder.py': (10581, 'c2b629df44c692b3dc12e73ea687ef4472dd9ed1c2d61a4ef6cd07b064c11c8d'), 'backend/scripts/research/equity-leader-grid-backtest/risk-frontier/formal-source-v1/market_slice.py': (18401, '91d10376a250c88ddb80120711553184b0eb91331b44554cfe4709eda3c209f1'), 'backend/scripts/research/equity-leader-grid-backtest/risk-frontier/formal-source-v1/universe.py': (40318, 'd6eda41ed5253ba832ef2ee7467a54ff49ec67ca1edceb13f21be0fb5683bc75'), 'scripts/research-formal-source-sandbox.sh': (8108, 'fb24e7deb03e46b1a2f3e67ecf3490f380411cfc4ec6203a45d72968992c7e56'), 'scripts/research-phase33-bulk-universe-sandbox.sh': (11134, 'b795ef29a25f5b3fcae8eabe0674840fc3d4e48970550cee1b3a1231d0a4cd15'), 'scripts/research-phase33-market-remainder-sandbox.sh': (10920, '5e8dec41c9918119dcaa7748e66ce7bce62b76eefcc574ee80e3f55ba2b9c28d'), 'scripts/research-phase33-market-slice-sandbox.sh': (10436, 'ccbd8fdf79751790e7870c4ccc81c2968b9cb25ba5e61ddd1616da2c7677775a')}
OWN=('backend/scripts/research/equity-leader-grid-backtest/risk-frontier/formal-source-v1/market_wire_first.py', 'scripts/research-phase33-market-wire-first-sandbox.sh')
PLAN_NAME='441_PHASE_3_3_WIRE_FIRST_REMAINING15_EXACT_PLAN.json'
PLAN_SHA='7913a1cdc2ea00d528126095935c9b38442d3c9b772f8914e9aefbdb4cced592'
PLAN_CANON_SHA='1bdc4f327ca1ed27c96bd6653a76d450e56c844bfd2e1ef1972a4a49c30f117a'
GATE_NAME='PHASE33_MARKET_WIRE_FIRST_LIVE_GATE.json'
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
import market_remainder as engine
parent=engine.parent
parent.PINNED=PINNED;parent.OWN=OWN
parent.PLAN_NAME=PLAN_NAME;parent.PLAN_SHA=PLAN_SHA;parent.PLAN_CANON_SHA=PLAN_CANON_SHA
parent.current_plan=current_plan;parent.closure=closure;parent.read_gate=read_gate
parent.validate_gate=validate_gate;parent.validate_plan=validate_plan
parent.bulk.current_plan=current_plan;parent.bulk.closure=closure;parent.bulk.read_gate=read_gate
DEFERABLE_PROVIDER_ERRORS={'10004011'} # SDK BSERR_CODE_INVALIED; no-login is never deferable.
def wire_only(raw,spec):
 f=engine.explicit_profile(raw,'STRICT');a=f.body.split(parent.SEP)
 if f.message_type!=spec['responseType'] or len(a)<4 or a[2:4]!=[spec['method'],'anonymous']:raise ValueError('WIRE_RPC_IDENTITY')
 control=spec['method'] in ('login','logout')
 if control and a[0]!='0':raise ValueError('CONTROL_LOGIN_OR_LOGOUT_ERROR')
 if not control and a[0]!='0' and a[0] not in DEFERABLE_PROVIDER_ERRORS:raise ValueError('UNKNOWN_OR_SESSION_PROVIDER_STATUS')
 if a[0]=='0' and not control:
  history=spec['method']=='query_history_k_data_plus'
  if len(a)<(13 if history else 10):raise ValueError('WIRE_ARGUMENT_ECHO_LENGTH')
  if a[7]!=spec['code'] or a[4:6]!=[str(spec['page']),str(spec['perPage'])]:raise ValueError('WIRE_ARGUMENT_ECHO')
  expected=[spec['start'],spec['end'],spec['frequency'],spec['adjustflag']] if history else [spec['start'],spec['end']] if spec['method']=='query_adjust_factor' else [spec['year'],spec['yearType']]
  if (a[9:13] if history else a[8:10])!=expected:raise ValueError('WIRE_ARGUMENT_ECHO')
 return {'schemaStatus':'WIRE_ONLY_QUALIFICATION_DEFERRED' if a[0]=='0' else 'PROVIDER_APPLICATION_ERROR_DEFERRED','providerStatus':a[0],'providerMessage':a[1],'wireBodySha256':digest(f.body.encode('utf-8')),'wireResponseSha256':digest(raw),'checksumAssurance':f.checksum_assurance,'canonicalRowsProduced':False,'businessDataAccepted':False,'formalDataAccepted':False,'PITAccepted':False}
parent.observe=wire_only;parent.bulk.observe=wire_only

def prior_units(p):
 root=Path('/work/prior');matrix=root/'matrix-candidate.json'
 if matrix.is_symlink() or digest(matrix.read_bytes())!=p['priorMatrixSha256']:raise ValueError('prior matrix hash')
 units=[]
 for u in p['reusedUnits']:
  for entry in u['files']:
   path=root/entry['path']
   if path.is_symlink() or digest(path.read_bytes())!=entry['sha256']:raise ValueError('prior raw input hash')
  e=strict_json((root/u['envelopePath']).read_bytes());raw=(root/u['responsePath']).read_bytes();request=(root/u['requestPath']).read_bytes()
  suffix=u['requestId'].split('-')[-1];spec=next(dict(r) for r in p['requests'] if r['id']=='SH-600000-'+suffix);spec.update(id=u['requestId'],code='sz.000001')
  if parent.request_bytes(spec)!=request or e['requestId']!=u['requestId'] or e['requestSha256']!=digest(request) or e['responseSha256']!=digest(raw) or e['responseBytes']!=len(raw) or e['completeCapture'] is not u['originalCompleteCapture'] or e['error']!=u['originalError'] or e['availableAt'] is not None:raise ValueError('prior envelope identity')
  if not e['completeCapture'] and e['observation'] is not None:raise ValueError('prior failed observation changed')
  o=wire_only(raw,spec)
  units.append({'requestId':u['requestId'],'state':'REUSED_RAW_BYTES_SEMANTICS_DEFERRED','rowCount':None,'originalCompleteCapture':e['completeCapture'],'originalError':e['error'],'rawResponseSha256':digest(raw),'wireObservation':o,'availableAt':None})
 return units

def coverage(s):
 p,_,_=current_plan();result=prior_units(p);by_id={e['requestId']:e for e in s['envelopes']}
 if len(by_id)!=len(s['envelopes']):raise ValueError('duplicate envelope')
 for r in p['requests']:
  if r['method'] in ('login','logout'):continue
  e=by_id.get(r['id']);o=e['observation'] if e else None
  result.append({'requestId':r['id'],'state':'NOT_ATTEMPTED' if e is None else 'CAPTURE_FAILED' if not e['completeCapture'] else o['schemaStatus'],'rowCount':None,'captureError':e['error'] if e else None,'rawResponseSha256':e['responseSha256'] if e else None,'availableAt':None})
 expected=[u['requestId'] for u in p['reusedUnits']]+[r['id'] for r in p['requests'] if r['method'] not in ('login','logout')]
 if len(result)!=20 or len(set(expected))!=20 or [u['requestId'] for u in result]!=expected:raise ValueError('logical20 exact set')
 return {'profile':'WIRE_FIRST_RAW_INVENTORY_SEMANTICS_DEFERRED','logicalUnitCount':20,'reusedRawUnitCount':5,'newUnitCount':15,'units':result,'allRowsSemanticsDeferred':True,'fullMotherComplete':False,'formalDataAccepted':False,'PITAccepted':False,'performanceAuthorized':False,'productionAuthorized':False}
parent.coverage=coverage
if __name__=='__main__':
 try:sys.exit(parent.main())
 except (ValueError,RuntimeError,AssertionError,OSError,parent.wire.WireError) as e:print('WIRE_FIRST_REFUSED: '+str(e),file=sys.stderr);sys.exit(2)
