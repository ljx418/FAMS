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
import subprocess
import tempfile
import threading
import socket
import ssl
import sys
import time

BASE = Path('/repo/docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3')
DOC = BASE / 'productization-2026-10-26'
PLAN = '196_C1T_2026_E08_OFFICIAL_CHAIN_ACQUISITION_DRAFT.json'
GATE = '197_C1T_2026_E08_OFFICIAL_CHAIN_ACTIVATION.json'
SOURCE168 = '168_C1T_2026_A3_E08_SOURCE_ADMISSION_DRAFT.json'
TARGET166 = '166_C1T_2026_A2_INDUSTRY_METADATA_INVENTORY.json'
SELF = 'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-c1t-2026-e08-official-chain.py'
LAUNCH = 'scripts/research-c1t-e08-official-chain-sandbox.sh'
CA = Path('/etc/ssl/certs/ca-certificates.crt')
WORK = Path('/work')
HOST = 'www.swsresearch.com'
FILES = [('history','/swindex/pdf/SwClass2021/StockClassifyUse_stock.xls'),
         ('dictionary','/swindex/pdf/SwClass2021/SwClassCode_2021.xls')]
JOB = 'c1t-e08-sws-official-chain-20261122'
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
    urls=['https://'+HOST+path for _,path in FILES]
    primary=d['primaryAuthorityConditionalArtifact']
    need(ah==pin and ph==a['receiptSha256'] and a['jobId']==JOB and a['owner']=='Codex' and
        p['status']=='DRAFT_NOT_AUTHORIZED' and a['capability']=='TWO_EXACT_OFFICIAL_CHAIN_GETS_ONLY' and
        dh==p['priorScopeSha256'] and mh==p['projectionSha256'] and len(set(m['symbols']))==28 and
        p['deadline']=='2025-12-31T15:00:00+08:00' and p['requestUrls']==urls==
        [primary['historyUrl'],primary['dictionaryUrlHint']] and
        p['limits']=={'httpsRequests':2,'aggregateBytes':MAX,'retries':0,'redirects':0},
        'RECEIPT_OR_SCOPE_DRIFT')
    need(sha_file(CA)==p['existingTrustBundleSha256'] and
        sha_file(Path('/issuer.der'))==p['intermediateDerSha256'],'VERIFY_MATERIAL_DRIFT')
    for path,key in [(Path('/repo')/SELF,'collectorSha256'),(Path('/repo')/LAUNCH,'launcherSha256'),
                     (Path('/repo')/SELF.replace('official-chain.py','chain-tls.c'),'helperSha256'),
                     (Path(sys.executable),'pythonSha256'),(Path('/usr/bin/gcc'),'gccSha256'),
                     (Path('/usr/lib/x86_64-linux-gnu/libssl.so.3'),'sslSha256'),
                     (Path('/usr/lib/x86_64-linux-gnu/libcrypto.so.3'),'cryptoSha256')]:
        need(sha_file(path)==a[key],'SOURCE_OR_RUNTIME_DRIFT')
    cp=(BASE/'CURRENT_STAGE_CHECKPOINT.md').read_text()
    section=cp.split('\nc1tQualification2026:\n')
    need(len(section)==2,'CHECKPOINT_SECTION')
    lines=re.split(r'\n(?=\S)',section[1],maxsplit=1)[0].splitlines()
    for x in ['e08OfficialChainAcquisitionAuthorized: true','e08OfficialXlsAuthorized: false','e08OfficialChainAcquisitionJob: '+JOB,
              'e08OfficialChainAcquisitionActivationSha256: '+pin,'realNetworkAllowed: false',
              'dailyPitAddendumAuthorized: false','formalAttemptsConsumed: 0',
              'actualValueOpenAllowed: false','executionEntryAllowed: false','productionAndTradingAllowed: false']:
        need(lines.count('  '+x)==1,'CHECKPOINT_SCOPE')
    return a

HELPER='/tmp/e08-tls'
def compile_helper():
    subprocess.run(['/usr/bin/gcc','-std=c11','-Wall','-Wextra','-Werror','-O2',
        '-Wl,-z,relro,-z,now','/repo/'+SELF.replace('official-chain.py','chain-tls.c'),
        '-lssl','-lcrypto','-o',HELPER],check=True,timeout=25)
def start_helper(s, index, log, env=None):
    return subprocess.Popen([HELPER,str(s.fileno()),str(index)],stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,stderr=log,pass_fds=(s.fileno(),),env=env)
class ResponsePipe:
    def __init__(self,pipe): self.pipe=pipe
    def makefile(self,*_): return self.pipe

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
    peer=None
    proc=None
    sock=None
    tx=tempfile.TemporaryFile()
    target=WORK/(label+'.body')
    event={'id':label,'url':'https://'+HOST+path,'method':'GET','attemptedAtUtc':clock()}
    save(label+'.request.json',jbytes(event))
    try:
        seconds=deadline-time.monotonic()
        need(seconds>0,'INTERNAL_DEADLINE')
        signal.setitimer(signal.ITIMER_REAL,seconds)
        infos=socket.getaddrinfo(HOST,PORT,socket.AF_INET,socket.SOCK_STREAM,socket.IPPROTO_TCP)
        addrs=sorted({i[4][0] for i in infos if ipaddress.ip_address(i[4][0]).is_global})
        need(addrs,'NO_PUBLIC_IPV4')
        peer=addrs[0]
        sock=socket.socket(socket.AF_INET,socket.SOCK_STREAM,socket.IPPROTO_TCP)
        sock.settimeout(min(20,seconds))
        sock.connect((peer,PORT))
        sock.setblocking(True)
        proc=start_helper(sock,FILES.index(item),tx)
        sock.close()
        with http.client.HTTPResponse(ResponsePipe(proc.stdout),method='GET') as r:
            r.begin()
            event.update(status=r.status,headers={k:r.getheader(k) for k in
                ['Date','Last-Modified','ETag','Content-Length','Content-Type','Content-Encoding','Location']})
            # A failing status/redirect is not followed; retain its bounded body too.
            close_delimited=r.length is None and not r.chunked
            with target.open('xb') as f:
                try:
                    _,_,first=receive(r,f,remaining)
                    if close_delimited:
                        need(proc.wait(timeout=5)==0,'UNCLEAN_EOF')
                    event['bodyComplete']=True
                finally:
                    f.flush();os.fsync(f.fileno())
            event['xlsMagic']=first==MAGIC or first.startswith(b'PK\x03\x04')
            if r.status!=200:
                event['error']='HTTP_'+str(r.status)
            elif not event['xlsMagic']:
                event['error']='NOT_AN_XLS_CONTAINER'
    except (OSError,http.client.HTTPException,ValueError,subprocess.TimeoutExpired) as e:
        event['error']=str(e) if isinstance(e,ValueError) and re.fullmatch(r'[A-Z0-9_]+',str(e)) else type(e).__name__
    finally:
        signal.setitimer(signal.ITIMER_REAL,0)
        if sock: sock.close()
        if proc:
            try: proc.wait(timeout=2)
            except subprocess.TimeoutExpired: proc.kill();proc.wait(timeout=2)
            proc.stdout.close()
        tx.seek(0)
        log=tx.read(4096).decode('utf8','replace')
        tx.close()
        event['verifiedTlsGetSent']='VERIFIED_TLS_GET_SENT' in log
        event['transportDiagnostic']=log
        event.update(peer=peer,finishedAtUtc=clock(),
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
    compile_helper()
    save('authority-consumed',(pin+'\n').encode())
    def expired(*_):
        raise TimeoutError('internal capture deadline')
    signal.signal(signal.SIGALRM,expired)
    deadline=time.monotonic()+72
    events,remaining=capture_requests(lambda item,remaining:get_exact(item,remaining,deadline))
    verdict=('SOURCE_ATTEMPT_BLOCKED' if not events or 'error' in events[0] else
        'CAPTURED_PARTIAL_DICTIONARY_UNRESOLVED' if len(events)<2 or 'error' in events[1] else 'CAPTURED_TWO_CONTAINERS')
    result={'jobId':JOB,'activationSha256':pin,'verdict':verdict,'targetsExpected':28,
            'attemptedTransportCount':len(events),'verifiedTlsGetCount':sum(e['verifiedTlsGetSent'] for e in events),'aggregateResponseBodyBytes':MAX-remaining,'attempts':events,
            'productionTouches':0,'replays':0,'annualSlotsConsumed':0,'redirectsFollowed':0,'retryCount':0}
    save('capture-summary.json',jbytes(result))
    save('SHA256SUMS',''.join(sha_file(p)+'  '+p.name+'\n' for p in sorted(WORK.iterdir()) if p.is_file()).encode())
    print(verdict,flush=True)
    return 2 if verdict=='SOURCE_ATTEMPT_BLOCKED' else 0

def handshake_fixture():
    compile_helper()
    def openssl(*args,input=None):
        subprocess.run(['/usr/bin/openssl',*args],cwd=WORK,input=input,check=True,
            stdout=subprocess.DEVNULL,stderr=subprocess.PIPE,timeout=6)
    openssl('req','-x509','-newkey','rsa:2048','-nodes','-subj','/CN=FixtureRoot',
        '-keyout','fixture-root.key','-out','fixture-root.pem','-days','1')
    for label,cn,parent,extensions in [
        ('issuer','FixtureIssuer','root',b'basicConstraints=critical,CA:TRUE,pathlen:0\nkeyUsage=critical,keyCertSign,cRLSign\n'),
        ('leaf',HOST,'issuer',('subjectAltName=DNS:'+HOST+'\nextendedKeyUsage=serverAuth\n').encode())]:
        openssl('req','-newkey','rsa:2048','-nodes','-subj','/CN='+cn,'-keyout',
            'fixture-'+label+'.key','-out','fixture-'+label+'.csr')
        save('fixture-'+label+'.ext',extensions)
        openssl('x509','-req','-in','fixture-'+label+'.csr','-CA','fixture-'+parent+'.pem',
            '-CAkey','fixture-'+parent+'.key','-CAcreateserial','-days','1',
            '-extfile','fixture-'+label+'.ext','-out','fixture-'+label+'.pem')
    openssl('x509','-in','fixture-issuer.pem','-outform','DER','-out','fixture-issuer.der')
    ctx=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    ctx.load_cert_chain(str(WORK/'fixture-leaf.pem'),str(WORK/'fixture-leaf.key'))
    for changes,expected in [({},b'GET '),({'FAMS_TEST_NO_INTERMEDIATE':'1'},b''),
                             ({'FAMS_TEST_WRONG_HOST':'1'},b'')]:
        arrivals=[]
        a,b=socket.socketpair()
        def serve():
            try:
                with ctx.wrap_socket(b,server_side=True) as conn:
                    arrivals.append(conn.recv(4096))
                    conn.sendall(b'HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n')
                    conn.unwrap().close()
            except OSError: pass
            finally: b.close()
        t=threading.Thread(target=serve,daemon=True)
        t.start()
        with tempfile.TemporaryFile() as log:
            p=start_helper(a,0,log,{**os.environ,**changes})
            a.close()
            reply,_=p.communicate(timeout=6)
            log.seek(0)
            diagnostic=log.read()
        t.join(timeout=5)
        assert not t.is_alive()
        if expected:
            assert len(arrivals)==1 and arrivals[0].startswith(expected) and reply.startswith(b'HTTP/1.1 200')
        else:
            assert not arrivals and not reply and p.returncode==2
            code=b'62' if 'FAMS_TEST_WRONG_HOST' in changes else b'20'
            assert b'TLS_VERIFY_RESULT='+code in diagnostic,diagnostic
    print('PASS: TLS fixture intermediate untrusted, missing-intermediate and wrong-host issue no GET')

def fixture():
    handshake_fixture()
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
