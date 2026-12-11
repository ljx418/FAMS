"""Fixed Alpha query injection into TLS only; accepted secret-FD capture reused."""
import argparse
import json
import os
import ssl
import socket
import http.client
from pathlib import Path
from target_alpha_authority import verify,TARGET
from tiingo_live_capture import capture
from tiingo_credential_boundary import write_private,close_fd,close_handles
from supplement_doc_capture import DocumentTLS

def inject_key(wire,secret):
    assert wire.startswith(b'GET /query?function=') and b'\r\nHost: www.alphavantage.co\r\n' in wire
    assert wire.count(b' HTTP/1.1\r\n')==1 and b'apikey=' not in wire and b'Authorization:' not in wire
    assert secret._value
    return wire.replace(b' HTTP/1.1\r\n',b'&apikey='+bytes(secret._value)+b' HTTP/1.1\r\n',1)

class AlphaTransport:
    def __init__(self,request,secret,*,resolver=socket.getaddrinfo,make_socket=socket.socket,context=None,response_factory=http.client.HTTPResponse):
        self.handles=[];owner=self
        class WireSocket:
            def __init__(self,inner):self.inner=inner
            def __getattr__(self,n):return getattr(self.inner,n)
            def sendall(self,wire):self.inner.sendall(inject_key(wire,secret))
        class Context:
            def __init__(self,inner):self.inner=inner
            def __getattr__(self,n):return getattr(self.inner,n)
            def wrap_socket(self,*a,**kw):
                s=self.inner.wrap_socket(*a,**kw);owner.handles.append(s);return WireSocket(s)
        def tracked(*a,**kw):s=make_socket(*a,**kw);self.handles.append(s);return s
        def response(s):r=response_factory(s);self.handles.append(r);return r
        self.inner=DocumentTLS([request],resolver=resolver,make_socket=tracked,context=Context(context or ssl.create_default_context()),response_factory=response)
        self.audit=self.inner.audit
    def __call__(self,r):return self.inner(r)
    def close(self):close_handles(*self.handles);self.handles=[]

def application_state(raw,request):
    try:x=json.loads(raw)
    except (ValueError,UnicodeDecodeError):return 'INVALID_JSON'
    if not isinstance(x,dict):return 'INVALID_SCHEMA'
    if any(k in x for k in ('Information','Note','Error Message')):return 'PROVIDER_MESSAGE_STOP'
    if x.get('symbol')!=request['symbol'] or not isinstance(x.get('data'),list):return 'UNEXPECTED_TARGET_SCHEMA'
    return 'TARGET_RESPONSE_OBSERVED_UNQUALIFIED'

def main():
    p=argparse.ArgumentParser();p.add_argument('--batch',required=True);a=p.parse_args();receipt=verify(a.batch);r=receipt['request'];mode=receipt['mode']
    write_private(Path('/work/.egress-consumed'),b'one frozen Alpha attempt\n')
    def factory(secret):
        if mode=='live':return AlphaTransport(r,secret)
        class Fixture:
            audit=[]
            def __call__(self,q):
                assert q==r;raw=json.dumps({'symbol':r['symbol'],'data':[]}).encode()
                return 200,{'content-type':'application/json','content-length':str(len(raw))},iter([raw])
            def close(self):pass
        return Fixture()
    result=capture(0,r,'/work/output',factory,binding=receipt['credentialBinding'],mode=mode)
    app=application_state(Path('/work/output/response.raw').read_bytes(),r) if result['state']=='RAW_CAPTURED_UNQUALIFIED' else 'CAPTURE_FAILED'
    verdict={'state':result['state'],'httpStatus':result.get('httpStatus'),'bodyBytes':result['bodyBytes'],'bodySHA256':result['bodySHA256'],'applicationState':app,'halted429':result.get('httpStatus')==429,'QQQ1Accepted':False,'QQQ2Activated':False}
    write_private(Path('/work/alpha-result.json'),json.dumps(verdict).encode())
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
        assert not Path('/work/.public-fd').exists() and not Path('/work/token.dat').exists()
        write_private(Path('/work/fixture-boundary.json'),json.dumps({'denied':denied,'FD0Closed':True,'secretFileHidden':True,'routes':0,'businessHidden':True}).encode())
    print(json.dumps(verdict));return 0 if app=='TARGET_RESPONSE_OBSERVED_UNQUALIFIED' else 3

if __name__=='__main__':
    try:code=main()
    except BaseException:close_fd(0);print('{"state":"FAILED","error":"TARGET_ALPHA_REJECTED"}');code=2
    raise SystemExit(code)
