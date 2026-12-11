"""Dormant Tiingo credential component. No live CLI or accepted live relay."""
import fcntl
import hashlib
import http.client
import json
import os
from pathlib import Path
import re
import socket
import ssl
import stat
import time
from urllib.parse import urlencode, urlsplit
from source_capture import public_address
from tls_transport import deadline

class BoundaryError(ValueError):pass
def fail(code):raise BoundaryError(code)
def sha(raw):return hashlib.sha256(raw).hexdigest()
def close_fd(fd):
    if type(fd) is int:
        try:os.close(fd)
        except OSError:pass
def close_handles(*handles):
    for handle in handles:
        if handle is not None:
            try:handle.close()
            except Exception:pass
def write_private(path,data):
    fd=None
    try:
        fd=os.open(path,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
        remaining=memoryview(data)
        while remaining:
            count=os.write(fd,remaining)
            if count<=0:raise OSError('WRITE_STOPPED')
            remaining=remaining[count:]
        os.fsync(fd)
    finally:close_fd(fd)
def fixed_request(identity):
    ids={'LQ-QQQ-independent-anchor','LQ-SPY-independent-anchor','LQ-QQQ-independent-early'}
    if identity not in ids:fail('UNLISTED_REQUEST')
    raw=Path('/repo/docs/audits/qqq-research/102_LICENSED_SOURCE_REPLACEMENT_REQUESTS.json').read_bytes()
    if sha(raw)!='f965ff591a8bab8bc87bce47c958aee2e1726bfc3c503494eb67f3729d1683be':fail('FROZEN_SCOPE')
    request=next(r for r in json.loads(raw)['marketRequests'] if r['id']==identity)
    url='https://'+request['host']+request['path']+'?'+urlencode(sorted(request['params'].items()))
    return {'id':identity,'url':url,'maxBodyBytes':4194304}

class SecretFD:
    """Owns and closes an explicit FD. String representations never reveal its bytes."""
    def __init__(self,fd):
        self._value=bytearray()
        try:
            if type(fd) is not int:fail('TOKEN_FD')
            s=os.fstat(fd)
            if not stat.S_ISREG(s.st_mode) or s.st_nlink!=1 or s.st_uid!=os.getuid() or stat.S_IMODE(s.st_mode)!=0o600:fail('TOKEN_PRIVATE_FILE')
            if fcntl.fcntl(fd,fcntl.F_GETFL)&os.O_ACCMODE!=os.O_RDONLY:fail('TOKEN_READONLY_FD')
            if not 16<=s.st_size<=200:fail('TOKEN_SIZE')
            os.lseek(fd,0,os.SEEK_SET);raw=os.read(fd,201)
            if len(raw)!=s.st_size or not re.fullmatch(rb'[A-Za-z0-9_-]{16,200}',raw):fail('TOKEN_FORMAT')
            end=os.fstat(fd)
            if (s.st_size,s.st_mtime_ns,s.st_ctime_ns,s.st_nlink)!=(end.st_size,end.st_mtime_ns,end.st_ctime_ns,end.st_nlink):fail('TOKEN_CHANGED')
            self._value.extend(raw)
        except BoundaryError:raise
        except Exception:fail('TOKEN_FD')
        finally:close_fd(fd)
    def __repr__(self):return '<SecretFD redacted>'
    __str__=__repr__
    def authorization(self):
        if not self._value:fail('TOKEN_CLOSED')
        return b'Authorization: Token '+bytes(self._value)
    def reflected(self,data):return bool(self._value) and bytes(self._value) in data
    def redact(self,text):return text.replace(bytes(self._value).decode('ascii'),'[redacted]') if self._value else text
    def close(self):
        for i in range(len(self._value)):self._value[i]=0
        self._value.clear()

def wire(request,secret):
    if request!=fixed_request(request.get('id')):fail('FIXED_REQUEST_MISMATCH')
    p=urlsplit(request['url'])
    return (('GET '+p.path+'?'+p.query+' HTTP/1.1\r\nHost: api.tiingo.com\r\nAccept: application/json\r\nAccept-Encoding: identity\r\nUser-Agent: fams-qqq-tiingo-auth/1\r\n').encode('ascii')
            +secret.authorization()+b'\r\nConnection: close\r\n\r\n')

class AuthenticatedTLS:
    """Transport primitive only; a future independently accepted relay must own live use.

    Resolver/socket/HTTP factory are explicit, enabling fully offline synthetic tests.
    No retry, redirection, proxy or arbitrary wire/header injection.
    """
    def __init__(self,identity,secret,resolver,make_socket,response_factory,context=None,clock=time.monotonic):
        self.expected=fixed_request(identity);self.secret=secret
        self.resolver=resolver;self.make_socket=make_socket;self.response_factory=response_factory
        self.context=context or ssl.create_default_context();self.clock=clock
        if not self.context.check_hostname or self.context.verify_mode!=ssl.CERT_REQUIRED:fail('TLS_VERIFICATION_REQUIRED')
        self.used=False;self.audit=[];self.handles=[]
    def __call__(self,request):
        if self.used or request!=self.expected:fail('REQUEST_SEQUENCE')
        self.used=True;entry={'id':request['id'],'host':'api.tiingo.com','stage':'dns','dns':1,'tcp':0};self.audit.append(entry)
        finish=self.clock()+30;raw=secure=response=None
        try:
            with deadline(30):
                addresses=self.resolver('api.tiingo.com',443,type=socket.SOCK_STREAM)
                if not addresses:fail('DNS_EMPTY')
                for family,kind,proto,_,addr in addresses:
                    if family not in (socket.AF_INET,socket.AF_INET6) or addr[1]!=443:fail('DNS_SHAPE')
                    public_address(addr[0])
                family,kind,proto,_,addr=addresses[0];entry.update(stage='connect',tcp=1)
                raw=self.make_socket(family,kind,proto);self.handles.append(raw);raw.settimeout(30);raw.connect(addr)
                entry['stage']='tls';secure=self.context.wrap_socket(raw,server_hostname='api.tiingo.com');self.handles.append(secure)
                secure.sendall(wire(request,self.secret));entry['stage']='http_headers'
                response=self.response_factory(secure);self.handles.append(response);response.begin()
                headers={}
                for key,value in response.getheaders():
                    key=key.lower()
                    if key in headers and key in ('content-length','content-encoding'):fail('AMBIGUOUS_HEADERS')
                    headers[key]=value
                if type(response.status) is not int or not 100<=response.status<=599:fail('HTTP_STATUS')
                entry.update(stage='body',httpStatus=response.status)
        except Exception:
            entry['error']='TRANSPORT_FAILURE';self.close();fail('TRANSPORT_FAILURE')
        def chunks():
            try:
                left=finish-self.clock()
                if left<=0:fail('DEADLINE')
                with deadline(left):
                    while True:
                        part=response.read(65536)
                        if not part:break
                        yield part
                entry['stage']='body_complete'
            except Exception:
                entry['error']='BODY_FAILURE';fail('BODY_FAILURE')
            finally:self.close()
        return response.status,headers,chunks()
    def close(self):close_handles(*self.handles);self.handles=[]

def capture_fixture(fd,identity,out,transport_factory=None,*,fixture=False):
    # A fixture flag or a JSON receipt cannot grant live network capability.
    try:
        if fixture is not True or os.environ.get('FAMS_RESEARCH_SANDBOX')!='offline-v1' or transport_factory is None:fail('LIVE_RELAY_NOT_ACCEPTED')
        request=fixed_request(identity);out=Path(out)
        if not out.is_absolute() or not out.is_relative_to('/work') or '..' in out.parts or out.exists() or out.is_symlink():fail('OUTPUT_PATH_OR_REPLAY')
        if any(p.is_symlink() for p in [out.parent,*out.parent.parents]):fail('OUTPUT_SYMLINK')
    except Exception:
        close_fd(fd);raise
    secret=SecretFD(fd);transport=None;iterator=None;body=bytearray();headers={};sensitive=False;created=False
    report={'schema':'qqq.tiingo-auth-fixture.v1','request':request,'evidenceMode':'SYNTHETIC_FIXTURE_ONLY',
            'state':'FAILED','QQQ1Accepted':False,'marketLiveAllowed':False,'headers':{},'bodyBytes':0}
    try:
        out.mkdir(mode=0o700);created=True
        transport=transport_factory(secret);status,headers,iterator=transport(request)
        if type(status) is not int or not 100<=status<=599:fail('HTTP_STATUS')
        report['httpStatus']=status
        if not isinstance(headers,dict):fail('HEADER_SCHEMA')
        for name in ('content-type','content-length','content-encoding'):
            if name not in headers:continue
            value=headers[name]
            if not isinstance(value,str):fail('HEADER_SCHEMA')
            if secret.reflected(value.encode('utf8')):sensitive=True;continue
            if not value.isascii() or len(value)>160 or any(ord(c)<32 or ord(c)==127 for c in value):fail('HEADER_SCHEMA')
            report['headers'][name]=value
        for chunk in iterator:
            if not isinstance(chunk,bytes):fail('BODY_SCHEMA')
            left=request['maxBodyBytes']-len(body);body.extend(chunk[:left])
            if len(chunk)>left:fail('BODY_LIMIT')
        if sensitive or secret.reflected(body):fail('SENSITIVE_RESPONSE_OMITTED')
        if headers.get('content-encoding','identity').lower() not in ('','identity'):fail('COMPRESSED_RESPONSE')
        if 'content-length' in headers and (not headers['content-length'].isascii() or not headers['content-length'].isdecimal() or int(headers['content-length'])!=len(body)):fail('CONTENT_LENGTH')
        if status!=200:fail('HTTP_NOT_200')
        report['state']='RAW_FIXTURE_CAPTURED_UNQUALIFIED'
    except BoundaryError as e:
        allowed={'HTTP_STATUS','HEADER_SCHEMA','BODY_SCHEMA','BODY_LIMIT','SENSITIVE_RESPONSE_OMITTED',
                 'COMPRESSED_RESPONSE','CONTENT_LENGTH','HTTP_NOT_200','TRANSPORT_FAILURE','BODY_FAILURE'}
        report['error']=str(e) if str(e) in allowed else 'CAPTURE_FAILURE'
    except Exception:report['error']='CAPTURE_FAILURE'
    finally:
        if iterator is not None:close_handles(iterator)
        if transport is not None:close_handles(transport)
        try:
            sensitive=sensitive or secret.reflected(body)
            report.update(bodyBytes=len(body),bodySHA256=sha(body))
            if sensitive:
                report.update(state='FAILED',error='SENSITIVE_RESPONSE_OMITTED',rawBodyOmitted=True)
                for i in range(len(body)):body[i]=0
                body.clear()
            elif created:
                name='response.raw' if report['state']=='RAW_FIXTURE_CAPTURED_UNQUALIFIED' else 'response.partial.raw'
                report['rawFile']=name
            serialized=json.dumps(report,sort_keys=True)
            if secret.reflected(serialized.encode('utf8')):
                report['state']='FAILED';report['error']='REDACTED'
                serialized=secret.redact(json.dumps(report,sort_keys=True))
            report=json.loads(serialized)
        except Exception:raise BoundaryError('CAPTURE_DIAGNOSTIC_FAILURE') from None
        finally:secret.close()
        # No disk error can bypass credential cleanup or disclose an underlying exception.
        try:
            if created:
                if not sensitive:write_private(out/name,body)
                write_private(out/'capture.json',(serialized+'\n').encode('utf8'))
        except Exception:raise BoundaryError('CAPTURE_PERSISTENCE_FAILURE') from None
    return report

if __name__=='__main__':raise SystemExit('PRIVATE_COMPONENT_NO_LIVE_CLI')
