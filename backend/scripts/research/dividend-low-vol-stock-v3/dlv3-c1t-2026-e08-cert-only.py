"""One fail-closed TLS handshake, zero application requests."""
import datetime as dt
import hashlib
import ipaddress
import json
import os
from pathlib import Path
import re
import signal
import socket
import ssl
import subprocess
import sys

BASE=Path('/repo/docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3')
DOC=BASE/'productization-2026-10-26'
W=Path('/work')
CA=Path('/etc/ssl/certs/ca-certificates.crt')
OPENSSL=Path('/usr/bin/openssl')
SELF='backend/scripts/research/dividend-low-vol-stock-v3/dlv3-c1t-2026-e08-cert-only.py'
LAUNCH='scripts/research-c1t-e08-cert-only-sandbox.sh'
HOST='www.swsresearch.com'
PORT=443
JOB='c1t-e08-sws-cert-only-20261122'
PLAN='186_C1T_2026_E08_CERT_DIAG_PLAN.json'
ACT='187_C1T_2026_E08_CERT_DIAG_ACTIVATION.json'
PREV='184_C1T_2026_E08_OFFICIAL_XLS_TRANSPORT_EVIDENCE.json'

def need(ok,name):
    if not ok:
        raise ValueError(name)

def sha(b):
    return hashlib.sha256(b).hexdigest()

def hashpath(path):
    return sha(path.read_bytes())

def write(name,b):
    with (W/name).open('xb') as f:
        f.write(b); f.flush(); os.fsync(f.fileno())

def stamp():
    return dt.datetime.now(dt.timezone.utc).isoformat()

def jbytes(x):
    return (json.dumps(x,ensure_ascii=False,sort_keys=True,indent=2)+'\n').encode()

def preflight(pin):
    ab=(DOC/ACT).read_bytes()
    a=json.loads(ab)
    pb=(DOC/PLAN).read_bytes()
    p=json.loads(pb)
    need(sha(ab)==pin and a['planSha256']==sha(pb) and p['jobId']==a['jobId']==JOB and
         a['capability']=='ONE_VERIFYING_HANDSHAKE_ZERO_HTTP' and a['owner']=='Codex' and
         p['hostname']==HOST and p['port']==PORT and p['previousCaptureSha256']==hashpath(DOC/PREV) and
         p['limits']=={'dns':1,'tlsConnections':1,'httpRequests':0,'trustChanges':0,'retries':0,'networkFallbacks':0,'wallSeconds':60},
         'SCOPED_PLAN')
    for path,k in [(Path('/repo')/SELF,'sourceSha256'),(Path('/repo')/LAUNCH,'launcherSha256'),
                   (Path(sys.executable),'pythonSha256'),(OPENSSL,'opensslSha256'),(CA,'caBundleSha256')]:
        need(hashpath(path)==a[k],'CLOSURE_DRIFT')
    need(a['caBundleSha256']==p['caBundleSha256'],'CA_DRIFT')
    cp=(BASE/'CURRENT_STAGE_CHECKPOINT.md').read_text()
    seg=cp.split('\nc1tQualification2026:\n')
    need(len(seg)==2,'CHECKPOINT_SECTION')
    lines=re.split(r'\n(?=\S)',seg[1],maxsplit=1)[0].splitlines()
    for v in ['e08CertOnlyAuthorized: true','e08CertOnlyActivationSha256: '+pin,'e08CertOnlyJob: '+JOB,
              'e08OfficialXlsAuthorized: false','realNetworkAllowed: false','dailyPitAddendumAuthorized: false',
              'actualValueOpenAllowed: false','productionAndTradingAllowed: false','formalAttemptsConsumed: 0']:
        need(lines.count('  '+v)==1,'CHECKPOINT_SCOPE')
    return p

def arguments(peer):
    need(ipaddress.ip_address(peer).is_global,'NONPUBLIC_PEER')
    return [str(OPENSSL),'s_client','-connect',f'{peer}:{PORT}','-servername',HOST,
            '-verify_hostname',HOST,'-verify_return_error','-CAfile',str(CA),'-no-CApath',
            '-no-CAstore','-no_ign_eof','-brief','-msg','-showcerts']

def from_trace(trace):
    s=trace.decode('ascii','replace')
    lines=s.splitlines()
    positions=[(i,m[1],int(m[2],16)) for i,line in enumerate(lines)
               if (m:=re.fullmatch(r'<<< TLS (1\.[23]), Handshake \[length ([0-9a-fA-F]+)\], Certificate',line.strip()))]
    need(len(positions)==1,'INBOUND_CERTIFICATE_MESSAGE_NOT_UNIQUE')
    i,tls,printed_len=positions[0]
    pieces=[]
    for line in lines[i+1:]:
        if not re.fullmatch(r'\s+(?:[0-9a-fA-F]{2}\s*)+',line):
            break
        pieces.append(line)
    raw=bytes.fromhex(' '.join(pieces))
    n3=lambda b:int.from_bytes(b,'big')
    need(len(raw)==printed_len and len(raw)>=7 and raw[0]==11 and n3(raw[1:4])==len(raw)-4,'HANDSHAKE_MESSAGE_LENGTH')
    body=raw[4:]
    offset=1+body[0] if tls=='1.3' else 0
    need(offset+3<=len(body) and n3(body[offset:offset+3])==len(body)-offset-3,'CERT_LIST_LENGTH')
    offset+=3
    out=[]
    while offset<len(body):
        n=n3(body[offset:offset+3])
        offset+=3
        need(n>0 and offset+n<=len(body),'CERT_DER_LENGTH')
        out.append(body[offset:offset+n]);offset+=n
        if tls=='1.3':
            need(offset+2<=len(body),'CERT_EXT_LENGTH')
            ext=int.from_bytes(body[offset:offset+2],'big');offset+=2+ext
            need(offset<=len(body),'CERT_EXT_BOUNDS')
    need(out and len(out)<=12,'CERT_CHAIN_COUNT')
    return tls,out

def call(args,timeout=2,input=None):
    # For s_client specifically, do not provide any application bytes.
    return subprocess.run(args,input=input,stdin=subprocess.DEVNULL if input is None else None,
                          stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=timeout,
                          env={'PATH':'/usr/bin:/bin','HOME':'/tmp','LANG':'C','OPENSSL_CONF':'/dev/null'})

def fixture():
    n3=lambda n:n.to_bytes(3,'big')
    cert=[b'\x30\x01\x02',b'\x30\x01\x03']
    for proto in ('1.2','1.3'):
        items=b''.join(n3(len(b))+b+(b'\x00\x00' if proto=='1.3' else b'') for b in cert)
        body=(b'\x00' if proto=='1.3' else b'')+n3(len(items))+items
        msg=b'\x0b'+n3(len(body))+body
        trace=(f'<<< TLS {proto}, Handshake [length {len(msg):04x}], Certificate\n    '+msg.hex(' ')+'\n').encode()
        assert from_trace(trace)==(proto,cert)
        try: from_trace(trace[:-4])
        except ValueError: pass
        else: raise AssertionError('truncated chain accepted')
    a=arguments('202.122.119.203')
    assert a.count('-connect')==1 and all(x in a for x in ('-verify_hostname','-verify_return_error','-servername','-no-CApath','-no-CAstore')) and a.count(HOST)==2
    try: arguments('127.0.0.1')
    except ValueError: pass
    else: raise AssertionError('local peer allowed')
    print('PASS: exact verified handshake arguments + TLS 1.2/1.3 chain and truncation guards')

def live(pin):
    need(os.getenv('FAMS_C1T_CERT')=='live' and not Path('/repo/backend/data').exists() and
         not Path('/repo/backend/prisma').exists(),'ISOLATION')
    p=preflight(pin)
    write('authority-consumed',(pin+'\n').encode())
    s={'jobId':JOB,'activationSha256':pin,'hostname':HOST,'port':PORT,'startedAtUtc':stamp(),
       'dnsCalls':1,'tlsAttempts':0,'httpRequests':0,'trustChanges':0,'retries':0,
       'chain':[],'verifyHostnameFlag':True,'verifyReturnErrorFlag':True,'systemTrustUnchanged':True}
    out=b'';err=b''
    try:
        def dns_expired(*_):
            raise TimeoutError('DNS deadline')
        signal.signal(signal.SIGALRM,dns_expired)
        signal.setitimer(signal.ITIMER_REAL,6)
        try:
            infos=socket.getaddrinfo(HOST,PORT,socket.AF_INET,socket.SOCK_STREAM,socket.IPPROTO_TCP)
        finally:
            signal.setitimer(signal.ITIMER_REAL,0)
        ips=sorted({x[4][0] for x in infos if ipaddress.ip_address(x[4][0]).is_global})
        need(ips,'NO_PUBLIC_IPV4')
        prior=p['priorPeerIfStillInDns']
        peer=prior if prior in ips else ips[0]
        s.update(peer=peer,samePeerAsPreviousCapture=peer==prior,tlsAttempts=1)
        write('handshake-attempt.json',jbytes({'hostname':HOST,'peer':peer,'port':PORT,'once':True}))
        proc=call(arguments(peer),timeout=20)
        out,err=proc.stdout,proc.stderr
        s['opensslExitCode']=proc.returncode
    except subprocess.TimeoutExpired as exc:
        out,err=exc.stdout or b'',exc.stderr or b''
        s['failure']='TLS_TIMEOUT'
    except (ValueError,OSError) as exc:
        s['failure']=str(exc) if isinstance(exc,ValueError) and re.fullmatch('[A-Z0-9_]+',str(exc)) else type(exc).__name__
    write('tls-trace.txt',out);write('tls-verifier.txt',err)
    s['verifyErrors']=re.findall(rb'verify error:num=([0-9]+):([^\r\n]+)',err)
    s['verifyErrors']=[{'code':int(k),'message':v.decode('utf8','replace')} for k,v in s['verifyErrors']]
    s['tlsVerificationSucceeded']=s.get('opensslExitCode')==0 and b'Verification: OK' in err
    try:
        tls,chain=from_trace(out)
        s['protocolVersion']=tls
        for i,der in enumerate(chain,1):
            name=f'cert-{i:02d}.der'
            write(name,der)
            read=call([str(OPENSSL),'x509','-inform','DER','-noout','-subject','-issuer',
                       '-serial','-dates','-nameopt','RFC2253','-ext','subjectAltName,authorityInfoAccess'],input=der)
            need(read.returncode==0,'X509_METADATA')
            row={'ordinal':i,'path':name,'bytes':len(der),'sha256':sha(der),'metadata':read.stdout.decode('utf8','replace').splitlines()}
            if i==1:
                check=call([str(OPENSSL),'x509','-inform','DER','-noout','-checkhost',HOST],input=der)
                row['offlineHostnameMatch']=b'does match certificate' in check.stdout and check.returncode==0
            s['chain'].append(row)
        # Identical CA roots and only these supplied intermediates; never trust a captured cert as a root.
        write('leaf.pem',ssl.DER_cert_to_PEM_cert(chain[0]).encode())
        cmd=[str(OPENSSL),'verify','-verify_hostname',HOST,'-CAfile',str(CA),'-no-CApath','-no-CAstore']
        if len(chain)>1:
            write('peer-intermediates.pem',''.join(ssl.DER_cert_to_PEM_cert(c) for c in chain[1:]).encode())
            cmd+=['-untrusted','/work/peer-intermediates.pem']
        check=call(cmd+['/work/leaf.pem'])
        s['offlineSameTrustVerify']={'exitCode':check.returncode,'detail':(check.stdout+check.stderr).decode('utf8','replace').splitlines()}
    except (ValueError,OSError,subprocess.TimeoutExpired) as exc:
        s['chainObservationFailure']=str(exc) if isinstance(exc,ValueError) and re.fullmatch('[A-Z0-9_]+',str(exc)) else type(exc).__name__
    s['verdict']=('SAFE_TLS_PATH_DEMONSTRATED_NO_DOWNLOAD' if s['tlsVerificationSucceeded'] and
        s.get('offlineSameTrustVerify',{}).get('exitCode')==0 else 'NO_VERIFIED_TLS_PATH_DEMONSTRATED')
    s['finishedAtUtc']=stamp()
    write('summary.json',jbytes(s))
    write('SHA256SUMS',''.join(hashpath(f)+'  '+f.name+'\n' for f in sorted(W.iterdir()) if f.is_file()).encode())
    print(s['verdict'],flush=True)
    return 0 if s['verdict'].startswith('SAFE_') else 2

if __name__=='__main__':
    if sys.argv[1:]==['fixture']:
        fixture()
    elif len(sys.argv)==3 and sys.argv[1]=='live' and re.fullmatch('[a-f0-9]{64}',sys.argv[2]):
        sys.exit(live(sys.argv[2]))
    else:
        sys.exit(2)
