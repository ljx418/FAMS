"""Fixed C1-T E08 public BaoStock diagnostic. SDK wire schema, no SDK pagination."""
import datetime as dt
import hashlib
import ipaddress
import json
import os
from pathlib import Path
import re
import socket
import sys
import time
import zlib

BASE = Path('/repo/docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3')
DOC = BASE / 'productization-2026-10-26'
WORK = Path('/work')
SELF = 'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-c1t-2026-e08-pilot-retry.py'
LAUNCH = 'scripts/research-c1t-e08-pilot-retry-sandbox.sh'
DRAFT = '168_C1T_2026_A3_E08_SOURCE_ADMISSION_DRAFT.json'
PLAN = '170_C1T_2026_E08_PILOT_PLAN.json'
GATE = '175_C1T_2026_E08_PILOT_RETRY_ACTIVATION.json'
RETRY = '174_C1T_2026_E08_RETRY_DRAFT.json'
PRIOR = '172_C1T_2026_E08_PILOT_TRANSPORT_EVIDENCE.json'
RETRY_PIN = '2aa2b857f56b8c806e37ab5abe138fb110fe8f71be0e0df495ab6ed6dbe07796'
SYMS = ('sz.000630', 'sh.601059', 'sh.688506')
DAY = '2025-12-31'
HOST = 'public-api.baostock.com'
PORT = 10030
VERSION = '00.9.10'
SEP = '\x01'
END = b'<![CDATA[]]>\n'
LIMIT = 262144
REQUESTS = [('login','00','01',None)] + [('query_stock_industry','59','60',s) for s in SYMS] + [('logout','02','03',None)]

def need(ok, error):
    if not ok:
        raise ValueError(error)

def digest(b):
    return hashlib.sha256(b).hexdigest()

def put(name, data):
    with (WORK/name).open('xb') as f:
        f.write(data)
        f.flush()
        os.fsync(f.fileno())

def jbytes(obj):
    return (json.dumps(obj, ensure_ascii=False, sort_keys=True, indent=2)+'\n').encode()

def now():
    return dt.datetime.now(dt.timezone.utc)

def load(path):
    b=path.read_bytes()
    return json.loads(b), digest(b)

def preflight(pin):
    a,h=load(DOC/GATE)
    p,ph=load(DOC/PLAN)
    d,dh=load(DOC/DRAFT)
    retry,rh=load(DOC/RETRY)
    prior,prh=load(DOC/PRIOR)
    need(rh==RETRY_PIN==a['retryDraftSha256'] and prh==retry['preservedFirstResultSha256']==a['priorResultSha256'] and
         retry['authorized'] is False and retry['scopePlanSha256']==ph and tuple(retry['symbols'])==SYMS and
         retry['queryDate']==DAY and prior['frames']==prior['connections']==1 and
         len(prior['evidence'])==1 and prior['evidence'][0]['method']=='login' and
         all(x['status']=='NOT_ATTEMPTED' for x in prior['targets'].values()),'RETRY_SCOPE_DRIFT')
    need(h==pin and a['planSha256']==ph and a['draftSha256']==p['draftSha256']==dh and
         a['jobId']=='c1t-e08-bao-pilot-retry-20261122' and p['jobId']==prior['jobId']=='c1t-e08-bao-pilot-20261121' and a['owner']=='Codex' and
         a['capability']=='EXACT_INDUSTRY_DIAGNOSTIC_SINGLE_RETRY' and tuple(p['symbols'])==SYMS and
         tuple(d['targetedPilotDraft']['exactPilotCodes'])==SYMS and p['queryDate']==DAY and
         p['provider']['host']==HOST and p['provider']['port']==PORT and
         p['max']['frames']==len(REQUESTS) and p['max']['responseBytes']==LIMIT and
         p['max']['retry']==p['max']['pagination']==p['max']['reconnect']==0,'AUTHORITY_DRIFT')
    for n,key in [(SELF,'collectorSha256'),(LAUNCH,'launcherSha256')]:
        need(digest((Path('/repo')/n).read_bytes())==a[key],'SOURCE_DRIFT')
    need(digest(Path(sys.executable).read_bytes())==a['pythonSha256'],'RUNTIME_DRIFT')
    cp=(BASE/'CURRENT_STAGE_CHECKPOINT.md').read_text()
    sec=re.search(r'^c1tQualification2026:\n((?:[^\n]*\n)*?)(?=^[^ \n])',cp,re.M)
    need(sec is not None,'CHECKPOINT_SECTION')
    lines=sec[1].splitlines()
    for k in ('e08PilotState: CONSUMED_SOURCE_ATTEMPT_BLOCKED_LOGIN_TRAILING_FIELD_NO_INDUSTRY_QUERY',
              'e08PilotRetryAuthorized: true','e08PilotRetryActivationSha256: '+pin,
              'e08PilotRetryJobId: '+a['jobId'],'realNetworkAllowed: false','actualValueOpenAllowed: false',
              'executionEntryAllowed: false','productionAndTradingAllowed: false','formalAttemptsConsumed: 0'):
        need(lines.count('  '+k)==1,'CHECKPOINT_SCOPE')
    return a

def request(spec, clock=None):
    method,typ,_,code=spec
    args=[method,'anonymous']
    if typ=='00':
        args+=['123456','0']  # Vendor SDK public anonymous default, never a user secret.
    elif typ=='02':
        args+=[(clock or now()).strftime('%Y%m%d%H%M%S')]
    else:
        need(typ=='59' and code in SYMS,'REQUEST_SCOPE')
        args+=['1','10000',code,DAY]
    body=SEP.join(args).encode()
    hb=f'{VERSION}{SEP}{typ}{SEP}{len(body):010d}'.encode()+body
    return hb+SEP.encode()+str(zlib.crc32(hb)).encode()+b'\n'

def parse(raw,spec):
    method,_,exp,code=spec
    need(len(raw)>=21+len(END) and raw.endswith(END) and raw.count(END)==1,'TERMINATOR')
    header=raw[:21].decode('ascii')
    v,t,count=header.split(SEP)
    need(v==VERSION and t in (exp,'04') and re.fullmatch(r'[0-9]{10}',count),'FRAME_HEADER')
    tail=raw[21:-len(END)].decode('utf-8')
    n=int(count)
    need(n<=len(tail),'FRAME_LENGTH')
    body, suffix=tail[:n],tail[n:]
    if suffix:
        need(re.fullmatch(r'\x01(?:0|[1-9][0-9]{0,9})',suffix) and
             int(suffix[1:])==zlib.crc32(raw[:21]+body.encode()),'FRAME_CRC')
    x=body.split(SEP)
    need(len(x)>=2 and re.fullmatch(r'[0-9]{1,12}',x[0]),'PROVIDER_STATUS_SCHEMA')
    if t=='04' or x[0]!='0':
        return {'status':'PROVIDER_REJECTED','providerCode':x[0]}
    need(len(x)>=4 and x[2:4]==[method,'anonymous'],'REPLY_METHOD_USER')
    if code is None:
        suffix_ok = t=='01' and len(x)==5 and re.fullmatch(r'[0-9]{17}',x[4]) is not None and bool(suffix)
        need(len(x)==4 or suffix_ok,'CONTROL_TRAILING_FIELDS')
        return {'status':'SESSION_REPLY'}
    need(len(x)==10 and x[4:6]==['1','10000'] and x[7:9]==[code,DAY],'QUERY_ECHO')
    fields=x[9].split(',')
    needed={'updateDate','code','industry','industryClassification'}
    need(len(fields)==len(set(fields)) and needed.issubset(fields),'INDUSTRY_SCHEMA')
    records=json.loads(x[6])
    need(isinstance(records,dict) and set(records)=={'record'} and isinstance(records['record'],list),'RECORD_SCHEMA')
    rows=records['record']
    need(len(rows)<10000,'TRUNCATION_OR_PAGINATION_UNPROVEN')
    out=[]
    for r in rows:
        need(isinstance(r,list) and len(r)==len(fields) and all(v is None or isinstance(v,str) for v in r),'ROW_SCHEMA')
        d=dict(zip(fields,r))
        need(d['code']==code,'OUT_OF_SCOPE_SYMBOL')
        u=d['updateDate']
        date_ok=False
        if isinstance(u,str) and re.fullmatch(r'\d{4}-\d{2}-\d{2}',u):
            try:
                date_ok=dt.date.fromisoformat(u).isoformat()==u
            except ValueError:
                pass
        standard=d['industryClassification']
        sw=isinstance(standard,str) and standard.strip() in ('申万一级行业','申万一级')
        out.append({'shenwanLevel1':sw,'hasIndustryValue':bool((d['industry'] or '').strip()),
                    'updateDate':u if date_ok and u<=DAY else None,'updateAfterQuery':date_ok and u>DAY})
    return {'status':'RECORDS_OBSERVED' if rows else 'NO_RECORD_RETURNED',
            'rowCount':len(rows),'shenwanLevel1Rows':sum(r['shenwanLevel1'] for r in out),
            'shenwanLevel1NonemptyRows':sum(r['shenwanLevel1'] and r['hasIndustryValue'] for r in out),
            'availabilityAtDecisionProven':False,'pitStatus':'UNPROVEN_AT_15_00_CST',
            'rowDiagnostics':out}

def fixture():
    need(len(REQUESTS)==5 and tuple(s[3] for s in REQUESTS[1:4])==SYMS,'FIXTURE_SCOPE')
    seen=[]
    for spec in REQUESTS[1:4]:
        q=request(spec);need(DAY.encode() in q and spec[3].encode() in q,'FIXTURE_REQ')
        def response(rows, day=DAY, code=spec[3]):
            fields='updateDate,code,industry,industryClassification'
            body=SEP.join(['0','ok',spec[0],'anonymous','1','10000',
                json.dumps({'record':rows},ensure_ascii=False,separators=(',',':')),code,day,fields])
            return f'{VERSION}{SEP}60{SEP}{len(body):010d}'.encode()+body.encode()+END
        row=['2025-12-29',spec[3],'合成行业','申万一级行业']
        got=parse(response([row]),spec)
        need(got['shenwanLevel1NonemptyRows']==1 and not got['availabilityAtDecisionProven'],'FIXTURE_PIT')
        need(parse(response([]),spec)['status']=='NO_RECORD_RETURNED','FIXTURE_EMPTY')
        wrong=row[:];wrong[3]='证监会行业分类'
        need(parse(response([wrong]),spec)['shenwanLevel1Rows']==0,'FIXTURE_TAXONOMY')
        bad=row[:];bad[1]='sh.600000'
        for payload,expected in [(response([row],day='2026-01-01'),'QUERY_ECHO'),
                                  (response([bad]),'OUT_OF_SCOPE_SYMBOL'),
                                  (response([row]*10000),'TRUNCATION_OR_PAGINATION_UNPROVEN')]:
            try:
                parse(payload,spec)
            except ValueError as e:
                need(str(e)==expected,'FIXTURE_WRONG_GUARD')
            else:
                raise ValueError('FIXTURE_NEGATIVE')
        seen.append(spec[3])
    print('PASS: five-frame exact schedule, code/date/row/taxonomy/no-page/PIT controls',flush=True)

def live(pin):
    need(os.getenv('FAMS_C1T_PILOT')=='live' and not Path('/repo/backend/prisma').exists() and
         not Path('/repo/backend/data').exists(),'ISOLATION')
    a=preflight(pin)
    put('authority-consumed', (pin+'\n').encode())
    s={'jobId':a['jobId'],'activationSha256':pin,'decisionDate':DAY,'dns':0,'connections':0,
       'frames':0,'providerBytes':0,'error':None,'evidence':[],
       'targets':{v:{'status':'NOT_ATTEMPTED','pitStatus':'UNPROVEN_AT_15_00_CST'} for v in SYMS}}
    stream=None
    def event(action,**kv):
        with (WORK/'events.jsonl').open('ab') as f:
            f.write(json.dumps({'event':action,'atUtc':now().isoformat(),**kv},sort_keys=True).encode()+b'\n')
            f.flush()
            os.fsync(f.fileno())
    try:
        s['dns']=1
        event('DNS_ATTEMPT',host=HOST)
        infos=socket.getaddrinfo(HOST,PORT,socket.AF_INET,socket.SOCK_STREAM,socket.IPPROTO_TCP)
        peers=sorted({i[4][0] for i in infos if ipaddress.ip_address(i[4][0]).is_global})
        need(bool(peers),'NO_PUBLIC_IPV4')
        peer=peers[0]
        s['peer']=peer
        s['connections']=1
        event('CONNECT_ATTEMPT',peer=peer,port=PORT)
        stream=socket.socket(socket.AF_INET,socket.SOCK_STREAM,socket.IPPROTO_TCP)
        stream.settimeout(6)
        stream.connect((peer,PORT))
        for n,spec in enumerate(REQUESTS):
            method,_,_,code=spec
            file=f'{n+1:02d}-'+(code or method)
            data=request(spec)
            put(file+'.request',data)
            event('FRAME_ATTEMPT',ordinal=n+1,method=method,code=code)
            s['frames']+=1
            raw=bytearray()
            record={'ordinal':n+1,'method':method,'code':code,'requestSha256':digest(data),'responseComplete':False}
            deadline=time.monotonic()+12
            try:
                with (WORK/(file+'.response')).open('xb') as f:
                    stream.settimeout(4)
                    stream.sendall(data)
                    while END not in raw:
                        rem=deadline-time.monotonic()
                        need(rem>0,'FRAME_DEADLINE')
                        cap=LIMIT-s['providerBytes']
                        need(cap>0,'BYTE_LIMIT')
                        stream.settimeout(min(4,rem))
                        b=stream.recv(min(4096,cap))
                        need(bool(b),'EOF_WITHOUT_FRAME')
                        raw.extend(b)
                        s['providerBytes']+=len(b)
                        f.write(b)
                        f.flush()
                        os.fsync(f.fileno())
                result=parse(bytes(raw),spec)
                record.update(responseComplete=True,observation=result)
                if code:
                    s['targets'][code]=result
                elif result['status']!='SESSION_REPLY':
                    raise ValueError('SESSION_REJECTED')
            except (OSError,ValueError,UnicodeError) as e:
                err=str(e) if isinstance(e,ValueError) and re.fullmatch(r'[A-Z0-9_]+',str(e)) else type(e).__name__
                record.update(error=err)
                if code:
                    s['targets'][code]={'status':'FRAME_UNVERIFIED','error':err,'pitStatus':'UNPROVEN_AT_15_00_CST'}
                s['error']='FRAME_'+str(n+1)+'_'+err
            record.update(responseSha256=digest(raw),responseBytes=len(raw))
            put(file+'.envelope.json',jbytes(record))
            s['evidence'].append(record)
            if s['error']:
                break
    except (OSError,ValueError) as e:
        s['error']=str(e) if isinstance(e,ValueError) and re.fullmatch(r'[A-Z0-9_]+',str(e)) else type(e).__name__
        event('SESSION_FAILED',error=s['error'])
    finally:
        if stream:
            stream.close()
    need(s['frames']<=5 and s['providerBytes']<=LIMIT,'BUDGET')
    s['verdict']='PIT_UNPROVEN' if not s['error'] else 'SOURCE_ATTEMPT_BLOCKED'
    s['annualSlotsConsumed']=0
    put('summary.json',jbytes(s))
    names=sorted(p for p in WORK.iterdir() if p.is_file())
    put('SHA256SUMS',''.join(digest(p.read_bytes())+'  '+p.name+'\n' for p in names).encode())
    print(s['verdict']+' frames='+str(s['frames']),flush=True)
    return 2 if s['error'] else 0

if __name__=='__main__':
    if sys.argv[1:]==['fixture']:
        fixture()
    elif len(sys.argv)==3 and sys.argv[1]=='live' and re.fullmatch(r'[a-f0-9]{64}',sys.argv[2]):
        sys.exit(live(sys.argv[2]))
    else:
        sys.exit(2)
