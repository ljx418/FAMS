"""Header-gated bounded public Range capture. Never follows redirects automatically."""
import argparse
import hashlib
import http.client
import json
import os
import re
import socket
import ssl
from pathlib import Path
from urllib.parse import urlsplit
from target_free_authority import verify,TARGET,PREFIX
from tiingo_credential_boundary import write_private,close_fd,close_handles
from supplement_doc_capture import DocumentTLS

class RangeTransport:
    def __init__(self,request,*,resolver=socket.getaddrinfo,make_socket=socket.socket,context=None,response_factory=http.client.HTTPResponse):
        self.handles=[];owner=self
        class WireSocket:
            def __init__(self,inner):self.inner=inner
            def __getattr__(self,n):return getattr(self.inner,n)
            def sendall(self,wire):
                assert wire.count(b'\r\n\r\n')==1 and b'\r\nRange:' not in wire
                extra=f"\r\nRange: bytes={request['start']}-{request['end']}"
                if request['etag'] is not None:extra+='\r\nIf-Match: '+request['etag']
                self.inner.sendall(wire[:-4]+extra.encode()+b'\r\n\r\n')
        class Context:
            def __init__(self,inner):self.inner=inner
            def __getattr__(self,n):return getattr(self.inner,n)
            def wrap_socket(self,*a,**kw):
                s=self.inner.wrap_socket(*a,**kw);owner.handles.append(s);return WireSocket(s)
        class Response:
            def __init__(self,s):self.inner=response_factory(s);owner.handles.append(self.inner)
            def __getattr__(self,n):return getattr(self.inner,n)
            def getheaders(self):
                h=self.inner.getheaders();keys=[k.lower() for k,v in h]
                for key in ('content-length','content-range','content-encoding','etag','location'):assert keys.count(key)<=1,'duplicate header'
                return h
        def tracked(*a,**kw):
            s=make_socket(*a,**kw);self.handles.append(s);return s
        self.inner=DocumentTLS([request],resolver=resolver,make_socket=tracked,context=Context(context or ssl.create_default_context()),response_factory=Response)
        self.audit=self.inner.audit
    def __call__(self,r):return self.inner(r)
    def close(self):close_handles(*self.handles);self.handles=[]

def check_headers(request,status,headers):
    if status in (301,302,303,307,308):
        p=urlsplit(headers.get('location',''))
        assert p.scheme=='https' and p.hostname=='release-assets.githubusercontent.com' and p.port in (None,443)
        assert p.username is None and p.password is None and not p.fragment
        assert p.path.startswith('/github-production-release-asset/')
        return 'REDIRECT_OBSERVED'
    assert status==206,'Range status must206'
    assert headers.get('content-encoding','identity').lower() in ('identity',''),'encoding'
    assert headers.get('content-range')==f"bytes {request['start']}-{request['end']}/{request['total']}",'Content-Range'
    assert headers.get('content-length')==str(request['maxBodyBytes']),'Content-Length'
    tag=headers.get('etag','');assert re.fullmatch(r'"[^"\r\n]{1,200}"',tag),'strong ETag required'
    assert request['etag'] is None or tag==request['etag'],'ETag drift'
    return 'RANGE_HEADERS_ACCEPTED'

def capture(request,transport,root):
    root=Path(root);assert root.is_relative_to('/work');root.mkdir()
    result={'state':'FAILED','httpStatus':None,'bodyBytes':0,'bodySHA256':hashlib.sha256(b'').hexdigest(),'headers':{},'QQQ1Accepted':False,'QQQ2Activated':False}
    chunks=None;hasher=hashlib.sha256()
    try:
        status,headers,chunks=transport(request);result['httpStatus']=status
        result['headers']={k:v for k,v in headers.items() if k in ('content-length','content-range','content-encoding','content-type','etag','location')}
        state=check_headers(request,status,headers)
        if state=='REDIRECT_OBSERVED':result['state']=state
        else:
            with (root/'body.partial.raw').open('xb') as f:
                for chunk in chunks:
                    assert isinstance(chunk,bytes),'body type'
                    allowed=request['maxBodyBytes']-result['bodyBytes'];part=chunk[:allowed]
                    f.write(part);f.flush();os.fsync(f.fileno());hasher.update(part);result['bodyBytes']+=len(part)
                    assert len(chunk)<=allowed,'body cap'
            assert result['bodyBytes']==request['maxBodyBytes'],'truncated body'
            (root/'body.partial.raw').rename(root/'body.raw');result['state']='RANGE_CAPTURED_UNQUALIFIED'
    except Exception as e:result['error']=type(e).__name__+': '+str(e)
    finally:
        if chunks is not None:close_handles(chunks)
        transport.close();result['bodySHA256']=hasher.hexdigest();result['halted429']=result['httpStatus']==429
        result['transportAudit']=getattr(transport,'audit',[])
        write_private(root/'capture.json',json.dumps(result,sort_keys=True).encode())
    return result

def main():
    p=argparse.ArgumentParser();p.add_argument('--batch',required=True);a=p.parse_args();receipt=verify(a.batch);r=receipt['request'];mode=receipt['mode']
    write_private(Path('/work/.egress-consumed'),b'one frozen Range attempt\n')
    assert os.read(0,200)==b'FAMS_QQQ_PUBLIC_NO_CREDENTIAL_20261114'
    close_fd(0)
    if mode=='fixture':
        class Fixture:
            audit=[]
            def __call__(self,q):return 206,{'content-range':f"bytes {q['start']}-{q['end']}/{q['total']}",'content-length':str(q['maxBodyBytes']),'etag':'"fixture"'},iter([b'\x00\x00\x00\x00PAR1'])
            def close(self):pass
        transport=Fixture()
    else:transport=RangeTransport(r)
    result=capture(r,transport,'/work/output')
    if mode=='fixture':
        denied=[]
        for name in ('/repo/'+TARGET,'/work/snapshot/'+TARGET,'/work/receipt.json','/work/gate.json','/work/proof.raw'):
            try:fd=os.open(name,os.O_WRONLY)
            except OSError:denied.append(name)
            else:os.close(fd);raise ValueError('readonly failure')
        try:os.fstat(0)
        except OSError:pass
        else:raise ValueError('FD0 open')
        assert not Path('/repo/backend/prisma').exists() and not Path('/home/administrator/.local/share/fams-research/credentials').exists()
        assert not Path('/proc/net/route').read_text().splitlines()[1:]
        write_private(Path('/work/fixture-boundary.json'),json.dumps({'denied':denied,'FD0Closed':True,'routes':0,'businessHidden':True}).encode())
    print(json.dumps({'state':result['state'],'httpStatus':result['httpStatus'],'bodyBytes':result['bodyBytes'],'halted429':result['halted429']}))
    return 0 if result['state'] in ('RANGE_CAPTURED_UNQUALIFIED','REDIRECT_OBSERVED') else 3

if __name__=='__main__':
    try:code=main()
    except BaseException:close_fd(0);print('{"state":"FAILED","error":"TARGET_RANGE_REJECTED"}');code=2
    raise SystemExit(code)
