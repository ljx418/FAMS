#!/usr/bin/env python3
"""366 bounded bulk resource delta. Accepted protocol helpers remain byte-immutable."""
from __future__ import annotations
import hashlib,json,os,re,sys,socket,time,datetime,importlib.util
from pathlib import Path
REPO=Path(__file__).resolve().parents[6]
DOC=Path('docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux')
ACCEPTED={'backend/scripts/research/equity-leader-grid-backtest/risk-frontier/formal-source-v1/collector.py': (40787, 'd7bbbb6b71b09c24f32d284d8f28d08526606a37bb908960a23c04811bc09507'), 'backend/scripts/research/equity-leader-grid-backtest/risk-frontier/formal-source-v1/contracts.py': (44494, 'fed571ad022865409f8fb6d342ff070467545deacad5ee5e0e657008895ca509'), 'scripts/research-formal-source-sandbox.sh': (8108, 'fb24e7deb03e46b1a2f3e67ecf3490f380411cfc4ec6203a45d72968992c7e56'), 'backend/scripts/research/equity-leader-grid-backtest/risk-frontier/elg-d1-acquisition-wire.py': (17250, '4d405b0562d829ac7b4a61573699dca0fc613fa7a63c4ff1d1a8f0a778875630'), 'backend/scripts/research/equity-leader-grid-backtest/risk-frontier/formal-source-v1/universe.py': (40318, 'd6eda41ed5253ba832ef2ee7467a54ff49ec67ca1edceb13f21be0fb5683bc75')}
OWN=('backend/scripts/research/equity-leader-grid-backtest/risk-frontier/formal-source-v1/bulk_universe.py', 'scripts/research-phase33-bulk-universe-sandbox.sh')
EXPECTED_PLAN={'schemaVersion': 'elg.phase33.bulk-universe-source-plan.v1', 'batchId': 'MEASURED-BULK-UNIVERSE-01', 'owner': 'Codex', 'provider': {'host': 'public-api.baostock.com', 'port': 10030, 'tls': False, 'access': 'SDK public anonymous defaults only; no user credential/key', 'sdkVersion': '0.9.1', 'moduleVersion': '00.9.10'}, 'fixtureJob': 'elg-phase33-bulk-universe-native-20261112', 'liveJob': 'elg-phase33-bulk-universe-live-20261112', 'requests': [{'id': 'LOGIN', 'method': 'login', 'requestType': '00', 'responseType': '01', 'arguments': ['anonymous', '123456', '0']}, {'id': 'ALL-2026-10-27', 'method': 'query_all_stock', 'requestType': '35', 'responseType': '36', 'page': 1, 'perPage': 10000, 'day': '2026-10-27'}, {'id': 'GLOBAL-STOCK-BASIC', 'method': 'query_stock_basic', 'requestType': '45', 'responseType': '46', 'page': 1, 'perPage': 10000, 'code': '', 'codeName': ''}, {'id': 'LOGOUT', 'method': 'logout', 'requestType': '02', 'responseType': '03', 'timestampPolicy': 'actualUTC14digitsNoMarketMeaning'}], 'limits': {'dnsCalls': 1, 'connectCalls': 1, 'frames': 4, 'requestBytesPerFrame': 4096, 'responseBytesPerFrame': 8388608, 'aggregateResponseBytes': 33211257, 'jobSeconds': 900, 'connectSeconds': 5, 'responseSeconds': 60, 'retries': 0, 'reconnects': 0, 'automaticNextPages': 0}, 'formalDataAccepted': False, 'performanceAuthorized': False, 'productionAuthorized': False, 'resume': {'priorPlanSha256': '4f9b568a2205126b69379b595fccbdd7980f71f15461328ff6b09b689ffb83d4', 'priorGateSha256': '10b7817a117f314e1eb330726326ccba0a9b58e34437b92e6c095fbf6bc444a3', 'failedSummarySha256': 'fced47c14a4405bd3734d5c205ae68da3385fd57e5c0e0a5937e23775175c652', 'alreadyConsumed': {'dnsCalls': 2, 'connectCalls': 2, 'frames': 3}, 'cumulativeCaps': {'dnsCalls': 3, 'connectCalls': 3, 'frames': 9}, 'priorRealResponseBytes': 343175, 'cumulativeResponseBytesCap': 33554432}}
def digest(b):return hashlib.sha256(b).hexdigest()
for rel,(size,sha) in ACCEPTED.items():
    b=(REPO/rel).read_bytes()
    if len(b)!=size or digest(b)!=sha:raise RuntimeError('accepted source drift:'+rel)
sys.path.insert(0,str(Path(__file__).parent))
import universe as accepted_universe
u=accepted_universe
common=u.common
transport=u.transport
wire=u.wire
WireError=u.WireError
TERMINATOR=u.TERMINATOR
strict_json=u.strict_json
request_bytes=u.request_bytes
observe=u.observe
fixture_response=u.fixture_response
FixtureSocket=u.FixtureSocket
require_native=u.require_native
exclusive=u.exclusive
PROVIDER=EXPECTED_PLAN['provider']
LIMITS=EXPECTED_PLAN['limits']
def validate_plan(p):
    if common.canonical_bytes(p)!=common.canonical_bytes(EXPECTED_PLAN):raise ValueError('exact bulk plan mismatch')
    return p
def closure():
    return [{'path': str(p), 'bytes': (REPO/p).stat().st_size, 'sha256': digest((REPO/p).read_bytes())}
            for p in sorted(list(ACCEPTED) + list(OWN))]
def current_plan():
    fields=common.read_authority_block((REPO/common.CHECKPOINT_RELATIVE_PATH).read_text())
    relative=fields.get('activeBulkUniversePlan','')
    if relative!='367_PHASE_3_3_BULK_UNIVERSE_EXACT_PLAN.json':raise ValueError('exact bulk plan path')
    common.reject_symlink_ancestors(str(REPO/DOC/relative))
    raw=(REPO/DOC/relative).read_bytes()
    if len(raw)>524288 or digest(raw)!=fields.get('activeBulkUniversePlanSha256'):raise ValueError('bulk plan physical hash')
    return validate_plan(strict_json(raw)),relative,digest(raw)
def validate_gate(r,p,plan_sha):
    keys={'schemaVersion','batchId','owner','mode','jobId','planSha256','sourceClosure','sourceClosureSha256','engineeringReceiptSha256','nativeReceiptSha256','requestIds','limits','formalDataAccepted','performanceAuthorized','productionAuthorized'}
    if not isinstance(r,dict) or set(r)!=keys:raise ValueError('gate keys')
    expected={'schemaVersion':'elg.phase33.bulk-universe-live.v1','batchId':p['batchId'],'owner':'Codex','mode':'FIXED_BULK_UNIVERSE_PROBE','jobId':p['liveJob'],'planSha256':plan_sha}
    if any(r[k]!=v for k,v in expected.items()):raise ValueError('gate identity')
    if any(r[k] is not False for k in ('formalDataAccepted','performanceAuthorized','productionAuthorized')):raise ValueError('gate capability')
    for k in ('engineeringReceiptSha256','nativeReceiptSha256'):
        if not isinstance(r[k],str) or not common.is_digest(r[k]):raise ValueError('gate receipt')
    if r['sourceClosure']!=closure() or r['sourceClosureSha256']!=digest(common.canonical_bytes(closure())):raise ValueError('gate source drift')
    if r['requestIds']!=sorted(x['id'] for x in p['requests']) or common.canonical_bytes(r['limits'])!=common.canonical_bytes(p['limits']):raise ValueError('gate requests/limits')
    return r
def read_gate(p):
    actual,_,plan_sha=current_plan()
    if actual!=p:raise ValueError('current batch changed')
    fields=common.read_authority_block((REPO/common.CHECKPOINT_RELATIVE_PATH).read_text())
    if fields.get('activeBulkUniverseReceipt')!='PHASE33_BULK_UNIVERSE_LIVE_GATE.json':raise ValueError('NO_BULK_UNIVERSE_GATE')
    raw=(REPO/DOC/fields['activeBulkUniverseReceipt']).read_bytes()
    if digest(raw)!=fields.get('activeBulkUniverseReceiptSha256'):raise ValueError('gate physical hash')
    return validate_gate(strict_json(raw),p,plan_sha)
def capture(p,mode,out,native=True,fixture_responses=None):
    if mode=='live':read_gate(p);require_native(mode)
    elif native:require_native(mode)
    common.reject_symlink_ancestors(str(out));out.mkdir(parents=True,exist_ok=False)
    if native:transport.record_native_boundary(str(out),mode)
    summary={'schemaVersion':'elg.phase33.universe-capture.v1','batchId':p['batchId'],'planSha256':current_plan()[2],'mode':mode,'sourceClosure':closure(),'sourceClosureSha256':digest(common.canonical_bytes(closure())),'dnsCalls':0,'connectCalls':0,'framesAttempted':0,'responseBytes':0,'envelopes':[],'error':None,'transportAuthenticated':False,'universeComplete':False,'formalDataAccepted':False,'performanceAuthorized':False,'productionAuthorized':False}
    stream=None
    def event(e):
        with (out/'events.jsonl').open('ab') as f:f.write(common.canonical_bytes(e)+b'\n');f.flush();os.fsync(f.fileno())
    try:
        if mode=='fixture':
            stream=FixtureSocket(fixture_responses if fixture_responses is not None else [fixture_response(r) for r in p['requests']]);address=transport.FIXTURE_ADDRESS
        else:
            summary['dnsCalls']=1;event({'event':'DNS_ATTEMPT','host':PROVIDER['host'],'port':10030})
            infos=socket.getaddrinfo(PROVIDER['host'],10030,0,socket.SOCK_STREAM)
            address=common.select_address([i[4][0] for i in infos if i[0] in (socket.AF_INET,socket.AF_INET6)])
            stream=socket.socket(socket.AF_INET6 if ':' in address else socket.AF_INET,socket.SOCK_STREAM)
        summary['peerAddress']=address
        if mode=='live':summary['connectCalls']=1
        event({'event':'CONNECT_ATTEMPT','mode':mode,'address':address,'port':10030})
        stream.settimeout(5);stream.connect((address,10030))
        for r in p['requests']:
            envelope={'requestId':r['id'],'method':r['method'],'mode':mode,'observedAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),'availableAt':None,'requestPath':r['id']+'.request','requestSha256':None,'responsePath':r['id']+'.response.partial','responseSha256':None,'responseBytes':0,'completeCapture':False,'observation':None,'error':None}
            raw=bytearray();request=request_bytes(r);envelope['requestSha256']=digest(request)
            exclusive(out/envelope['requestPath'],request)
            summary['framesAttempted']+=1;event({'event':'FRAME_ATTEMPT','id':r['id'],'method':r['method'],'ordinal':summary['framesAttempted']})
            try:
                with (out/envelope['responsePath']).open('xb') as f:
                    stream.settimeout(1);stream.sendall(request);deadline=time.monotonic()+60
                    while not raw.endswith(TERMINATOR):
                        remaining=deadline-time.monotonic()
                        if remaining<=0:raise TimeoutError('response hard deadline')
                        stream.settimeout(min(1,remaining))
                        piece_limit=min(65536,8388608-len(raw),33211257-summary['responseBytes'])
                        if piece_limit<=0:raise ValueError('response byte budget exhausted before terminator')
                        try:piece=stream.recv(piece_limit)
                        except socket.timeout:continue
                        if not piece:raise EOFError('response ended before terminator')
                        if len(raw)+len(piece)>8388608 or summary['responseBytes']+len(piece)>33211257:raise ValueError('response byte budget exceeded')
                        raw.extend(piece);summary['responseBytes']+=len(piece);f.write(piece);f.flush();os.fsync(f.fileno())
                        if time.monotonic()>=deadline:raise TimeoutError('response hard deadline after receive/persistence')
                if time.monotonic()>=deadline:raise TimeoutError('response hard deadline before parse')
                observation=observe(bytes(raw),r)
                if time.monotonic()>=deadline:raise TimeoutError('response hard deadline before completion')
                target=r['id']+'.response'
                os.rename(out/envelope['responsePath'],out/target)
                envelope.update(responsePath=target,completeCapture=True,observation=observation)
            except (ValueError,WireError,OSError,EOFError,TimeoutError,UnicodeError) as e:
                envelope['error']=type(e).__name__+': '+str(e)
            envelope.update(responseSha256=digest(raw),responseBytes=len(raw))
            exclusive(out/(r['id']+'.envelope.json'),common.canonical_bytes(envelope));summary['envelopes'].append(envelope)
            if envelope['error']:
                summary['error']='FRAME_FAILED:'+r['id'];break
    except (ValueError,common.ContractError,OSError) as e:
        summary['error']=type(e).__name__+': '+str(e);event({'event':'SESSION_FAILED','error':summary['error']})
    finally:
        if stream is not None:
            try:stream.close()
            except OSError as e:summary['error']=summary['error'] or ('CLOSE_FAILED:'+str(e))
    summary['priorRealConsumed']=p['resume']['alreadyConsumed']
    summary['cumulativeRealConsumed']={k:p['resume']['alreadyConsumed'][k]+(summary[{'dnsCalls':'dnsCalls','connectCalls':'connectCalls','frames':'framesAttempted'}[k]] if mode=='live' else 0) for k in p['resume']['alreadyConsumed']}
    summary['priorRealResponseBytes']=p['resume']['priorRealResponseBytes']
    summary['cumulativeRealResponseBytes']=p['resume']['priorRealResponseBytes']+(summary['responseBytes'] if mode=='live' else 0)
    exclusive(out/'summary.json',common.canonical_bytes(summary))
    return summary
def readback(out,expected_mode):
    p,_,plan_sha=current_plan();s=strict_json((out/'summary.json').read_bytes())
    if s['schemaVersion']!='elg.phase33.universe-capture.v1' or s['batchId']!=p['batchId'] or s['planSha256']!=plan_sha or s['mode']!=expected_mode or expected_mode not in ('fixture','live'):raise ValueError('readback identity/mode')
    if s['sourceClosure']!=closure() or s['sourceClosureSha256']!=digest(common.canonical_bytes(closure())):raise ValueError('readback source drift')
    if any(s[k] is not False for k in ('transportAuthenticated','universeComplete','formalDataAccepted','performanceAuthorized','productionAuthorized')):raise ValueError('readback capability')
    if s['priorRealConsumed']!=p['resume']['alreadyConsumed']:raise ValueError('readback prior consumption')
    cumulative={k:p['resume']['alreadyConsumed'][k]+(s[{'dnsCalls':'dnsCalls','connectCalls':'connectCalls','frames':'framesAttempted'}[k]] if expected_mode=='live' else 0) for k in p['resume']['alreadyConsumed']}
    if s['cumulativeRealConsumed']!=cumulative or any(v>p['resume']['cumulativeCaps'][k] for k,v in cumulative.items()):raise ValueError('readback cumulative consumption')
    es=s['envelopes'];rs=p['requests']
    if len(es)>len(rs) or s['framesAttempted']!=len(es):raise ValueError('readback frame count')
    total=0
    for n,e in enumerate(es):
        r=rs[n]
        if e['requestId']!=r['id'] or e['method']!=r['method'] or e['mode']!=expected_mode or e['availableAt'] is not None:raise ValueError('readback frame identity')
        env=out/(r['id']+'.envelope.json')
        if env.is_symlink() or env.read_bytes()!=common.canonical_bytes(e):raise ValueError('readback physical envelope')
        if e['requestPath']!=r['id']+'.request' or e['responsePath'] not in (r['id']+'.response',r['id']+'.response.partial'):raise ValueError('readback path')
        a=out/e['requestPath'];b=out/e['responsePath']
        if a.is_symlink() or b.is_symlink():raise ValueError('readback symlink')
        request=a.read_bytes();response=b.read_bytes()
        if digest(request)!=e['requestSha256'] or digest(response)!=e['responseSha256'] or len(response)!=e['responseBytes']:raise ValueError('readback byte hash')
        f=wire.decode_request(request);canonical=request_bytes(r)
        # logout timestamp varies; validate its exact request grammar instead of clock equality.
        if r['method']=='logout':
            if f.message_type!='02' or len(f.segments)!=3 or f.segments[:2]!=('logout','anonymous') or not re.fullmatch('[0-9]{14}',f.segments[2]):raise ValueError('logout grammar')
        elif request!=canonical:raise ValueError('readback request args')
        if e['completeCapture']:
            if e['error'] is not None or observe(response,r)!=e['observation'] or e['responsePath']!=r['id']+'.response':raise ValueError('readback observation')
        elif e['observation'] is not None or e['error'] is None:raise ValueError('readback failure')
        total+=len(response)
    if total!=s['responseBytes'] or total>33211257 or any(type(s[k]) is not int or not 0<=s[k]<=limit for k,limit in [('dnsCalls',1),('connectCalls',1),('framesAttempted',4),('responseBytes',33211257)]):raise ValueError('readback budget')
    if (expected_mode=='fixture' and (s['dnsCalls']!=0 or s['connectCalls']!=0)) or (expected_mode=='live' and es and (s['dnsCalls']!=1 or s['connectCalls']!=1)):raise ValueError('readback network mode')
    if s['error'] is None and (len(es)!=len(rs) or any(not e['completeCapture'] for e in es)):raise ValueError('readback incomplete success')
    if s['priorRealResponseBytes']!=p['resume']['priorRealResponseBytes'] or s['cumulativeRealResponseBytes']!=p['resume']['priorRealResponseBytes']+(s['responseBytes'] if expected_mode=='live' else 0) or s['cumulativeRealResponseBytes']>p['resume']['cumulativeResponseBytesCap']:raise ValueError('readback cumulative byte budget')
    return s
def main():
    args={}
    for arg in sys.argv[1:]:
        if not arg.startswith('--') or '=' not in arg:raise ValueError('argument')
        k,v=arg[2:].split('=',1)
        if k in args:raise ValueError('duplicate argument')
        args[k]=v
    mode=args.get('mode');out=Path(args.get('out',''))
    if not str(out).startswith('/work/') or '..' in out.parts:raise ValueError('native output')
    if set(args)!=({'mode','out','expected'} if mode=='readback' else {'mode','out','job'}):raise ValueError('argument set')
    p,_,_=current_plan()
    if mode=='readback':
        if os.environ.get('FAMS_RESEARCH_SANDBOX')!='offline-v1':raise ValueError('offline readback required')
        s=readback(out,args['expected']);print(json.dumps({'readback':True,'frames':len(s['envelopes']),'sessionError':s['error']}));return 0
    if mode not in ('fixture','live') or str(out)!='/work/bulk-universe/capture' or args['job']!=p['fixtureJob' if mode=='fixture' else 'liveJob']:raise ValueError('fixed bulk routing')
    s=capture(p,mode,out);print(json.dumps({'frames':len(s['envelopes']),'completeCaptures':sum(e['completeCapture'] for e in s['envelopes']),'responseBytes':s['responseBytes'],'error':s['error']}));return 0 if s['error'] is None else 4
if __name__=='__main__':
    try:sys.exit(main())
    except (ValueError,AssertionError,RuntimeError,OSError,common.ContractError) as e:print('BULK_UNIVERSE_REFUSED: '+str(e),file=sys.stderr);sys.exit(2)
