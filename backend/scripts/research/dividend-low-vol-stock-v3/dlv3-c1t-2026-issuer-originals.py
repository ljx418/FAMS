"""One bounded, provider-pinned capture; never evaluates strategy or parses PDF."""
import hashlib,http.client,io,ipaddress,json,os,re,signal,socket,ssl,sys,time
from datetime import datetime,timezone
from pathlib import Path
from urllib.parse import urlsplit

BASE=Path('/repo/docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3')
DOC=BASE/'productization-2026-10-26'
WORK=Path('/work')
CA=Path('/etc/ssl/certs/ca-certificates.crt')
SOURCE='backend/scripts/research/dividend-low-vol-stock-v3/dlv3-c1t-2026-issuer-originals.py'
LAUNCHER='scripts/research-c1t-issuer-originals-sandbox.sh'
GATE='202_C1T_FOUR_ISSUER_CAPTURE_ACTIVATION.json'
PLAN='201_C1T_FOUR_ISSUER_CAPTURE_PLAN.json'
INVENTORY='199_C1T_FIRST_SLICE_CONSOLIDATED_ADMISSION_INVENTORY.json'
INVENTORY_PIN='60c893e1ca86ea727319c14049346618bfb346ad8ef8bd7d5193827fbae828cb'
JOB='c1t-first-slice-issuer-originals-20261122'
MAX=64*1024*1024
SYMBOLS=('000100','002460','600460','601238')
HOSTS=('disc.static.szse.cn','disc.static.szse.cn','static.cninfo.com.cn','static.cninfo.com.cn')

def need(ok,code):
    if not ok: raise ValueError(code)
def sha(b): return hashlib.sha256(b).hexdigest()
def digest(p):
    with p.open('rb') as f: return hashlib.file_digest(f,'sha256').hexdigest()
def clock():return datetime.now(timezone.utc).isoformat()
def save(f,b):
    with (WORK/f).open('xb') as out:
        out.write(b);out.flush();os.fsync(out.fileno())
def savej(f,d):save(f,(json.dumps(d,sort_keys=True,ensure_ascii=False,indent=2)+'\n').encode())
def load(n):
    raw=(DOC/n).read_bytes()
    return json.loads(raw),sha(raw)
def item_target(item):
    u=urlsplit(item['originalUrl'])
    need(item['symbol'] in SYMBOLS and u.hostname==HOSTS[SYMBOLS.index(item['symbol'])] and u.netloc==u.hostname and
         u.scheme=='https' and not u.fragment and u.path.endswith('.PDF') and re.fullmatch(r'/[A-Za-z0-9./_-]+',u.path)
         and not any(ord(c)<33 or ord(c)>126 for c in u.query),'EXACT_URL_FORM')
    return u.hostname,u.path+('?' + u.query if u.query else '')
def preflight(pin):
    a,ah=load(GATE);p,ph=load(PLAN);m,mh=load(INVENTORY)
    need(ah==pin and ph==a['planSha256'] and p['job']==a['job']==JOB and
         a['owner']=='Codex' and a['capability']=='FOUR_EXACT_ISSUER_GETS_ONLY' and
         mh==INVENTORY_PIN==p['inventorySha256']==a['inventorySha256'],'AUTHORITY')
    need(p['http']=={'method':'GET','max':4,'aggregateBytes':MAX,'credentials':False,
        'redirects':0,'retries':0,'noAlternativeAddress':True,
        'tls':'hostname and existing system CA file only, direct IPv4, no proxy'} and p['wallSeconds']==120,'LIMIT_DRIFT')
    items=m['filings']['items']
    need(tuple(r['symbol'] for r in items)==SYMBOLS and len({r['originalUrl'] for r in items})==4,'DENOMINATOR')
    for i in items: item_target(i)
    for path,k in [(Path('/repo')/SOURCE,'collectorSha256'),(Path('/repo')/LAUNCHER,'launcherSha256'),
                   (Path(sys.executable),'pythonSha256'),(CA,'caBundleSha256')]:
        need(digest(path)==a[k],'SOURCE_OR_RUNTIME_DRIFT')
    sect=(BASE/'CURRENT_STAGE_CHECKPOINT.md').read_text().split('\nc1tQualification2026:\n')
    need(len(sect)==2,'CHECKPOINT_SECTION')
    lines=re.split(r'\n(?=\S)',sect[1],maxsplit=1)[0].splitlines()
    for row in ('fourIssuerCaptureAuthorized: true','fourIssuerCaptureActivationSha256: '+pin,
                'fourIssuerCaptureJob: '+JOB,'realNetworkAllowed: false','dailyPitAddendumAuthorized: false',
                'actualValueOpenAllowed: false','formalAttemptsConsumed: 0','executionEntryAllowed: false',
                'firstDecisionRealValueOpenAllowed: false','firstOpeningRealValueOpenAllowed: false',
                'productionAndTradingAllowed: false'):
        need(lines.count('  '+row)==1,'CHECKPOINT_SCOPE')
    return items

def body_plan(r,left):
    need(r.getheader('Content-Encoding') in (None,'identity'),'ENCODING')
    n=r.getheader('Content-Length');te=r.getheader('Transfer-Encoding')
    need(te is None or (te.strip().lower()=='chunked' and n is None),'FRAMING')
    if n is None:return None
    need(re.fullmatch(r'[0-9]{1,10}',n) and int(n)<=left,'LENGTH_CAP')
    return int(n)

def stream(r,dst,left):
    n=body_plan(r,left)
    total=0;head=b'';tail=b''
    while n is None or total<n:
        need(total<left,'CAP_WITHOUT_EOF')
        chunk=r.read1(min(65536,left-total,n-total if n is not None else left-total))
        if not chunk:break
        need(total+len(chunk)<=left,'CAP')
        dst.write(chunk);total+=len(chunk)
        head=(head+chunk)[:8] if len(head)<8 else head
        tail=(tail+chunk)[-2048:]
    need(n is None or n==total,'TRUNCATED')
    return head.startswith(b'%PDF-') and tail.rstrip().endswith(b'%%EOF')

def capture_one(item,left,deadline,ctx):
    symbol=item['symbol'];host,path=item_target(item)
    event={'symbol':symbol,'url':item['originalUrl'],'method':'GET','startedUtc':clock(),
           'dispatchEntered':False,'httpsGetSent':False}
    raw=None;conn=None;dst=WORK/(symbol+'.body')
    savej(symbol+'.request.json',event)
    try:
        seconds=min(20,deadline-time.monotonic())
        need(seconds>0,'DEADLINE')
        signal.setitimer(signal.ITIMER_REAL,seconds)
        infos=socket.getaddrinfo(host,443,socket.AF_INET,socket.SOCK_STREAM,socket.IPPROTO_TCP)
        ips=sorted({i[4][0] for i in infos if ipaddress.ip_address(i[4][0]).is_global})
        need(ips,'NO_PUBLIC_IPV4')
        event['peer']=ips[0]
        raw=socket.socket(socket.AF_INET,socket.SOCK_STREAM,socket.IPPROTO_TCP)
        raw.settimeout(seconds);raw.connect((ips[0],443))
        conn=http.client.HTTPConnection(host,443,timeout=seconds)
        conn.auto_open=0
        conn.sock=ctx.wrap_socket(raw,server_hostname=host)
        event['tlsVersion']=conn.sock.version()
        event['dispatchEntered']=True
        conn.request('GET',path,headers={'Host':host,'Accept':'application/pdf,*/*;q=0.1',
            'Accept-Encoding':'identity','User-Agent':'FAMS-C1T-research/1.0','Connection':'close'})
        event['httpsGetSent']=True
        with conn.getresponse() as r:
            event['status']=r.status
            event['headers']={k:r.getheader(k) for k in ('Content-Length','Content-Type','Last-Modified','Date','ETag','Location')}
            with dst.open('xb') as out:
                try: event['pdfEnvelopeValid']=stream(r,out,left)
                finally:out.flush();os.fsync(out.fileno())
            event['bodyComplete']=True
            event['capturedOriginal']=r.status==200 and event['pdfEnvelopeValid']
    except (OSError,http.client.HTTPException,ValueError) as e:
        event['error']=str(e) if isinstance(e,ValueError) and re.fullmatch(r'[A-Z0-9_]+',str(e)) else type(e).__name__
        event['diagnostic']=str(e)[:512]
        if isinstance(e,ssl.SSLCertVerificationError):event['sslVerifyCode']=e.verify_code
    finally:
        signal.setitimer(signal.ITIMER_REAL,0)
        if conn:conn.close()
        if raw:raw.close()
        event.update(finishedUtc=clock(),bodyBytes=dst.stat().st_size if dst.exists() else 0,
                     evidencePath=dst.name if dst.exists() else None,sha256=digest(dst) if dst.exists() else None)
        savej(symbol+'.response.json',event)
    return event

def fixed_sequence(items,fetch):
    need(tuple(x['symbol'] for x in items)==SYMBOLS,'SEQUENCE')
    left=MAX;rows=[]
    for i in items:
        if left==0:break
        ev=fetch(i,left)
        need(0<=ev['bodyBytes']<=left,'LEDGER_CAP')
        left-=ev['bodyBytes'];rows.append(ev)
    return rows,left

def live(pin):
    need(os.getenv('FAMS_C1T_ISSUERS')=='live' and not Path('/repo/backend/data').exists()
      and not Path('/repo/backend/prisma').exists(),'ISOLATION')
    items=preflight(pin)
    ctx=ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    ctx.minimum_version=ssl.TLSVersion.TLSv1_2
    ctx.options|=ssl.OP_NO_RENEGOTIATION
    ctx.load_verify_locations(cafile=str(CA))
    need(ctx.check_hostname and ctx.verify_mode==ssl.CERT_REQUIRED,'TLS_POLICY')
    save('authority-consumed',(pin+'\n').encode())
    def expired(*_):raise TimeoutError('request deadline')
    signal.signal(signal.SIGALRM,expired)
    deadline=time.monotonic()+95
    rows,left=fixed_sequence(items,lambda i,n:capture_one(i,n,deadline,ctx))
    success=sum(r.get('capturedOriginal',False) for r in rows)
    summary={'nativeJob':JOB,'activationSha256':pin,'attempts':rows,'sealedValidPdfBodies':success,
             'verifiedGetSends':sum(r['httpsGetSent'] for r in rows),'possibleGetDispatches':sum(r['dispatchEntered'] for r in rows),
             'attemptCount':len(rows),'aggregateResponseBodyBytes':MAX-left,'redirectsFollowed':0,'retries':0,
             'industrySourceOpened':False,'strategyOriginalsOpened':False,'annualSlotsConsumed':0,
             'verdict':'ALL_FOUR_CAPTURED' if success==4 else 'PARTIAL_OR_BLOCKED'}
    savej('capture-summary.json',summary)
    save('SHA256SUMS',''.join(digest(p)+'  '+p.name+'\n' for p in sorted(WORK.iterdir()) if p.is_file()).encode())
    print(json.dumps({k:v for k,v in summary.items() if k!='attempts'}))
    return 0 if success==4 else 2

def fixture():
    class R:
        def __init__(self,b,headers):self.b=io.BytesIO(b);self.h=headers
        def getheader(self,k):return self.h.get(k)
        def read1(self,n):return self.b.read(n)
    b=b'%PDF-1.5\nbody\n%%EOF\n'
    assert stream(R(b,{'Content-Length':str(len(b))}),io.BytesIO(),len(b))
    for h,limit,expect in [({'Content-Length':str(len(b))},len(b)-1,'LENGTH_CAP'),
        ({'Content-Length':'99'},99,'TRUNCATED'),
        ({'Content-Length':'10','Transfer-Encoding':'chunked'},99,'FRAMING'),
        ({'Content-Encoding':'gzip'},99,'ENCODING'),({},len(b),'CAP_WITHOUT_EOF')]:
        try:stream(R(b,h),io.BytesIO(),limit)
        except ValueError as e:assert str(e)==expect
        else:raise AssertionError(expect)
    items=[{'symbol':s,'originalUrl':'https://'+host+'/allowed.PDF?a=A%20B'} for s,host in zip(SYMBOLS,HOSTS)]
    assert item_target(items[0])[1]=='/allowed.PDF?a=A%20B'
    try:item_target({**items[0],'originalUrl':'https://other.invalid/allowed.PDF'})
    except ValueError as e:assert str(e)=='EXACT_URL_FORM'
    else:raise AssertionError('OUT_OF_SCOPE_HOST')
    tried=[]
    def f(item,left):
        tried.append(item['originalUrl']);return {'bodyBytes':7,'status':302,'location':'https://other.invalid/'}
    rows,left=fixed_sequence(items,f)
    assert tried==[x['originalUrl'] for x in items] and len(rows)==4 and left==MAX-28
    assert not any('other.invalid' in u for u in tried)
    savej('fixture-result.json',{'result':'PASS','localNetworkNamespace':True,'redirectionAndBodyCap':True})
    print('PASS pinned targets, framing, no redirect dispatch, fixed request and aggregate limits')

if __name__=='__main__':
    if sys.argv[1:]==['fixture']:fixture()
    elif len(sys.argv)==3 and sys.argv[1]=='live' and re.fullmatch('[0-9a-f]{64}',sys.argv[2]):sys.exit(live(sys.argv[2]))
    else: sys.exit(2)
