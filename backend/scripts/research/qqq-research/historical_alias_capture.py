"""One fixed Sina historical alias delivery; accepted transport and namespace reused."""
import argparse,json,os
from pathlib import Path
from closure_authority import SOURCES as OLD_SOURCES
try:
    from public_capture_accepted import PublicTransport
except ModuleNotFoundError:
    assert os.environ.get('FAMS_RESEARCH_SANDBOX')=='offline-v1'
    from closure_capture import PublicTransport
from tiingo_live_capture import capture
from tiingo_credential_boundary import sha,write_private,close_fd
D='docs/audits/qqq-research/';P='backend/scripts/research/qqq-research/'
SOURCES=OLD_SOURCES+[P+'historical_alias_capture.py','scripts/research-qqq-alias-sandbox.sh']
ALIASES={P+'closure_capture.py':P+'public_capture_accepted.py'}
CONTRACTS={D+'352_SINA_QQQQ_ALIAS_CAPTURE_CONTRACT.md'}
PUBLIC=b'FAMS_QQQ_ALIAS_PUBLIC_NO_USER_KEY_20261115'
def fixed(batch):
    if batch!='A001':raise KeyError('BATCH')
    return {'id':'A001','symbol':'QQQ','sourceSymbol':'QQQQ','provider':'Sina-Historical-Alias','url':'https://finance.sina.com.cn/us_stock/company/hisdata/klc_kl_QQQQ.js','maxBodyBytes':4194304}

def verify(batch,work='/work',repo='/repo'):
    root=Path(repo);w=Path(work);read=lambda p:(root/p).read_bytes()
    rec=json.loads((w/'receipt.json').read_bytes());raw=read(D+'353_SINA_QQQQ_ALIAS_CAPTURE_LEDGER.json');l=json.loads(raw);mode=rec['mode']
    assert l['owner']=='root' and l['stage']=='QQQ-DATA-C0-CODEX_ALIAS_DELIVERY_FIX' and not l['halted429'] and l['USD']==0
    assert rec['registrySHA256']==rec['planSHA256']==sha(raw) and rec['request']==fixed(batch)==l['requests'][batch]
    assert set(rec['sources'])==set(SOURCES) and rec['runtimePaths']==ALIASES and set(rec['contracts'])==CONTRACTS
    for rel,h in rec['sources'].items():assert sha(read(ALIASES.get(rel,rel)))==h
    assert sha(read(P+'closure_capture.py'))==rec['sources'][P+'historical_alias_capture.py']
    for rel,h in rec['contracts'].items():assert sha(read(rel))==h
    assert rec['contracts'][D+'352_SINA_QQQQ_ALIAS_CAPTURE_CONTRACT.md']==l['contractSHA256']
    assert mode in ('fixture','live') and os.environ['FAMS_RESEARCH_SANDBOX']=='qqq-tiingo-'+mode+'-v1' and os.environ['FAMS_QQQ_CLOSURE_SCOPE']==mode
    st=w.stat();assert rec['nativeIdentity']=={'device':st.st_dev,'inode':st.st_ino} and rec['credentialBinding']['fingerprint']==sha(PUBLIC)
    assert json.loads((w/'gate.json').read_bytes())=={'jobId':rec['jobId'],'approved':mode=='live','receiptSHA256':sha((w/'receipt.json').read_bytes())}
    if mode=='live':
        ready=json.loads(read(D+'354_SINA_QQQQ_ALIAS_ENGINEERING_ACCEPTANCE.json'))
        assert ready['verdict']=='ACCEPTED' and ready['scope']=='FIXED_SINA_HISTORICAL_ALIAS_DELIVERY_ONLY' and ready['sources']==rec['sources'] and ready['contracts']==rec['contracts']
        assert l['reserved']=={'id':batch,'jobId':rec['jobId']} and [e['id'] for e in l['consumed']]==['A001'][:int(batch[-1])-1]
        assert not any(e.get('halted429') for e in l['consumed'])
        assert all(e.get('blobIdentityVerified') is True and e.get('readbackVerified') is True for e in l['consumed'])
    return rec

def main():
    p=argparse.ArgumentParser();p.add_argument('--batch',required=True);a=p.parse_args();rec=verify(a.batch);r=rec['request'];mode=rec['mode']
    write_private(Path('/work/.egress-consumed'),b'one exact historical-alias request\n')
    def factory(secret):
        if mode=='live':return PublicTransport(r)
        class Fixture:
            def __call__(self,q):
                assert q==r
                return 200,{'content-length':'2'},iter([b'{}'])
            def close(self):pass
        return Fixture()
    x=capture(0,r,'/work/output',factory,binding=rec['credentialBinding'],mode=mode)
    result={'id':a.batch,'httpStatus':x.get('httpStatus'),'captureState':x['state'],'bodyBytes':x['bodyBytes'],'bodySHA256':x['bodySHA256'],'halted429':x.get('httpStatus')==429,'QQQ1Accepted':False}
    write_private(Path('/work/result.json'),json.dumps(result).encode())
    if mode=='fixture':
        assert not Path('/repo/backend/prisma').exists() and not Path('/home/administrator/.local/share/fams-research/credentials').exists()
        assert not Path('/proc/net/route').read_text().splitlines()[1:]
        try:os.fstat(0)
        except OSError:pass
        else:raise ValueError('FD_OPEN')
        for name in ('/work/receipt.json','/work/gate.json','/repo/'+P+'closure_capture.py','/work/snapshot/'+P+'closure_capture.py'):
            try:fd=os.open(name,os.O_WRONLY)
            except OSError:continue
            os.close(fd);raise ValueError('WRITABLE')
        write_private(Path('/work/boundary.json'),b'{"FD0Closed":true,"readonly":true,"secretHidden":true,"businessHidden":true,"routes":0}')
    print(json.dumps(result));return 0 if x['state']=='RAW_CAPTURED_UNQUALIFIED' else 3
if __name__=='__main__':
    try:code=main()
    except BaseException:close_fd(0);print('{"state":"FAILED","error":"ALIAS_SOURCE_REJECTED"}');code=2
    raise SystemExit(code)
