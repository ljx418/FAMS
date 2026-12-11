"""Single approved public GET using unchanged accepted transport/capture."""
import argparse
import hashlib
import json
import os
from pathlib import Path
from deep_free_authority import verify,TARGET,PREFIX
from public_capture_accepted import PublicTransport
from tiingo_live_capture import capture
from tiingo_credential_boundary import write_private,close_fd


def result_code(mode,result,identity):
    if mode=='fixture':return 0 if result['state']=='RAW_CAPTURED_UNQUALIFIED' and result.get('httpStatus')==200 and result['bodyBytes']==2 and result['bodySHA256']==hashlib.sha256(b'{}').hexdigest() else 3
    return 0 if result['state']=='RAW_CAPTURED_UNQUALIFIED' and identity else 3


def main():
    p=argparse.ArgumentParser();p.add_argument('--batch',required=True);batch=p.parse_args().batch
    r=verify(batch);request=r['request'];mode=r['mode']
    write_private(Path('/work/.egress-consumed'),b'one fixed free deep request\n')
    def factory(secret):
        if mode=='live':
            write_private(Path('/work/attempt.json'),json.dumps(request).encode());return PublicTransport(request)
        class Fixture:
            def __call__(self,actual):
                assert actual==request
                return 200,{'content-length':'2'},iter([b'{}'])
            def close(self):pass
        return Fixture()
    result=capture(0,request,'/work/output',factory,binding=r['credentialBinding'],mode=mode)
    identity=True
    if request['class']=='WHEEL' and mode=='live':
        identity=result['state']=='RAW_CAPTURED_UNQUALIFIED' and result['bodyBytes']==request['expectedBytes'] and result['bodySHA256']==request['expectedSHA256']
    verdict={'batch':batch,'mode':mode,'state':result['state'],'httpStatus':result.get('httpStatus'),
        'bytes':result['bodyBytes'],'sha256':result['bodySHA256'],'identityVerified':identity and mode=='live' and result['state']=='RAW_CAPTURED_UNQUALIFIED',
        'halted429':result.get('httpStatus')==429,'QQQ1Accepted':False,'QQQ2Activated':False}
    write_private(Path('/work/deep-result.json'),json.dumps(verdict).encode())
    if verdict['halted429']:write_private(Path('/work/HALT429.json'),b'{"halted429":true}\n')
    if mode=='fixture':
        denied=[]
        for name in ('/repo/'+TARGET,'/work/snapshot/'+TARGET,'/repo/'+PREFIX+'public_capture_accepted.py','/work/receipt.json','/work/gate.json','/work/proof.raw'):
            try:fd=os.open(name,os.O_WRONLY)
            except OSError:denied.append(name)
            else:os.close(fd);raise ValueError('readonly failure')
        try:os.fstat(0)
        except OSError:pass
        else:raise ValueError('FD0 open')
        assert not Path('/repo/backend/prisma').exists() and not Path('/home/administrator/.local/share/fams-research/credentials').exists()
        assert not Path('/proc/net/route').read_text().splitlines()[1:]
        write_private(Path('/work/fixture-boundary.json'),json.dumps({'denied':denied,'FD0Closed':True,'routes':0,'businessHidden':True,'credentialsHidden':True}).encode())
    print(json.dumps(verdict));return result_code(mode,result,identity)


if __name__=='__main__':
    try:code=main()
    except BaseException:
        close_fd(0);print('{"state":"FAILED","error":"FREE_DEEP_REJECTED"}');code=2
    raise SystemExit(code)
