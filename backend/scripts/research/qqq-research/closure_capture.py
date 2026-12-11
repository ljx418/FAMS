"""Fixed public evidence capture. Uses accepted streaming/TLS; no user key access."""
import argparse
import json
import os
from pathlib import Path
import time
import socket
import ssl
import http.client
from urllib.parse import urljoin
from closure_authority import verify,allowed_url
from tiingo_live_capture import capture
from tiingo_credential_boundary import write_private,close_fd,fail,close_handles
from supplement_doc_capture import DocumentTLS

class PublicTransport:
    def __init__(self,request,*,resolver=socket.getaddrinfo,make_socket=socket.socket,
                 context=None,response_factory=http.client.HTTPResponse):
        self.request=request;self.handles=[]
        owner=self
        class Context:
            def __init__(self,inner):self.inner=inner
            def __getattr__(self,name):return getattr(self.inner,name)
            def wrap_socket(self,*args,**kwargs):
                handle=self.inner.wrap_socket(*args,**kwargs);owner.handles.append(handle);return handle
        def tracked_socket(*args,**kwargs):
            handle=make_socket(*args,**kwargs);self.handles.append(handle);return handle
        def tracked_response(*args,**kwargs):
            handle=response_factory(*args,**kwargs);self.handles.append(handle);return handle
        self.inner=DocumentTLS([request],resolver=resolver,make_socket=tracked_socket,
                               context=Context(context or ssl.create_default_context()),response_factory=tracked_response)
        self.audit=self.inner.audit
    def __call__(self,request):
        status,headers,chunks=self.inner(request)
        location=headers.get('location')
        if status in (301,302,303,307,308) and isinstance(location,str):
            try:
                target=urljoin(request['url'],location);allowed_url(target)
                self.audit[-1]['publicLocation']=target
            except Exception:pass
        return status,headers,chunks
    def close(self):
        # A generator closed before its first next() never enters its finally block.
        # Own handles independently so a rejected response header also closes TLS.
        close_handles(*self.handles);self.handles=[]

def main():
    parser=argparse.ArgumentParser();parser.add_argument('--batch',required=True);args=parser.parse_args()
    receipt=verify(args.batch);request=receipt['request'];mode=receipt['mode']
    write_private(Path('/work/.egress-consumed'),b'one public request\n')
    def factory(secret):
        if mode=='fixture':
            class Fixture:
                def __call__(self,actual):
                    if actual!=request:fail('FIXTURE_SCOPE')
                    return 200,{'content-length':'2'},iter([b'{}'])
                def close(self):pass
            return Fixture()
        write_private(Path('/work/attempt.json'),json.dumps({'id':request['id'],'url':request['url'],'startedAtUnix':time.time(),'class':request['class']}).encode())
        return PublicTransport(request)
    result=capture(0,request,'/work/output',factory,binding=receipt['credentialBinding'],mode=mode)
    if request['class']=='PACKAGE' and result['state']=='RAW_CAPTURED_UNQUALIFIED':
        if result['bodySHA256']!=request['expectedSHA256']:
            # Original raw/capture remain immutable; this separate verdict denies execution.
            result={**result,'state':'FAILED','error':'WHEEL_HASH_MISMATCH'}
    verdict={'batch':args.batch,'profile':'PUBLIC','userCredentialLoaded':False,'authorizationSent':False,
             'marketLiveAllowed':False,
             'evidenceClass':request['class'],'state':result['state'],'httpStatus':result.get('httpStatus'),
             'bytes':result['bodyBytes'],'sha256':result['bodySHA256'],'QQQ1Accepted':False,'QQQ2Activated':False}
    write_private(Path('/work/closure-result.json'),json.dumps(verdict).encode())
    if mode=='fixture':
        for name in ('/repo/backend/scripts/research/qqq-research/closure_capture.py',
                     '/work/snapshot/backend/scripts/research/qqq-research/closure_capture.py',
                     '/work/receipt.json','/work/gate.json','/work/proof.raw'):
            try:fd=os.open(name,os.O_WRONLY)
            except OSError:pass
            else:os.close(fd);fail('READONLY_BOUNDARY')
        try:os.fstat(0)
        except OSError:pass
        else:fail('FD_NOT_CLOSED')
        if Path('/repo/backend/prisma').exists() or Path('/home/administrator/.local/share/fams-research/credentials').exists():fail('HOST_PATH_VISIBLE')
        if Path('/proc/net/route').read_text().splitlines()[1:]:fail('FIXTURE_NETWORK')
        write_private(Path('/work/fixture-boundary.json'),json.dumps({'synthetic':True,'FD0Closed':True,'readonlyAliasesAndInputs':True,'userKeyHidden':True,'businessHidden':True,'routes':0}).encode())
    print(json.dumps(verdict))
    return 0 if result['state']=='RAW_CAPTURED_UNQUALIFIED' else 3

if __name__=='__main__':
    try:code=main()
    except BaseException:
        close_fd(0);print('{"state":"FAILED","error":"CLOSURE_REJECTED"}');code=2
    raise SystemExit(code)
