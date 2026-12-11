"""One root-bound opaque HTTPS attempt; called only by the isolated launcher."""
import argparse
import contextlib
import hashlib
import http.client
import ipaddress
import json
import os
import re
import signal
import socket
import ssl
import time
from pathlib import Path
from urllib.parse import parse_qsl, urlsplit

SCOPE='LEADER_TEN_YEAR_ECONOMIC_CLOSURE_20261116'
CONTRACT_SHA='f3cfd30c4c883e3dc4dea15d0865fb136812f0b86a4f0c48f43bf16fc4f406ad'
INPUT_SHA='066b74180413a982ffd897ac1e291ec089eb75b6c961b682dc627165bdd22a25'
PREFIX='backend/scripts/research/equity-leader-grid-backtest/ten-year-data/'
SOURCES=[PREFIX+x for x in ('capture.py','qualify.py','tests.py')]+['scripts/research-leader-tenyear-actions-sandbox.sh']
DOC='docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/'
HOSTS={'vip.stock.finance.sina.com.cn','static.cninfo.com.cn','www.cninfo.com.cn','www.sse.com.cn','www.szse.cn'}

def digest(raw):return hashlib.sha256(raw).hexdigest()
def require(value,reason):
    if not value:raise ValueError(reason)
def read_json(path):
    def pairs(items):
        result={}
        for k,v in items:
            require(k not in result,'duplicate_json_key');result[k]=v
        return result
    return json.loads(Path(path).read_text(),object_pairs_hook=pairs)
def once(path,value):
    with Path(path).open('xb') as f:
        f.write((json.dumps(value,ensure_ascii=False,sort_keys=True)+'\n').encode());f.flush();os.fsync(f.fileno())
def public_address(value):
    address=ipaddress.ip_address(value)
    require(address.is_global and not address.is_multicast and not address.is_unspecified and not address.is_reserved,'non_public_address')
    if isinstance(address,ipaddress.IPv6Address) and address.ipv4_mapped:public_address(str(address.ipv4_mapped))
    return address
def validate_request(request,provider):
    require(isinstance(request,dict) and request.get('method')=='GET','fixed_get_only')
    require(re.fullmatch(r'[A-Z0-9][A-Z0-9_-]{1,70}',str(request.get('id',''))),'request_id')
    require(type(request.get('attempt')) is int and 1<=request['attempt']<=2,'attempt_limit')
    url=request.get('url');require(isinstance(url,str) and url.isascii() and len(url)<3000 and not any(ord(c)<33 for c in url) and '\\' not in url,'unsafe_url')
    p=urlsplit(url);require(p.scheme=='https' and p.hostname in HOSTS and p.port in (None,443) and p.username is None and p.password is None and not p.fragment,'fixed_https_host_port')
    require(not p.query,'unexpected_query');require(not re.search(r'%|\.\.',p.path),'encoded_or_traversal_path')
    if provider=='sina':
        require(p.hostname=='vip.stock.finance.sina.com.cn','provider_host')
        match=re.fullmatch(r'/corp/go.php/vISSUE_ShareBonus/stockid/([0-9]{6})\.phtml',p.path)
        require(match is not None and match[1]==request.get('symbol'),'fixed_sina_path_symbol')
    else:
        require(provider=='official' and p.hostname!='vip.stock.finance.sina.com.cn','provider_host')
        require(p.path.startswith('/') and bool(p.path.rsplit('/',1)[-1]),'official_path')
    return p

def check_receipt(work=Path('/work'),snapshot=Path('/repo')):
    receipt=read_json(work/'receipt.json');require(receipt['scopeId']==SCOPE,'scope')
    require(receipt['mode'] in ('fixture','live'),'mode')
    require(os.environ.get('FAMS_RESEARCH_SANDBOX')=='leader-tenyear-actions-'+receipt['mode']+'-v1','isolated_entry_required')
    st=work.stat();require(receipt['nativeIdentity']=={'device':str(st.st_dev),'inode':str(st.st_ino)},'exact_native_identity')
    require(set(receipt['sources'])==set(SOURCES),'source_exact_set')
    for rel,pin in receipt['sources'].items():
        path=snapshot/rel;require(path.is_file() and not path.is_symlink() and digest(path.read_bytes())==pin,'source_identity')
    require(digest((snapshot/DOC/'1218_TEN_YEAR_ECONOMIC_CLOSURE_CONTRACT.md').read_bytes())==CONTRACT_SHA,'contract_identity')
    require(digest((snapshot/DOC/'1219_TEN_YEAR_ECONOMIC_CLOSURE_INPUT_AND_SAMPLE_PLAN.json').read_bytes())==INPUT_SHA,'input_identity')
    require(receipt['request']==receipt['gate']['request'],'gate_request_binding')
    validate_request(receipt['request'],receipt['provider'])
    if receipt['mode']=='live':require(receipt['gate'].get('authorized') is True and receipt.get('hostConsumptionRecorded') is True,'root_live_gate_required')
    return receipt

@contextlib.contextmanager
def deadline(seconds):
    def stop(_signum,_frame):raise TimeoutError('attempt_deadline')
    require(signal.getitimer(signal.ITIMER_REAL)==(0.0,0.0),'nested_deadline')
    old=signal.signal(signal.SIGALRM,stop);signal.setitimer(signal.ITIMER_REAL,seconds)
    try:yield
    finally:signal.setitimer(signal.ITIMER_REAL,0);signal.signal(signal.SIGALRM,old)

class FixedTLS:
    def __init__(self,resolver=socket.getaddrinfo,make_socket=socket.socket,context=None):
        self.resolver=resolver;self.make_socket=make_socket;self.context=context or ssl.create_default_context();self.audit=[]
        require(self.context.check_hostname and self.context.verify_mode==ssl.CERT_REQUIRED,'tls_verification_required')
    def stream(self,request,provider):
        p=validate_request(request,provider);raw=secure=response=None;began=time.monotonic()
        log={'host':p.hostname,'stage':'before_dns','dns':0,'tcp':0};self.audit.append(log)
        try:
            with deadline(30):
                log.update(stage='dns',dns=1);addresses=self.resolver(p.hostname,443,type=socket.SOCK_STREAM);require(bool(addresses),'empty_dns')
                for family,kind,proto,_,addr in addresses:
                    require(family in (socket.AF_INET,socket.AF_INET6) and addr[1]==443,'dns_family_port');public_address(addr[0])
                family,kind,proto,_,addr=addresses[0];log.update(stage='tcp',tcp=1,address=addr[0]);raw=self.make_socket(family,kind,proto);raw.settimeout(30);raw.connect(addr)
                log['stage']='tls';secure=self.context.wrap_socket(raw,server_hostname=p.hostname);log.update(stage='headers',tls=secure.version())
                wire='GET '+p.path+' HTTP/1.1\r\nHost: '+p.hostname+'\r\nAccept: text/html,application/pdf\r\nAccept-Encoding: identity\r\nUser-Agent: fams-leader-tenyear-research/1\r\nConnection: close\r\n\r\n'
                secure.sendall(wire.encode('ascii'));response=http.client.HTTPResponse(secure);response.begin();headers={}
                for key,value in response.getheaders():
                    key=key.lower();require(key not in headers or key not in ('content-length','content-encoding'),'ambiguous_headers');headers[key]=value
                log.update(stage='body',httpStatus=response.status)
            def chunks():
                try:
                    left=30-(time.monotonic()-began);require(left>0,'attempt_deadline')
                    with deadline(left):
                        while True:
                            part=response.read(65536)
                            if not part:break
                            yield part
                    log['stage']='body_complete'
                finally:
                    for handle in (response,secure,raw):
                        if handle is not None:handle.close()
            return response.status,headers,chunks()
        except Exception as error:
            log['error']=type(error).__name__+':'+str(error)
            for handle in (response,secure,raw):
                if handle is not None:handle.close()
            raise

def capture_one(receipt,work,transport):
    request=receipt['request'];once(work/'attempt.json',{'request':request,'provider':receipt['provider'],'state':'consumed_before_dns'})
    result={'scopeId':SCOPE,'batchId':receipt['batchId'],'request':request,'provider':receipt['provider'],'mode':receipt['mode'],'state':'CONSUMED','bytes':0,'sha256':digest(b''),'remoteBodyParsed':False,'economicReady':False}
    chunks=None;h=hashlib.sha256();began=time.monotonic()
    try:
        status,headers,chunks=transport(request,receipt['provider']);result.update(httpStatus=status,headers={k:v for k,v in headers.items() if k in ('content-length','content-encoding','content-type','location')})
        limit=receipt['maxBodyBytes'];require(type(limit) is int and 0<limit<=(2097152 if receipt['provider']=='sina' else 8388608),'body_limit')
        with (work/'response.raw').open('xb') as output:
            for chunk in chunks:
                require(isinstance(chunk,bytes),'nonbyte_body');part=chunk[:max(0,limit-result['bytes'])];output.write(part);h.update(part);result['bytes']+=len(part);result['sha256']=h.hexdigest();output.flush();os.fsync(output.fileno())
                require(len(part)==len(chunk),'body_limit_exceeded');require(time.monotonic()-began<=30,'attempt_deadline')
        require(status==200,'HTTP_'+str(status))
        require(headers.get('content-encoding','identity').lower() in ('identity',''),'compressed_body')
        if 'content-length' in headers:require(headers['content-length'].isascii() and headers['content-length'].isdecimal() and int(headers['content-length'])==result['bytes'],'content_length_mismatch')
        result['state']='RAW_CAPTURED_UNQUALIFIED'
    except Exception as error:result.update(state='FAILED',error=type(error).__name__+':'+str(error))
    finally:
        if chunks is not None and hasattr(chunks,'close'):chunks.close()
        once(work/'capture.json',result)
    return result

def main():
    receipt=check_receipt();work=Path('/work');transport=None
    if receipt['mode']=='fixture':
        import subprocess
        checks={'productionNotMounted':not Path('/repo/backend/prisma').exists(),'hostPathNotMounted':not Path('/mnt/c').exists(),'proxyCredentialsAbsent':not any(k.lower().endswith('proxy') or 'TOKEN' in k for k in os.environ),'capabilitiesDropped':next(x for x in Path('/proc/self/status').read_text().splitlines() if x.startswith('CapEff:')).split()[1]=='0000000000000000'}
        try:
            with (Path('/work/snapshot')/SOURCES[0]).open('ab'):pass
            checks['snapshotReadOnly']=False
        except OSError:checks['snapshotReadOnly']=True
        try:socket.create_connection(('1.1.1.1',443),timeout=1);checks['fixtureOffline']=False
        except OSError:checks['fixtureOffline']=True
        once(work/'namespace-checks.json',checks);require(all(checks.values()),'namespace_fixture_failed')
        if receipt.get('pdfFixtures'):
            # Offline-only replay of the two already-captured opaque PDFs. The
            # fixture namespace has --net and /tmp is a hard 32MiB tmpfs.
            results=[]
            for entry in receipt['pdfFixtures']:
                require(entry['name'] in ('O001.raw','O002.raw'),'fixed_pdf_fixture_name');source=work/entry['name'];require(digest(source.read_bytes())==entry['sha256'],'cached_pdf_fixture_identity')
                text=work/(entry['name']+'.txt')
                with (work/(entry['name']+'.stdout')).open('xb') as out,(work/(entry['name']+'.stderr')).open('xb') as err:
                    child=subprocess.run(['/usr/bin/gs','-q','-dSAFER','-dBATCH','-dNOPAUSE','-sDEVICE=txtwrite','-sOutputFile='+str(text),str(source)],stdout=out,stderr=err,timeout=15)
                results.append({'name':entry['name'],'rawSha256':entry['sha256'],'exitCode':child.returncode,'textSha256':digest(text.read_bytes()) if text.exists() else None,'economicFactsQualified':False})
            once(work/'pdf-temporary-bound-replay.json',{'temporaryHardLimitBytes':33554432,'networkRequests':0,'factsQualified':False,'results':results})
            print(json.dumps({'state':'OFFLINE_PDF_RESOURCE_REPLAY_COMPLETE','newNetwork':0,'factsQualified':False}),flush=True);return 0
        call=lambda _r,_p:(200,{'content-length':'15','content-type':'text/html'},iter([b'<html>ok</html>']))
    else:transport=FixedTLS();call=transport.stream
    try:result=capture_one(receipt,work,call)
    finally:once(work/'transport-audit.json',transport.audit if transport else [])
    print(json.dumps(result,ensure_ascii=False),flush=True)
    return 0 if result['state']=='RAW_CAPTURED_UNQUALIFIED' else 1

if __name__=='__main__':raise SystemExit(main())
