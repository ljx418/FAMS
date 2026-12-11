"""One fixed Tiingo GET in a separately authorized namespace; never a generic HTTP client."""
import argparse
from datetime import datetime, timezone
import http.client
import json
import os
from pathlib import Path
import socket
import ssl
import stat
import time
from urllib.parse import urlsplit
from tiingo_credential_boundary import (SecretFD, BoundaryError, fail, sha, close_fd,
    close_handles, write_private)
from source_capture import public_address
from tls_transport import deadline
from tiingo_live_authority import verify


def wire(request, secret):
    p=urlsplit(request['url'])
    if p.scheme!='https' or p.hostname!='api.tiingo.com' or p.port is not None or p.fragment or p.username:fail('URL')
    target=p.path+('?' + p.query if p.query else '')
    return (('GET '+target+' HTTP/1.1\r\nHost: api.tiingo.com\r\nAccept: application/json\r\nAccept-Encoding: identity\r\nUser-Agent: fams-qqq-tiingo/1\r\n').encode('ascii')
            +secret.authorization()+b'\r\nConnection: close\r\n\r\n')

class LiveTLS:
    """Transport primitive only; a future independently accepted relay must own live use.

    Resolver/socket/HTTP factory are explicit, enabling fully offline synthetic tests.
    No retry, redirection, proxy or arbitrary wire/header injection.
    """
    def __init__(self,identity,secret,resolver,make_socket,response_factory,context=None,clock=time.monotonic):
        self.expected=identity;self.secret=secret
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

def capture(fd,request,out,transport_factory,*,binding,mode):
    started=time.monotonic()
    started_at=datetime.now(timezone.utc).isoformat(timespec='milliseconds').replace('+00:00','Z')
    try:
        if mode not in ('live','fixture') or os.environ.get('FAMS_RESEARCH_SANDBOX')!='qqq-tiingo-'+mode+'-v1':fail('SANDBOX')
        out=Path(out)
        if not out.is_absolute() or not out.is_relative_to('/work') or '..' in out.parts or out.exists() or out.is_symlink():fail('OUTPUT_PATH_OR_REPLAY')
        if any(p.is_symlink() for p in [out.parent,*out.parent.parents]):fail('OUTPUT_SYMLINK')
        st=os.fstat(fd)
        actual={'device':st.st_dev,'inode':st.st_ino,'mode':stat.S_IMODE(st.st_mode),'nlink':st.st_nlink}
        if actual!=binding['identity']:fail('TOKEN_BINDING')
    except Exception:
        close_fd(fd);raise
    secret=SecretFD(fd);transport=None;iterator=None;body=bytearray();headers={};sensitive=False;created=False
    report={'schema':'qqq.tiingo-live.capture.v1','request':request,'evidenceMode':'LIVE_OBSERVATION' if mode=='live' else 'SYNTHETIC_FIXTURE_ONLY',
            'state':'FAILED','QQQ1Accepted':False,'marketLiveAllowed':mode=='live','headers':{},'bodyBytes':0,
            'captureStartedAt':started_at}
    try:
        if sha(bytes(secret._value))!=binding['fingerprint']:fail('TOKEN_BINDING')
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
        report['state']='RAW_CAPTURED_UNQUALIFIED'
    except BoundaryError as e:
        allowed={'HTTP_STATUS','HEADER_SCHEMA','BODY_SCHEMA','BODY_LIMIT','SENSITIVE_RESPONSE_OMITTED',
                 'COMPRESSED_RESPONSE','CONTENT_LENGTH','HTTP_NOT_200','TRANSPORT_FAILURE','BODY_FAILURE'}
        report['error']=str(e) if str(e) in allowed else 'CAPTURE_FAILURE'
    except Exception:report['error']='CAPTURE_FAILURE'
    finally:
        if iterator is not None:close_handles(iterator)
        if transport is not None:close_handles(transport)
        try:
            if transport is not None and hasattr(transport,'audit'):report['transportAudit']=transport.audit
            report['captureFinishedAt']=datetime.now(timezone.utc).isoformat(timespec='milliseconds').replace('+00:00','Z')
            report['elapsedSeconds']=round(max(0,time.monotonic()-started),6)
            sensitive=sensitive or secret.reflected(body)
            report.update(bodyBytes=len(body),bodySHA256=sha(body))
            if sensitive:
                report.update(state='FAILED',error='SENSITIVE_RESPONSE_OMITTED',rawBodyOmitted=True)
                for i in range(len(body)):body[i]=0
                body.clear()
            elif created:
                name='response.raw' if report['state']=='RAW_CAPTURED_UNQUALIFIED' else 'response.partial.raw'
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


def fixture_factory(request, secret):
    # The dedicated launcher gives this mode a network namespace without routes.
    class Transport:
        def __call__(self, actual):
            if actual!=request:fail('FIXTURE_REQUEST')
            symbol=request['symbol']
            data=json.dumps({'ticker':symbol,'name':'Invesco QQQ Trust Series 1' if symbol=='QQQ' else 'SPDR S&P 500 ETF Trust',
                             'exchangeCode':'NASDAQ' if symbol=='QQQ' else 'NYSE ARCA','startDate':'1999-03-10','endDate':'2026-11-11'}).encode()
            return 200,{'content-type':'application/json','content-length':str(len(data))},iter([data])
        def close(self):pass
    return Transport()


def main():
    args=argparse.ArgumentParser();args.add_argument('--batch',required=True);a=args.parse_args()
    receipt=verify(a.batch)
    mode=receipt['mode'];request=receipt['request']
    # Atomic one-use marker before reading the credential or attempting network.
    write_private(Path('/work/.egress-consumed'),b'consumed\n')
    if mode=='live':
        def factory(secret):
            write_private(Path('/work/attempt.json'),json.dumps({'id':request['id'],'attempted':True}).encode())
            return LiveTLS(request,secret,socket.getaddrinfo,socket.socket,http.client.HTTPResponse)
    else:
        def factory(secret):return fixture_factory(request,secret)
    result=capture(0,request,'/work/output',factory,binding=receipt['credentialBinding'],mode=mode)
    if mode=='fixture':
        denied=[]
        for path in ('/repo/backend/scripts/research/qqq-research/tiingo_live_capture.py',
                     '/work/snapshot/backend/scripts/research/qqq-research/tiingo_live_capture.py',
                     '/work/receipt.json', '/work/gate.json'):
            try:
                test_fd=os.open(path,os.O_WRONLY)
            except OSError:denied.append(path)
            else:
                os.close(test_fd);fail('READONLY_BOUNDARY')
        try:os.fstat(0)
        except OSError:pass
        else:fail('TOKEN_FD_NOT_CLOSED')
        if Path('/home/administrator/.local/share/fams-research/credentials').exists():fail('HOST_CREDENTIAL_PATH_VISIBLE')
        if Path('/repo/backend/prisma').exists():fail('BUSINESS_PATH_VISIBLE')
        if len(Path('/proc/net/route').read_text().splitlines())>1:fail('FIXTURE_NETWORK_ROUTE')
        write_private(Path('/work/fixture-boundary.json'),json.dumps({
            'syntheticOnly':True,'FD0Closed':True,'readonlyDenied':denied,
            'credentialDirectoryHidden':True,'businessDatabaseHidden':True,
            'networkRoutes':0,'QQQ1Accepted':False}).encode())
    # Print only enumerated state, never provider content or arbitrary exceptions.
    print(json.dumps({'state':result['state'],'httpStatus':result.get('httpStatus'),
                      'bodyBytes':result['bodyBytes'],'fixture':mode=='fixture'}))
    return 0 if result['state']=='RAW_CAPTURED_UNQUALIFIED' else 3

if __name__=='__main__':
    try:code=main()
    except BaseException:
        close_fd(0)
        print('{"state":"FAILED","error":"RELAY_REJECTED"}')
        code=2
    raise SystemExit(code)
