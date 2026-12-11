#!/usr/bin/env python3
"""Frozen historical-universe capability probe; never a complete universe or performance."""
from __future__ import annotations
import hashlib,json,os,re,sys,subprocess,shutil,socket,time,datetime,importlib.util,inspect,ast,textwrap
from pathlib import Path
REPO=Path(__file__).resolve().parents[6]
DOC=Path('docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux')
OWN=('backend/scripts/research/equity-leader-grid-backtest/risk-frontier/formal-source-v1/universe.py','scripts/research-phase33-universe-sandbox.sh')
WIRE='backend/scripts/research/equity-leader-grid-backtest/risk-frontier/elg-d1-acquisition-wire.py'
ACCEPTED={
 'backend/scripts/research/equity-leader-grid-backtest/risk-frontier/formal-source-v1/collector.py':(40787,'d7bbbb6b71b09c24f32d284d8f28d08526606a37bb908960a23c04811bc09507'),
 'backend/scripts/research/equity-leader-grid-backtest/risk-frontier/formal-source-v1/contracts.py':(44494,'fed571ad022865409f8fb6d342ff070467545deacad5ee5e0e657008895ca509'),
 'scripts/research-formal-source-sandbox.sh':(8108,'fb24e7deb03e46b1a2f3e67ecf3490f380411cfc4ec6203a45d72968992c7e56'),
 WIRE:(17250,'4d405b0562d829ac7b4a61573699dca0fc613fa7a63c4ff1d1a8f0a778875630'),
}
PROVIDER={'host':'public-api.baostock.com','port':10030,'tls':False,'access':'SDK public anonymous defaults only; no user credential/key','sdkVersion':'0.9.1','moduleVersion':'00.9.10'}
RESUME={'priorPlanSha256': '58e3634bf6274663574c2cbc54949ea1da67216a0368636d913b4e2f215837d8', 'priorGateSha256': 'deac4387e2612ced45abcec6f6146d6abefab814b27d6c8b72743f171518b260', 'failedSummarySha256': 'a3c201719b0ac06da06f0bcd7566237fc5e6a33f497c99c5f94c084ef58edb51', 'alreadyConsumed': {'dnsCalls': 1, 'connectCalls': 1, 'frames': 1}, 'cumulativeCaps': {'dnsCalls': 2, 'connectCalls': 2, 'frames': 9}}
LIMITS={'dnsCalls':1,'connectCalls':1,'frames':8,'requestBytesPerFrame':4096,'responseBytesPerFrame':8388608,'aggregateResponseBytes':33554432,'jobSeconds':900,'connectSeconds':5,'responseSeconds':15,'retries':0,'reconnects':0,'automaticNextPages':0}
def digest(data):
    return hashlib.sha256(data).hexdigest()


def strict_json(data):
    def pairs(items):
        result = {}
        for k, v in items:
            if k in result:
                raise ValueError('duplicate JSON key')
            result[k] = v
        return result
    def constant(_):
        raise ValueError('nonstandard JSON constant')
    return json.loads(data, object_pairs_hook=pairs, parse_constant=constant)


def expected_requests():
    return [dict(id='LOGIN',method='login',requestType='00',responseType='01',arguments=['anonymous','123456','0']),dict(id='GLOBAL-STOCK-BASIC',method='query_stock_basic',requestType='45',responseType='46',page=1,perPage=10000,code='',codeName='')]+[dict(id='ALL-'+d,method='query_all_stock',requestType='35',responseType='36',page=1,perPage=10000,day=d) for d in ['2026-03-03','2026-10-16','2026-10-19','2026-10-27','2026-10-28']]+[dict(id='LOGOUT',method='logout',requestType='02',responseType='03',timestampPolicy='actualUTC14digitsNoMarketMeaning')]


def validate_plan(p):
    keys={'schemaVersion','batchId','owner','provider','fixtureJob','liveJob','requests','limits','formalDataAccepted','performanceAuthorized','productionAuthorized','resume'}
    if not isinstance(p,dict) or set(p)!=keys:raise ValueError('plan keys')
    if p['schemaVersion']!='elg.phase33.universe-source-plan.v1' or p['batchId']!='HISTORICAL-UNIVERSE-CAPABILITY-RESUME-01' or p['owner']!='Codex':raise ValueError('plan identity')
    if p['resume']!=RESUME or any(type(v) is not int for k in ('alreadyConsumed','cumulativeCaps') for v in p['resume'][k].values()):raise ValueError('resume authority/consumption/caps')
    if p['provider']!=PROVIDER or type(p['provider'].get('port')) is not int or p['provider']['tls'] is not False:raise ValueError('provider scope')
    if p['limits']!=LIMITS or any(type(x) is not int for x in p['limits'].values()):raise ValueError('probe limits')
    if p['requests']!=expected_requests():raise ValueError('exact request set')
    for r in p['requests']:
        if 'page' in r and (type(r['page']) is not int or type(r['perPage']) is not int):raise ValueError('page types')
    for k in ('formalDataAccepted','performanceAuthorized','productionAuthorized'):
        if p[k] is not False:raise ValueError('plan capability')
    for k in ('fixtureJob','liveJob'):
        if not isinstance(p[k],str) or not re.fullmatch(r'elg-phase33-[A-Za-z0-9][A-Za-z0-9._-]{0,63}',p[k]):raise ValueError('unsafe job')
    if p['fixtureJob']==p['liveJob']:raise ValueError('same jobs')
    return p


for rel,(size,sha) in ACCEPTED.items():
    raw=(REPO/rel).read_bytes()
    if len(raw)!=size or digest(raw)!=sha:raise RuntimeError('accepted source drift: '+rel)
sys.path.insert(0,str(Path(__file__).parent))
import collector as transport
import contracts as common
spec=importlib.util.spec_from_file_location('phase33_accepted_wire',REPO/WIRE)
wire=importlib.util.module_from_spec(spec);sys.modules[spec.name]=wire;spec.loader.exec_module(wire)
# All decoder dependencies are bound to the accepted codec. Only response type36 is new.
WireError=wire.WireError
ResponseFrame=wire.ResponseFrame
MAX_WIRE_BYTES=wire.MAX_WIRE_BYTES
MAX_DECOMPRESSED_BYTES=wire.MAX_DECOMPRESSED_BYTES
MESSAGE_HEADER_LENGTH=wire.MESSAGE_HEADER_LENGTH
MESSAGE_SPLIT=wire.MESSAGE_SPLIT
CLIENT_VERSION=wire.CLIENT_VERSION
COMPRESSED_MESSAGE_TYPES=wire.COMPRESSED_MESSAGE_TYPES
TERMINATOR=wire.TERMINATOR
decompress_bounded=wire.decompress_bounded
import zlib

def decode_response(raw: bytes, profile: str = "STRICT") -> ResponseFrame:
    """Decode and validate one response frame.

    The decode refuses a frame that is too large, a frame without a header, a frame
    whose announced body length does not match the body, a frame whose decompressed
    body exceeds the frozen limit and a frame that carries a second hidden message.
    """
    if profile not in ("STRICT", "FULL_POOL_DIAGNOSTIC_V1_4"):
        raise WireError("unknown diagnostic profile")
    if len(raw) > MAX_WIRE_BYTES:
        raise WireError("the response frame exceeds the frozen wire limit")
    if len(raw) < MESSAGE_HEADER_LENGTH:
        raise WireError("the response frame is shorter than a header")
    header_bytes = raw[:MESSAGE_HEADER_LENGTH]
    try:
        header_text = header_bytes.decode("utf-8")
    except UnicodeDecodeError as error:
        raise WireError("the response header is not valid UTF-8") from error
    parts = header_text.split(MESSAGE_SPLIT)
    if len(parts) != 3:
        raise WireError("the response header does not carry three fields")
    if parts[0] != CLIENT_VERSION:
        raise WireError("the response carries an unknown server version")
    message_type = parts[1]
    if not message_type.isdigit() or len(message_type) != 2:
        raise WireError("the response carries an unknown message type")
    if not parts[2].isdigit():
        raise WireError("the response header carries a non numeric body length")
    announced = int(parts[2])
    if message_type not in {'01','03','04','14','16','34','36','46','96'}:raise WireError('unknown response message type')
    if len(parts[2])!=10 or not header_bytes.isascii():raise WireError('response header is not canonical ASCII')
    if not raw.endswith(TERMINATOR):raise WireError('response carries no terminator')
    payload=raw[MESSAGE_HEADER_LENGTH:-len(TERMINATOR)]
    compressed=message_type in COMPRESSED_MESSAGE_TYPES
    if compressed:
        if announced>len(payload):raise WireError('compressed response body length mismatch')
        wire_body=payload[:announced];suffix=payload[announced:]
        try:body_bytes=decompress_bounded(wire_body)
        except zlib.error as error:raise WireError('compressed response does not decompress') from error
    else:
        try:text=payload.decode('utf-8')
        except UnicodeDecodeError as error:raise WireError('response body is not strict UTF-8') from error
        if len(text)<announced:raise WireError('uncompressed response character length mismatch')
        wire_body=text[:announced].encode('utf-8');suffix=payload[len(wire_body):];body_bytes=wire_body
    assurance="NOT_PRESENT"
    opaque=False
    if suffix and compressed and profile=="FULL_POOL_DIAGNOSTIC_V1_4" and suffix[:1]==b"\x01" and suffix[-1:]==b"\n":
        digits=suffix[1:-1]
        opaque=bool(digits and digits.isdigit() and len(digits)<=10 and (len(digits)==1 or digits[:1]!=b"0") and int(digits)<=0xffffffff)
    if opaque:
        assurance="OPAQUE_PROVIDER_TRAILER_UNVERIFIED"
    elif suffix:
        text=suffix[1:] if suffix[:1]==b'\x01' else b''
        if not text or not text.isdigit() or len(text)>10 or (len(text)>1 and text[:1]==b'0') or int(text)>0xffffffff:raise WireError('unknown response CRC32 suffix')
        if int(text)!=(zlib.crc32(header_bytes+wire_body)&0xffffffff):raise WireError('response CRC32 checksum mismatch')
        assurance="IEEE_CRC32_VERIFIED"
    if len(body_bytes)>MAX_DECOMPRESSED_BYTES:raise WireError('response body exceeds decompression limit')
    try:body=body_bytes.decode('utf-8')
    except UnicodeDecodeError as error:raise WireError('response body is not strict UTF-8') from error
    trailing=suffix+TERMINATOR;terminated=True
    return ResponseFrame(
        message_type=message_type,
        body=body,
        body_length=announced,
        compressed=compressed,
        terminated=terminated,
        raw=raw,
        trailing=trailing,
        checksum_assurance=assurance,
    )


def closure():
    return [{'path': str(p), 'bytes': (REPO/p).stat().st_size, 'sha256': digest((REPO/p).read_bytes())}
            for p in sorted(list(ACCEPTED) + list(OWN))]

def current_plan():
    fields=common.read_authority_block((REPO/common.CHECKPOINT_RELATIVE_PATH).read_text())
    relative=fields.get('activeUniversePlan','')
    if not re.fullmatch(r'phase33-universe/[0-9]{2}\.json',relative):raise ValueError('batch path')
    common.reject_symlink_ancestors(str(REPO/DOC/relative))
    raw=(REPO/DOC/relative).read_bytes()
    if len(raw)>524288 or digest(raw)!=fields.get('activeUniversePlanSha256'):raise ValueError('batch physical hash')
    return validate_plan(strict_json(raw)), relative, digest(raw)


def validate_gate(r,p,plan_sha):
    keys={'schemaVersion','batchId','owner','mode','jobId','planSha256','sourceClosure','sourceClosureSha256','engineeringReceiptSha256','nativeReceiptSha256','requestIds','limits','formalDataAccepted','performanceAuthorized','productionAuthorized'}
    if not isinstance(r,dict) or set(r)!=keys:raise ValueError('gate keys')
    expected={'schemaVersion':'elg.phase33.universe-live.v1','batchId':p['batchId'],'owner':'Codex','mode':'FIXED_UNIVERSE_PROBE','jobId':p['liveJob'],'planSha256':plan_sha}
    if any(r[k]!=v for k,v in expected.items()):raise ValueError('gate identity')
    if any(r[k] is not False for k in ('formalDataAccepted','performanceAuthorized','productionAuthorized')):raise ValueError('gate capability')
    for k in ('engineeringReceiptSha256','nativeReceiptSha256'):
        if not isinstance(r[k],str) or not common.is_digest(r[k]):raise ValueError('gate receipt')
    if r['sourceClosure']!=closure() or r['sourceClosureSha256']!=digest(common.canonical_bytes(closure())):raise ValueError('gate source drift')
    if r['requestIds']!=sorted(x['id'] for x in p['requests']) or r['limits']!=p['limits']:raise ValueError('gate requests/limits')
    return r


def read_gate(p):
    actual,_,plan_sha=current_plan()
    if actual!=p:raise ValueError('current batch changed')
    fields=common.read_authority_block((REPO/common.CHECKPOINT_RELATIVE_PATH).read_text())
    if fields.get('activeUniverseReceipt')!='PHASE33_UNIVERSE_LIVE_GATE.json':raise ValueError('NO_UNIVERSE_GATE')
    raw=(REPO/DOC/fields['activeUniverseReceipt']).read_bytes()
    if digest(raw)!=fields.get('activeUniverseReceiptSha256'):raise ValueError('gate physical hash')
    return validate_gate(strict_json(raw),p,plan_sha)


def require_native(mode):
    status = Path('/proc/self/status').read_text()
    if (os.environ.get('FAMS_PHASE33_SANDBOX') != mode or os.getpid() != 1
            or 'CapEff:\t0000000000000000' not in status or 'NoNewPrivs:\t1' not in status):
        raise ValueError('native boundary required')

def exclusive(path,data):
    with path.open('xb') as f:f.write(data);f.flush();os.fsync(f.fileno())


def request_bytes(r):
    parts=[r['method'],'anonymous']
    if r['method']=='login':parts+=['123456','0']
    elif r['method']=='logout':parts+=[datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%d%H%M%S')]
    else:
        parts += [str(r['page']),str(r['perPage'])]
        parts += [r['day']] if r['method']=='query_all_stock' else [r['code'],r['codeName']]
    raw=wire.encode_request(r['requestType'],MESSAGE_SPLIT.join(parts))
    f=wire.decode_request(raw)
    if f.message_type!=r['requestType'] or list(f.segments)!=parts or len(raw)>4096:raise ValueError('request frame identity')
    return raw


def observe(raw,r):
    f=decode_response(raw,'STRICT')
    if f.message_type!=r['responseType']:raise ValueError('response type differs')
    a=f.body.split(MESSAGE_SPLIT)  # exact length-delimited body, no invented newline
    if len(a)<2 or a[0]!='0':raise ValueError('provider error: '+str(a[:2]))
    if len(a)<4 or a[2]!=r['method'] or a[3]!='anonymous':raise ValueError('response method/user differs')
    known=4 if r['method'] in ('login','logout') else (9 if r['method']=='query_all_stock' else 10)
    if len(a)<known:raise ValueError('response known prefix incomplete')
    tail=a[known:]
    result={'checksumAssurance':f.checksum_assurance,'transportAuthenticated':False,'universeComplete':False,'fields':[],'records':[],'schemaStatus':'CONTROL_RESPONSE','opaqueTail':tail,'blockingReasons':['UNINTERPRETED_RESPONSE_TAIL'] if tail else []}
    if r['method'] in ('login','logout'):
        return result
    count=9 if r['method']=='query_all_stock' else 10
    if len(a)<count or a[4]!=str(r['page']) or a[5]!=str(r['perPage']):raise ValueError('response shape/page differs')
    if r['method']=='query_all_stock':
        if a[7]!=r['day']:raise ValueError('response day differs')
        field_text=a[8]
    else:
        if a[7]!=r['code'] or a[8]!=r['codeName']:raise ValueError('response basic arguments differ')
        field_text=a[9]
    fields=field_text.split(',')
    if not fields or any(not x or x.strip()!=x for x in fields) or len(fields)!=len(set(fields)):raise ValueError('empty/duplicate fields')
    payload=strict_json(a[6])
    if not isinstance(payload,dict) or set(payload)!={'record'} or not isinstance(payload['record'],list):raise ValueError('record JSON shape')
    rows=payload['record']
    if any(not isinstance(row,list) or len(row)!=len(fields) or any(v is not None and not isinstance(v,str) for v in row) for row in rows):raise ValueError('record width/value differs')
    if len(rows)>r['perPage']:raise ValueError('record count exceeds page')
    blocks=list(result['blockingReasons'])
    if len(rows)==r['perPage']:blocks.append('PAGE_TERMINAL_UNPROVEN')
    if 'code' in fields:
        pos=fields.index('code');codes=[row[pos] for row in rows]
        if any(not c for c in codes):blocks.append('CODE_VALUE_UNKNOWN')
        if len(codes)!=len(set(codes)):blocks.append('DUPLICATE_CODE_VALUES')
    else:blocks.append('CODE_MAPPING_UNKNOWN')
    schema='SCHEMA_OBSERVED_SEMANTICS_UNKNOWN'
    if r['method']=='query_stock_basic':
        missing=sorted(set(wire.BASIC_FIELDS.split(','))-set(fields))
        schema='SCHEMA_INCOMPLETE' if missing else 'BASIC_FIELDS_OBSERVED_SEMANTICS_UNQUALIFIED'
        if missing:blocks.append('MISSING_BASIC_FIELDS:'+','.join(missing))
    result.update(fields=fields,records=rows,schemaStatus=schema,blockingReasons=blocks)
    return result


def fixture_response(r,rows=None,fields=None,tail=None):
    a=['0','fixture only',r['method'],'anonymous']
    if r['method'] not in ('login','logout'):
        if fields is None:fields=wire.BASIC_FIELDS if r['method']=='query_stock_basic' else 'code,tradeStatus,code_name'
        if rows is None:rows=[['sh.600000','浦发银行','1999-11-10','','1','1']] if r['method']=='query_stock_basic' else [['sh.600000','1','浦发银行'],['sz.000001',None,'平安银行']]
        a += [str(r['page']),str(r['perPage']),wire.record_json(rows)]
        a += [r['day'],fields] if r['method']=='query_all_stock' else [r['code'],r['codeName'],fields]
    return wire.encode_response(r['responseType'],MESSAGE_SPLIT.join(a+(tail or [])),with_crc=True)


class FixtureSocket:
    """In-memory byte stream, not a real provider or network."""
    def __init__(self,responses):self.responses=list(responses);self.current=b'';self.sent=[];self.connects=[]
    def settimeout(self,_):pass
    def connect(self,a):self.connects.append(a)
    def sendall(self,b):
        if self.current or not self.responses:raise ValueError('fixture stream request order')
        self.sent.append(b);self.current=self.responses.pop(0)
    def recv(self,size):
        b=self.current[:size];self.current=self.current[size:];return b
    def close(self):pass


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
                    stream.settimeout(1);stream.sendall(request);deadline=time.monotonic()+15
                    while not raw.endswith(TERMINATOR):
                        remaining=deadline-time.monotonic()
                        if remaining<=0:raise TimeoutError('response hard deadline')
                        stream.settimeout(min(1,remaining))
                        piece_limit=min(65536,8388608-len(raw),33554432-summary['responseBytes'])
                        if piece_limit<=0:raise ValueError('response byte budget exhausted before terminator')
                        try:piece=stream.recv(piece_limit)
                        except socket.timeout:continue
                        if not piece:raise EOFError('response ended before terminator')
                        if len(raw)+len(piece)>8388608 or summary['responseBytes']+len(piece)>33554432:raise ValueError('response byte budget exceeded')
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
    if total!=s['responseBytes'] or total>33554432 or any(type(s[k]) is not int or not 0<=s[k]<=limit for k,limit in [('dnsCalls',1),('connectCalls',1),('framesAttempted',8),('responseBytes',33554432)]):raise ValueError('readback budget')
    if (expected_mode=='fixture' and (s['dnsCalls']!=0 or s['connectCalls']!=0)) or (expected_mode=='live' and es and (s['dnsCalls']!=1 or s['connectCalls']!=1)):raise ValueError('readback network mode')
    if s['error'] is None and (len(es)!=len(rs) or any(not e['completeCapture'] for e in es)):raise ValueError('readback incomplete success')
    return s


def verify(p,out):
    if os.environ.get('FAMS_RESEARCH_SANDBOX')!='offline-v1':raise ValueError('offline sandbox required')
    out.mkdir(parents=True,exist_ok=False);checks={}
    def rejected(label,fn):
        try:fn();checks[label]=False
        except (ValueError,AssertionError,WireError,OSError,common.ContractError,UnicodeError):checks[label]=True
    checks['U1_exact_plan']=validate_plan(p)==p
    for label,fn in [('host',lambda x:x['provider'].update(host='localhost')),('port',lambda x:x['provider'].update(port=443)),('extra',lambda x:x.update(extra=True)),('method',lambda x:x['requests'][2].update(method='query_history_k_data_plus')),('day',lambda x:x['requests'][2].update(day='2026-11-12')),('page',lambda x:x['requests'][1].update(page=2)),('basic_filter',lambda x:x['requests'][1].update(code='sh.600000')),('job',lambda x:x.update(liveJob='../../escape')),('capability',lambda x:x.update(formalDataAccepted=True)),('budget',lambda x:x['limits'].update(frames=99)),('resume_missing',lambda x:x.pop('resume')),('consumption_forgery',lambda x:x['resume']['alreadyConsumed'].update(frames=0)),('cumulative_cap_forgery',lambda x:x['resume']['cumulativeCaps'].update(frames=10)),('prior_gate_forgery',lambda x:x['resume'].update(priorGateSha256='0'*64)),('duplicate',lambda x:x['requests'].append(x['requests'][2]))]:
        bad=json.loads(json.dumps(p));fn(bad);rejected('U1_'+label,lambda:validate_plan(bad))
    rejected('U1_duplicate_json',lambda:strict_json('{"a":1,"a":2}'))
    original=ast.parse(textwrap.dedent(inspect.getsource(wire.decode_response)));adapted=ast.parse(textwrap.dedent(inspect.getsource(decode_response)));sets=[n for n in ast.walk(adapted) if isinstance(n,ast.Set) and any(isinstance(v,ast.Constant) and v.value=='36' for v in n.elts)]
    assert len(sets)==1;sets[0].elts=[v for v in sets[0].elts if not (isinstance(v,ast.Constant) and v.value=='36')]
    checks['U2_AST_only_type36']=ast.dump(original)==ast.dump(adapted)
    r=p['requests'][2];raw=fixture_response(r);frame=decode_response(raw)
    checks['U2_type35_36_UTF8']=wire.decode_request(request_bytes(r)).message_type=='35' and frame.message_type=='36' and not frame.compressed and '浦发银行' in frame.body and frame.checksum_assurance=='IEEE_CRC32_VERIFIED'
    bare=wire.encode_response('36',frame.body,with_crc=False)
    checks['U2_no_CRC_honest']=observe(bare,r)['checksumAssurance']=='NOT_PRESENT' and observe(bare,r)['transportAuthenticated'] is False
    real=b'00.9.10\x0101\x0100000000430\x01success\x01login\x01anonymous\x0120261112024953045\x012443537721<![CDATA[]]>\n'
    if digest(real)!='cd372afd1ed7c71f53152cc155938c29a668463b5f6f6e0423b290de75b2b655':raise ValueError('real packet literal drift')
    seen=observe(real,p['requests'][0])
    checks['U2_actual_88B_login_replay']=seen['checksumAssurance']=='IEEE_CRC32_VERIFIED' and seen['opaqueTail']==['20261112024953045'] and 'UNINTERPRETED_RESPONSE_TAIL' in seen['blockingReasons'] and not seen['universeComplete']
    checks['U2_no_tail_body_supported']=observe(fixture_response(p['requests'][0]),p['requests'][0])['opaqueTail']==[]
    for req in [p['requests'][1],r]:
        o=observe(fixture_response(req,tail=['opaque','20261112024953045']),req)
        checks['U2_tail_preserved_'+req['method']]=o['opaqueTail']==['opaque','20261112024953045'] and 'UNINTERPRETED_RESPONSE_TAIL' in o['blockingReasons'] and not o['universeComplete']
    f=decode_response(real);bad=wire.encode_response('01',f.body.replace('anonymous','other'),with_crc=True)
    rejected('U2_real_control_user_tamper',lambda:observe(bad,p['requests'][0]))

    for label,bad in [('type',wire.encode_response('34',frame.body)),('day',wire.encode_response('36',frame.body.replace(r['day'],'2026-03-04'))),('page',wire.encode_response('36',frame.body.replace('\x011\x0110000\x01','\x012\x0110000\x01'))),('trailing',raw+b'X'),('UTF8',b'00.9.10\x0136\x010000000001'+b'\xff'+TERMINATOR)]:
        rejected('U2_'+label,lambda:observe(bad,r))
    prefix=raw[:-len(TERMINATOR)];payload,crc=prefix.rsplit(b'\x01',1);bad=payload+b'\x01'+str((int(crc)+1)%4294967296).encode()+TERMINATOR
    rejected('U2_bad_CRC',lambda:observe(bad,r))
    data=capture(p,'fixture',out/'fixture',native=False)
    checks['U3_fixture_pipeline']=data['error'] is None and len(data['envelopes'])==8 and data['framesAttempted']==8 and all(e['completeCapture'] for e in data['envelopes'])
    checks['U3_NULL_preserved']=data['envelopes'][2]['observation']['records'][1][1] is None
    checks['U3_semantics_not_promoted']=all(not e['observation']['universeComplete'] and not e['observation']['transportAuthenticated'] for e in data['envelopes']) and data['envelopes'][2]['observation']['schemaStatus']=='SCHEMA_OBSERVED_SEMANTICS_UNKNOWN'
    proc=subprocess.run([sys.executable,'-B',str(Path(__file__)),'--mode=readback','--out='+str(out/'fixture'),'--expected=fixture'],capture_output=True,text=True,timeout=20)
    checks['U3_new_process_readback']=proc.returncode==0
    rejected('U3_exclusive_job_output',lambda:capture(p,'fixture',out/'fixture',native=False))
    partial=fixture_response(p['requests'][0])[:-3];s=capture(p,'fixture',out/'partial',native=False,fixture_responses=[partial])
    checks['U3_partial_stop_no_retry']=s['framesAttempted']==1 and len(s['envelopes'])==1 and s['error'] is not None and (out/'partial/LOGIN.response.partial').read_bytes()==partial and not s['envelopes'][0]['completeCapture'] and readback(out/'partial','fixture')==s
    large=b'x'*8388609;s=capture(p,'fixture',out/'oversize',native=False,fixture_responses=[large])
    checks['U3_byte_cap_preserves_prefix']=s['framesAttempted']==1 and s['responseBytes']==8388608 and (out/'oversize/LOGIN.response.partial').stat().st_size==8388608 and s['error'] is not None
    old_time=time.monotonic;old_recv=FixtureSocket.recv;clock=[0]
    try:
        def advance():clock[0]+=10;return clock[0]
        def timeout_recv(self,size):raise socket.timeout('fixture timeout')
        time.monotonic=advance;FixtureSocket.recv=timeout_recv;s=capture(p,'fixture',out/'deadline',native=False)
        checks['U3_hard_deadline']=s['framesAttempted']==1 and 'hard deadline' in s['envelopes'][0]['error']
    finally:time.monotonic=old_time;FixtureSocket.recv=old_recv
    old_time=time.monotonic;clock=iter([0,0,16])
    try:
        time.monotonic=lambda:next(clock)
        full=fixture_response(p['requests'][0]);s=capture(p,'fixture',out/'late-final-chunk',native=False,fixture_responses=[full])
        checks['U3_final_terminated_chunk_late']=s['framesAttempted']==1 and not s['envelopes'][0]['completeCapture'] and 'hard deadline after receive/persistence' in s['envelopes'][0]['error'] and (out/'late-final-chunk/LOGIN.response.partial').read_bytes()==full and not (out/'late-final-chunk/LOGIN.response').exists()
    finally:time.monotonic=old_time
    for label,fields,rows in [('missing_code','tradeStatus,code_name',[['1','浦发银行']]),('duplicate_code','code,tradeStatus,code_name',[['sh.600000','1','a'],['sh.600000','0','b']]),('full_page','code,tradeStatus,code_name',[['sh.600000','1','a']]*10000)]:
        o=observe(fixture_response(r,rows,fields),r)
        expected={'missing_code':'CODE_MAPPING_UNKNOWN','duplicate_code':'DUPLICATE_CODE_VALUES','full_page':'PAGE_TERMINAL_UNPROVEN'}[label]
        checks['U3_'+label]=expected in o['blockingReasons'] and not o['universeComplete']
    for label,fields,rows in [('empty_fields','',[['x']]),('duplicate_fields','code,code',[['x','y']]),('width','code,tradeStatus',[['x']])]:
        rejected('U3_'+label,lambda:observe(fixture_response(r,rows,fields),r))
    basic=p['requests'][1];o=observe(fixture_response(basic,[['a','b','c','d','e']],','.join(wire.BASIC_FIELDS.split(',')[:-1])),basic)
    checks['U3_missing_basic_field']=o['schemaStatus']=='SCHEMA_INCOMPLETE' and 'MISSING_BASIC_FIELDS:status' in o['blockingReasons']
    c=closure();plan_sha=current_plan()[2]
    g=dict(schemaVersion='elg.phase33.universe-live.v1',batchId=p['batchId'],owner='Codex',mode='FIXED_UNIVERSE_PROBE',jobId=p['liveJob'],planSha256=plan_sha,sourceClosure=c,sourceClosureSha256=digest(common.canonical_bytes(c)),engineeringReceiptSha256='a'*64,nativeReceiptSha256='b'*64,requestIds=sorted(x['id'] for x in p['requests']),limits=p['limits'],formalDataAccepted=False,performanceAuthorized=False,productionAuthorized=False)
    checks['U4_valid_gate']=validate_gate(g,p,plan_sha)==g
    for k,v in [('owner','OTHER'),('sourceClosureSha256','0'*64),('planSha256','0'*64),('formalDataAccepted',True)]:
        bad=dict(g);bad[k]=v;rejected('U4_gate_'+k,lambda:validate_gate(bad,p,plan_sha))
    rejected('U4_inner_missing_gate',lambda:capture(p,'live',out/'denied'))
    checks['U4_inner_no_output']=not (out/'denied').exists()
    launcher=REPO/OWN[1];cli=['bash',str(launcher)]
    proc=subprocess.run(cli+['--mode=live','--job='+p['liveJob'],'--out=/work/universe/capture'],capture_output=True,text=True,timeout=20)
    checks['U4_outer_missing_gate_no_job']=proc.returncode!=0 and 'NO_UNIVERSE_GATE' in proc.stderr and not (Path.home()/'.local/share/fams-research/jobs'/p['liveJob']).exists()
    for label,args in [('job',['--mode=fixture','--job=OTHER','--out=/work/universe/capture']),('out',['--mode=fixture','--job='+p['fixtureJob'],'--out=/work/other']),('command',['--command=python'])]:
        proc=subprocess.run(cli+args,capture_output=True,text=True,timeout=20);checks['U1_CLI_'+label]=proc.returncode==2
    checks['U4_receipt_metadata_mapping']='${CHECKPOINT_RELATIVE%/*}/PHASE33_UNIVERSE_LIVE_GATE.json' in launcher.read_text()
    fake=out/'authority';target=fake/common.CHECKPOINT_RELATIVE_PATH;target.parent.mkdir(parents=True,exist_ok=True);rel=current_plan()[1];pp=fake/DOC/rel;pp.parent.mkdir(parents=True,exist_ok=True);pp.write_bytes((REPO/DOC/rel).read_bytes())
    for path in list(ACCEPTED)+list(OWN):
        q=fake/path;q.parent.mkdir(parents=True,exist_ok=True);q.write_bytes((REPO/path).read_bytes())
    base='## 当前状态与唯一执行权威\n- activeUniversePlan: `'+rel+'`\n- activeUniversePlanSha256: `'+plan_sha+'`\n- activeUniverseReceipt: `none`\n- activeUniverseReceiptSha256: `none`\n'
    target.write_text(base+'\n## history\n- activeUniverseReceipt: `PHASE33_UNIVERSE_LIVE_GATE.json`\n- activeUniverseReceiptSha256: `'+('a'*64)+'`\n')
    preflight=launcher.read_text().split("<<'PREFLIGHT'\n",1)[1].split('\nPREFLIGHT\n',1)[0]
    def outer(mode):return subprocess.run([sys.executable,'-B','-c',preflight,str(fake),mode,p['fixtureJob' if mode=='fixture' else 'liveJob']],capture_output=True,text=True,timeout=20)
    q=outer('live');checks['U4_outer_history_refused']=q.returncode!=0 and 'NO_UNIVERSE_GATE' in q.stderr
    target.write_text(base.replace('`none`','`PHASE33_UNIVERSE_LIVE_GATE.json`',1).replace('`none`','`'+digest(common.canonical_bytes(g))+'`',1));(fake/DOC/'PHASE33_UNIVERSE_LIVE_GATE.json').write_bytes(common.canonical_bytes(g))
    checks['U4_outer_valid_gate']=outer('live').returncode==0
    source=fake/OWN[0];source.write_bytes(source.read_bytes()+b'\n# drift\n');checks['U4_outer_source_drift']=outer('live').returncode!=0
    for kind in ('mode','plan','body','request','envelope','network_count','cumulative_count','observation'):
        d=out/('tamper-'+kind);shutil.copytree(out/'fixture',d);s=strict_json((d/'summary.json').read_bytes());e=s['envelopes'][2]
        if kind=='mode':s['mode']='live'
        elif kind=='plan':s['planSha256']='0'*64
        elif kind=='body':(d/e['responsePath']).write_bytes((d/e['responsePath']).read_bytes()+b'x')
        elif kind=='request':(d/e['requestPath']).write_bytes((d/e['requestPath']).read_bytes()+b'x')
        elif kind=='network_count':s['dnsCalls']=-1
        elif kind=='cumulative_count':s['cumulativeRealConsumed']['frames']=-1
        elif kind=='observation':
            e['observation']['records'][0][2]='forged';(d/(e['requestId']+'.envelope.json')).write_bytes(common.canonical_bytes(e))
        else:(d/(e['requestId']+'.envelope.json')).write_bytes(b'{}')
        (d/'summary.json').write_bytes(common.canonical_bytes(s));rejected('U3_readback_'+kind,lambda:readback(d,'fixture'))
    result={'checks':checks,'passed':all(checks.values()),'sourceClosure':closure(),'planSha256':plan_sha,'networkRequests':0,'formalDataAccepted':False,'performanceAuthorized':False,'productionAuthorized':False}
    exclusive(out/'verify.json',common.canonical_bytes(result));return result


def main():
    args={}
    for arg in sys.argv[1:]:
        if not arg.startswith('--') or '=' not in arg:raise ValueError('argument')
        k,v=arg[2:].split('=',1)
        if k in args:raise ValueError('duplicate argument')
        args[k]=v
    mode=args.get('mode');out=Path(args.get('out',''))
    if not str(out).startswith('/work/') or '..' in out.parts:raise ValueError('native output')
    keys={'mode','out','expected'} if mode=='readback' else ({'mode','out'} if mode=='verify' else {'mode','out','job'})
    if set(args)!=keys:raise ValueError('argument set')
    p,_,_=current_plan()
    if mode=='verify':
        r=verify(p,out);print(json.dumps({'passed':r['passed'],'checks':len(r['checks'])}));return 0 if r['passed'] else 3
    if mode=='readback':
        if os.environ.get('FAMS_RESEARCH_SANDBOX')!='offline-v1':raise ValueError('offline readback required')
        r=readback(out,args['expected']);print(json.dumps({'readback':True,'frames':len(r['envelopes']),'sessionError':r['error']}));return 0
    if mode not in ('fixture','live') or str(out)!='/work/universe/capture' or args['job']!=p['fixtureJob' if mode=='fixture' else 'liveJob']:raise ValueError('fixed source routing')
    r=capture(p,mode,out);print(json.dumps({'frames':len(r['envelopes']),'completeCaptures':sum(e['completeCapture'] for e in r['envelopes']),'responseBytes':r['responseBytes'],'error':r['error']}));return 0 if r['error'] is None else 4

if __name__=='__main__':
    try:sys.exit(main())
    except (ValueError,AssertionError,RuntimeError,OSError,common.ContractError) as e:print('UNIVERSE_REFUSED: '+str(e),file=sys.stderr);sys.exit(2)
