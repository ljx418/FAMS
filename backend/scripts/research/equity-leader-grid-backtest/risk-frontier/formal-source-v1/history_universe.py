#!/usr/bin/env python3
"""377 fixed historical-list source coverage; no economic or production capability."""
from __future__ import annotations
import hashlib,json,os,re,sys,socket,time,datetime
from pathlib import Path
REPO=Path(__file__).resolve().parents[6]
DOC=Path('docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux')
ACCEPTED={'backend/scripts/research/equity-leader-grid-backtest/risk-frontier/formal-source-v1/collector.py': (40787, 'd7bbbb6b71b09c24f32d284d8f28d08526606a37bb908960a23c04811bc09507'), 'backend/scripts/research/equity-leader-grid-backtest/risk-frontier/formal-source-v1/contracts.py': (44494, 'fed571ad022865409f8fb6d342ff070467545deacad5ee5e0e657008895ca509'), 'scripts/research-formal-source-sandbox.sh': (8108, 'fb24e7deb03e46b1a2f3e67ecf3490f380411cfc4ec6203a45d72968992c7e56'), 'backend/scripts/research/equity-leader-grid-backtest/risk-frontier/elg-d1-acquisition-wire.py': (17250, '4d405b0562d829ac7b4a61573699dca0fc613fa7a63c4ff1d1a8f0a778875630'), 'backend/scripts/research/equity-leader-grid-backtest/risk-frontier/formal-source-v1/universe.py': (40318, 'd6eda41ed5253ba832ef2ee7467a54ff49ec67ca1edceb13f21be0fb5683bc75'), 'backend/scripts/research/equity-leader-grid-backtest/risk-frontier/formal-source-v1/bulk_universe.py': (17580, 'b0f84114a964ac1ae92d72643ef896be0c6514dc5ac53366749f5c3fcfd6a4e2')}
OWN=('backend/scripts/research/equity-leader-grid-backtest/risk-frontier/formal-source-v1/history_universe.py', 'scripts/research-phase33-history-universe-sandbox.sh')
PLAN_NAME='376_PHASE_3_3_FULL_HISTORY_UNIVERSE_EXACT_PLAN.json'
PLAN_SHA='c2a7d04dc639692a6b959dc643ccbce3085a93241dcca4491071f66c0497839f'
INITIAL_ACCEPT_SHA='d1ed89e01a124c4b3141365decd7f19f99ec3a461ef3be3977b89f4419bbed3d'
INITIAL_SUMMARY_SHA='38e520b4441e0c0e182d1fa806a235b86d7c93cb0902fb0c4938ba8c5653294e'
GATE_NAME='PHASE33_HISTORY_UNIVERSE_LIVE_GATE.json'
# AUTHORITY_BEGIN: pure stdlib block copied verbatim to the outer preflight.
def digest(b):return hashlib.sha256(b).hexdigest()
def canonical(o):return json.dumps(o,sort_keys=True,separators=(',',':'),ensure_ascii=False,allow_nan=False).encode()
def strict_json(raw):
    def pairs(items):
        result={}
        for k,v in items:
            if k in result:raise ValueError('duplicate JSON key')
            result[k]=v
        return result
    def bad(_):raise ValueError('nonstandard JSON constant')
    return json.loads(raw,object_pairs_hook=pairs,parse_constant=bad)
def read_doc(name,sha=None,limit=16777216):
    path=REPO/DOC/name
    if not isinstance(name,str) or Path(name).is_absolute() or '..' in Path(name).parts:raise ValueError('metadata path')
    if any(q.is_symlink() for q in [path,*path.parents]):raise ValueError('metadata symlink')
    if path.stat().st_size>limit:raise ValueError('metadata bytes cap')
    raw=path.read_bytes()
    if sha is not None and (not isinstance(sha,str) or re.fullmatch('[0-9a-f]{64}',sha) is None or digest(raw)!=sha):raise ValueError('metadata physical hash')
    return strict_json(raw)
def authority_fields():
    path=REPO/DOC/'CURRENT_STAGE_CHECKPOINT.md'
    if path.is_symlink():raise ValueError('checkpoint symlink')
    text=path.read_text();block=text.split('## 当前状态与唯一执行权威\n',1)[1].split('\n## ',1)[0];fields={}
    for k,v in re.findall(r'^- ([A-Za-z][A-Za-z0-9]*): `([^`]+)`\s*$',block,re.M):
        if k in fields:raise ValueError('duplicate authority field')
        fields[k]=v
    return fields
def source_closure():
    return [{'path':q,'bytes':(REPO/q).stat().st_size,'sha256':digest((REPO/q).read_bytes())} for q in sorted(list(ACCEPTED)+list(OWN))]
def check_sources():
    for path,(size,sha) in ACCEPTED.items():
        raw=(REPO/path).read_bytes()
        if len(raw)!=size or digest(raw)!=sha:raise ValueError('accepted source drift')
def history_plan():
    f=authority_fields()
    if f.get('activeHistoryUniversePlan')!=PLAN_NAME or f.get('activeHistoryUniversePlanSha256')!=PLAN_SHA:raise ValueError('history plan authority')
    p=read_doc(PLAN_NAME,PLAN_SHA,524288);sid=f.get('activeHistoryUniverseSlice','')
    if re.fullmatch('0[1-7]',sid) is None:raise ValueError('history slice authority')
    return p,sid

def initial_prior():
    return {'kind':'INITIAL375','sliceId':'00','acceptancePath':'375_PHASE_3_3_BASIC_SOURCE_SHAPE_ACCEPTANCE.json','acceptanceSha256':INITIAL_ACCEPT_SHA,'summaryPath':'phase33-history-results/00-summary.json','summarySha256':INITIAL_SUMMARY_SHA}
def real_counts(s):
    c=s['cumulativeRealConsumed']
    return {'dnsCalls':c['dnsCalls'],'connectCalls':c['connectCalls'],'frames':c['frames'],'responseBytes':s['cumulativeRealResponseBytes']}
def exact_counts(c):
    if not isinstance(c,dict) or set(c)!={'dnsCalls','connectCalls','frames','responseBytes'} or any(type(v) is not int or v<0 for v in c.values()):raise ValueError('counter shape')
    return c

def business_blockers(o):
    if not isinstance(o,dict):return ['OBSERVATION_MISSING']
    blocks=list(o.get('blockingReasons',[]));fields=o.get('fields',[]);rows=o.get('records',[])
    if not isinstance(fields,list) or not fields or len(fields)!=len(set(fields)):blocks.append('FIELDS_UNKNOWN')
    if not isinstance(rows,list) or not rows:blocks.append('EMPTY_CONFIRMED_SESSION_LIST');return blocks
    if any(not isinstance(r,list) or len(r)!=len(fields) or any(v is not None and not isinstance(v,str) for v in r) for r in rows):return blocks+['ROW_SHAPE_UNKNOWN']
    if 'code' not in fields:return blocks+['CODE_MAPPING_UNKNOWN']
    codes=[r[fields.index('code')] for r in rows]
    if any(not x for x in codes):blocks.append('CODE_VALUE_UNKNOWN')
    if len(codes)!=len(set(codes)):blocks.append('DUPLICATE_CODE_VALUES')
    if len(rows)>=10000:blocks.append('PAGE_TERMINAL_UNPROVEN')
    return sorted(set(blocks))

def validate_parent(p,sid,pr):
    if not isinstance(pr,dict) or set(pr)!={'kind','sliceId','acceptancePath','acceptanceSha256','summaryPath','summarySha256'}:raise ValueError('parent descriptor')
    previous=int(sid)-1;ps=f'{previous:02d}'
    if pr['sliceId']!=ps:raise ValueError('parent order')
    if previous==0:
        if canonical(pr)!=canonical(initial_prior()):raise ValueError('initial binding')
    elif pr['kind']!='PREVIOUS_SLICE' or pr['acceptancePath']!=f'phase33-history-results/{ps}-source-result.json' or pr['summaryPath']!=f'phase33-history-results/{ps}-summary.json':raise ValueError('parent exact path')
    a=read_doc(pr['acceptancePath'],pr['acceptanceSha256']);s=read_doc(pr['summaryPath'],pr['summarySha256'])
    counts=exact_counts(real_counts(s))
    if any(s.get(k) is not False for k in ('formalDataAccepted','performanceAuthorized','productionAuthorized','universeComplete','transportAuthenticated')):raise ValueError('parent capability')
    if previous==0:
        if a['verdict']!='ACCEPTED_BASIC_SOURCE_SHAPE_ONLY' or canonical(a['parentNetworkLedger'])!=canonical(p['initialRealConsumed']) or s['mode']!='live' or canonical(counts)!=canonical(p['initialRealConsumed']):raise ValueError('initial accounting')
        return counts
    cl=source_closure();slice=p['slices'][previous-1];rs=slice['requests']
    if a.get('schemaVersion')!='elg.phase33.history-slice-source-acceptance.v1' or a.get('verdict')!='ACCEPTED_HISTORY_SLICE_SOURCE_SHAPE' or a.get('mode')!='live' or a.get('sliceId')!=ps or a.get('planSha256')!=PLAN_SHA or a.get('sourceClosureSha256')!=digest(canonical(cl)) or a.get('summarySha256')!=pr['summarySha256'] or a.get('allRequestsComplete') is not True or a.get('marketBlockers')!=[]:raise ValueError('parent acceptance')
    if any(a.get(k) is not False for k in ('formalDataAccepted','performanceAuthorized','productionAuthorized')):raise ValueError('parent acceptance capability')
    if s.get('mode')!='live' or s.get('historySliceId')!=ps or s.get('batchId')!=p['profile']+':'+ps or s.get('planSha256')!=PLAN_SHA or s.get('sourceClosure')!=cl or s.get('sourceClosureSha256')!=digest(canonical(cl)) or s.get('error') is not None:raise ValueError('parent summary identity/state')
    es=s['envelopes']
    if len(es)!=len(rs) or s['framesAttempted']!=len(rs) or s['dnsCalls']!=1 or s['connectCalls']!=1:raise ValueError('parent complete request set')
    if any(type(s.get(k)) is not int for k in ('dnsCalls','connectCalls','framesAttempted','responseBytes')):raise ValueError('parent counter types')
    total=0
    for e,r in zip(es,rs):
        if e['requestId']!=r['id'] or e['method']!=r['method'] or e['mode']!='live' or e['completeCapture'] is not True or e['error'] is not None or e['availableAt'] is not None or e['requestPath']!=r['id']+'.request' or e['responsePath']!=r['id']+'.response':raise ValueError('parent envelope identity/completeness')
        if any(not isinstance(e.get(k),str) or re.fullmatch('[0-9a-f]{64}',e[k]) is None for k in ('requestSha256','responseSha256')) or type(e['responseBytes']) is not int or not 0<e['responseBytes']<=8388608:raise ValueError('parent envelope hashes/bytes')
        if r['method']=='query_all_stock' and business_blockers(e['observation']):raise ValueError('parent market blocker')
        total+=e['responseBytes']
    before=validate_parent(p,ps,s['priorResult'])
    if canonical(s['priorRealConsumed'])!=canonical({k:before[k] for k in ('dnsCalls','connectCalls','frames')}) or s['priorRealResponseBytes']!=before['responseBytes'] or total!=s['responseBytes'] or total>16777216:raise ValueError('parent prior/response accounting')
    expected={k:before[k]+v for k,v in {'dnsCalls':1,'connectCalls':1,'frames':len(rs),'responseBytes':total}.items()}
    if canonical(counts)!=canonical(expected) or any(counts[k]>p['cumulativeCaps'][k] for k in counts):raise ValueError('parent cumulative accounting')
    return counts

def effective_limits(p,sid,before):
    exact_counts(before)
    if any(before[k]>p['cumulativeCaps'][k] for k in before):raise ValueError('parent budget already exhausted')
    count=len(p['slices'][int(sid)-1]['requests'])
    if before['dnsCalls']+1>p['cumulativeCaps']['dnsCalls'] or before['connectCalls']+1>p['cumulativeCaps']['connectCalls'] or before['frames']+count>p['cumulativeCaps']['frames']:raise ValueError('remaining call/frame budget')
    bytecap=min(p['sessionLimits']['aggregateResponseBytes'],p['cumulativeCaps']['responseBytes']-before['responseBytes'])
    if bytecap<=0:raise ValueError('remaining response bytes')
    return {**p['sessionLimits'],'frames':count,'aggregateResponseBytes':bytecap}

def validate_history_gate(g,p,sid):
    keys={'schemaVersion','batchId','owner','mode','jobId','planSha256','sliceId','sourceClosure','sourceClosureSha256','engineeringReceiptSha256','nativeReceiptSha256','requestIds','limits','priorResult','priorRealConsumed','formalDataAccepted','performanceAuthorized','productionAuthorized'}
    if not isinstance(g,dict) or set(g)!=keys:raise ValueError('history gate keys')
    slice=p['slices'][int(sid)-1]
    expected={'schemaVersion':'elg.phase33.history-universe-live.v1','batchId':p['profile'],'owner':'Codex','mode':'FIXED_HISTORY_UNIVERSE_SLICE','jobId':slice['liveJob'],'planSha256':PLAN_SHA,'sliceId':sid,'requestIds':sorted(r['id'] for r in slice['requests'])}
    if any(canonical(g.get(k))!=canonical(v) for k,v in expected.items()):raise ValueError('history gate identity')
    if any(g[k] is not False for k in ('formalDataAccepted','performanceAuthorized','productionAuthorized')):raise ValueError('history gate capability')
    if any(not isinstance(g[k],str) or re.fullmatch('[0-9a-f]{64}',g[k]) is None for k in ('engineeringReceiptSha256','nativeReceiptSha256')):raise ValueError('history gate receipt')
    cl=source_closure()
    if canonical(g['sourceClosure'])!=canonical(cl) or g['sourceClosureSha256']!=digest(canonical(cl)):raise ValueError('history gate source')
    before=validate_parent(p,sid,g['priorResult'])
    if canonical(g['priorRealConsumed'])!=canonical(before) or canonical(g['limits'])!=canonical(effective_limits(p,sid,before)):raise ValueError('history gate accounting')
    return before

def gate_from_authority(p,sid):
    f=authority_fields()
    if f.get('activeHistoryUniverseReceipt')!=GATE_NAME:raise ValueError('NO_HISTORY_UNIVERSE_GATE')
    g=read_doc(GATE_NAME,f.get('activeHistoryUniverseReceiptSha256'),524288)
    return g,validate_history_gate(g,p,sid)
# AUTHORITY_END

check_sources()
sys.path.insert(0,str(Path(__file__).parent))
import universe as u
common=u.common
transport=u.transport
wire=u.wire
WireError=u.WireError
TERMINATOR=u.TERMINATOR
request_bytes=u.request_bytes
fixture_response=u.fixture_response
FixtureSocket=u.FixtureSocket
require_native=u.require_native
def exclusive(path,data):
    # Flat capture directory: response chunks are separately bounded by the frame/session caps.
    used=sum(q.stat().st_size for q in path.parent.iterdir() if q.is_file() and not q.is_symlink())
    if used+len(data)>134217728:raise ValueError('capture artifact byte cap')
    return u.exclusive(path,data)
_CTX=None

def make_context(mode,parent=None):
    global _CTX
    p,sid=history_plan();check_sources();slice=p['slices'][int(sid)-1]
    if mode=='live' and parent is None:
        g,before=gate_from_authority(p,sid);pr=g['priorResult']
    elif mode=='live':
        pr=parent;before=validate_parent(p,sid,pr)
    else:
        pr=initial_prior();before=validate_parent(p,'01',pr)
    limits=effective_limits(p,sid,before)
    operational={'batchId':p['profile']+':'+sid,'sliceId':sid,'provider':p['provider'],'requests':slice['requests'],'fixtureJob':slice['fixtureJob'],'liveJob':slice['liveJob'],'limits':limits,'priorResult':pr,'resume':{'alreadyConsumed':{k:before[k] for k in ('dnsCalls','connectCalls','frames')},'cumulativeCaps':{k:p['cumulativeCaps'][k] for k in ('dnsCalls','connectCalls','frames')},'priorRealResponseBytes':before['responseBytes'],'cumulativeResponseBytesCap':p['cumulativeCaps']['responseBytes']}}
    _CTX=operational
    return operational

def current_plan():
    p,sid=history_plan()
    if _CTX is None or _CTX['sliceId']!=sid:raise ValueError('history context not initialized')
    return _CTX,PLAN_NAME,PLAN_SHA

def closure():return source_closure()
def read_gate(p):
    global_plan,sid=history_plan();g,before=gate_from_authority(global_plan,sid)
    current=make_context('live')
    if canonical(p)!=canonical(current):raise ValueError('operational plan differs from live gate')
    return g

def observe(raw,r):
    o=u.observe(raw,r)
    if r['method']=='query_all_stock':
        blocks=business_blockers(o)
        if blocks:raise ValueError('HISTORY_MARKET_BLOCKED:'+','.join(blocks))
    return o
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
            summary['dnsCalls']=1;event({'event':'DNS_ATTEMPT','host':p['provider']['host'],'port':10030})
            infos=socket.getaddrinfo(p['provider']['host'],10030,0,socket.SOCK_STREAM)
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
                        piece_limit=min(65536,8388608-len(raw),p['limits']['aggregateResponseBytes']-summary['responseBytes'])
                        if piece_limit<=0:raise ValueError('response byte budget exhausted before terminator')
                        try:piece=stream.recv(piece_limit)
                        except socket.timeout:continue
                        if not piece:raise EOFError('response ended before terminator')
                        if len(raw)+len(piece)>8388608 or summary['responseBytes']+len(piece)>p['limits']['aggregateResponseBytes']:raise ValueError('response byte budget exceeded')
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
    summary['historySliceId']=p['sliceId']
    summary['priorResult']=p['priorResult']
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
    if total!=s['responseBytes'] or total>p['limits']['aggregateResponseBytes'] or any(type(s[k]) is not int or not 0<=s[k]<=limit for k,limit in [('dnsCalls',1),('connectCalls',1),('framesAttempted',p['limits']['frames']),('responseBytes',p['limits']['aggregateResponseBytes'])]):raise ValueError('readback budget')
    if (expected_mode=='fixture' and (s['dnsCalls']!=0 or s['connectCalls']!=0)) or (expected_mode=='live' and es and (s['dnsCalls']!=1 or s['connectCalls']!=1)):raise ValueError('readback network mode')
    if s['error'] is None and (len(es)!=len(rs) or any(not e['completeCapture'] for e in es)):raise ValueError('readback incomplete success')
    if s['priorRealResponseBytes']!=p['resume']['priorRealResponseBytes'] or s['cumulativeRealResponseBytes']!=p['resume']['priorRealResponseBytes']+(s['responseBytes'] if expected_mode=='live' else 0) or s['cumulativeRealResponseBytes']>p['resume']['cumulativeResponseBytesCap']:raise ValueError('readback cumulative byte budget')
    if s.get('historySliceId')!=p['sliceId'] or common.canonical_bytes(s.get('priorResult'))!=common.canonical_bytes(p['priorResult']):raise ValueError('readback history parent/slice')
    return s

def main():
    args={}
    for a in sys.argv[1:]:
        if not a.startswith('--') or '=' not in a:raise ValueError('argument')
        k,v=a[2:].split('=',1)
        if k in args:raise ValueError('duplicate argument')
        args[k]=v
    mode=args.get('mode');out=Path(args.get('out',''))
    if not str(out).startswith('/work/') or '..' in out.parts:raise ValueError('output path')
    if mode=='readback':
        if set(args)!={'mode','out','expected'} or os.environ.get('FAMS_RESEARCH_SANDBOX')!='offline-v1' or args['expected'] not in ('fixture','live'):raise ValueError('readback command')
        saved=strict_json((out/'summary.json').read_bytes());make_context(args['expected'],saved.get('priorResult') if args['expected']=='live' else None)
        s=readback(out,args['expected']);print(json.dumps({'readback':True,'frames':len(s['envelopes']),'error':s['error']}));return 0
    if mode not in ('fixture','live') or set(args)!={'mode','out','job'}:raise ValueError('capture command')
    p=make_context(mode)
    if str(out)!='/work/history-universe/capture' or args['job']!=p['fixtureJob' if mode=='fixture' else 'liveJob']:raise ValueError('fixed history routing')
    s=capture(p,mode,out);print(json.dumps({'sliceId':p['sliceId'],'frames':len(s['envelopes']),'responseBytes':s['responseBytes'],'error':s['error']}));return 0 if s['error'] is None else 4
if __name__=='__main__':
    try:sys.exit(main())
    except (ValueError,AssertionError,RuntimeError,OSError,KeyError,common.ContractError) as e:print('HISTORY_UNIVERSE_REFUSED: '+str(e),file=sys.stderr);sys.exit(2)
