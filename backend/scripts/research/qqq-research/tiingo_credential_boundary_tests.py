"""Synthetic FD/wire/response controls; never performs DNS or HTTP."""
import json
import os
from pathlib import Path
import socket
import ssl
import subprocess
import sys
from unittest.mock import patch
from tiingo_credential_boundary import BoundaryError, SecretFD, AuthenticatedTLS, capture_fixture, fixed_request, wire, sha

TOKEN=b'SYNTHETIC_TIINGO_TOKEN_0000000000000000'
IDENTITY='LQ-QQQ-independent-anchor'
checks=[];sequence=0
def fd_for(value=TOKEN,mode=0o600,writable=False,hardlink=False):
    global sequence
    sequence+=1;root=Path('/work/tokens');root.mkdir(exist_ok=True)
    p=root/str(sequence);p.write_bytes(value);p.chmod(mode)
    if hardlink:os.link(p,root/(str(sequence)+'.alias'))
    return os.open(p,os.O_RDWR if writable else os.O_RDONLY)
def fd_closed(fd):
    try:os.fstat(fd)
    except OSError:return True
    return False
def rejects(name,fn):
    try:fn()
    except BoundaryError:checks.append(name)
    else:raise AssertionError(name)
class Sock:
    def __init__(self):self.closed=False;self.sent=None
    def settimeout(self,n):assert n==30
    def connect(self,address):assert address==('1.1.1.1',443)
    def sendall(self,raw):self.sent=raw
    def close(self):self.closed=True
class Context:
    check_hostname=True;verify_mode=ssl.CERT_REQUIRED
    def wrap_socket(self,raw,server_hostname):assert server_hostname=='api.tiingo.com';return raw
class Response:
    def __init__(self,raw,status=200,headers=None,chunks=None):
        self.status=status;self.raw=raw;self.headers=headers or [('content-type','application/json'),('content-length','2')];self.parts=list(chunks or [b'[]']);self.closed=False
    def begin(self):pass
    def getheaders(self):return self.headers
    def read(self,n):return self.parts.pop(0) if self.parts else b''
    def close(self):self.closed=True
class MockTransport:
    def __init__(self,secret,status=200,headers=None,chunks=None,error=None):self.secret=secret;self.status=status;self.headers=headers if headers is not None else {'content-type':'application/json','content-length':'2'};self.parts=chunks if chunks is not None else [b'[]'];self.error=error;self.closed=False
    def __call__(self,r):
        assert TOKEN in wire(r,self.secret)
        if self.error:raise self.error
        return self.status,self.headers,iter(self.parts)
    def close(self):self.closed=True
def captured(name,status=200,headers=None,chunks=None,error=None):
    fd=fd_for();created=[]
    def factory(secret):
        t=MockTransport(secret,status,headers,chunks,error);created.append(t);return t
    p=Path('/work/capture-'+name)
    result=capture_fixture(fd,IDENTITY,p,factory,fixture=True)
    assert fd_closed(fd) and created[0].closed
    assert TOKEN not in json.dumps(result).encode()
    for f in p.iterdir():assert TOKEN not in f.read_bytes()
    checks.append(name);return p,result
def main():
    f=fd_for();secret=SecretFD(f);assert fd_closed(f)
    assert TOKEN not in (repr(secret)+str(secret)).encode()
    request=fixed_request(IDENTITY);raw=wire(request,secret)
    assert b'Authorization: Token '+TOKEN+b'\r\n' in raw and TOKEN not in request['url'].encode()
    assert b'Host: api.tiingo.com\r\n' in raw and b'2014-01-02' in raw
    checks.append('private_fd_to_exact_memory_wire')
    for name,kwargs in [('mode0644',{'mode':0o644}),('writable_fd',{'writable':True}),('hardlink',{'hardlink':True}),
                        ('crlf',{'value':TOKEN+b'\r\n'}),('short',{'value':b'abc'}),('long',{'value':b'a'*201})]:
        fd=fd_for(**kwargs);rejects(name,lambda:SecretFD(fd));assert fd_closed(fd)
    for identity in ['LQ-QQQM-independent-anchor','LQ-QQQ-development','LQ-QQQ-identity','UNKNOWN']:
        rejects('unlisted_'+identity,lambda i=identity:fixed_request(i))
    bad=dict(request,url=request['url']+'&token=BAD');rejects('query_injection',lambda:wire(bad,secret))
    bad=dict(request,url=request['url'].replace('api.tiingo.com','example.com'));rejects('host_injection',lambda:wire(bad,secret))
    rejected_fd=fd_for()
    with patch('tiingo_credential_boundary.os.read',side_effect=AssertionError('FD must not be read')):
        rejects('live_rejected_before_fd_read',lambda:capture_fixture(rejected_fd,IDENTITY,'/work/live-out',lambda s:None,fixture=False))
    assert fd_closed(rejected_fd) and not Path('/work/live-out').exists()
    sock=Sock();response=Response(sock);calls=[]
    def resolver(*args,**kwargs):calls.append('dns');return [(socket.AF_INET,socket.SOCK_STREAM,6,'',('1.1.1.1',443))]
    t=AuthenticatedTLS(IDENTITY,secret,resolver,lambda *a:sock,lambda s:response,context=Context())
    status,headers,chunks=t(request);assert status==200 and b''.join(chunks)==b'[]' and sock.closed and response.closed
    assert len(calls)==1 and TOKEN in sock.sent and TOKEN not in json.dumps(t.audit).encode();checks.append('mocked_tls_resource_cleanup')
    rejects('transport_no_replay',lambda:t(request));assert len(calls)==1
    private=AuthenticatedTLS(IDENTITY,secret,lambda *a,**k:[(socket.AF_INET,socket.SOCK_STREAM,6,'',('127.0.0.1',443))],lambda *a:(_ for _ in ()).throw(AssertionError('must reject before socket')),lambda s:None,context=Context())
    rejects('private_dns_rejected',lambda:private(request))
    insecure=Context();insecure.check_hostname=False;rejects('tls_disable_rejected',lambda:AuthenticatedTLS(IDENTITY,secret,resolver,lambda *a:sock,lambda s:response,context=insecure))
    thrown=AuthenticatedTLS(IDENTITY,secret,lambda *a,**k:(_ for _ in ()).throw(TimeoutError(TOKEN.decode())),lambda *a:sock,lambda s:response,context=Context())
    rejects('dns_timeout_sanitized',lambda:thrown(request));assert TOKEN not in json.dumps(thrown.audit).encode()
    ticks=iter([0,31]);tsock=Sock();tresponse=Response(tsock)
    late=AuthenticatedTLS(IDENTITY,secret,resolver,lambda *a:tsock,lambda s:tresponse,context=Context(),clock=lambda:next(ticks))
    _,_,parts=late(request);rejects('body_deadline_cleanup',lambda:list(parts));assert tsock.closed and tresponse.closed
    p,ok=captured('success');assert ok['state']=='RAW_FIXTURE_CAPTURED_UNQUALIFIED' and ok['marketLiveAllowed'] is False and ok['QQQ1Accepted'] is False
    assert (p/'response.raw').read_bytes()==b'[]' and ok['bodySHA256']==sha(b'[]')
    rejects('output_replay',lambda:capture_fixture(fd_for(),IDENTITY,p,lambda s:MockTransport(s),fixture=True))
    for status in [301,302,403,429]:
        _,r=captured('http_'+str(status),status=status,headers={'content-length':'2','location':'https://example.com/'+TOKEN.decode()});assert r['state']=='FAILED' and r['error']=='HTTP_NOT_200'
    _,r=captured('compressed',headers={'content-length':'2','content-encoding':'gzip'});assert r['error']=='COMPRESSED_RESPONSE'
    _,r=captured('bad_length',headers={'content-length':'3'});assert r['error']=='CONTENT_LENGTH'
    _,r=captured('invalid_status_range',status=10000000000000000);assert r['error']=='HTTP_STATUS' and 'httpStatus' not in r
    _,r=captured('exception_redacted',error=RuntimeError(TOKEN.decode()));assert r['error']=='CAPTURE_FAILURE'
    _,r=captured('boundary_exception_redacted',error=BoundaryError(TOKEN.decode()));assert r['error']=='CAPTURE_FAILURE'
    for name,headers,chunks in [('reflected_body',{},[b'a'+TOKEN+b'b']),('cross_chunk_secret',{},[b'a'+TOKEN[:20],TOKEN[20:]+b'b']),('reflected_header',{'content-type':TOKEN.decode()},[b'[]'])]:
        p,r=captured(name,headers=headers,chunks=chunks);assert r['rawBodyOmitted'] is True and r['state']=='FAILED' and not list(p.glob('*.raw'))
    p,r=captured('oversize',headers={},chunks=[b'x'*4194305]);assert r['error']=='BODY_LIMIT' and r['bodyBytes']==4194304 and (p/'response.partial.raw').stat().st_size==4194304
    # Root-owned fix: disk failures cannot retain Secret or escape arbitrary I/O text.
    original_open=os.open
    for name,target,write_error in [('raw_open_failure','response.raw',False),('report_open_failure','capture.json',False),('raw_write_failure',None,True)]:
        fd=fd_for();held=[];created=[]
        def factory(s):held.append(s);t=MockTransport(s);created.append(t);return t
        def bad_open(path,*args,**kwargs):
            if str(path).endswith('/'+target):raise OSError(TOKEN.decode())
            return original_open(path,*args,**kwargs)
        before=len(list(Path('/proc/self/fd').iterdir()))
        try:
            if write_error:
                with patch('tiingo_credential_boundary.os.write',side_effect=OSError(TOKEN.decode())):
                    capture_fixture(fd,IDENTITY,'/work/capture-'+name,factory,fixture=True)
            else:
                with patch('tiingo_credential_boundary.os.open',side_effect=bad_open):
                    capture_fixture(fd,IDENTITY,'/work/capture-'+name,factory,fixture=True)
        except BoundaryError as e:assert str(e)=='CAPTURE_PERSISTENCE_FAILURE' and TOKEN.decode() not in str(e)
        else:raise AssertionError(name)
        assert fd_closed(fd) and held and not held[0]._value and created[0].closed
        # The input FD was closed; no output FD leaked from open/write failure.
        assert len(list(Path('/proc/self/fd').iterdir()))==before-1
        checks.append(name)
    secret.close();assert not secret._value;rejects('closed_secret_unusable',lambda:wire(request,secret))
    standalone=subprocess.run([sys.executable,'-B','/repo/backend/scripts/research/qqq-research/tiingo_credential_boundary.py'],capture_output=True,text=True,timeout=5)
    assert standalone.returncode!=0 and 'PRIVATE_COMPONENT_NO_LIVE_CLI' in standalone.stderr and TOKEN.decode() not in standalone.stdout+standalone.stderr;checks.append('no_live_cli')
    result={'status':'PASS_OFFLINE_CREDENTIAL_COMPONENT_ONLY','checks':checks,'realTokenRead':False,'realDNSCalls':0,'realMarketGET':0,'liveRelayAccepted':False,'QQQ1Accepted':False,'QQQ2Activated':False}
    Path('/work/credential-tests.json').write_text(json.dumps(result,indent=2)+'\n');print(json.dumps({'status':result['status'],'checks':len(checks),'realMarketGET':0}))
if __name__=='__main__':main()
