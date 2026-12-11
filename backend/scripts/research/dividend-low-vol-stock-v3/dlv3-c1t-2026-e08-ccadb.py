"""Fetch and seal one exact, catalog-pinned intermediate; never modify roots."""
import base64,hashlib,json,os,re,socket,ipaddress,subprocess,sys,signal
from pathlib import Path
from urllib.parse import urlsplit

B=Path('/repo/docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3')
D=B/'productization-2026-10-26'
W=Path('/work')
CA='/etc/ssl/certs/ca-certificates.crt'
SELF='backend/scripts/research/dividend-low-vol-stock-v3/dlv3-c1t-2026-e08-ccadb.py'
LAUNCH='scripts/research-c1t-e08-ccadb-sandbox.sh'
PLAN='193_C1T_2026_E08_CCADB_PLAN.json'
ACT='194_C1T_2026_E08_CCADB_ACTIVATION.json'
PREV='188_C1T_2026_E08_CERT_DIAG_EVIDENCE.json'
JOB='c1t-e08-sws-ccadb-20261122'
EXPECTED='05dc9edc0fddfa975a1432ef806ec780078b5362ad45af76db15c907630db25d'
URLS=('https://ccadb.my.salesforce-sites.com/mozilla/PublicAllInterCertsIncTechConsWithPEMCSV',)
CAP=24*1024*1024
LEAF=Path('/leaf.pem')
LEAF_HASH='163808eb71429846e4d16fdc775da9fd69b98308d90170e9b22e42ece773e1d5'
sha=lambda x:hashlib.sha256(x).hexdigest()
disk=lambda p:sha(Path(p).read_bytes())
def need(b,msg):
    if not b: raise ValueError(msg)
def put(name,b):
    with (W/name).open('xb') as f:
        f.write(b);f.flush();os.fsync(f.fileno())
def putj(name,v):
    put(name,(json.dumps(v,indent=2,sort_keys=True)+'\n').encode())
def preflight(pin):
    ar=(D/ACT).read_bytes();a=json.loads(ar)
    pr=(D/PLAN).read_bytes();p=json.loads(pr)
    need(sha(ar)==pin and sha(pr)==a['planSha256'] and p['jobId']==a['jobId']==JOB and
        tuple(p['urls'])==URLS and p['expectedDerSha256']==EXPECTED and
        disk(D/PREV)==p['priorEvidenceSha256'] and p['limits']=={'attempts':1,'bytes':CAP,'retryPerEndpoint':0,'redirects':0,'wallSeconds':60},
        'ACTIVATION')
    for path,k in [(Path('/repo')/SELF,'sourceSha256'),(Path('/repo')/LAUNCH,'launcherSha256'),
                   (Path('/usr/bin/curl'),'curlSha256'),(Path(CA),'caBundleSha256'),(Path('/usr/bin/openssl'),'opensslSha256'),(Path(sys.executable),'pythonSha256')]:
        need(disk(path)==a[k],'CLOSURE')
    cp=(B/'CURRENT_STAGE_CHECKPOINT.md').read_text().split('\nc1tQualification2026:\n')
    need(len(cp)==2,'CHECKPOINT')
    lines=re.split(r'\n(?=\S)',cp[1],maxsplit=1)[0].splitlines()
    for v in ['e08CcadbAuthorized: true','e08IssuerAuthorized: false','e08CcadbActivationSha256: '+pin,'e08OfficialXlsAuthorized: false',
              'e08CertOnlyAuthorized: false','dailyPitAddendumAuthorized: false','formalAttemptsConsumed: 0',
              'productionAndTradingAllowed: false','realNetworkAllowed: false','actualValueOpenAllowed: false']:
        need(lines.count('  '+v)==1,'CHECKPOINT')
def arg(url,peer,limit,body):
    need(url in URLS and ipaddress.ip_address(peer).is_global and 0<limit<=CAP,'SCOPE')
    host=urlsplit(url).hostname
    return ['/usr/bin/curl','-q','--silent','--show-error','--proto','=https','--max-redirs','0',
            '--proxy','','--retry','0','--ipv4','--connect-timeout','12','--max-time','36',
            '--max-filesize',str(limit),'--cacert',CA,'--capath','/tmp',
            '--resolve',f'{host}:443:{peer}','--output',str(body),'--write-out','%{http_code}',url]
def extract(raw, expected):
    for pem in re.finditer(rb'-----BEGIN CERTIFICATE-----([A-Za-z0-9+/=\s]+)-----END CERTIFICATE-----',raw):
        try: candidate=base64.b64decode(re.sub(rb'\s+',b'',pem[1]),validate=True)
        except ValueError: continue
        if sha(candidate)==expected: return candidate
    return None
def pem(b):
    return b'-----BEGIN CERTIFICATE-----\n'+base64.encodebytes(b)+b'-----END CERTIFICATE-----\n'
def check_chain(cert):
    need(disk(LEAF) is not None and sha(base64.b64decode(LEAF.read_bytes().split(b'-----')[2]))==LEAF_HASH,'SEALED_LEAF')
    put('issuer.der',cert);put('issuer.pem',pem(cert))
    base=['/usr/bin/openssl','verify','-CAfile',CA,'-no-CApath','-no-CAstore','-purpose','sslserver','-verify_hostname']
    results=[]
    for name,host,extra in [('pinned-chain','www.swsresearch.com',['-untrusted','/work/issuer.pem']),
                            ('missing-intermediate','www.swsresearch.com',[]),
                            ('wrong-host','invalid.example',['-untrusted','/work/issuer.pem'])]:
        p=subprocess.run(base+[host]+extra+[str(LEAF)],capture_output=True,text=True,timeout=3)
        results.append({'check':name,'exitCode':p.returncode,'output':(p.stdout+p.stderr)[:1024]})
    putj('chain-verification.json',results)
    return [r['exitCode']==0 for r in results]==[True,False,False]
def live(pin):
    need(os.getenv('FAMS_C1T_ISSUER')=='live' and not Path('/repo/backend/data').exists() and not Path('/repo/backend/prisma').exists(),'ISOLATION')
    preflight(pin);put('authority-consumed',(pin+'\n').encode())
    rows=[];left=CAP;good=None
    def stop(*_): raise TimeoutError('DNS_LIMIT')
    signal.signal(signal.SIGALRM,stop)
    for n,url in enumerate(URLS,1):
        if not left: break
        entry={'url':url};body=W/f'catalog-{n}.csv'
        try:
            signal.setitimer(signal.ITIMER_REAL,5)
            try:
                infos=socket.getaddrinfo(urlsplit(url).hostname,443,socket.AF_INET,socket.SOCK_STREAM,socket.IPPROTO_TCP)
            finally: signal.setitimer(signal.ITIMER_REAL,0)
            peers=sorted({x[4][0] for x in infos if ipaddress.ip_address(x[4][0]).is_global});need(peers,'DNS_PUBLIC_PEER')
            entry['peer']=peers[0]
            entry['httpsAttempt']=True
            p=subprocess.run(arg(url,peers[0],left,body),stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=39,
                             env={'PATH':'/usr/bin:/bin','LANG':'C','HOME':'/tmp'})
            entry.update(exitCode=p.returncode,status=p.stdout.decode('ascii','replace'),stderr=p.stderr.decode('utf8','replace')[:1024])
        except (OSError,ValueError,subprocess.TimeoutExpired) as e:
            entry['error']=type(e).__name__
        size=body.stat().st_size if body.exists() else 0
        need(size<=left,'BODY_BUDGET')
        left-=size
        rawhash=disk(body) if body.exists() else None
        entry.update(bytes=size,sha256=rawhash)
        rows.append(entry)
        if entry.get('exitCode')==0 and entry.get('status')=='200' and body.exists():
            cert=extract(body.read_bytes(),EXPECTED)
            if cert is not None and check_chain(cert): good='issuer.der'
            break
    putj('summary.json',{'jobId':JOB,'activationSha256':pin,'candidatePath':good,'attempts':rows,
         'maxBytes':CAP,'receivedBytes':CAP-left,'systemTrustMutations':0,'workbookRequests':0,
         'verdict':'OFFLINE_CHAIN_VERIFIED' if good else 'NO_VERIFIED_CHAIN'})
    put('SHA256SUMS',''.join(disk(x)+'  '+x.name+'\n' for x in sorted(W.iterdir()) if x.is_file()).encode())
    print('OFFLINE_CHAIN_VERIFIED' if good else 'NO_VERIFIED_CHAIN',flush=True)
    return 0 if good else 2
if __name__=='__main__':
    if sys.argv[1:]==['fixture']:
        a=arg(URLS[0],'1.1.1.1',CAP,Path('/work/fixture.der'))
        assert extract(b'a,b\n"'+pem(b'known')+b'"',sha(b'known'))==b'known'
        assert extract(pem(b'wrong'),sha(b'known')) is None
        assert '-k' not in a and '-L' not in a and a[a.index('--retry')+1]=='0' and a[a.index('--cacert')+1]==CA
        try: arg('https://other.invalid','1.1.1.1',CAP,Path('/work/x'))
        except ValueError: pass
        else: raise AssertionError('out-of-scope endpoint')
        print('PASS: exact CA URL guard, CA verification and no retry/redirect')
    elif len(sys.argv)==3 and sys.argv[1]=='live' and re.fullmatch('[a-f0-9]{64}',sys.argv[2]):
        sys.exit(live(sys.argv[2]))
    else: sys.exit(2)
