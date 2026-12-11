"""Fixed SWS source capture only. No workbook parsing, proxies, redirects or fallback."""
import datetime as dt
import hashlib
import http.client
import io
import ipaddress
import json
import os
from pathlib import Path
import re
import signal
import socket
import ssl
import sys
import time

BASE = Path('/repo/docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3')
DOC = BASE / 'productization-2026-10-26'
PLAN = '182_C1T_2026_E08_OFFICIAL_XLS_PLAN.json'
GATE = '183_C1T_2026_E08_OFFICIAL_XLS_ACTIVATION.json'
SOURCE168 = '168_C1T_2026_A3_E08_SOURCE_ADMISSION_DRAFT.json'
TARGET166 = '166_C1T_2026_A2_INDUSTRY_METADATA_INVENTORY.json'
SELF = 'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-c1t-2026-e08-official-xls.py'
LAUNCH = 'scripts/research-c1t-e08-official-xls-sandbox.sh'
CA = Path('/etc/ssl/certs/ca-certificates.crt')
WORK = Path('/work')
HOST = 'www.swsresearch.com'
FILES = [('history','/swindex/pdf/SwClass2021/StockClassifyUse_stock.xls'),
         ('dictionary','/swindex/pdf/SwClass2021/SwClassCode_2021.xls')]
JOB = 'c1t-e08-sws-official-20261122'
MAX = 24*1024*1024
MAGIC = bytes.fromhex('d0cf11e0a1b11ae1')
PORT = 443

def need(ok,code):
    if not ok:
        raise ValueError(code)

def sha(b):
    return hashlib.sha256(b).hexdigest()

def sha_file(p):
    with p.open('rb') as f:
        return hashlib.file_digest(f,'sha256').hexdigest()

def clock():
    return dt.datetime.now(dt.timezone.utc).isoformat()

def save(name,b):
    with (WORK/name).open('xb') as f:
        f.write(b)
        f.flush()
        os.fsync(f.fileno())

def jbytes(x):
    return (json.dumps(x,ensure_ascii=False,sort_keys=True,indent=2)+'\n').encode()

def preflight(pin):
    def load(name):
        b=(DOC/name).read_bytes()
        return json.loads(b),sha(b)
    a,ah=load(GATE)
    p,ph=load(PLAN)
    d,dh=load(SOURCE168)
    m,mh=load(TARGET166)
    need(ah==pin and ph==a['planSha256'] and p['jobId']==a['jobId']==JOB and
         a['owner']=='Codex' and a['capability']=='TWO_EXACT_OFFICIAL_XLS_GETS_ONLY' and
         dh==p['parent168Sha256']==a['parent168Sha256'] and mh==p['target166Sha256']==a['target166Sha256'] and
         p['targetCount']==len(set(m['symbols']))==28 and p['decisionAt']=='2025-12-31T15:00:00+08:00' and
         p['budget']=={'httpsRequestsMax':2,'aggregateResponseBodyBytesMax':MAX,'redirects':0,'retries':0,'otherHosts':0,'credentials':0,'wallSeconds':120},
         'RECEIPT_OR_SCOPE_DRIFT')
    urls=['https://'+HOST+path for _,path in FILES]
    primary=d['primaryAuthorityConditionalArtifact']
    need(urls==[primary['historyUrl'],primary['dictionaryUrlHint']] and
         [(x['id'],x['url'],x['method']) for x in p['requests']]==
         [(item[0],u,'GET') for item,u in zip(FILES,urls)],'URL_SCOPE_DRIFT')
    for path,key in [(Path('/repo')/SELF,'collectorSha256'),(Path('/repo')/LAUNCH,'launcherSha256'),
                     (Path(sys.executable),'pythonSha256'),(CA,'caBundleSha256')]:
        need(sha_file(path)==a[key],'SOURCE_OR_RUNTIME_DRIFT')
    cp=(BASE/'CURRENT_STAGE_CHECKPOINT.md').read_text()
    section=cp.split('\nc1tQualification2026:\n')
    need(len(section)==2,'CHECKPOINT_SECTION')
    lines=re.split(r'\n(?=\S)',section[1],maxsplit=1)[0].splitlines()
    for x in ['e08OfficialXlsAuthorized: true','e08OfficialXlsJob: '+JOB,
              'e08OfficialXlsActivationSha256: '+pin,'realNetworkAllowed: false',
              'dailyPitAddendumAuthorized: false','formalAttemptsConsumed: 0',
              'actualValueOpenAllowed: false','executionEntryAllowed: false','productionAndTradingAllowed: false']:
        need(lines.count('  '+x)==1,'CHECKPOINT_SCOPE')
    return a

class OnePeerHTTPS(http.client.HTTPSConnection):
    def connect(self):
        # Single numeric destination and connect for this exact GET. No secondary address fallback.
        infos=socket.getaddrinfo(HOST,PORT,socket.AF_INET,socket.SOCK_STREAM,socket.IPPROTO_TCP)
        addrs=sorted({i[4][0] for i in infos if ipaddress.ip_address(i[4][0]).is_global})
        need(addrs,'NO_PUBLIC_IPV4')
        self.peer=addrs[0]
        s=socket.socket(socket.AF_INET,socket.SOCK_STREAM,socket.IPPROTO_TCP)
        s.settimeout(20)
        try:
            s.connect((self.peer,PORT))
            self.sock=self._context.wrap_socket(s,server_hostname=HOST)
        except BaseException:
            s.close()
            raise

def body_plan(response,remaining):
    obscured=response.getheader('Content-Encoding')
    need(obscured in (None,'identity'),'ENCODED_BODY_UNSUPPORTED')
    advertised=response.getheader('Content-Length')
    transfer=response.getheader('Transfer-Encoding')
    need(transfer is None or (transfer.strip().lower()=='chunked' and advertised is None),'TRANSFER_FRAMING_CONFLICT')
    if advertised is not None:
        need(re.fullmatch(r'[0-9]{1,11}',advertised),'CONTENT_LENGTH_INVALID')
        need(int(advertised)<=remaining,'BODY_CAP_REFUSED')
    return None if advertised is None else int(advertised)

def receive(response,f,remaining):
    advertised=body_plan(response,remaining)
    digest=hashlib.sha256()
    n=0
    first=b''
    while advertised is None or n<advertised:
        need(n<remaining,'BODY_CAP_REACHED_NO_EOF_PROOF')
        b=response.read1(min(65536,remaining-n,advertised-n if advertised is not None else remaining-n))
        if not b:
            break
        need(len(b)<=remaining-n,'BODY_CAP_DRIFT')
        f.write(b)
        digest.update(b)
        n+=len(b)
        if len(first)<8:
            first=(first+b)[:8]
    need(advertised is None or n==advertised,'BODY_TRUNCATED')
    return n,digest.hexdigest(),first

def get_exact(item,remaining,deadline):
    label,path=item
    need(item in FILES,'NON_FROZEN_URL')
    conn=OnePeerHTTPS(HOST,PORT,context=ssl.create_default_context(cafile=str(CA)),timeout=20)
    target=WORK/(label+'.body')
    event={'id':label,'url':'https://'+HOST+path,'method':'GET','attemptedAtUtc':clock()}
    save(label+'.request.json',jbytes(event))
    try:
        seconds=deadline-time.monotonic()
        need(seconds>0,'INTERNAL_DEADLINE')
        signal.setitimer(signal.ITIMER_REAL,seconds)
        conn.request('GET',path,headers={'Accept':'*/*','Accept-Encoding':'identity',
            'User-Agent':'FAMS-C1T-research/1.0','Connection':'close'})
        with conn.getresponse() as r:
            event.update(status=r.status,headers={k:r.getheader(k) for k in
                ['Date','Last-Modified','ETag','Content-Length','Content-Type','Content-Encoding','Location']})
            # A failing status/redirect is not followed; retain its bounded body too.
            with target.open('xb') as f:
                try:
                    _,_,first=receive(r,f,remaining)
                    event['bodyComplete']=True
                finally:
                    f.flush();os.fsync(f.fileno())
            event['xlsMagic']=first==MAGIC or first.startswith(b'PK\x03\x04')
            if r.status!=200:
                event['error']='HTTP_'+str(r.status)
            elif not event['xlsMagic']:
                event['error']='NOT_AN_XLS_CONTAINER'
    except (OSError,http.client.HTTPException,ValueError) as e:
        event['error']=str(e) if isinstance(e,ValueError) and re.fullmatch(r'[A-Z0-9_]+',str(e)) else type(e).__name__
        # TLS verification often fails for a useful exact reason; no secret or request body here.
        if isinstance(e,ssl.SSLCertVerificationError):
            event['sslVerifyCode']=e.verify_code
            event['sslVerifyMessage']=e.verify_message
    finally:
        signal.setitimer(signal.ITIMER_REAL,0)
        conn.close()
        event.update(peer=getattr(conn,'peer',None),finishedAtUtc=clock(),
                     bodyBytes=target.stat().st_size if target.exists() else 0,
                     bodySha256=sha_file(target) if target.exists() else None)
        save(label+'.response.json',jbytes(event))
    return event

def capture_requests(fetch):
    events=[]
    remaining=MAX
    for item in FILES:
        if remaining==0:
            break
        event=fetch(item,remaining)
        events.append(event)
        remaining-=event['bodyBytes']
        if 'error' in event:
            break
    need(0<=remaining<=MAX and len(events)<=2,'CAPTURE_BUDGET')
    return events,remaining

def capture(pin):
    need(os.getenv('FAMS_C1T_SWS')=='live' and not Path('/repo/backend/data').exists() and
         not Path('/repo/backend/prisma').exists(),'ISOLATION')
    preflight(pin)
    save('authority-consumed',(pin+'\n').encode())
    def expired(*_):
        raise TimeoutError('internal capture deadline')
    signal.signal(signal.SIGALRM,expired)
    deadline=time.monotonic()+95
    events,remaining=capture_requests(lambda item,remaining:get_exact(item,remaining,deadline))
    verdict=('SOURCE_ATTEMPT_BLOCKED' if not events or 'error' in events[0] else
        'CAPTURED_PARTIAL_DICTIONARY_UNRESOLVED' if len(events)<2 or 'error' in events[1] else 'CAPTURED_TWO_CONTAINERS')
    result={'jobId':JOB,'activationSha256':pin,'verdict':verdict,'targetsExpected':28,
            'attemptedGetCount':len(events),'aggregateResponseBodyBytes':MAX-remaining,'attempts':events,
            'productionTouches':0,'replays':0,'annualSlotsConsumed':0,'redirectsFollowed':0,'retryCount':0}
    save('capture-summary.json',jbytes(result))
    save('SHA256SUMS',''.join(sha_file(p)+'  '+p.name+'\n' for p in sorted(WORK.iterdir()) if p.is_file()).encode())
    print(verdict,flush=True)
    return 2 if verdict=='SOURCE_ATTEMPT_BLOCKED' else 0

def fixture():
    class R:
        def __init__(self,b,**headers):
            self.data=io.BytesIO(b);self.headers=headers
        def getheader(self,k):
            return self.headers.get(k)
        def read1(self,n):
            return self.data.read(n)
    data=MAGIC+b'fixture'
    assert receive(R(data,**{'Content-Length':str(len(data))}),io.BytesIO(),len(data))==(len(data),sha(data),MAGIC)
    for source,cap,expected in [(R(data,**{'Content-Length':str(len(data))}),len(data)-1,'BODY_CAP_REFUSED'),
          (R(data),len(data),'BODY_CAP_REACHED_NO_EOF_PROOF'),
          (R(data,**{'Content-Encoding':'gzip'}),100,'ENCODED_BODY_UNSUPPORTED'),
          (R(data,**{'Transfer-Encoding':'chunked','Content-Length':str(len(data))}),100,'TRANSFER_FRAMING_CONFLICT'),
          (R(data,**{'Transfer-Encoding':'gzip'}),100,'TRANSFER_FRAMING_CONFLICT'),
          (R(data,**{'Content-Length':'99'}),100,'BODY_TRUNCATED')]:
        try: receive(source,io.BytesIO(),cap)
        except ValueError as e: assert str(e)==expected
        else: raise AssertionError(expected)
    # Simulate two fixed responses; prove a Location on a failure cannot dispatch another request.
    tried=[]
    def denied(item, remaining):
        tried.append(item)
        return {'error':'HTTP_301','Location':'https://elsewhere.invalid/','bodyBytes':5}
    blocked,remaining=capture_requests(denied)
    assert tried==FILES[:1]
    assert len(blocked)==1 and remaining==MAX-5
    tried.clear()
    def accepted(item, remaining):
        tried.append((item,remaining))
        return {'bodyBytes':len(data)}
    okay,remaining=capture_requests(accepted)
    assert [i for i,_ in tried]==FILES and tried[-1][1]==MAX-len(data) and remaining==MAX-2*len(data)
    print('PASS: exact workbook identifiers, bounded/partial bodies and fail-closed controls')

if __name__=='__main__':
    if sys.argv[1:]==['fixture']:
        fixture()
    elif len(sys.argv)==3 and sys.argv[1]=='live' and re.fullmatch(r'[a-f0-9]{64}',sys.argv[2]):
        sys.exit(capture(sys.argv[2]))
    else:
        sys.exit(2)
