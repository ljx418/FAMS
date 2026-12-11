"""Exact two-sample capture; all accepted network/isolation primitives unchanged."""
import argparse
import hashlib
import json
import os
from pathlib import Path
from free_closure_authority import verify, PREFIX, TARGET
from public_capture_accepted import PublicTransport
from tiingo_live_capture import capture
from tiingo_credential_boundary import write_private, close_fd


def result_code(mode,result,qualified):
    if mode=='fixture':
        return 0 if (result['state']=='RAW_CAPTURED_UNQUALIFIED'
            and result.get('httpStatus')==200 and result['bodyBytes']==2
            and result['bodySHA256']==hashlib.sha256(b'[]').hexdigest()) else 3
    return 0 if qualified else 3


def main():
    parser=argparse.ArgumentParser();parser.add_argument('--batch',required=True)
    batch=parser.parse_args().batch;r=verify(batch);request=r['request'];mode=r['mode']
    write_private(Path('/work/.egress-consumed'),b'one exact public sample request\n')
    def factory(secret):
        if mode=='live':
            write_private(Path('/work/attempt.json'),json.dumps(request).encode())
            return PublicTransport(request)
        class Fixture:
            def __call__(self,actual):
                assert actual==request
                return 200, {'content-length':'2'}, iter([b'[]'])
            def close(self):pass
        return Fixture()
    result=capture(0,request,'/work/output',factory,binding=r['credentialBinding'],mode=mode)
    raw=Path('/work/output')/result.get('rawFile','response.raw')
    data=raw.read_bytes() if raw.exists() else b''
    blob=hashlib.sha1(b'blob '+str(len(data)).encode()+b'\0'+data).hexdigest()
    qualified=(mode=='live' and result['state']=='RAW_CAPTURED_UNQUALIFIED'
        and len(data)==request['expectedBytes'] and blob==request['expectedGitBlob'])
    verdict={'batch':batch,'mode':mode,'state':result['state'],'httpStatus':result.get('httpStatus'),
        'bytes':len(data),'sha256':hashlib.sha256(data).hexdigest(),'gitBlob':blob,
        'sampleIdentityVerified':qualified,'halted429':result.get('httpStatus')==429,
        'QQQ1Accepted':False,'QQQ2Activated':False}
    write_private(Path('/work/sample-result.json'),json.dumps(verdict).encode())
    if verdict['halted429']:write_private(Path('/work/HALT429.json'),b'{"halted429":true}\n')
    if mode=='fixture':
        denied=[]
        for p in ('/repo/'+TARGET,'/work/snapshot/'+TARGET,'/repo/'+PREFIX+'public_capture_accepted.py',
                  '/work/receipt.json','/work/gate.json','/work/proof.raw'):
            try:fd=os.open(p,os.O_WRONLY)
            except OSError:denied.append(p)
            else:os.close(fd);raise ValueError('readonly failure')
        try:os.fstat(0)
        except OSError:pass
        else:raise ValueError('FD0 open')
        assert not Path('/repo/backend/prisma').exists()
        assert not Path('/home/administrator/.local/share/fams-research/credentials').exists()
        assert not Path('/proc/net/route').read_text().splitlines()[1:]
        write_private(Path('/work/fixture-boundary.json'),json.dumps({'denied':denied,'FD0Closed':True,
            'routes':0,'businessHidden':True,'credentialsHidden':True}).encode())
    print(json.dumps(verdict))
    return result_code(mode,result,qualified)


if __name__=='__main__':
    try:code=main()
    except BaseException:
        close_fd(0);print('{"state":"FAILED","error":"FREE_SAMPLE_REJECTED"}');code=2
    raise SystemExit(code)
