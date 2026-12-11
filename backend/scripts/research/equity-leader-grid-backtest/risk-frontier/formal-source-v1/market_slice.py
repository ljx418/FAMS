#!/usr/bin/env python3
"""413 private exact market-source adapter; old transport/codec stay byte-immutable."""
import hashlib,json,os,re,sys,datetime,subprocess,shutil
from pathlib import Path
REPO=Path(__file__).resolve().parents[6]
# AUTHORITY_BEGIN: pure stdlib, embedded verbatim in the host preflight.
DOC=Path('docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux')
PINNED={'backend/scripts/research/equity-leader-grid-backtest/risk-frontier/formal-source-v1/collector.py': (40787, 'd7bbbb6b71b09c24f32d284d8f28d08526606a37bb908960a23c04811bc09507'), 'backend/scripts/research/equity-leader-grid-backtest/risk-frontier/formal-source-v1/contracts.py': (44494, 'fed571ad022865409f8fb6d342ff070467545deacad5ee5e0e657008895ca509'), 'scripts/research-formal-source-sandbox.sh': (8108, 'fb24e7deb03e46b1a2f3e67ecf3490f380411cfc4ec6203a45d72968992c7e56'), 'backend/scripts/research/equity-leader-grid-backtest/risk-frontier/elg-d1-acquisition-wire.py': (17250, '4d405b0562d829ac7b4a61573699dca0fc613fa7a63c4ff1d1a8f0a778875630'), 'backend/scripts/research/equity-leader-grid-backtest/risk-frontier/formal-source-v1/universe.py': (40318, 'd6eda41ed5253ba832ef2ee7467a54ff49ec67ca1edceb13f21be0fb5683bc75'), 'backend/scripts/research/equity-leader-grid-backtest/risk-frontier/formal-source-v1/bulk_universe.py': (17580, 'b0f84114a964ac1ae92d72643ef896be0c6514dc5ac53366749f5c3fcfd6a4e2'), 'scripts/research-phase33-bulk-universe-sandbox.sh': (11134, 'b795ef29a25f5b3fcae8eabe0674840fc3d4e48970550cee1b3a1231d0a4cd15')}
OWN=('backend/scripts/research/equity-leader-grid-backtest/risk-frontier/formal-source-v1/market_slice.py','scripts/research-phase33-market-slice-sandbox.sh')
PLAN_NAME='412_PHASE_3_3_REAL_MARKET_SLICE_EXACT_PLAN.json'
PLAN_SHA='0bf79cf31b30423151b9049cd0bbd1d0d737baa26677ef52b9d70957dbbc4a82'
PLAN_CANON_SHA='14610288cd77f8804b03ef4c0abd2f760bf33ef78b03bbcb8ba66f766b94e2d5'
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
import bulk_universe as bulk
u=bulk.u;wire=u.wire;SEP=wire.MESSAGE_SPLIT
def request_bytes(r):
 method=r['method']
 if method in ('login','logout'):return u.request_bytes(r)
 a=[method,'anonymous',str(r['page']),str(r['perPage']),r['code']]
 if method=='query_history_k_data_plus':a += [r['fields'],r['start'],r['end'],r['frequency'],r['adjustflag']]
 elif method=='query_adjust_factor':a += [r['start'],r['end']]
 elif method=='query_dividend_data':a += [r['year'],r['yearType']]
 else:raise ValueError('method outside market plan')
 raw=wire.encode_request(r['requestType'],SEP.join(a));f=wire.decode_request(raw);wire.args_digest_for(f)
 if f.message_type!=r['requestType'] or list(f.segments)!=a or len(raw)>4096:raise ValueError('request identity')
 return raw
def observe(raw,r):
 if r['method'] in ('login','logout'):return u.observe(raw,r)
 f=u.decode_response(raw,'STRICT');a=f.body.split(SEP);history=r['method']=='query_history_k_data_plus';n=13 if history else 11
 if f.message_type!=r['responseType'] or len(a)<n or a[0]!='0' or a[2:4]!=[r['method'],'anonymous'] or a[4:6]!=[str(r['page']),str(r['perPage'])] or a[7]!=r['code']:raise ValueError('response method/type/page/code')
 if history:
  if a[9:13]!=[r['start'],r['end'],r['frequency'],r['adjustflag']]:raise ValueError('history argument echo')
  raw_fields=a[8];expected=r['fields'].split(',');basis={'1':'hfq','2':'qfq','3':'raw'}[r['adjustflag']]
 else:
  args=[r['start'],r['end']] if r['method']=='query_adjust_factor' else [r['year'],r['yearType']]
  if a[8:10]!=args:raise ValueError('factor/dividend argument echo')
  raw_fields=a[10];expected=(wire.FACTOR_FIELDS if r['method']=='query_adjust_factor' else wire.DIVIDEND_FIELDS).split(',');basis=None
 tokens=raw_fields.split(',');fs=[x.strip(' ') for x in tokens]
 if any(not re.fullmatch('[A-Za-z][A-Za-z0-9_]*',x) for x in fs) or len(fs)!=len(set(fs)):raise ValueError('ambiguous fields')
 value=strict_json(a[6])
 if not isinstance(value,dict) or set(value)!={'record'} or not isinstance(value['record'],list):raise ValueError('record shape')
 rows=value['record']
 if len(rows)>r['perPage'] or any(not isinstance(row,list) or len(row)!=len(fs) or any(v is not None and not isinstance(v,str) for v in row) for row in rows):raise ValueError('record width/type/count')
 blockers=[]
 if fs!=expected:blockers.append('FIELDS_DIFFER_FROM_FROZEN_SDK')
 if len(rows)==r['perPage']:blockers.append('PAGE_TERMINAL_UNPROVEN')
 if a[n:]:blockers.append('OPAQUE_RESPONSE_TAIL')
 if not rows:blockers.append('EMPTY_SOURCE_ROWS_NOT_MARKET_CLOSURE')
 if 'code' in fs and any(row[fs.index('code')]!=r['code'] for row in rows):raise ValueError('row code differs')
 if history and 'adjustflag' in fs and any(row[fs.index('adjustflag')]!=r['adjustflag'] for row in rows):raise ValueError('row basis differs')
 if history and 'date' in fs:
  dates=[row[fs.index('date')] for row in rows]
  if len(dates)!=len(set(dates)):blockers.append('DUPLICATE_SOURCE_DATE')
 return {'schemaStatus':'RAW_FIELDS_OBSERVED_SEMANTICS_UNQUALIFIED','fields':fs,'rawFieldText':raw_fields,'rawTokens':tokens,'records':rows,'opaqueTail':a[n:],'basis':basis,'blockingReasons':blockers,'checksumAssurance':f.checksum_assurance,'transportAuthenticated':False,'universeComplete':False,'rowSourceRefs':[{'rawResponseSha256':digest(raw),'rowIndex':i,'valuesSha256':digest(canonical(row))} for i,row in enumerate(rows)]}
def fixture_response(r):
 if r['method'] in ('login','logout'):return u.fixture_response(r)
 history=r['method']=='query_history_k_data_plus';fs=(r['fields'] if history else wire.FACTOR_FIELDS if r['method']=='query_adjust_factor' else wire.DIVIDEND_FIELDS).split(',');rows=[]
 if history:
  for day in ['2026-03-03','2026-10-27','2026-10-28']:
   if r['code']=='sh.601198' and day!='2026-03-03':continue
   rows.append([{'date':day,'code':r['code'],'open':'10','high':'11','low':'9','close':'10','preclose':'10','volume':'1000','amount':'10000','adjustflag':r['adjustflag'],'turn':'1','tradestatus':'1','pctChg':'0','isST':'0'}[k] for k in fs])
 prefix=['0','success',r['method'],'anonymous','1','10000',wire.record_json(rows),r['code']]
 suffix=[','.join(fs),r['start'],r['end'],r['frequency'],r['adjustflag']] if history else ([r['start'],r['end'],','.join(fs)] if r['method']=='query_adjust_factor' else [r['year'],r['yearType'],','.join(fs)])
 return wire.encode_response(r['responseType'],SEP.join(prefix+suffix),with_crc=True)
bulk.current_plan=current_plan;bulk.read_gate=read_gate;bulk.closure=closure
bulk.request_bytes=request_bytes;bulk.observe=observe;bulk.fixture_response=fixture_response
def readback(out,mode):
 p,_,_=current_plan();s=strict_json((out/'summary.json').read_bytes());rs=p['requests'];es=s['envelopes']
 if mode=='fixture' and len(es)==3:rs=[rs[0],rs[1],rs[-1]]
 if mode not in ('fixture','live') or s['schemaVersion']!='elg.phase33.universe-capture.v1' or s['mode']!=mode or s['planSha256']!=PLAN_SHA or s['batchId']!=p['batchId'] or s['sourceClosure']!=closure() or s['sourceClosureSha256']!=digest(canonical(closure())) or any(s[k] is not False for k in ('formalDataAccepted','performanceAuthorized','productionAuthorized','universeComplete','transportAuthenticated')):raise ValueError('readback identity')
 if len(es)>len(rs) or s['framesAttempted']!=len(es) or (s['error'] is None and len(es)!=len(rs)):raise ValueError('readback exact request count')
 total=0
 for e,r in zip(es,rs):
  if e['requestId']!=r['id'] or e['method']!=r['method'] or e['mode']!=mode or e['availableAt'] is not None or type(e['completeCapture']) is not bool:raise ValueError('readback request')
  ep=out/(r['id']+'.envelope.json')
  if ep.is_symlink() or ep.read_bytes()!=canonical(e):raise ValueError('physical envelope')
  for key,suffixes in [('requestPath',['.request']),('responsePath',['.response','.response.partial'])]:
   if e[key] not in [r['id']+x for x in suffixes] or (out/e[key]).is_symlink():raise ValueError('raw path')
  req=(out/e['requestPath']).read_bytes();f=wire.decode_request(req);wire.args_digest_for(f)
  # Logout timestamp varies; compare decoded segments except its UTC14 field.
  expected=wire.decode_request(request_bytes(r))
  if f.message_type!=expected.message_type or (f.segments[:2] if r['method']=='logout' else f.segments)!=(expected.segments[:2] if r['method']=='logout' else expected.segments) or digest(req)!=e['requestSha256']:raise ValueError('physical request identity')
  raw=(out/e['responsePath']).read_bytes();total+=len(raw)
  if len(req)>4096 or len(raw)>p['limits']['responseBytesPerFrame'] or type(e['responseBytes']) is not int or len(raw)!=e['responseBytes'] or digest(raw)!=e['responseSha256']:raise ValueError('physical response identity')
  if e['completeCapture']:
   if e['error'] is not None or e['responsePath']!=r['id']+'.response' or canonical(observe(raw,r))!=canonical(e['observation']):raise ValueError('independent observation differs')
  elif e['error'] is None or e['observation'] is not None:raise ValueError('incomplete capture with derived observation')
 if type(s['responseBytes']) is not int or not 0<=total==s['responseBytes']<=p['limits']['aggregateResponseBytes'] or s['priorRealConsumed']!=p['resume']['alreadyConsumed'] or s['priorRealResponseBytes']!=p['resume']['priorRealResponseBytes']:raise ValueError('readback counters')
 for k,sk in [('dnsCalls','dnsCalls'),('connectCalls','connectCalls'),('frames','framesAttempted')]:
  if type(s[sk]) is not int or s[sk]<0 or s[sk]>p['limits'][k] or type(s['cumulativeRealConsumed'][k]) is not int or s['cumulativeRealConsumed'][k]>p['resume']['cumulativeCaps'][k] or s['cumulativeRealConsumed'][k]!=p['resume']['alreadyConsumed'][k]+(s[sk] if mode=='live' else 0):raise ValueError('cumulative accounting')
 if mode=='fixture' and (s['dnsCalls']!=0 or s['connectCalls']!=0) or mode=='live' and es and (s['dnsCalls']!=1 or s['connectCalls']!=1):raise ValueError('network mode counters')
 if s['error'] is None and (len(es)!=len(rs) or any(not e['completeCapture'] for e in es)):raise ValueError('incomplete success')
 if any(not e['completeCapture'] for e in es[:-1]):raise ValueError('capture continued after frame failure')
 if type(s['cumulativeRealResponseBytes']) is not int or s['cumulativeRealResponseBytes']>p['resume']['cumulativeResponseBytesCap'] or s['cumulativeRealResponseBytes']!=p['resume']['priorRealResponseBytes']+(total if mode=='live' else 0):raise ValueError('cumulative bytes')
 return s
def coverage(s):
 raw=Path('/work/calendar-window.json').read_bytes()
 if digest(raw)!='a6af45016b5c0ca5cd087381da415e2cc5616302443d6f5fd1eadffb15102fea':raise ValueError('calendar source identity')
 c=strict_json(raw);expected=c['signalSessions']+[c['executionDate']];result=[];p,_,_=current_plan();by_id={e['requestId']:e for e in s['envelopes']}
 for r in p['requests']:
  if r['method'] in ('login','logout'):continue
  e=by_id.get(r['id']);o=e.get('observation') if e else None
  if not e or not o:
   result.append({'requestId':r['id'],'method':r['method'],'state':'NOT_ATTEMPTED' if e is None else 'CAPTURE_FAILED','rowCount':None,'observedDates':None,'missingCalendarDates':None,'captureError':e['error'] if e else None,'blockingReasons':['SOURCE_UNIT_NOT_ATTEMPTED' if e is None else 'SOURCE_CAPTURE_FAILED']});continue
  fs=o['fields'];rows=o['records'];d={'requestId':e['requestId'],'method':e['method'],'state':'RAW_OBSERVED','basis':o.get('basis'),'rowCount':len(rows),'captureError':e['error'],'blockingReasons':o.get('blockingReasons',[])}
  if e['method']=='query_history_k_data_plus':
   ds=[row[fs.index('date')] for row in rows] if 'date' in fs else []
   d.update(observedDates=ds,missingCalendarDates=[x for x in expected if x not in ds],extraDates=[x for x in ds if x not in expected],missingOhlcv={k:sum(row[fs.index(k)] in (None,'') for row in rows) if k in fs else 'FIELD_ABSENT' for k in ['open','high','low','close','volume']})
  else:
   date_fields=['dividOperateDate'] if e['method']=='query_adjust_factor' else ['reportDate','dividAnnounceDate','dividRegDate','dividOperateDate','dividPayDate','dividStockMarketDate']
   d['missingRawDateFields']={k:sum(row[fs.index(k)] in (None,'') for row in rows) if k in fs else 'FIELD_ABSENT' for k in date_fields}
   facts=[]
   for i,row in enumerate(rows):
    for field in date_fields:
     value=row[fs.index(field)] if field in fs else None;valid=False
     if isinstance(value,str) and re.fullmatch('[0-9]{4}-[0-9]{2}-[0-9]{2}',value):
      try:datetime.date.fromisoformat(value);valid=True
      except ValueError:pass
     fact={'rowIndex':i,'field':field,'rawValue':value,'sourceRef':o['rowSourceRefs'][i],'dateStatus':'ISO_DATE_OBSERVED' if valid else 'UNKNOWN'}
     if valid:fact.update(beforeWindow=value<p['window']['start'],afterWindow=value>p['window']['execution'],afterDecision=value>p['window']['decision'],afterExecution=value>p['window']['execution'])
     facts.append(fact)
   d['rawDateFacts']=facts;d['outOfWindowDateFacts']=[f for f in facts if f.get('beforeWindow') or f.get('afterWindow')];d['afterDecisionDateFacts']=[f for f in facts if f.get('afterDecision')];d['afterExecutionDateFacts']=[f for f in facts if f.get('afterExecution')];d['unknownDateFacts']=[f for f in facts if f['dateStatus']=='UNKNOWN']
   d['eventsCompleteOrHistoricallyAvailable']=False
  result.append(d)
 return {'profile':'PROVISIONAL_REAL_SOURCE_SLICE','expectedDataUnitCount':20,'observedDataUnitCount':sum(x['state']=='RAW_OBSERVED' for x in result),'expectedCalendarCount':len(expected),'calendarFormalAccepted':False,'units':result,'fullMotherComplete':False,'formalDataAccepted':False,'PITAccepted':False,'performanceAuthorized':False,'productionAuthorized':False}
def main():
 args={}
 for arg in sys.argv[1:]:
  if not arg.startswith('--') or '=' not in arg:raise ValueError('argument')
  k,v=arg[2:].split('=',1)
  if k in args:raise ValueError('duplicate argument')
  args[k]=v
 p,_,_=current_plan();mode=args.get('mode');out=Path(args.get('out',''))
 if not str(out).startswith('/work/') or '..' in out.parts:raise ValueError('native output')
 if mode=='readback' and set(args)=={'mode','out','expected'}:
  if os.environ.get('FAMS_RESEARCH_SANDBOX')!='offline-v1' or args['expected'] not in ('fixture','live'):raise ValueError('offline readback')
  s=readback(out,args['expected']);print(json.dumps({'readback':True,'frames':s['framesAttempted'],'responseBytes':s['responseBytes'],'error':s['error'],'coverage':coverage(s)}));return 0
 if mode not in ('fixture','live') or set(args)!={'mode','job','out'} or str(out)!='/work/market-slice/capture' or args['job']!=p['fixtureJob' if mode=='fixture' else 'liveJob']:raise ValueError('fixed market routing')
 s=bulk.capture(p,mode,out);print(json.dumps({'frames':s['framesAttempted'],'responseBytes':s['responseBytes'],'error':s['error']}));return 0 if s['error'] is None else 2
if __name__=='__main__':
 try:sys.exit(main())
 except (ValueError,RuntimeError,AssertionError,OSError,u.WireError) as e:print('MARKET_SLICE_REFUSED: '+str(e),file=sys.stderr);sys.exit(2)
